import 'server-only'
import { Prisma } from '@prisma/client'
import { canEditProject, MAX_MILESTONES, milestoneDeliveryError, milestoneDoneAt } from '@/app/(app)/projects/_lib/rules'
import { ActionError, ForbiddenError } from '@/lib/action-error'
import { recordAudits } from '@/lib/audit'
import { canReviewGrantProject } from './queries'
import { prisma } from '@/lib/db'
import { PROJECT_PROGRAMS, recordProjectActivity, type ProjectActivityEvent } from '@/lib/project-activity'
import { recordMilestoneDelivery } from '@/lib/project-milestones'
import { canEditGrant, canReviewGrant, canUpdateGrantVersion, canWithdrawGrant, GRANT_SEAL_NOTE, grantMilestoneState, OPEN_GRANT_STATUSES } from './rules'
import { completeGrantSchema, draftAnswersSchema, type GrantAnswers, type decideGrantSchema, type grantProjectMilestoneSchema, type grantShortlistSchema, type reviewDeliverySchema, type saveGrantDraftSchema } from './schemas'
import type { z } from 'zod'

type Tx = Prisma.TransactionClient
const STALE = 'This application changed since you opened it. Reload and try again.'

// Serialize writes to an application, including edits and delivery decisions. The review forms
// also carry the submission or delivery they actually displayed, so a newer attempt is never decided by an old form.
async function lockApplication(tx: Tx, id: string, applicantId?: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM grant_applications WHERE id = ${id}
    ${applicantId === undefined ? Prisma.empty : Prisma.sql`AND "applicantId" = ${applicantId}`} FOR UPDATE
  `
  if (!locked.length) throw new ForbiddenError('Application not found')
  return tx.grantApplication.findUniqueOrThrow({ where: { id } })
}

async function editableProject(tx: Tx, projectId: string, userId: string) {
  const member = await tx.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true, project: { select: { archivedAt: true, currentVersionId: true } } },
  })
  if (!member || !canEditProject(member.role)) throw new ForbiddenError('Only project owners and writers can apply')
  if (member.project.archivedAt || !member.project.currentVersionId) throw new ActionError('Choose an active project with a saved version')
  return member.project.currentVersionId
}

/**
 * One open application per project (`OPEN_GRANT_STATUSES`), checked on submission so a private draft can never block
 * teammates. Locks the project so parallel submissions can't both pass.
 */
async function requireNoOtherGrant(tx: Tx, projectId: string, ownId: string) {
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`
  const other = await tx.grantApplication.findFirst({
    where: { projectId, status: { in: [...OPEN_GRANT_STATUSES] }, id: { not: ownId } }, select: { id: true },
  })
  if (other) throw new ActionError('This project already has a Mini Grant application')
}

function audit(actorId: string, verb: string, id: string, after: Prisma.InputJsonObject, entityType = 'GrantApplication') {
  return { actorId, action: `grants.${verb}`, entityType, entityId: id, after }
}

type AuditEntry = Parameters<typeof recordAudits>[0][number]

/** Runs a grant mutation, then writes the audit entries it collected once the transaction has committed. */
async function grantTransaction<T>(fn: (tx: Tx, audits: AuditEntry[]) => Promise<T>) {
  const audits: AuditEntry[] = []
  const result = await prisma.$transaction((tx) => fn(tx, audits))
  await recordAudits(audits)
  return result
}

async function requireIndependentReviewer(tx: Tx, grant: { applicantId: string; projectId: string }, actorId: string) {
  if (grant.applicantId === actorId) throw new ForbiddenError('You cannot review your own application')
  if (!await canReviewGrantProject(tx, grant, actorId)) throw new ForbiddenError('You cannot review a grant for a project you belong to')
}

function activity(tx: Tx, grant: { id: string; projectId: string; projectVersionId: string | null }, actorId: string, event: ProjectActivityEvent) {
  return recordProjectActivity(tx, [{
    projectId: grant.projectId, versionId: grant.projectVersionId, program: 'grants', targetId: grant.id,
    targetName: PROJECT_PROGRAMS.grants.label, actorId, event,
  }])
}

/**
 * Seals `versionId` (a no-op if it's already sealed) and picks the new submission time: strictly after the previous
 * one, so a review form showing the older submission is always refused as stale.
 */
async function pinVersion(tx: Tx, grant: { id: string; projectId: string; submittedAt: Date | null }, versionId: string, actorId: string, audits: AuditEntry[]) {
  const now = new Date(Math.max(Date.now(), (grant.submittedAt?.valueOf() ?? 0) + 1))
  const { count } = await tx.projectVersion.updateMany({
    where: { id: versionId, projectId: grant.projectId, sealedAt: null }, data: { sealedAt: now, note: GRANT_SEAL_NOTE },
  })
  if (count) audits.push(audit(actorId, 'seal_project_version', versionId, { projectId: grant.projectId, applicationId: grant.id }, 'ProjectVersion'))
  return { now, sealed: count > 0 }
}

function amountCents(answers: GrantAnswers) {
  return Math.round(Number(answers.requestedAmount) * 100)
}

/**
 * The application's milestones are the project's: it stores which ones it picked, in order, with their terms as of this
 * save (frozen once submitted). Only the project's own milestones can be picked.
 */
async function pickedMilestones(tx: Tx, projectId: string, ids: string[], submitting: boolean) {
  const rows = await tx.projectMilestone.findMany({ where: { id: { in: ids } } })
  return ids.map((id, position) => {
    const m = rows.find((row) => row.id === id)
    if (m && m.projectId !== projectId) throw new ForbiddenError('Milestone not found')
    if (!m) throw new ActionError(`Milestone ${position + 1} was deleted on the project: reload and choose again`)
    if (submitting && m.status === 'dropped') throw new ActionError(`Milestone ${position + 1} was dropped on the project: remove it or choose another`)
    return { position, projectMilestoneId: m.id, title: m.title, description: m.description ?? '', deliverable: m.deliverable ?? '', targetDate: m.targetDate }
  })
}

/**
 * Creates or updates one of the project's milestones from the grant pages, with the project page's rules: done needs
 * a delivery link, which is append-only and, on an approved application, goes to review.
 */
export function writeGrantProjectMilestone(input: z.infer<typeof grantProjectMilestoneSchema>, actorId: string) {
  return grantTransaction(async (tx, audits) => {
    const { projectId, id, title, targetDate, status, description, deliverable, update, loadedAt } = input
    await editableProject(tx, projectId, actorId)
    const cur = id ? await tx.projectMilestone.findUnique({ where: { id }, include: { _count: { select: { evidence: true } } } }) : null
    if (cur && cur.projectId !== projectId) throw new ForbiddenError('Milestone not found')
    if (id && !cur) throw new ActionError('This milestone was deleted on the project: reload to see it')
    if (cur && loadedAt && cur.updatedAt.toISOString() !== loadedAt) throw new ActionError('This milestone was changed elsewhere. The latest version is loaded now: check it and save again.')
    const invalid = milestoneDeliveryError(status, !!update, !!cur?._count.evidence, cur?.status === 'done')
    if (invalid) throw new ActionError(invalid)
    const data = { title, targetDate, status, doneAt: milestoneDoneAt(cur, status, new Date()), description: description || null, deliverable }
    if (cur) {
      await tx.projectMilestone.update({ where: { id: cur.id }, data })
      const evidence = update && await tx.projectMilestoneEvidence.create({ data: { milestoneId: cur.id, ...update } })
      if (evidence) await recordMilestoneDelivery(tx, cur.id, projectId, actorId)
      audits.push({ actorId, action: 'project.milestone.update', entityType: 'ProjectMilestone', entityId: cur.id, before: { title: cur.title, targetDate: cur.targetDate, status: cur.status }, after: { title, targetDate, status, ...(evidence && { evidenceId: evidence.id }) } })
      return { id: cur.id }
    }
    if (await tx.projectMilestone.count({ where: { projectId } }) >= MAX_MILESTONES) throw new ActionError(`A project can have at most ${MAX_MILESTONES} milestones`)
    const created = await tx.projectMilestone.create({ data: { projectId, ...data, ...(update && { evidence: { create: update } }) } })
    audits.push({ actorId, action: 'project.milestone.add', entityType: 'ProjectMilestone', entityId: created.id, after: { title, targetDate, status } })
    return { id: created.id }
  })
}

async function saveApplication(tx: Tx, input: z.infer<typeof saveGrantDraftSchema>, actorId: string, submitting = false) {
  const existing = input.id ? await lockApplication(tx, input.id, actorId) : null
  if (existing && !canEditGrant(existing.status)) throw new ActionError('This application cannot be edited')
  if (existing?.submittedAt && existing.projectId !== input.projectId) throw new ActionError('You cannot change projects after submitting')
  const versionId = await editableProject(tx, input.projectId, actorId)
  const milestones = await pickedMilestones(tx, input.projectId, input.milestones, submitting)
  const data = { projectId: input.projectId, answers: input.answers }
  if (existing) await tx.grantMilestone.deleteMany({ where: { applicationId: existing.id } })
  const grant = existing
    ? await tx.grantApplication.update({ where: { id: existing.id }, data: { ...data, milestones: { create: milestones } } })
    : await tx.grantApplication.create({ data: { ...data, applicantId: actorId, milestones: { create: milestones } } })
  return { grant, versionId }
}

export function writeGrantDraft(input: z.infer<typeof saveGrantDraftSchema>, actorId: string) {
  return grantTransaction(async (tx, audits) => {
    const { grant } = await saveApplication(tx, input, actorId)
    audits.push(audit(actorId, 'save_draft', grant.id, { projectId: grant.projectId, milestones: input.milestones.length, status: grant.status }))
    return { id: grant.id }
  })
}

export async function writeGrantSubmission(input: z.infer<typeof saveGrantDraftSchema>, actorId: string) {
  const parsed = completeGrantSchema.safeParse(input)
  if (!parsed.success) throw new ActionError('Complete the required application fields and add one to three milestones before submitting')
  return grantTransaction(async (tx, audits) => {
    const { grant, versionId } = await saveApplication(tx, { ...input, ...parsed.data }, actorId, true)
    const { id } = grant
    const incomplete = (await tx.grantMilestone.findMany({ where: { applicationId: id }, orderBy: { position: 'asc' } })).findIndex((m) => !m.deliverable.trim())
    if (incomplete !== -1) throw new ActionError(`Milestone ${incomplete + 1} needs a deliverable: edit it and describe what you will ship`)
    await requireNoOtherGrant(tx, grant.projectId, id)
    const { now, sealed } = await pinVersion(tx, grant, versionId, actorId, audits)
    const updated = await tx.grantApplication.update({ where: { id }, data: { status: 'SUBMITTED', submittedAt: now, projectVersionId: versionId } })
    if (grant.projectVersionId && grant.projectVersionId !== versionId) await activity(tx, grant, actorId, 'replaced')
    await activity(tx, updated, actorId, 'submitted')
    audits.push(audit(actorId, 'submit', id, { projectId: grant.projectId, projectVersionId: versionId, amountCents: amountCents(parsed.data.answers), status: updated.status, sealed }))
    return { id }
  })
}

/** Sends the project's current version for an application in review: seals it if it's a draft and pins it instead of the submitted one. */
export function writeGrantVersionUpdate(id: string, actorId: string) {
  return grantTransaction(async (tx, audits) => {
    const grant = await lockApplication(tx, id, actorId)
    if (!canUpdateGrantVersion(grant.status)) throw new ActionError('Only an application in review can be updated')
    const versionId = await editableProject(tx, grant.projectId, actorId)
    if (versionId === grant.projectVersionId) throw new ActionError('Your project has not changed since you submitted it')
    const { now, sealed } = await pinVersion(tx, grant, versionId, actorId, audits)
    const updated = await tx.grantApplication.update({ where: { id }, data: { submittedAt: now, projectVersionId: versionId } })
    await activity(tx, grant, actorId, 'replaced')
    await activity(tx, updated, actorId, 'submitted')
    audits.push(audit(actorId, 'update_version', id, { projectVersionId: versionId, replacedVersionId: grant.projectVersionId, sealed }))
    return { id }
  })
}

export function writeGrantWithdrawal(id: string, actorId: string) {
  return grantTransaction(async (tx, audits) => {
    const grant = await lockApplication(tx, id, actorId)
    if (!canWithdrawGrant(grant.status)) throw new ActionError('This application cannot be withdrawn')
    await tx.grantApplication.update({ where: { id }, data: { status: 'WITHDRAWN', shortlistedAt: null } })
    await activity(tx, grant, actorId, 'withdrawn')
    audits.push(audit(actorId, 'withdraw', id, { status: 'WITHDRAWN', projectVersionId: grant.projectVersionId }))
    return { id }
  })
}

export function writeGrantShortlist(input: z.infer<typeof grantShortlistSchema>, actorId: string) {
  return grantTransaction(async (tx, audits) => {
    const { id, submittedAt, expectedShortlistedAt, shortlisted } = input
    const grant = await lockApplication(tx, id)
    await requireIndependentReviewer(tx, grant, actorId)
    if (!canReviewGrant(grant.status) || grant.submittedAt?.toISOString() !== submittedAt) throw new ActionError(STALE)
    if (Boolean(grant.shortlistedAt) === shortlisted) return { id }
    if ((grant.shortlistedAt?.toISOString() ?? null) !== expectedShortlistedAt) throw new ActionError(STALE)

    // The applicant's list displays and sorts by updatedAt. A private action must leave it alone.
    await tx.grantApplication.update({
      where: { id },
      data: { shortlistedAt: shortlisted ? new Date() : null, updatedAt: grant.updatedAt },
    })
    audits.push(audit(actorId, 'shortlist', id, { shortlisted }))
    return { id }
  })
}

export function writeGrantDecision(input: z.infer<typeof decideGrantSchema>, actorId: string) {
  return grantTransaction(async (tx, audits) => {
    const { id, outcome, note, internalNote } = input
    const grant = await lockApplication(tx, id)
    await requireIndependentReviewer(tx, grant, actorId)
    if (!canReviewGrant(grant.status) || grant.submittedAt?.toISOString() !== input.submittedAt) throw new ActionError(STALE)
    if (outcome === 'APPROVED' && !grant.shortlistedAt) throw new ActionError('Shortlist this application before approving it.')
    const decision = await tx.grantDecision.create({ data: { applicationId: id, outcome, note, internalNote: internalNote || null, reviewerId: actorId } })
    await tx.grantApplication.update({ where: { id }, data: { status: outcome, ...(outcome !== 'CHANGES_REQUESTED' && { shortlistedAt: null }) } })
    await activity(tx, grant, actorId, outcome === 'APPROVED' ? 'grant_approved' : outcome === 'REJECTED' ? 'rejected' : 'changes_requested')
    audits.push(audit(actorId, 'decide', id, { outcome, decisionId: decision.id, amountCents: amountCents(draftAnswersSchema.parse(grant.answers)) }))
    return { id }
  })
}

/** Verifies or returns the project milestone's latest evidence for one milestone of an approved application. */
export function writeGrantDeliveryReview(input: z.infer<typeof reviewDeliverySchema>, actorId: string) {
  return grantTransaction(async (tx, audits) => {
    const { id, milestoneId, evidenceId, outcome, note, internalNote } = input
    const grant = await lockApplication(tx, id)
    await requireIndependentReviewer(tx, grant, actorId)
    const milestone = await tx.grantMilestone.findFirst({
      where: { id: milestoneId, applicationId: id },
      select: {
        deliveries: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { status: true, evidenceId: true } },
        projectMilestone: { select: { status: true, evidence: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { id: true, createdAt: true } } } },
      },
    })
    if (!milestone?.projectMilestone) throw new ForbiddenError('Milestone not found')
    const evidence = milestone.projectMilestone.evidence[0]
    if (grant.status !== 'APPROVED' || evidence?.id !== evidenceId || grantMilestoneState(milestone.deliveries[0], evidence, milestone.projectMilestone.status === 'done') !== 'SUBMITTED') throw new ActionError(STALE)
    const delivery = await tx.grantDelivery.create({ data: { milestoneId, evidenceId, status: outcome, note, internalNote: internalNote || null, reviewerId: actorId } })
    await tx.grantApplication.update({ where: { id }, data: { updatedAt: new Date() } })
    await activity(tx, grant, actorId, outcome === 'VERIFIED' ? 'milestone_verified' : 'milestone_returned')
    audits.push(audit(actorId, 'review_delivery', id, { milestoneId, deliveryId: delivery.id, evidenceId, outcome }))
    return { id }
  })
}

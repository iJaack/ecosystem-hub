import 'server-only'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { draftAnswersSchema, type GrantAnswers } from './schemas'
import { canActOnGrant, grantMilestoneState, milestoneChanged, OPEN_GRANT_STATUSES, type GrantStatus } from './rules'
import { getSubmittedGrantProject } from './applicant-queries'
import type { GrantReviewStage } from './review'

export const GRANT_REVIEW_PAGE_SIZE = 25
const reviewOrder = [{ submittedAt: 'desc' }, { id: 'desc' }] satisfies Prisma.GrantApplicationOrderByWithRelationInput[]

const listSelect = {
  id: true, projectId: true, status: true, submittedAt: true, updatedAt: true, projectVersionId: true,
  applicant: { select: { name: true } },
  projectVersion: { select: { name: true, number: true } },
  project: { select: { slug: true, currentVersion: { select: { id: true, name: true, number: true } } } },
} satisfies Prisma.GrantApplicationSelect

const decisionSelect = { id: true, outcome: true, note: true, createdAt: true } as const
const deliverySelect = { id: true, evidenceId: true, status: true, note: true, createdAt: true } as const
const historyOrder = [{ createdAt: 'desc' }, { id: 'desc' }] as const
const projectMilestoneSelect = {
  select: { id: true, title: true, description: true, deliverable: true, targetDate: true, status: true, updatedAt: true, evidence: { orderBy: [...historyOrder], select: { id: true, url: true, note: true, createdAt: true } } },
} satisfies Prisma.ProjectMilestoneDefaultArgs
const milestoneSelect = {
  id: true, position: true, projectMilestoneId: true, title: true, description: true, deliverable: true, targetDate: true, projectMilestone: projectMilestoneSelect,
} satisfies Prisma.GrantMilestoneSelect
const reviewerSelect = { select: { name: true } } as const

const caseSelect = {
  ...listSelect,
  applicantId: true, answers: true,
  decisions: { orderBy: [...historyOrder], select: decisionSelect },
  milestones: { orderBy: { position: 'asc' }, select: { ...milestoneSelect, deliveries: { orderBy: [...historyOrder], select: deliverySelect } } },
} satisfies Prisma.GrantApplicationSelect

// Staff-only on top of the applicant's view: reviewer names, internal notes and the current team. Never use for the applicant.
const staffCaseSelect = {
  ...caseSelect,
  shortlistedAt: true,
  project: { select: { ...listSelect.project.select, members: { select: { role: true, user: { select: { id: true, name: true } } } } } },
  decisions: { ...caseSelect.decisions, select: { ...decisionSelect, internalNote: true, reviewer: reviewerSelect } },
  milestones: { ...caseSelect.milestones, select: { ...milestoneSelect, deliveries: { orderBy: [...historyOrder], select: { ...deliverySelect, internalNote: true, reviewer: reviewerSelect } } } },
} satisfies Prisma.GrantApplicationSelect

const roleOrder = ['owner', 'writer', 'reader']

type ListRow = Prisma.GrantApplicationGetPayload<{ select: typeof listSelect }>
type CaseRow = Prisma.GrantApplicationGetPayload<{ select: typeof caseSelect }>

function grantRow(row: ListRow) {
  return {
    id: row.id, projectId: row.projectId, projectVersionId: row.projectVersionId, status: row.status,
    submittedAt: row.submittedAt, updatedAt: row.updatedAt, applicantName: row.applicant.name,
    projectName: row.projectVersion?.name ?? row.project.currentVersion?.name ?? row.project.slug,
  }
}

/**
 * A milestone of the case: the terms as saved on the application, the live project milestone (`live`, null once it was
 * deleted or for an incomplete draft row), its evidence (newest first) and where it stands.
 */
function grantMilestone(m: CaseRow['milestones'][number]) {
  const { projectMilestone: live, deliveries, ...terms } = m
  const evidence = live?.evidence ?? []
  return {
    ...terms, deliveries, evidence,
    live: live && { id: live.id, title: live.title, description: live.description, deliverable: live.deliverable, targetDate: live.targetDate, status: live.status, updatedAt: live.updatedAt },
    changed: !!live && milestoneChanged(terms, live),
    state: grantMilestoneState(deliveries[0], evidence[0], live?.status === 'done'),
  }
}

const emptyAnswers: GrantAnswers = { demoUrl: '', requestedAmount: '', fundingUse: '', fit: '', xContact: '', telegram: '', extraUrl: '' }

function grantCase(row: CaseRow, showAnswers: boolean) {
  return {
    ...grantRow(row), applicantId: row.applicantId, projectSlug: row.project.slug, decisions: row.decisions,
    submittedVersionNumber: row.projectVersion?.number ?? null,
    currentVersion: row.project.currentVersion && { id: row.project.currentVersion.id, number: row.project.currentVersion.number },
    answers: showAnswers ? draftAnswersSchema.parse(row.answers) : emptyAnswers,
    milestones: showAnswers ? row.milestones.map(grantMilestone) : [],
  }
}

export type GrantCase = ReturnType<typeof grantCase>

const projectMilestonesSelect = {
  orderBy: [{ targetDate: 'asc' }, { createdAt: 'asc' }],
  select: { id: true, title: true, description: true, deliverable: true, targetDate: true, status: true, updatedAt: true },
} satisfies Prisma.Project$milestonesArgs

/** The milestones an application can pick from, for the applicant's edit form. */
export function getGrantProjectMilestones(projectId: string) {
  return prisma.projectMilestone.findMany({ ...projectMilestonesSelect, where: { projectId } })
}

export async function getGrantProjects(userId: string) {
  const projects = await prisma.project.findMany({
    where: { archivedAt: null, currentVersionId: { not: null }, members: { some: { userId, role: { in: ['owner', 'writer'] } } }, grantApplications: { none: { status: { in: [...OPEN_GRANT_STATUSES] } } } },
    select: { id: true, slug: true, currentVersion: { select: { name: true, demoLinks: true, socials: true } }, milestones: projectMilestonesSelect },
    orderBy: { updatedAt: 'desc' },
  })
  return projects.map(({ id, slug, currentVersion, milestones }) => ({
    id, slug, milestones,
    name: currentVersion?.name ?? slug,
    demoLinks: currentVersion?.demoLinks ?? [],
    socials: currentVersion?.socials ?? [],
  }))
}

export async function listApplicantGrants(userId: string) {
  const rows = await prisma.grantApplication.findMany({ where: { applicantId: userId }, select: listSelect, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] })
  return rows.map(grantRow)
}

export async function getApplicantGrant(userId: string, id: string) {
  const row = await prisma.grantApplication.findFirst({ where: { id, applicantId: userId }, select: caseSelect })
  if (!row) return null
  const grant = grantCase(row, true)
  // Live project data (milestones as edited since, delivery links) is team-only, like the project page: an applicant
  // who left the team sees the terms saved with the application.
  const onTeam = !!await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: row.projectId, userId } }, select: { userId: true } })
  return { ...grant, onTeam, milestones: onTeam ? grant.milestones : grant.milestones.map((m) => ({ ...m, live: null, evidence: [], changed: false })) }
}

type ReviewScope = { reviewerId: string; stage?: GrantReviewStage; status?: GrantStatus; q?: string }

function independentReviewerWhere(reviewerId: string): Prisma.GrantApplicationWhereInput {
  return { applicantId: { not: reviewerId }, project: { members: { none: { userId: reviewerId } } } }
}

function reviewWhere({ reviewerId, stage, status, q }: ReviewScope): Prisma.GrantApplicationWhereInput {
  const contains = q?.replaceAll('\0', '').replace(/[\\%_]/g, '\\$&')
  const name = contains ? { contains, mode: 'insensitive' as const } : undefined
  return {
    status: stage === 'winners' ? 'APPROVED' : status && status !== 'DRAFT' ? status
      : stage === 'shortlist' ? { in: ['SUBMITTED', 'CHANGES_REQUESTED'] } : { not: 'DRAFT' },
    ...(stage === 'shortlist' && { shortlistedAt: { not: null }, ...independentReviewerWhere(reviewerId) }),
    ...(name && { OR: [
      { applicant: { name } },
      { projectVersion: { name } },
      { projectVersionId: null, project: { currentVersion: { name } } },
      { projectVersionId: null, project: { currentVersion: null, slug: name } },
    ] }),
  }
}

export async function listReviewGrants({ page = 1, ...scope }: ReviewScope & { page?: number }) {
  const where = reviewWhere(scope)
  const [rows, total] = await Promise.all([
    prisma.grantApplication.findMany({
      where, orderBy: reviewOrder, skip: (page - 1) * GRANT_REVIEW_PAGE_SIZE, take: GRANT_REVIEW_PAGE_SIZE,
      select: {
        ...listSelect, applicantId: true, shortlistedAt: true,
        project: { select: { ...listSelect.project.select, members: { where: { userId: scope.reviewerId }, select: { userId: true } } } },
      },
    }),
    prisma.grantApplication.count({ where }),
  ])
  return { rows: rows.map((row) => ({
    ...grantRow(row),
    shortlisted: row.shortlistedAt !== null && canActOnGrant(row.applicantId, scope.reviewerId, row.project.members.length > 0),
  })), total }
}

export async function getGrantReviewStageCounts(reviewerId: string, q?: string) {
  const [applications, shortlist, winners] = await Promise.all([
    prisma.grantApplication.count({ where: reviewWhere({ reviewerId, q }) }),
    prisma.grantApplication.count({ where: reviewWhere({ reviewerId, q, stage: 'shortlist' }) }),
    prisma.grantApplication.count({ where: reviewWhere({ reviewerId, q, stage: 'winners' }) }),
  ])
  return { applications, shortlist, winners }
}

export async function getNextReviewGrant({ id, submittedAt, ...scope }: ReviewScope & { id: string; submittedAt: Date }) {
  if (scope.stage === 'winners' || (scope.status && scope.status !== 'SUBMITTED')) return null
  const where = { ...reviewWhere({ ...scope, status: 'SUBMITTED' }), ...independentReviewerWhere(scope.reviewerId), id: { not: id } }
  const find = (where: Prisma.GrantApplicationWhereInput) =>
    prisma.grantApplication.findFirst({ where, select: { id: true }, orderBy: reviewOrder })
  return await find({ AND: [where, { OR: [
    { submittedAt: { lt: submittedAt } },
    { submittedAt, id: { lt: id } },
  ] }] }) ?? await find(where)
}

export async function getGrantReviewCounts() {
  const [applications, evidence] = await Promise.all([
    prisma.grantApplication.count({ where: { status: 'SUBMITTED' } }),
    // Same rule as grantMilestoneState: approved, milestone done, not verified, latest delivery link not answered yet.
    prisma.$queryRaw<[{ count: number }]>`
      SELECT count(*)::int AS count FROM grant_milestones gm
      JOIN grant_applications ga ON ga.id = gm."applicationId" AND ga.status = 'APPROVED'
      JOIN project_milestones pm ON pm.id = gm."projectMilestoneId" AND pm.status = 'done'
      JOIN LATERAL (SELECT e.id FROM project_milestone_evidence e WHERE e."milestoneId" = gm."projectMilestoneId" ORDER BY e."createdAt" DESC, e.id DESC LIMIT 1) e ON true
      WHERE NOT EXISTS (SELECT 1 FROM grant_deliveries d WHERE d."milestoneId" = gm.id AND (d.status = 'VERIFIED' OR d."evidenceId" = e.id))
    `,
  ])
  return { applications, evidence: evidence[0].count }
}

export async function canReviewGrantProject(
  db: Pick<Prisma.TransactionClient, 'projectMember'>,
  grant: { applicantId: string; projectId: string },
  reviewerId: string,
) {
  if (!canActOnGrant(grant.applicantId, reviewerId, false)) return false
  const member = await db.projectMember.findUnique({
    where: { projectId_userId: { projectId: grant.projectId, userId: reviewerId } },
    select: { userId: true },
  })
  return canActOnGrant(grant.applicantId, reviewerId, Boolean(member))
}

export async function getReviewGrant(id: string) {
  const row = await prisma.grantApplication.findFirst({ where: { id, status: { not: 'DRAFT' } }, select: staffCaseSelect })
  if (!row) return null
  const [submittedProject, earlier] = await Promise.all([
    row.projectVersionId ? getSubmittedGrantProject(row.projectId, row.projectVersionId) : null,
    // Other applications of the same project that reached staff (drafts never do), with their latest decision.
    prisma.grantApplication.findMany({
      where: { projectId: row.projectId, id: { not: id }, status: { not: 'DRAFT' } },
      select: { id: true, status: true, submittedAt: true, decisions: { orderBy: [...historyOrder], take: 1, select: { outcome: true, note: true, createdAt: true } } },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    }),
  ])
  const reviewers = (items: { id: string; reviewer: { name: string } | null }[]) =>
    Object.fromEntries(items.flatMap(({ id, reviewer }) => reviewer ? [[id, reviewer.name]] : [])) as Record<string, string>
  const notes = (items: { id: string; internalNote: string | null }[]) =>
    Object.fromEntries(items.flatMap(({ id, internalNote }) => internalNote ? [[id, internalNote]] : [])) as Record<string, string>
  const deliveries = row.milestones.flatMap((milestone) => milestone.deliveries)
  // Revised or withdrawn answers are not published to reviewers by a draft save.
  return {
    ...grantCase(row, row.status !== 'CHANGES_REQUESTED' && row.status !== 'WITHDRAWN'),
    shortlistedAt: row.shortlistedAt,
    submittedProject,
    earlier: earlier.map(({ decisions, ...application }) => ({ ...application, latestDecision: decisions[0] ?? null })),
    team: row.project.members
      .map(({ role, user }) => ({ id: user.id, name: user.name, role }))
      .toSorted((a, b) => roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role) || a.name.localeCompare(b.name)),
    decisionReviewers: reviewers(row.decisions),
    deliveryReviewers: reviewers(deliveries),
    decisionNotes: notes(row.decisions),
    deliveryNotes: notes(deliveries),
  }
}

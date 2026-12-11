import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '@prisma/client'

vi.mock('server-only', () => ({}))

const url = process.env.GRANTS_TEST_DATABASE_URL
if (url && !new URL(url).pathname.endsWith('_test')) throw new Error('GRANTS_TEST_DATABASE_URL must point to a database ending in _test')

const prefix = 'grant-test-' + randomUUID()
const owner = prefix + '-owner'
const reviewer = prefix + '-reviewer'
const reader = prefix + '-reader'
const projectId = prefix + '-project'
const versionId = prefix + '-version'
const answers = {
  demoUrl: 'https://example.com/demo', requestedAmount: '2000.50', fundingUse: 'Private funding detail', fit: 'We maintain the code',
  xContact: '@private_handle', telegram: '', extraUrl: '',
}
const terms = [{ title: 'Prototype', targetDate: '2027-01-15', description: 'A first demo', deliverable: 'Ship a demo', status: 'planned' as const }, { title: 'Docs', targetDate: '2027-02-15', description: '', deliverable: 'Document the work', status: 'planned' as const }]
/** `milestones`: the main project's two milestones, recreated before each test. */
const draft = { projectId, answers, milestones: [] as string[] }
let prisma: PrismaClient
let store: typeof import('@/app/(site)/grants/_lib/store')
let queries: typeof import('@/app/(site)/grants/_lib/queries')

const projects = [projectId]

/** A further project owned by `owner`, for tests that need more than one application (one per project). */
async function extraProject() {
  const id = `${projectId}-${projects.length}`
  projects.push(id)
  await prisma.project.create({ data: { id, ownerId: owner, slug: id, members: { create: [{ userId: owner, role: 'owner' }] } } })
  await prisma.projectVersion.create({ data: { id: `${id}-version`, projectId: id, number: 1, name: 'Grant sample', shortDescription: 'Sample', fullDescription: 'A sample project' } })
  await prisma.project.update({ where: { id }, data: { currentVersionId: `${id}-version` } })
  return id
}

/** Two milestones on `project`, created from the application form as an applicant would. */
async function milestonesOf(project = projectId) {
  const ids: string[] = []
  for (const t of terms) ids.push((await store.writeGrantProjectMilestone({ projectId: project, ...t }, owner)).id)
  return ids
}

/** Evidence the team adds on the project milestone behind `grantMilestoneId` (projects area). */
async function addEvidence(grantMilestoneId: string) {
  const { projectMilestoneId } = await prisma.grantMilestone.findUniqueOrThrow({ where: { id: grantMilestoneId } })
  await new Promise((resolve) => setTimeout(resolve, 5)) // strictly after any earlier review
  // As on the project page: a delivery link comes with the done status.
  await prisma.projectMilestone.update({ where: { id: projectMilestoneId! }, data: { status: 'done' } })
  return prisma.projectMilestoneEvidence.create({ data: { milestoneId: projectMilestoneId!, url: 'https://example.com/private-evidence' } })
}

const grantMilestones = (applicationId: string) => prisma.grantMilestone.findMany({ where: { applicationId }, orderBy: { position: 'asc' } })

async function submitted(project = projectId) {
  const milestones = project === projectId ? draft.milestones : await milestonesOf(project)
  const { id } = await store.writeGrantDraft({ ...draft, projectId: project, milestones }, owner)
  await store.writeGrantSubmission({ ...draft, projectId: project, id, milestones }, owner)
  const row = await prisma.grantApplication.findUniqueOrThrow({ where: { id } })
  return { id, submittedAt: row.submittedAt!.toISOString() }
}

describe.skipIf(!url)('Grants PostgreSQL', () => {
  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', url)
    ;({ prisma } = await import('@/lib/db'))
    store = await import('@/app/(site)/grants/_lib/store')
    queries = await import('@/app/(site)/grants/_lib/queries')
    await prisma.user.createMany({ data: [owner, reviewer, reader].map((id) => ({ id, name: id, email: id + '@example.test' })) })
    await prisma.project.create({ data: { id: projectId, ownerId: owner, slug: projectId, members: { create: [{ userId: owner, role: 'owner' }, { userId: reader, role: 'reader' }] } } })
    await prisma.projectVersion.create({ data: {
      id: versionId, projectId, number: 1, name: 'Grant sample', shortDescription: 'Sample', fullDescription: 'A sample project',
      demoLinks: [answers.demoUrl], socials: [{ tag: 'x', url: 'https://x.com/project' }],
    } })
    await prisma.project.update({ where: { id: projectId }, data: { currentVersionId: versionId } })
  })

  afterAll(async () => {
    if (!prisma) return
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [owner, reviewer, reader] } } })
    await prisma.grantApplication.deleteMany({ where: { projectId: { in: projects } } })
    await prisma.project.updateMany({ where: { id: { in: projects } }, data: { currentVersionId: null } })
    await prisma.project.deleteMany({ where: { id: { in: projects } } })
    await prisma.user.deleteMany({ where: { id: { in: [owner, reviewer, reader] } } })
    await prisma.$disconnect()
    vi.unstubAllEnvs()
  })

  beforeEach(async () => {
    draft.milestones = await milestonesOf()
  })

  afterEach(async () => {
    await prisma?.grantApplication.deleteMany({ where: { projectId: { in: projects } } })
    await prisma?.projectMilestone.deleteMany({ where: { projectId: { in: projects } } })
  })

  it('keeps drafts private and prevents unauthorized reads, edits and submission', async () => {
    expect(await queries.getGrantProjects(owner)).toEqual([expect.objectContaining({ id: projectId, demoLinks: [answers.demoUrl], socials: [{ tag: 'x', url: 'https://x.com/project' }] })])
    expect(await queries.getGrantProjects(reader)).toEqual([])
    await expect(store.writeGrantDraft(draft, reader)).rejects.toThrow('Only project owners and writers')
    const { id } = await store.writeGrantDraft({ ...draft, answers: { ...answers, demoUrl: '' }, milestones: [] }, owner)
    expect(await queries.getApplicantGrant(reader, id)).toBeNull()
    expect(await queries.getReviewGrant(id)).toBeNull()
    expect((await queries.listReviewGrants({ reviewerId: reviewer })).rows.some((row) => row.id === id)).toBe(false)
    await expect(store.writeGrantDraft({ ...draft, id }, reader)).rejects.toThrow('Application not found')
    await expect(store.writeGrantSubmission({ ...draft, id }, reader)).rejects.toThrow('Application not found')
    await expect(store.writeGrantSubmission({ ...draft, id, milestones: [] }, owner)).rejects.toThrow('Complete the required')
    expect((await prisma.grantApplication.findUniqueOrThrow({ where: { id } })).status).toBe('DRAFT')
  })

  it('searches and advances the staff queue and reads attribution without the audit trail', async () => {
    const older = await submitted(await extraProject())
    const current = await submitted()
    await store.writeGrantDecision({ ...current, outcome: 'REJECTED', note: 'Not a fit this time.' }, reviewer)

    const establishedReview = await queries.getReviewGrant(current.id)
    const decisionId = establishedReview!.decisions[0]!.id
    await prisma.auditLog.deleteMany({ where: { entityId: current.id, action: 'grants.decide' } })
    const review = await queries.getReviewGrant(current.id)
    expect(review?.decisionReviewers[decisionId]).toBe(reviewer)
    expect(await queries.getApplicantGrant(owner, current.id)).not.toHaveProperty('decisionReviewers')
    const projectMatches = await queries.listReviewGrants({ reviewerId: reviewer, q: 'gRaNt SaMpLe', status: 'REJECTED' })
    expect(projectMatches.rows.map(({ id }) => id)).toContain(current.id)
    const applicantMatches = await queries.listReviewGrants({ reviewerId: reviewer, q: owner, status: 'SUBMITTED' })
    expect(applicantMatches).toMatchObject({ rows: [expect.objectContaining({ id: older.id })], total: 1 })
    expect(await queries.listReviewGrants({ reviewerId: reviewer, q: owner, status: 'SUBMITTED', page: 2 })).toEqual({ rows: [], total: 1 })
    expect(await queries.listReviewGrants({ reviewerId: reviewer, q: `${owner}%` })).toEqual({ rows: [], total: 0 })
    const context = { id: current.id, submittedAt: new Date(current.submittedAt), status: 'SUBMITTED', q: owner } as const
    expect(await queries.getNextReviewGrant({ ...context, reviewerId: reviewer })).toEqual({ id: older.id })
    expect(await queries.getNextReviewGrant({ ...context, reviewerId: owner })).toBeNull()
    expect(await queries.getNextReviewGrant({ ...context, reviewerId: reviewer, status: 'REJECTED' })).toBeNull()
    await store.writeGrantDecision({ ...older, outcome: 'REJECTED', note: 'Close this queue fixture.' }, reviewer)
  })

  it('shortlists privately, preserves the applicant list and audits each change once', async () => {
    const { hasOpenGrant, isMilestoneHeld } = await import('@/lib/project-milestones')
    const sample = await submitted()
    await submitted(await extraProject())
    const before = await queries.listApplicantGrants(owner)
    const counts = await queries.getGrantReviewCounts()
    const mark = { ...sample, expectedShortlistedAt: null, shortlisted: true }
    await expect(store.writeGrantShortlist(mark, owner)).rejects.toThrow('your own application')
    await expect(store.writeGrantShortlist(mark, reader)).rejects.toThrow('project you belong to')
    await Promise.all([store.writeGrantShortlist(mark, reviewer), store.writeGrantShortlist(mark, reviewer)])

    const staffCase = await queries.getReviewGrant(sample.id)
    expect(staffCase).toMatchObject({ status: 'SUBMITTED', shortlistedAt: expect.any(Date), decisions: [] })
    expect(await queries.getApplicantGrant(owner, sample.id)).not.toHaveProperty('shortlistedAt')
    expect(await queries.listApplicantGrants(owner)).toEqual(before)
    expect(await queries.getGrantReviewCounts()).toEqual(counts)
    expect(await hasOpenGrant(prisma, projectId)).toBe(true)
    expect(await isMilestoneHeld(prisma, draft.milestones[0]!)).toBe(true)
    expect((await queries.listReviewGrants({ reviewerId: reviewer, status: 'SUBMITTED' })).rows.find(({ id }) => id === sample.id)).not.toHaveProperty('shortlistedAt')
    expect(await prisma.projectActivity.findMany({ where: { targetId: sample.id }, select: { event: true } })).toEqual([{ event: 'submitted' }])

    const remove = { ...mark, shortlisted: false }
    await expect(store.writeGrantShortlist(remove, reviewer)).rejects.toThrow('changed since')
    const currentRemove = { ...remove, expectedShortlistedAt: staffCase!.shortlistedAt!.toISOString() }
    await store.writeGrantShortlist(currentRemove, reviewer)
    await store.writeGrantShortlist(currentRemove, reviewer)
    expect(await queries.getReviewGrant(sample.id)).toMatchObject({ shortlistedAt: null })
    expect(await queries.listApplicantGrants(owner)).toEqual(before)
    const audits = await prisma.auditLog.findMany({ where: { entityId: sample.id, action: 'grants.shortlist' } })
    expect(audits.map(({ after }) => after)).toEqual(expect.arrayContaining([{ shortlisted: true }, { shortlisted: false }]))
    expect(audits).toHaveLength(2)
  })

  it('serializes competing shortlist and decision writes and allows rejection without shortlist', async () => {
    const { hasOpenGrant, isMilestoneHeld } = await import('@/lib/project-milestones')
    const sample = await submitted()
    const mark = { ...sample, expectedShortlistedAt: null, shortlisted: true }
    const decision = { ...sample, outcome: 'REJECTED' as const, note: 'Outside the program scope.' }
    const [, result] = await Promise.allSettled([store.writeGrantShortlist(mark, reviewer), store.writeGrantDecision(decision, reviewer)])
    expect(result.status).toBe('fulfilled')
    expect(await queries.getReviewGrant(sample.id)).toMatchObject({ status: 'REJECTED', shortlistedAt: null, decisions: [{ outcome: 'REJECTED' }] })
    expect(await hasOpenGrant(prisma, projectId)).toBe(false)
    expect(await isMilestoneHeld(prisma, draft.milestones[0]!)).toBe(false)
    await expect(store.writeGrantShortlist(mark, reviewer)).rejects.toThrow('changed since')
  })

  it('clears the shortlist when the applicant withdraws', async () => {
    const sample = await submitted()
    const mark = { ...sample, expectedShortlistedAt: null, shortlisted: true }
    await store.writeGrantShortlist(mark, reviewer)
    await store.writeGrantWithdrawal(sample.id, owner)
    expect(await queries.getReviewGrant(sample.id)).toMatchObject({ status: 'WITHDRAWN', shortlistedAt: null })
    await expect(store.writeGrantShortlist(mark, reviewer)).rejects.toThrow('changed since')
  })

  it('requires a shortlist for approval and keeps it through a clarification and reply', async () => {
    const sample = await submitted()
    const approval = { ...sample, outcome: 'APPROVED' as const, note: 'Approved for the proposed work.' }
    await expect(store.writeGrantDecision(approval, reviewer)).rejects.toThrow('Shortlist')
    await store.writeGrantShortlist({ ...sample, expectedShortlistedAt: null, shortlisted: true }, reviewer)
    await store.writeGrantDecision({ ...sample, outcome: 'CHANGES_REQUESTED', note: 'Please clarify the rollout.' }, reviewer)
    const matchingIds = async (stage: 'applications' | 'shortlist' | 'winners', reviewerId = reviewer) =>
      (await queries.listReviewGrants({ reviewerId, stage })).rows.map((row) => row.id)
    expect(await matchingIds('shortlist')).toContain(sample.id)
    expect(await matchingIds('shortlist', reader)).not.toContain(sample.id)
    expect(await matchingIds('winners')).not.toContain(sample.id)
    await expect(store.writeGrantDecision(approval, reviewer)).rejects.toThrow('changed since')
    await store.writeGrantSubmission({ ...draft, id: sample.id }, owner)
    const current = await queries.getReviewGrant(sample.id)
    expect(current).toMatchObject({ status: 'SUBMITTED', shortlistedAt: expect.any(Date) })
    await store.writeGrantDecision({ ...approval, submittedAt: current!.submittedAt!.toISOString() }, reviewer)
    expect(await matchingIds('shortlist')).not.toContain(sample.id)
    expect(await matchingIds('winners')).toContain(sample.id)
    expect(await matchingIds('applications')).toContain(sample.id)
  })

  it('seals and audits once, keeps revised drafts private, and rejects stale or self-review', async () => {
    const sample = await submitted()
    const { id } = sample
    expect(await prisma.projectVersion.findUniqueOrThrow({ where: { id: versionId } })).toMatchObject({ note: 'Submitted for a Mini Grant', sealedAt: expect.any(Date) })
    await expect(store.writeGrantDecision({ ...sample, outcome: 'APPROVED', note: 'Own case' }, owner)).rejects.toThrow('your own application')
    const mark = { ...sample, expectedShortlistedAt: null, shortlisted: true }
    await store.writeGrantShortlist(mark, reviewer)
    await store.writeGrantDecision({ ...sample, outcome: 'CHANGES_REQUESTED', note: 'Please clarify deployment.' }, reviewer)
    expect(await queries.getReviewGrant(id)).toMatchObject({ shortlistedAt: expect.any(Date) })
    await store.writeGrantDraft({ ...draft, id, answers: { ...answers, fit: 'A revised answer' } }, owner)
    expect((await queries.getReviewGrant(id))?.answers.fit).toBe('')
    expect((await queries.getApplicantGrant(owner, id))?.answers.fit).toBe('A revised answer')
    await store.writeGrantSubmission({ ...draft, id, answers: { ...answers, fit: 'A revised answer' } }, owner)
    await expect(store.writeGrantDecision({ ...sample, outcome: 'APPROVED', note: 'Old submission' }, reviewer)).rejects.toThrow('changed since')
    const fresh = await queries.getReviewGrant(id)
    expect(fresh?.shortlistedAt).toBeInstanceOf(Date)
    await expect(store.writeGrantShortlist(mark, reviewer)).rejects.toThrow('changed since')
    expect(fresh?.answers.fit).toBe('A revised answer')
    expect(fresh?.projectVersionId).toBe(versionId)
    expect(await prisma.auditLog.count({ where: { action: 'grants.seal_project_version', entityId: versionId } })).toBe(1)
    await expect(prisma.projectVersion.delete({ where: { id: versionId } })).rejects.toMatchObject({ code: 'P2003' })
    await expect(prisma.project.delete({ where: { id: projectId } })).rejects.toMatchObject({ code: 'P2003' })
  })

  it('uses the project\'s milestones and freezes the submitted terms', async () => {
    const { id } = await submitted()
    const live = await prisma.projectMilestone.findMany({ where: { projectId }, orderBy: { targetDate: 'asc' } })
    expect(live.map(({ title, targetDate, status }) => [title, targetDate, status])).toEqual([['Prototype', '2027-01-15', 'planned'], ['Docs', '2027-02-15', 'planned']])
    expect((await grantMilestones(id)).map((m) => [m.projectMilestoneId, m.title])).toEqual(live.map((m) => [m.id, m.title]))
    await store.writeGrantProjectMilestone({ projectId, id: live[0]!.id, ...terms[0]!, title: 'Prototype v2' }, owner)
    expect((await queries.getReviewGrant(id))?.milestones[0]).toMatchObject({ title: 'Prototype', changed: true, live: { title: 'Prototype v2' } })
    // Only the project's own milestones, and only by its owners and writers.
    const other = await extraProject()
    const [foreign] = await milestonesOf(other)
    await expect(store.writeGrantDraft({ ...draft, milestones: [foreign!] }, owner)).rejects.toThrow('Milestone not found')
    await expect(store.writeGrantProjectMilestone({ projectId, id: foreign!, ...terms[0]! }, owner)).rejects.toThrow('Milestone not found')
    await expect(store.writeGrantProjectMilestone({ projectId, ...terms[0]! }, reader)).rejects.toThrow('Only project owners and writers')
    // A milestone without a deliverable can be picked in a draft but blocks submission.
    const bare = await prisma.projectMilestone.create({ data: { projectId: other, title: 'Bare', targetDate: '2027-03-01' } })
    const { id: partial } = await store.writeGrantDraft({ ...draft, projectId: other, milestones: [bare.id] }, owner)
    await expect(store.writeGrantSubmission({ ...draft, projectId: other, id: partial, milestones: [bare.id] }, owner)).rejects.toThrow('needs a deliverable')
    // Done from the grant pages follows the project page's rule: it needs a delivery link.
    await expect(store.writeGrantProjectMilestone({ projectId, id: live[0]!.id, ...terms[0]!, status: 'done' }, owner)).rejects.toThrow('Add the delivery link')
    await store.writeGrantProjectMilestone({ projectId, id: live[0]!.id, ...terms[0]!, status: 'done', update: { url: 'https://example.com/release', note: null } }, owner)
    expect(await prisma.projectMilestoneEvidence.count({ where: { milestoneId: live[0]!.id } })).toBe(1)
    // A save over a change made elsewhere (e.g. on the project page) is refused, so it can't undo it.
    const loaded = await prisma.projectMilestone.findUniqueOrThrow({ where: { id: live[1]!.id } })
    await prisma.projectMilestone.update({ where: { id: loaded.id }, data: { title: 'Docs v2' } })
    await expect(store.writeGrantProjectMilestone({ projectId, id: loaded.id, ...terms[1]!, loadedAt: loaded.updatedAt.toISOString() }, owner)).rejects.toThrow('changed elsewhere')
    // A milestone dropped on the project after it was picked blocks submission.
    await prisma.projectMilestone.update({ where: { id: bare.id }, data: { status: 'dropped', deliverable: 'Ship it' } })
    await expect(store.writeGrantSubmission({ ...draft, projectId: other, id: partial, milestones: [bare.id] }, owner)).rejects.toThrow('was dropped')
  })

  it('approves shortlisted applications, verifies project evidence per milestone and audits only structured outcomes', async () => {
    const sample = await submitted()
    const { id } = sample
    const m = (await grantMilestones(id)).map(({ id }) => id)
    const review = (milestoneId: string, evidenceId: string, outcome: 'VERIFIED' | 'RETURNED') =>
      store.writeGrantDeliveryReview({ id, milestoneId, evidenceId, outcome, note: 'Private milestone note' }, reviewer)
    const early = await addEvidence(m[0]!)
    await expect(review(m[0]!, early.id, 'VERIFIED')).rejects.toThrow('changed since')
    await store.writeGrantShortlist({ ...sample, expectedShortlistedAt: null, shortlisted: true }, reviewer)
    await store.writeGrantDecision({ ...sample, outcome: 'APPROVED', note: 'Private decision note' }, reviewer)
    const returned = await addEvidence(m[1]!)
    await review(m[0]!, early.id, 'VERIFIED')
    await review(m[1]!, returned.id, 'RETURNED')
    await expect(review(m[1]!, returned.id, 'VERIFIED')).rejects.toThrow('changed since')
    await addEvidence(m[1]!)
    // Only the latest evidence can be reviewed.
    await expect(review(m[1]!, returned.id, 'VERIFIED')).rejects.toThrow('changed since')
    const result = await queries.getApplicantGrant(owner, id)
    expect(result?.status).toBe('APPROVED')
    expect(result?.milestones.map(({ state, evidence, deliveries }) => [state, evidence.length, deliveries.length])).toEqual([['VERIFIED', 1, 1], ['SUBMITTED', 2, 1]])
    // Set back to in progress, the latest link isn't waiting for review any more.
    const { projectMilestoneId } = await prisma.grantMilestone.findUniqueOrThrow({ where: { id: m[1]! } })
    await prisma.projectMilestone.update({ where: { id: projectMilestoneId! }, data: { status: 'in_progress' } })
    expect((await queries.getApplicantGrant(owner, id))?.milestones[1]?.state).toBe('RETURNED')
    await prisma.projectMilestone.update({ where: { id: projectMilestoneId! }, data: { status: 'done' } })
    const logs = await prisma.auditLog.findMany({ where: { entityId: id } })
    expect(logs.map((log) => log.action).toSorted()).toEqual(['grants.decide', 'grants.review_delivery', 'grants.review_delivery', 'grants.save_draft', 'grants.shortlist', 'grants.submit'])
    expect(logs.find((log) => log.action === 'grants.decide')?.after).toMatchObject({ outcome: 'APPROVED', amountCents: 200050, decisionId: expect.any(String) })
    expect(JSON.stringify(logs)).not.toMatch(/Private|private_handle|private-evidence/)
  })

  it('keeps reviewer attribution on the records and out of the applicant view', async () => {
    const sample = await submitted()
    const { id } = sample
    const reviewerToDelete = prefix + '-temporary-reviewer'
    await prisma.user.create({ data: { id: reviewerToDelete, name: 'Temporary Grants reviewer', email: reviewerToDelete + '@example.test' } })
    try {
      await store.writeGrantShortlist({ ...sample, expectedShortlistedAt: null, shortlisted: true }, reviewerToDelete)
      await store.writeGrantDecision({ ...sample, outcome: 'APPROVED', note: 'Approved', internalNote: 'Staff-only decision remark' }, reviewerToDelete)
      const [milestone] = await grantMilestones(id)
      const evidence = await addEvidence(milestone!.id)
      await store.writeGrantDeliveryReview({ id, milestoneId: milestone!.id, evidenceId: evidence.id, outcome: 'VERIFIED', note: 'Verified', internalNote: 'Staff-only evidence remark' }, reviewerToDelete)
      const review = await prisma.grantDelivery.findFirstOrThrow({ where: { milestoneId: milestone!.id } })

      expect(await prisma.grantDecision.findFirstOrThrow({ where: { applicationId: id } })).toMatchObject({ reviewerId: reviewerToDelete })
      expect(review).toMatchObject({ reviewerId: reviewerToDelete, evidenceId: evidence.id })
      expect(JSON.stringify(await queries.getApplicantGrant(owner, id))).not.toContain(reviewerToDelete)
      expect(JSON.stringify(await queries.getApplicantGrant(owner, id))).not.toContain('Temporary Grants reviewer')
      const staffView = await queries.getReviewGrant(id)
      expect(Object.values(staffView!.decisionNotes)).toEqual(['Staff-only decision remark'])
      expect(staffView!.deliveryNotes).toEqual({ [review.id]: 'Staff-only evidence remark' })
      expect(JSON.stringify(await queries.getApplicantGrant(owner, id))).not.toMatch(/Staff-only/)

      await prisma.user.delete({ where: { id: reviewerToDelete } })
      expect(await prisma.grantDecision.findFirstOrThrow({ where: { applicationId: id } })).toMatchObject({ reviewerId: null, outcome: 'APPROVED' })
      expect(await prisma.grantDelivery.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({ reviewerId: null, status: 'VERIFIED' })
      // Reviewed evidence can't disappear from under the review.
      await expect(prisma.projectMilestoneEvidence.delete({ where: { id: evidence.id } })).rejects.toMatchObject({ code: 'P2003' })
    } finally {
      await prisma.auditLog.deleteMany({ where: { entityId: id } })
      await prisma.user.deleteMany({ where: { id: reviewerToDelete } })
    }
  })

  it('recuses project members from both decisions and evidence reviews', async () => {
    const sample = await submitted()
    const decision = { ...sample, outcome: 'APPROVED', note: 'Approved' } as const
    await expect(store.writeGrantDecision(decision, reader)).rejects.toThrow('cannot review')
    await store.writeGrantShortlist({ ...sample, expectedShortlistedAt: null, shortlisted: true }, reviewer)
    await store.writeGrantDecision(decision, reviewer)
    const [milestone] = await grantMilestones(sample.id)
    const evidence = await addEvidence(milestone!.id)
    const evidenceReview = { id: sample.id, milestoneId: milestone!.id, evidenceId: evidence.id, outcome: 'VERIFIED', note: 'Verified' } as const
    await expect(store.writeGrantDeliveryReview(evidenceReview, reader)).rejects.toThrow('cannot review')
    await store.writeGrantDeliveryReview(evidenceReview, reviewer)
  })

  it('keeps withdrawn edits private and only resubmits for the applicant on the same project', async () => {
    const sample = await submitted()
    const { id } = sample
    const revised = { ...draft, id, answers: { ...answers, fit: 'Private withdrawn revision' } }
    const newerVersion = `${versionId}-revision`
    await store.writeGrantWithdrawal(id, owner)
    expect(await prisma.projectActivity.findFirst({ where: { targetId: id, program: 'grants', event: 'withdrawn' } })).toMatchObject({ versionId, actorId: owner })
    await expect(store.writeGrantDecision({ ...sample, outcome: 'REJECTED', note: 'Too late' }, reviewer)).rejects.toThrow('changed since')
    await expect(store.writeGrantDraft(revised, reviewer)).rejects.toThrow('Application not found')
    await expect(store.writeGrantSubmission(revised, reviewer)).rejects.toThrow('Application not found')
    await expect(store.writeGrantSubmission({ ...revised, projectId: 'other-project' }, owner)).rejects.toThrow('cannot change projects')
    await prisma.projectVersion.create({ data: { id: newerVersion, projectId, number: 2, name: 'New project draft', shortDescription: 'Sample', fullDescription: 'New description' } })
    await prisma.project.update({ where: { id: projectId }, data: { currentVersionId: newerVersion } })
    try {
      await store.writeGrantDraft(revised, owner)
      expect(await queries.getReviewGrant(id)).toMatchObject({
        status: 'WITHDRAWN', answers: { fit: '' }, milestones: [],
        submittedProject: { id: versionId, name: 'Grant sample', number: 1 },
      })
      expect(await queries.getApplicantGrant(reviewer, id)).toBeNull()
      expect(await queries.getApplicantGrant(owner, id)).toMatchObject({ status: 'WITHDRAWN', projectVersionId: versionId, answers: { fit: revised.answers.fit } })
      const { getSubmittedGrantProject } = await import('@/app/(site)/grants/_lib/applicant-queries')
      expect(await getSubmittedGrantProject(projectId, versionId)).toMatchObject({ name: 'Grant sample', number: 1 })
      expect(await getSubmittedGrantProject(projectId, newerVersion)).toBeNull()
      await store.writeGrantSubmission(revised, owner)
      await expect(store.writeGrantDecision({ ...sample, outcome: 'APPROVED', note: 'Stale review' }, reviewer)).rejects.toThrow('changed since')
      const fresh = await queries.getReviewGrant(id)
      expect(fresh).toMatchObject({
        status: 'SUBMITTED', projectVersionId: newerVersion, answers: { fit: revised.answers.fit },
        submittedProject: { id: newerVersion, name: 'New project draft', number: 2 },
      })
      expect(await getSubmittedGrantProject(projectId, newerVersion)).toMatchObject({ name: 'New project draft', number: 2 })
      expect(await prisma.projectActivity.findMany({ where: { targetId: id, program: 'grants' } })).toEqual(expect.arrayContaining([
        expect.objectContaining({ event: 'replaced', versionId }),
        expect.objectContaining({ event: 'submitted', versionId: newerVersion }),
      ]))
      expect(await prisma.auditLog.findMany({ where: { action: 'grants.submit', entityId: id } })).toEqual(expect.arrayContaining([
        expect.objectContaining({ actorId: owner, after: expect.objectContaining({ projectVersionId: newerVersion, status: 'SUBMITTED' }) }),
      ]))
      await store.writeGrantDecision({ id, submittedAt: fresh!.submittedAt!.toISOString(), outcome: 'REJECTED', note: 'Not a fit' }, reviewer)
      await expect(store.writeGrantSubmission(revised, owner)).rejects.toThrow('cannot be edited')
    } finally {
      await prisma.project.update({ where: { id: projectId }, data: { currentVersionId: versionId } })
    }
  })

  it('counts only applications and milestone evidence waiting on staff', async () => {
    const initial = await queries.getGrantReviewCounts()
    await store.writeGrantDraft({ ...draft, projectId: await extraProject(), milestones: [] }, owner)
    await submitted(await extraProject())
    const approved = await submitted()
    await store.writeGrantShortlist({ ...approved, expectedShortlistedAt: null, shortlisted: true }, reviewer)
    await store.writeGrantDecision({ ...approved, outcome: 'APPROVED', note: 'Approved' }, reviewer)
    const [milestone] = await grantMilestones(approved.id)
    await addEvidence(milestone!.id)

    expect(await queries.getGrantReviewCounts()).toEqual({
      applications: initial.applications + 1,
      evidence: initial.evidence + 1,
    })
  })

  it('allows one open application per project, checked on submission', async () => {
    const first = await submitted()
    expect(await queries.getGrantProjects(owner)).not.toContainEqual(expect.objectContaining({ id: projectId }))
    // A private draft never blocks the project, but submitting a second open application does.
    const second = await store.writeGrantDraft(draft, owner)
    await expect(store.writeGrantSubmission({ ...draft, id: second.id }, owner)).rejects.toThrow('already has a Mini Grant application')
    await store.writeGrantWithdrawal(first.id, owner)
    expect(await queries.getGrantProjects(owner)).toContainEqual(expect.objectContaining({ id: projectId }))
    await store.writeGrantSubmission({ ...draft, id: second.id }, owner)
    // The withdrawn one can't come back while the other is open.
    await expect(store.writeGrantSubmission({ ...draft, id: first.id }, owner)).rejects.toThrow('already has a Mini Grant application')
    expect(await queries.getReviewGrant(second.id)).toMatchObject({
      earlier: [expect.objectContaining({ id: first.id, status: 'WITHDRAWN' })],
      team: [{ id: owner, name: owner, role: 'owner' }, { id: reader, name: reader, role: 'reader' }],
    })
  })

  it('sends a newer project version to an application in review', async () => {
    const sample = await submitted()
    const { id } = sample
    const mark = { ...sample, expectedShortlistedAt: null, shortlisted: true }
    await store.writeGrantShortlist(mark, reviewer)
    await expect(store.writeGrantVersionUpdate(id, owner)).rejects.toThrow('has not changed')
    const newer = `${versionId}-update`
    const { _max } = await prisma.projectVersion.aggregate({ where: { projectId }, _max: { number: true } })
    await prisma.projectVersion.create({ data: { id: newer, projectId, number: (_max.number ?? 1) + 1, name: 'Updated project', shortDescription: 'Sample', fullDescription: 'Updated' } })
    await prisma.project.update({ where: { id: projectId }, data: { currentVersionId: newer } })
    try {
      await expect(store.writeGrantVersionUpdate(id, reader)).rejects.toThrow('Application not found')
      await store.writeGrantVersionUpdate(id, owner)
      expect(await prisma.grantApplication.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'SUBMITTED', projectVersionId: newer, shortlistedAt: expect.any(Date) })
      expect(await prisma.projectVersion.findUniqueOrThrow({ where: { id: newer } })).toMatchObject({ note: 'Submitted for a Mini Grant', sealedAt: expect.any(Date) })
      expect(await prisma.projectActivity.findMany({ where: { targetId: id, program: 'grants' } })).toEqual(expect.arrayContaining([
        expect.objectContaining({ event: 'replaced', versionId }),
        expect.objectContaining({ event: 'submitted', versionId: newer }),
      ]))
      // A review form still showing the older submission is refused.
      await expect(store.writeGrantDecision({ ...sample, outcome: 'APPROVED', note: 'Stale' }, reviewer)).rejects.toThrow('changed since')
      await expect(store.writeGrantShortlist(mark, reviewer)).rejects.toThrow('changed since')
      expect(await queries.getReviewGrant(id)).toMatchObject({ submittedProject: { id: newer, name: 'Updated project' } })
      expect(await queries.getApplicantGrant(owner, id)).toMatchObject({ submittedVersionNumber: (_max.number ?? 1) + 1, currentVersion: { id: newer } })
    } finally {
      await prisma.project.update({ where: { id: projectId }, data: { currentVersionId: versionId } })
    }
  })
})

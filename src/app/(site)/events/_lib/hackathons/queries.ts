import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import type { CurrentUser } from '@/lib/session'
import { userSearchWhere } from '@/lib/user-search'
import { awardPublicationDate } from './award-publication'
import { publicAward } from './award-publication-store'
import { assignAll, entryTracks } from './judging'
import { TEAM_ROLES } from '@/app/(app)/projects/_lib/rules'
import { canManageHackathon, needsOrganizerTerms } from './rules'
import { submissionFilterWhere, type SubmissionFilters } from './sponsor-prizes'

/** Full hackathon for the organiser console, or null if the user may not manage it. */
export const getManagedHackathon = cache(async (id: string, user: CurrentUser) => {
  const h = await prisma.hackathon.findUnique({
    where: { id },
    include: {
      event: true,
      organizers: { orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } } } },
      judges: { orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } } } },
      tracks: { orderBy: { order: 'asc' } },
      prizes: { orderBy: [{ trackId: 'asc' }, { placement: 'asc' }], include: { awards: { orderBy: { placement: 'asc' } } } },
      stages: { orderBy: { order: 'asc' }, include: { criteria: { orderBy: { order: 'asc' } }, fields: { orderBy: { order: 'asc' } }, _count: { select: { entries: true } } } },
      fields: { where: { stageId: null }, orderBy: { order: 'asc' } },
      _count: { select: { participants: { where: { status: 'active' } }, submissions: { where: { status: 'active' } } } },
    },
  })
  if (!h || !canManageHackathon(user, h.organizers)) return null
  // Organiser data (registrations, emails, CSV) only after the data terms.
  if (needsOrganizerTerms(user, h.organizers)) redirect(`/manage/terms/${h.id}`)
  return h
})

/** Submitted reviews per stage (a hackathon has a handful of stages - one count each). */
export async function stageReviewCounts(stageIds: string[]) {
  const counts = await Promise.all(stageIds.map((stageId) => prisma.review.count({ where: { submittedAt: { not: null }, assignment: { entry: { stageId } } } })))
  return new Map(stageIds.map((sid, i) => [sid, counts[i]!]))
}

export type ManagedHackathon = NonNullable<Awaited<ReturnType<typeof getManagedHackathon>>>

export const REGISTRATION_SORTS = ['name', 'email', 'createdAt'] as const

/** One page of a hackathon's registrations in one status (organiser view), plus counts per status: `counts` follow the search, `totals` don't. */
export async function listRegistrations(hackathonId: string, opts: { status: string; q?: string; sort: { key: (typeof REGISTRATION_SORTS)[number]; dir: 'asc' | 'desc' }; page: number; pageSize: number }) {
  const { status, q, sort, page, pageSize } = opts
  const orderBy: Prisma.ParticipantOrderByWithRelationInput = sort.key === 'createdAt' ? { createdAt: sort.dir } : { user: { [sort.key]: sort.dir } }
  const byStatus = (where: Prisma.ParticipantWhereInput) =>
    prisma.participant.groupBy({ by: ['status'], where, _count: true }).then((g) => Object.fromEntries(g.map((c) => [c.status, c._count])) as Record<string, number>)
  const [rows, counts, totals] = await Promise.all([
    prisma.participant.findMany({
      where: { hackathonId, status, user: userSearchWhere(q) },
      orderBy: [orderBy, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
      include: { user: { select: { name: true, email: true } } },
    }),
    // Counts follow the search, so the tabs and the pager total match the rows; totals decide which tabs exist.
    byStatus({ hackathonId, user: userSearchWhere(q) }),
    q ? byStatus({ hackathonId }) : null,
  ])
  return {
    rows: rows.slice(0, pageSize),
    hasMore: rows.length > pageSize,
    counts,
    totals: totals ?? counts,
  }
}

/** Hackathons this user organises (or all, for hackathons.manage holders). */
export async function listManagedHackathons(user: CurrentUser, all: boolean) {
  return prisma.hackathon.findMany({
    where: all ? {} : { organizers: { some: { userId: user.id } } },
    include: { event: { select: { name: true, startAt: true, timezone: true, coverUrl: true } } },
    orderBy: { event: { startAt: 'desc' } },
  })
}

/** For the header menu: does this user judge or organise anything? */
export const getHackathonRoles = cache(async (userId: string) => {
  const [judge, organizer] = await Promise.all([
    prisma.hackathonJudge.count({ where: { userId } }),
    prisma.hackathonOrganizer.count({ where: { userId } }),
  ])
  return { judge: judge > 0, organizer: organizer > 0 }
})

/** Event-page links for the viewer: is there a hackathon, and do they organise or judge it? */
export async function getEventHackathonRoles(eventId: string, userId: string) {
  return prisma.hackathon.findUnique({
    where: { eventId },
    select: { id: true, organizers: { where: { userId }, select: { userId: true } }, judges: { where: { userId }, select: { id: true } } },
  })
}

/** Public hackathon for an event page (published only), plus the viewer's participation. */
export const getPublicHackathon = cache(async (eventId: string, userId: string | null) => {
  // Participant looked up by event in parallel (Hackathon.eventId is unique), not after the hackathon.
  const [h, participant] = await Promise.all([prisma.hackathon.findUnique({
    where: { eventId },
    omit: { inviteToken: true },
    include: {
      tracks: { orderBy: { order: 'asc' } },
      prizes: { orderBy: [{ placement: 'asc' }, { order: 'asc' }], include: { awards: { where: publicAward, orderBy: { placement: 'asc' }, include: { submission: { include: { entries: { orderBy: { stage: { order: 'desc' } }, take: 1, include: { projectVersion: { select: { name: true, shortDescription: true } } } } } } } } } },
      stages: { orderBy: { order: 'asc' }, include: { criteria: { orderBy: { order: 'asc' }, select: { id: true, name: true, weight: true, description: true } } } },
      fields: { where: { stageId: null }, orderBy: { order: 'asc' } },
      _count: { select: { participants: { where: { status: 'active' } }, submissions: { where: { status: 'active' } } } },
    },
  }), userId ? prisma.participant.findFirst({ where: { userId, hackathon: { eventId } }, select: { status: true } }) : null])
  if (!h || h.status !== 'published') return null
  // registration: null | active | pending | rejected | withdrawn
  const prizes = h.prizes.map((prize) => ({ ...prize, publishedAt: awardPublicationDate(prize, h.resultsPublishedAt, prize.awards.length > 0) }))
  return { ...h, prizes, hasPublishedResults: prizes.some((p) => p.publishedAt), joined: participant?.status === 'active', registration: participant?.status ?? null }
})

export type PublicHackathon = NonNullable<Awaited<ReturnType<typeof getPublicHackathon>>>

/** user id -> participant status in this hackathon, for the given users (no row = never registered). */
export async function getRegistrations(hackathonId: string, userIds: string[]) {
  const participants = await prisma.participant.findMany({ where: { hackathonId, userId: { in: userIds } }, select: { userId: true, status: true } })
  return new Map(participants.map((p) => [p.userId, p.status]))
}

/** A project's hackathon team (readers excluded) with names, and each member's registration - for teamIssues. */
export async function getTeamRegistrations(hackathonId: string, projectId: string) {
  const team = (await prisma.projectMember.findMany({ where: { projectId, role: { in: TEAM_ROLES } }, select: { userId: true, user: { select: { name: true } } } })).map((m) => ({ userId: m.userId, name: m.user.name }))
  return { team, registrations: await getRegistrations(hackathonId, team.map((m) => m.userId)) }
}

/** An owner sees only the addresses they invited, never an account or registration looked up by email. */
export async function listPendingTeamInvites(projectId: string, ownerId: string) {
  return prisma.projectInvite.findMany({
    where: {
      projectId,
      project: { members: { some: { userId: ownerId, role: 'owner' } } },
      role: { in: TEAM_ROLES },
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, email: true },
  })
}

/** The viewer's team submissions in this hackathon (via project membership, readers excluded), with entries and pinned versions. */
export async function getMySubmissions(hackathonId: string, userId: string, includeWithdrawn = false) {
  return prisma.submission.findMany({
    where: { hackathonId, ...(includeWithdrawn ? {} : { status: { not: 'withdrawn' } }), project: { members: { some: { userId, role: { in: TEAM_ROLES } } } } },
    orderBy: { createdAt: 'asc' },
    include: {
      project: { include: { currentVersion: { select: { id: true, number: true, name: true } } } },
      entries: { include: { projectVersion: { select: { number: true } } } },
    },
  })
}

/**
 * "All judges" stages need no draw: once submissions close, every eligible judge
 * reviews every active submission. Reviews hang on a JudgeAssignment row, so the
 * rows are created on read (idempotent) by every judging read below - judges and
 * organisers see them live, no button, no job. Existing rows (declared conflicts
 * included) are skipped by the unique key.
 */
async function ensureAllJudgesAssigned(where: Prisma.HackathonStageWhereInput) {
  const stages = await prisma.hackathonStage.findMany({
    where: { ...where, reviewMode: 'all', judgingClosedAt: null, closesAt: { lte: new Date() } },
    select: {
      sameTrackOnly: true,
      hackathon: { select: { judges: { select: { id: true, userId: true, trackIds: true } } } },
      entries: { where: { submission: { status: 'active' } }, select: { id: true, teamSnapshot: true, submission: { select: { trackIds: true, project: { select: { members: { select: { userId: true } } } } } } } },
    },
  })
  const data = stages.flatMap((s) => {
    const entries = s.entries.map((e) => ({ id: e.id, trackIds: entryTracks(e.submission.trackIds, s.sameTrackOnly), teamUserIds: [...(e.teamSnapshot as { userId: string }[]).map((m) => m.userId), ...e.submission.project.members.map((m) => m.userId)] }))
    return assignAll(entries, s.hackathon.judges).map(([judgeId, entryId]) => ({ judgeId, entryId }))
  })
  if (data.length) await prisma.judgeAssignment.createMany({ data, skipDuplicates: true })
}

/** Organiser judging data for one stage: entries, assignment progress and (after close) the ranking inputs. */
export async function getStageJudging(stageId: string) {
  return (await getStagesJudging([stageId])).get(stageId) ?? []
}

/** `getStageJudging` for several stages in two queries, entries grouped by stage id (a stage without entries has no key). */
export async function getStagesJudging(stageIds: string[]) {
  await ensureAllJudgesAssigned({ id: { in: stageIds } })
  const entries = await prisma.stageEntry.findMany({
    where: { stageId: { in: stageIds } },
    orderBy: { submittedAt: 'asc' },
    include: {
      projectVersion: { select: { name: true, shortDescription: true, number: true } },
      submission: { select: { id: true, status: true, trackIds: true, sponsorPrizeIds: true, project: { select: { members: { select: { userId: true } } } } } },
      assignments: { include: { judge: { select: { email: true, user: { select: { name: true } } } }, review: { select: { total: true, scores: true, submittedAt: true, conflictDeclared: true } } } },
    },
  })
  return Map.groupBy(entries, (e) => e.stageId)
}

/** Active submissions with their latest entry - track prizes may go to teams that didn't reach the last stage. */
export async function listAwardableSubmissions(hackathonId: string) {
  return prisma.submission.findMany({
    where: { hackathonId, status: 'active' },
    select: { id: true, trackIds: true, sponsorPrizeIds: true, entries: { orderBy: { stage: { order: 'desc' } }, take: 1, select: { stage: { select: { name: true } }, projectVersion: { select: { name: true } } } } },
  })
}

/** `q` matches the project name or a team member's name/email. */
export async function listSubmissions(hackathonId: string, q?: string, filters: SubmissionFilters = {}) {
  return prisma.submission.findMany({
    where: { hackathonId, ...submissionFilterWhere(filters), ...(q && { project: { OR: [{ currentVersion: { name: { contains: q, mode: 'insensitive' } } }, { members: { some: { user: userSearchWhere(q) } } }] } }) },
    orderBy: { createdAt: 'asc' },
    include: {
      project: { include: { currentVersion: { select: { name: true, shortDescription: true } }, members: { include: { user: { select: { name: true, email: true } } } } } },
      entries: { orderBy: { submittedAt: 'asc' }, select: { stageId: true, advancedAt: true, projectVersion: { select: { number: true, maturity: true } } } },
    },
  })
}

/** Hackathons the user judges, with their assignment progress. */
export async function listJudgeHackathons(userId: string) {
  await ensureAllJudgesAssigned({ hackathon: { judges: { some: { userId } } } })
  return prisma.hackathonJudge.findMany({
    where: { userId },
    include: {
      hackathon: { include: { event: { select: { name: true, coverUrl: true, startAt: true, timezone: true } } } },
      assignments: { where: { entry: { submission: { status: 'active' } } }, select: { review: { select: { submittedAt: true } }, entry: { select: { stage: { select: { judgingClosedAt: true } } } } } },
    },
    orderBy: { hackathon: { event: { startAt: 'desc' } } },
  })
}

/** A judge's queue in one hackathon. */
export async function getJudgeQueue(hackathonId: string, userId: string) {
  const judge = await prisma.hackathonJudge.findFirst({ where: { hackathonId, userId }, include: { hackathon: { include: { event: { select: { name: true } } } } } })
  if (!judge) return null
  await ensureAllJudgesAssigned({ hackathonId })
  const assignments = await prisma.judgeAssignment.findMany({
    where: { judgeId: judge.id, entry: { submission: { status: 'active' } } },
    include: { review: true, entry: { include: { stage: true, projectVersion: { select: { name: true, shortDescription: true, number: true } } } } },
    orderBy: { createdAt: 'asc' },
  })
  return { judge, assignments }
}

/** Raw rows for the Stats tab (aggregated in `stats.ts`): user ids, statuses, dates and team snapshots (ids + names). Server-side only - the page renders counts. */
// ponytail: loads every registration and submission of one hackathon and counts in JS - fine for hundreds to a few thousand; move the counts to groupBy past ~10k registrations.
export async function getHackathonStats(hackathonId: string) {
  const [participants, submissions] = await Promise.all([
    prisma.participant.findMany({ where: { hackathonId }, select: { userId: true, status: true, createdAt: true } }),
    prisma.submission.findMany({ where: { hackathonId }, select: { status: true, createdAt: true, trackIds: true, entries: { select: { stageId: true, advancedAt: true, teamSnapshot: true } } } }),
  ])
  return { participants, submissions }
}

function sharedDraftWhere(hackathonId: string): Prisma.HackathonProjectWhereInput {
  return { hackathonId, project: { archivedAt: null, currentVersionId: { not: null }, submissions: { none: { hackathonId, entries: { some: {} } } } } }
}

/** These reads are organiser-only: the caller must first check access with getManagedHackathon. */
export async function listManagedDrafts(hackathonId: string, skip: number, take: number) {
  const where = sharedDraftWhere(hackathonId)
  const [drafts, total] = await prisma.$transaction([
    prisma.hackathonProject.findMany({
      where, skip, take, orderBy: [{ createdAt: 'desc' }, { projectId: 'asc' }],
      select: { projectId: true, createdAt: true, project: { select: { currentVersion: { select: { name: true } } } } },
    }),
    prisma.hackathonProject.count({ where }),
  ])
  return { drafts, total }
}

export async function getManagedDraft(hackathonId: string, projectId: string) {
  return prisma.hackathonProject.findFirst({
    where: { ...sharedDraftWhere(hackathonId), projectId },
    select: { project: { select: {
      currentVersion: true,
      members: { where: { role: { in: TEAM_ROLES } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { user: { select: { name: true } } } },
    } } },
  })
}

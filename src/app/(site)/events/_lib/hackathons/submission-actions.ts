'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { action, ActionError, ForbiddenError } from '@/lib/action'
import { recordAudit } from '@/lib/audit'
import { prisma } from '@/lib/db'
import { hackathonTargetName, recordProjectActivity } from '@/lib/project-activity'
import { buildAnswersSchema, stageState } from './rules'
import { matchesSubmissionConfirmation } from './submission-confirmation'
import { sponsorPrizeSelectionSchema } from './sponsor-prizes'
import { canChooseTracks, canSubmitToStage, checkTrackSelection, MAX_SUBMISSION_TRACKS } from './submissions'
import { canEditProject, missingForSubmission, planSeal, submissionNote, TEAM_ROLES } from '@/app/(app)/projects/_lib/rules'

/** Submit (or update) a project to a stage: pins the project's CURRENT version and the team. */
export const submitToStage = action(
  {
    schema: z.object({
      hackathonId: z.string().min(1),
      stageId: z.string().min(1),
      projectId: z.string().min(1),
      confirmation: z.object({ versionId: z.string().min(1), updatedAt: z.iso.datetime(), teamUserIds: z.array(z.string().min(1)) }),
      trackIds: z.array(z.string().min(1)).max(MAX_SUBMISSION_TRACKS, `Pick at most ${MAX_SUBMISSION_TRACKS} tracks`).transform((t) => [...new Set(t)]),
      sponsorPrizeIds: sponsorPrizeSelectionSchema.optional(),
      answers: z.record(z.string(), z.unknown()),
      preexistingIdea: z.boolean(),
      builtDuringEvent: z.string().trim().max(5000).optional().transform((v) => v || null),
    }).refine((v) => !v.preexistingIdea || v.builtDuringEvent, { message: 'Explain what you built during the hackathon', path: ['builtDuringEvent'] }),
    permission: 'user',
  },
  async ({ hackathonId, stageId, projectId, confirmation, trackIds, sponsorPrizeIds, answers, preexistingIdea, builtDuringEvent }, user) => {
    const h = await prisma.hackathon.findUnique({
      where: { id: hackathonId },
      include: { event: { select: { slug: true, name: true } }, tracks: { select: { id: true } }, stages: { orderBy: { order: 'asc' }, include: { fields: true } } },
    })
    if (!h || h.status !== 'published') throw new ActionError('Hackathon not found')
    const idx = h.stages.findIndex((s) => s.id === stageId)
    const stage = h.stages[idx]
    if (!stage) throw new ActionError('Stage not found')

    const parsed = buildAnswersSchema(stage.fields).safeParse(answers)
    if (!parsed.success) throw new ActionError(parsed.error.issues[0]?.message ?? 'Check your answers')

    const { entry, reactivated, savedTrackIds } = await prisma.$transaction(async (tx) => {
      // Unless multiple submissions are allowed, serialise per hackathon so the one-team rule holds.
      // Also shared with sponsor prize deletion and award assignment when updating opt-ins.
      if (!h.allowMultipleSubmissions || sponsorPrizeIds !== undefined) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${hackathonId}))`
      // Block membership inserts, removals and role changes while checking the confirmed snapshot.
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM project_members WHERE "projectId" = ${projectId} FOR UPDATE`
      const project = await tx.project.findUnique({
        where: { id: projectId },
        include: { members: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { user: { select: { name: true } } } } },
      })
      if (!project || project.archivedAt || !project.currentVersionId) throw new ActionError('Project not found')
      const teamSnapshot = project.members.filter((m) => canEditProject(m.role)).map((m) => ({ userId: m.userId, name: m.user.name }))
      const team = teamSnapshot.map((m) => m.userId)
      if (!team.includes(user.id)) throw new ForbiddenError('Only the project owner and writers can submit')
      await tx.$queryRaw`SELECT id FROM project_versions WHERE id = ${project.currentVersionId} FOR UPDATE`
      const current = await tx.projectVersion.findUniqueOrThrow({ where: { id: project.currentVersionId } })
      if (!matchesSubmissionConfirmation(current, team, confirmation)) throw new ActionError('The project or team changed. Reload and confirm the current version before submitting.')
      const missing = missingForSubmission(current)
      if (missing.length) throw new ActionError(`Complete your project first - missing: ${missing.join(', ')}`)
      await tx.$queryRaw`SELECT id FROM hackathon_submissions WHERE "hackathonId" = ${hackathonId} AND "projectId" = ${projectId} FOR UPDATE`
      const [submission, participants, clash] = await Promise.all([
        tx.submission.findUnique({ where: { hackathonId_projectId: { hackathonId, projectId } }, include: { entries: { select: { stageId: true, advancedAt: true } } } }),
        tx.participant.findMany({ where: { hackathonId, status: { in: ['active', 'rejected'] }, userId: { in: team } }, select: { userId: true, status: true } }),
        h.allowMultipleSubmissions ? null : tx.submission.findFirst({ where: { hackathonId, status: 'active', projectId: { not: projectId }, project: { members: { some: { userId: { in: team }, role: { in: TEAM_ROLES } } } } }, select: { id: true } }),
      ])
      const prev = h.stages[idx - 1]
      const check = canSubmitToStage({
        stage,
        isFirstStage: idx === 0,
        advancedFromPrevious: !!prev && !!submission?.entries.find((e) => e.stageId === prev.id)?.advancedAt,
        submissionStatus: submission?.status ?? null,
        team,
        activeParticipants: new Set(participants.filter((p) => p.status === 'active').map((p) => p.userId)),
        rejectedParticipants: new Set(participants.filter((p) => p.status === 'rejected').map((p) => p.userId)),
        teamSizeMin: h.teamSizeMin,
        teamSizeMax: h.teamSizeMax,
        submitterId: user.id,
        now: new Date(),
      })
      if (!check.ok) throw new ActionError(check.reason)
      if (clash) throw new ActionError('Someone on this team is already part of another submission in this hackathon')
      const chooseTracks = canChooseTracks(idx === 0, submission?.trackIds)
      const trackCheck = checkTrackSelection(trackIds, h.tracks.map((t) => t.id), chooseTracks && h.requireTrackSelection && !submission) // required only on the first submission: a team that entered without a track may keep updating
      if (!trackCheck.ok) throw new ActionError(trackCheck.reason)
      if (sponsorPrizeIds !== undefined) {
        const valid = await tx.hackathonPrize.count({ where: { hackathonId, kind: 'sponsor', id: { in: sponsorPrizeIds } } })
        if (valid !== sponsorPrizeIds.length) throw new ActionError('Unknown sponsor prize')
        const award = await tx.award.findFirst({ where: { submission: { hackathonId, projectId }, prize: { kind: 'sponsor', id: { notIn: sponsorPrizeIds } } }, select: { id: true } })
        if (award) throw new ActionError('You cannot opt out of a sponsor prize after it has been awarded to your team')
      }
      if (planSeal(current) === 'seal-draft') {
        const stageLabel = h.stages.length > 1 ? ` - ${stage.name}` : ''
        await tx.projectVersion.update({ where: { id: current.id }, data: { sealedAt: new Date(), note: submissionNote(`${h.event.name}${stageLabel}`) } })
      }
      const sub = await tx.submission.upsert({
        where: { hackathonId_projectId: { hackathonId, projectId } },
        create: { hackathonId, projectId, trackIds, sponsorPrizeIds, createdById: user.id },
        update: { ...(chooseTracks ? { trackIds } : {}), sponsorPrizeIds },
      })
      // Submitting a withdrawn submission again makes it active again. Only from 'withdrawn': a disqualification stays.
      const reactivated = (await tx.submission.updateMany({ where: { id: sub.id, status: 'withdrawn' }, data: { status: 'active' } })).count > 0
      const before = await tx.stageEntry.findUnique({ where: { submissionId_stageId: { submissionId: sub.id, stageId } }, select: { projectVersionId: true } })
      const saved = await tx.stageEntry.upsert({
        where: { submissionId_stageId: { submissionId: sub.id, stageId } },
        create: { submissionId: sub.id, stageId, projectVersionId: current.id, answers: parsed.data as object, teamSnapshot, preexistingIdea, builtDuringEvent },
        update: { projectVersionId: current.id, answers: parsed.data as object, teamSnapshot, preexistingIdea, builtDuringEvent, submittedAt: new Date() },
      })
      // A new version for this stage is an activity (and replaces the one before), and so is coming back after a
      // withdrawal; updating answers on the same version isn't.
      if (reactivated || before?.projectVersionId !== current.id) {
        const base = { projectId, program: 'hackathon' as const, targetId: hackathonId, targetName: hackathonTargetName(h.event.name, stage.name, h.stages.length), actorId: user.id }
        await recordProjectActivity(tx, [
          { ...base, versionId: current.id, event: 'submitted' },
          ...(before && before.projectVersionId !== current.id ? [{ ...base, versionId: before.projectVersionId, event: 'replaced' as const }] : []),
        ])
      }
      return { entry: saved, reactivated, savedTrackIds: sub.trackIds }
    })
    await recordAudit({ actorId: user.id, action: 'hackathon.entry.submit', entityType: 'StageEntry', entityId: entry.id, after: { stageId, projectVersionId: entry.projectVersionId, trackIds: savedTrackIds, sponsorPrizeIds, ...(reactivated && { reactivated: true }) } })
    revalidatePath(`/events/${h.event.slug}`, 'layout')
    return { slug: h.event.slug }
  },
)

export const withdrawSubmission = action({ schema: z.object({ submissionId: z.string().min(1) }), permission: 'user' }, async ({ submissionId }, user) => {
  const s = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: {
      project: { include: { members: { select: { userId: true, role: true } } } },
      hackathon: { include: { event: { select: { slug: true, name: true } }, stages: { orderBy: { order: 'asc' } } } },
      entries: { orderBy: { stage: { order: 'desc' } }, take: 1, select: { projectVersionId: true, stage: { select: { name: true } } } },
    },
  })
  if (!s || !s.project.members.some((m) => m.userId === user.id)) throw new ActionError('Submission not found')
  if (!s.project.members.some((m) => m.userId === user.id && canEditProject(m.role))) throw new ForbiddenError('Only writers and the owner can withdraw')
  if (s.status !== 'active') throw new ActionError('This submission is not active')
  const last = s.hackathon.stages.at(-1)
  if (last && stageState(last, new Date()) === 'closed') throw new ActionError('The hackathon is over - submissions can no longer be withdrawn')
  const latest = s.entries[0]
  await prisma.$transaction(async (tx) => {
    const r = await tx.submission.updateMany({ where: { id: s.id, status: 'active' }, data: { status: 'withdrawn' } })
    if (!r.count) throw new ActionError('This submission is not active')
    if (latest) {
      await recordProjectActivity(tx, [{
        projectId: s.projectId, versionId: latest.projectVersionId, program: 'hackathon', targetId: s.hackathonId,
        targetName: hackathonTargetName(s.hackathon.event.name, latest.stage.name, s.hackathon.stages.length), event: 'withdrawn', actorId: user.id,
      }])
    }
  })
  await recordAudit({ actorId: user.id, action: 'hackathon.submission.withdraw', entityType: 'Submission', entityId: s.id })
  revalidatePath(`/events/${s.hackathon.event.slug}`, 'layout')
  return null
})

/** Sharing is explicit. No stage entry is created and no project version is sealed. */
export const saveHackathonDraft = action({
  schema: z.object({ hackathonId: z.string().min(1), projectId: z.string().min(1) }),
  permission: 'user',
}, async ({ hackathonId, projectId }, user) => {
  const shared = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM project_members WHERE "projectId" = ${projectId} AND "userId" = ${user.id} FOR UPDATE`
    const member = await tx.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: user.id } },
      include: { project: { select: { archivedAt: true, currentVersionId: true } } },
    })
    if (!member || !canEditProject(member.role) || member.project.archivedAt) throw new ForbiddenError('Only the project owner and writers can share a hackathon draft')
    if (!member.project.currentVersionId) throw new ActionError('Save your project before sharing it')
    const participant = await tx.participant.findUnique({
      where: { hackathonId_userId: { hackathonId, userId: user.id } },
      include: { hackathon: { select: { status: true, event: { select: { name: true, slug: true } } } } },
    })
    if (participant?.status !== 'active' || participant.hackathon.status !== 'published') throw new ActionError('Register for this hackathon first')
    const submitted = await tx.stageEntry.findFirst({ where: { submission: { hackathonId, projectId } }, select: { id: true } })
    if (submitted) throw new ActionError('This project has already been submitted to the hackathon')
    const { count } = await tx.hackathonProject.createMany({ data: { hackathonId, projectId }, skipDuplicates: true })
    if (!count) return null
    await recordProjectActivity(tx, [{
      projectId, versionId: member.project.currentVersionId, program: 'hackathon', targetId: hackathonId,
      targetName: participant.hackathon.event.name, event: 'draft_shared', actorId: user.id,
    }])
    return participant.hackathon.event.slug
  })
  if (shared) {
    await recordAudit({ actorId: user.id, action: 'hackathon.draft.share', entityType: 'Project', entityId: projectId, after: { hackathonId } })
    revalidatePath(`/events/${shared}`, 'layout')
    revalidatePath('/projects', 'layout')
    revalidatePath(`/manage/hackathons/${hackathonId}`, 'layout')
  }
  return null
})

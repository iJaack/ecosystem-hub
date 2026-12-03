'use server'

import { revalidatePath } from 'next/cache'
import { action, ActionError, ForbiddenError } from '@/lib/action'
import { recordAudit } from '@/lib/audit'
import { prisma } from '@/lib/db'
import { hackathonTargetName, recordProjectActivity } from '@/lib/project-activity'
import { assertManage } from './manage'
import { planTeamCorrection, submissionTeamWhere, teamCorrectionSchema, unavailableBuilder, type SubmittedMember } from './submission-team'

export const correctSubmissionTeam = action({ schema: teamCorrectionSchema, permission: 'user' }, async ({ hackathonId, entryId, addEmail, removeUserId, reason }, user) => {
  const h = await assertManage(hackathonId, user)
  const result = await prisma.$transaction(async (tx) => {
    if (!h.allowMultipleSubmissions) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${hackathonId}))`
    // Use the same submission lock as submit/withdraw, so the active check and snapshot update agree.
    await tx.$queryRaw`SELECT s.id FROM hackathon_submissions s JOIN hackathon_stage_entries e ON e."submissionId" = s.id WHERE s."hackathonId" = ${hackathonId} AND e.id = ${entryId} FOR UPDATE OF s`
    const entry = await tx.stageEntry.findFirst({
      where: { id: entryId, submission: { hackathonId } },
      include: {
        stage: { select: { name: true } },
        submission: { select: { id: true, projectId: true, status: true } },
        assignments: { select: { judge: { select: { userId: true, email: true } } } },
      },
    })
    if (!entry) throw new ForbiddenError('Unknown submission entry')
    if (entry.submission.status !== 'active') throw new ActionError('Only active submissions can have their team corrected')
    const registration = addEmail ? await tx.participant.findFirst({
      where: { hackathonId, status: 'active', user: { email: addEmail, emailVerified: true } },
      select: { user: { select: { id: true, name: true } } },
    }) : null
    const added = registration?.user
    if (addEmail && !added) throw new ActionError(unavailableBuilder)
    if (added && entry.assignments.some((a) => a.judge.userId === added.id || a.judge.email.toLowerCase() === addEmail)) throw new ActionError(unavailableBuilder)
    if (added && !h.allowMultipleSubmissions && await tx.submission.findFirst({
      where: { hackathonId, status: 'active', id: { not: entry.submission.id }, ...submissionTeamWhere([added.id]) },
      select: { id: true },
    })) throw new ActionError(unavailableBuilder)
    const before = entry.teamSnapshot as SubmittedMember[]
    const plan = planTeamCorrection(before, { add: added ? { userId: added.id, name: added.name } : null, removeUserId }, h)
    if (!plan.ok) throw new ActionError(plan.reason)
    const stageCount = await tx.hackathonStage.count({ where: { hackathonId } })
    await tx.stageEntry.update({ where: { id: entry.id }, data: { teamSnapshot: plan.team } })
    await recordProjectActivity(tx, [{
      projectId: entry.submission.projectId, versionId: entry.projectVersionId, program: 'hackathon', targetId: hackathonId,
      targetName: hackathonTargetName(h.event.name, entry.stage.name, stageCount), event: 'team_corrected', actorId: user.id, reason, reasonInternal: true,
    }])
    return { before: before.map((m) => m.userId), after: plan.team.map((m) => m.userId) }
  })
  await recordAudit({ actorId: user.id, action: 'hackathon.submission.team.correct', entityType: 'StageEntry', entityId: entryId, before: { teamUserIds: result.before }, after: { teamUserIds: result.after } })
  revalidatePath(`/manage/hackathons/${hackathonId}`, 'layout')
  revalidatePath(`/events/${h.event.slug}`, 'layout')
  revalidatePath('/projects', 'layout')
  revalidatePath('/judge', 'layout')
  return null
})

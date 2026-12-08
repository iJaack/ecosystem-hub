import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { TEAM_ROLES } from '@/app/(app)/projects/_lib/rules'

export type SubmittedMember = { userId: string; name: string }
export const unavailableBuilder = 'Could not add that builder. Check the email and their eligibility for this hackathon.'

export const teamCorrectionSchema = z.object({
  hackathonId: z.string().min(1),
  entryId: z.string().min(1),
  addEmail: z.string().trim().toLowerCase().max(320).pipe(z.union([z.literal(''), z.email()])),
  removeUserId: z.string().trim().max(100),
  reason: z.string().trim().min(1, 'Enter a correction reason').max(500),
}).refine((value) => !!value.addEmail || !!value.removeUserId, { message: 'Choose a member to add or remove' })

/** Live members and submitted snapshots (including added builders) occupy a slot. */
export function submissionTeamWhere(userIds: string[]): Prisma.SubmissionWhereInput {
  return { OR: [
    { project: { members: { some: { userId: { in: userIds }, role: { in: TEAM_ROLES } } } } },
    { entries: { some: { OR: userIds.map((userId) => ({ teamSnapshot: { array_contains: [{ userId }] } })) } } },
  ] }
}

export function planTeamCorrection(current: SubmittedMember[], change: { add: SubmittedMember | null; removeUserId: string }, limits: { teamSizeMin: number; teamSizeMax: number | null }): { ok: true; team: SubmittedMember[] } | { ok: false; reason: string } {
  if (change.removeUserId && !current.some((m) => m.userId === change.removeUserId)) return { ok: false, reason: 'That member is no longer on the submitted team' }
  if (change.add && current.some((m) => m.userId === change.add?.userId)) return { ok: false, reason: unavailableBuilder }
  const team = current.filter((m) => m.userId !== change.removeUserId)
  if (change.add) team.push(change.add)
  if (team.length < limits.teamSizeMin) return { ok: false, reason: `The submitted team needs at least ${limits.teamSizeMin} members` }
  if (limits.teamSizeMax != null && team.length > limits.teamSizeMax) return { ok: false, reason: `The submitted team can have at most ${limits.teamSizeMax} members` }
  return { ok: true, team }
}

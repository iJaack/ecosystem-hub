'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { action } from '@/lib/action'
import { recordAudit } from '@/lib/audit'
import { prisma } from '@/lib/db'
import { PROJECT_REQUIREMENT_KEYS } from '@/lib/project-requirements'
import { assertManage } from './manage'

export const setProjectRequirement = action({
  schema: z.strictObject({ hackathonId: z.string().min(1), key: z.enum(PROJECT_REQUIREMENT_KEYS), required: z.boolean() }),
  permission: 'user',
}, async ({ hackathonId, key, required }, user) => {
  const h = await assertManage(hackathonId, user)
  const change = await prisma.$transaction(async (tx) => {
    // Read under the row lock so changes to different keys cannot overwrite each other.
    await tx.$queryRaw`SELECT id FROM hackathons WHERE id = ${hackathonId} FOR UPDATE`
    const { optionalProjectFields: before } = await tx.hackathon.findUniqueOrThrow({ where: { id: hackathonId }, select: { optionalProjectFields: true } })
    if (before.includes(key) === !required) return null
    const after = required ? before.filter((field) => field !== key) : [...before, key]
    await tx.hackathon.update({ where: { id: hackathonId }, data: { optionalProjectFields: after } })
    return { before, after }
  })
  if (change) {
    await recordAudit({ actorId: user.id, action: 'hackathon.requirements.set', entityType: 'Hackathon', entityId: hackathonId, before: { optionalProjectFields: change.before }, after: { optionalProjectFields: change.after } })
    revalidatePath(`/manage/hackathons/${hackathonId}`, 'layout')
    revalidatePath(`/events/${h.event.slug}`, 'layout')
  }
  return null
})

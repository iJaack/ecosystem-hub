'use server'

import { revalidatePath } from 'next/cache'
import { action } from '@/lib/action'
import { requireFlag } from '@/lib/flag-store'
import { decideGrantSchema, grantIdSchema, grantProjectMilestoneSchema, grantShortlistSchema, reviewDeliverySchema, saveGrantDraftSchema } from './schemas'
import { writeGrantDecision, writeGrantProjectMilestone, writeGrantDeliveryReview, writeGrantDraft, writeGrantShortlist, writeGrantSubmission, writeGrantVersionUpdate, writeGrantWithdrawal } from './store'

function refresh(result: { id: string }) {
  revalidatePath('/grants/applications')
  revalidatePath(`/grants/applications/${result.id}`)
  revalidatePath('/admin/grants')
  revalidatePath(`/admin/grants/applications/${result.id}`)
  return result
}

export const saveGrantDraft = action({ schema: saveGrantDraftSchema, permission: 'user' }, async (input, user) => {
  await requireFlag('grants')
  return refresh(await writeGrantDraft(input, user.id))
})

export const submitGrant = action({ schema: saveGrantDraftSchema, permission: 'user' }, async (input, user) => {
  await requireFlag('grants')
  return refresh(await writeGrantSubmission(input, user.id))
})

export const saveGrantProjectMilestone = action({ schema: grantProjectMilestoneSchema, permission: 'user' }, async (input, user) => {
  await requireFlag('grants')
  const result = await writeGrantProjectMilestone(input, user.id)
  revalidatePath('/projects/[slug]', 'page')
  return result
})

export const updateGrantVersion = action({ schema: grantIdSchema, permission: 'user' }, async ({ id }, user) => {
  await requireFlag('grants')
  return refresh(await writeGrantVersionUpdate(id, user.id))
})

export const withdrawGrant = action({ schema: grantIdSchema, permission: 'user' }, async ({ id }, user) => {
  await requireFlag('grants')
  return refresh(await writeGrantWithdrawal(id, user.id))
})

export const decideGrant = action({ schema: decideGrantSchema, permission: 'grants.review' }, async (input, user) => {
  await requireFlag('grants')
  return refresh(await writeGrantDecision(input, user.id))
})

export const setGrantShortlist = action({ schema: grantShortlistSchema, permission: 'grants.review' }, async (input, user) => {
  await requireFlag('grants')
  const { id } = await writeGrantShortlist(input, user.id)
  revalidatePath('/admin/grants')
  revalidatePath(`/admin/grants/applications/${id}`)
  return { id }
})

export const reviewGrantDelivery = action({ schema: reviewDeliverySchema, permission: 'grants.review' }, async (input, user) => {
  await requireFlag('grants')
  return refresh(await writeGrantDeliveryReview(input, user.id))
})

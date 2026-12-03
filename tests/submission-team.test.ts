import { expect, test } from 'vitest'
import { planTeamCorrection, teamCorrectionSchema, unavailableBuilder } from '@/app/(site)/events/_lib/hackathons/submission-team'
import { managedSubmissionStatusLabel, registrationStatusLabel } from '@/app/(site)/events/_lib/hackathons/submission-presentation'

const original = [{ userId: 'a', name: 'A' }, { userId: 'b', name: 'B' }]
const add = { userId: 'c', name: 'C' }
const limits = { teamSizeMin: 2, teamSizeMax: 2 }
const input = { hackathonId: 'h', entryId: 'e', addEmail: ' Builder@Example.test ', removeUserId: '', reason: 'Correct roster' }

test('adds by normalized email only and requires a reason and a change', () => {
  expect(teamCorrectionSchema.parse(input).addEmail).toBe('builder@example.test')
  expect(teamCorrectionSchema.safeParse({ ...input, addEmail: '@builder' }).success).toBe(false)
  expect(teamCorrectionSchema.safeParse({ ...input, addEmail: '', removeUserId: 'a' }).success).toBe(true)
  expect(teamCorrectionSchema.safeParse({ ...input, addEmail: '' }).success).toBe(false)
  expect(teamCorrectionSchema.safeParse({ ...input, reason: ' ' }).success).toBe(false)
})

test('replaces a roster member without changing the existing roster', () => {
  expect(planTeamCorrection(original, { add, removeUserId: 'a' }, limits)).toEqual({ ok: true, team: [original[1], add] })
  expect(original.map((m) => m.userId)).toEqual(['a', 'b'])
})

test('rejects duplicate add with generic error and enforces size bounds and valid removals', () => {
  expect(planTeamCorrection(original, { add: original[0]!, removeUserId: 'a' }, limits)).toEqual({ ok: false, reason: unavailableBuilder })
  expect(planTeamCorrection(original, { add, removeUserId: '' }, limits).ok).toBe(false)
  expect(planTeamCorrection(original, { add: null, removeUserId: 'a' }, limits).ok).toBe(false)
  expect(planTeamCorrection(original, { add, removeUserId: 'unknown' }, limits).ok).toBe(false)
})

test('labels organiser statuses without displaying internal keys', () => {
  expect(registrationStatusLabel('pending')).toBe('Awaiting approval')
  expect(registrationStatusLabel(null)).toBe('Not registered')
  expect(registrationStatusLabel('rejected')).toBe('Rejected')
  expect(managedSubmissionStatusLabel('active')).toBe('Submitted')
  expect(managedSubmissionStatusLabel('withdrawn')).toBe('Withdrawn')
  expect(managedSubmissionStatusLabel('__proto__')).toBe('Unknown status')
})

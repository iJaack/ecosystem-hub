import { describe, expect, test } from 'vitest'
import { matchesSubmissionConfirmation, submissionStatusLabel } from '@/app/(site)/events/_lib/hackathons/submission-confirmation'

const current = { id: 'v1', updatedAt: new Date('2026-12-03T10:00:00Z') }
const confirmation = { versionId: current.id, updatedAt: current.updatedAt.toISOString(), teamUserIds: ['a', 'b'] }

describe('submission confirmation', () => {
  test('matches a team regardless of display order', () => {
    expect(matchesSubmissionConfirmation(current, ['b', 'a'], confirmation)).toBe(true)
  })

  test('rejects a project switch, an in-place edit, or a team membership change', () => {
    expect(matchesSubmissionConfirmation({ ...current, id: 'v2' }, ['a', 'b'], confirmation)).toBe(false)
    expect(matchesSubmissionConfirmation({ ...current, updatedAt: new Date(+current.updatedAt + 1) }, ['a', 'b'], confirmation)).toBe(false)
    expect(matchesSubmissionConfirmation(current, ['a', 'c'], confirmation)).toBe(false)
    expect(matchesSubmissionConfirmation(current, ['a'], confirmation)).toBe(false)
  })
})

test('labels actual stage entry state, including withdrawal and disqualification', () => {
  expect(submissionStatusLabel(null, null)).toBe('Draft, not submitted to this stage')
  expect(submissionStatusLabel('active', null)).toBe('Draft, not submitted to this stage')
  expect(submissionStatusLabel('active', 'Thu, Dec 3, 2026, 11:00 AM CET')).toBe('Submitted on Thu, Dec 3, 2026, 11:00 AM CET')
  expect(submissionStatusLabel('withdrawn', 'prior timestamp')).toBe('Withdrawn, not submitted')
  expect(submissionStatusLabel('disqualified', 'prior timestamp')).toBe('Disqualified')
})

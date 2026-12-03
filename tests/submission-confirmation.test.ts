import { describe, expect, test } from 'vitest'
import { matchesSubmissionConfirmation } from '@/app/(site)/events/_lib/hackathons/submission-confirmation'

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

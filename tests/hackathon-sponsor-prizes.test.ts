import { describe, expect, it } from 'vitest'
import { enteredPrize, MAX_SPONSOR_PRIZES, sponsorPrizeSelectionSchema, submissionFilterWhere } from '@/app/(site)/events/_lib/hackathons/sponsor-prizes'

describe('sponsor prizes', () => {
  it('accepts no selection and deduplicates within the payload cap', () => {
    expect(sponsorPrizeSelectionSchema.parse([])).toEqual([])
    expect(sponsorPrizeSelectionSchema.parse(['p', 'p'])).toEqual(['p'])
    expect(sponsorPrizeSelectionSchema.safeParse(Array(MAX_SPONSOR_PRIZES).fill('p')).success).toBe(true)
    expect(sponsorPrizeSelectionSchema.safeParse(Array(MAX_SPONSOR_PRIZES + 1).fill('p')).success).toBe(false)
  })

  it('requires an opt-in to the exact sponsor prize without changing overall or track eligibility', () => {
    const sub = { trackIds: ['t'], sponsorPrizeIds: ['s'] }
    expect(enteredPrize(sub, { kind: 'sponsor', trackId: null, id: 's' })).toBe(true)
    expect(enteredPrize(sub, { kind: 'sponsor', trackId: null, id: 't' })).toBe(false)
    expect(enteredPrize(sub, { kind: 'placement', trackId: null, id: 'p' })).toBe(true)
    expect(enteredPrize(sub, { kind: 'placement', trackId: 't', id: 'p' })).toBe(true)
    expect(enteredPrize(sub, { kind: 'placement', trackId: 's', id: 'p' })).toBe(false)
  })

  it('combines both array predicates and selects untracked teams with isEmpty', () => {
    expect(submissionFilterWhere({})).toEqual({})
    expect(submissionFilterWhere({ track: 't', sponsor: 's' })).toEqual({ trackIds: { has: 't' }, sponsorPrizeIds: { has: 's' } })
    expect(submissionFilterWhere({ track: 'none' })).toEqual({ trackIds: { isEmpty: true } })
  })
})

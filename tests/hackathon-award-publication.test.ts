import { expect, test } from 'vitest'
import { awardPublicationDate, awardsPending } from '@/app/(site)/events/_lib/hackathons/award-publication'

const legacy = new Date('2026-11-25T10:00:00Z')
const announced = new Date('2026-12-03T11:00:00Z')

const prize = (publishedAt: Date | null, hasWinner = true) => ({ publishedAt, awards: hasWinner ? [{ id: 'award' }] : [] })

test('legacy announcement survives rollout and gives way to independent publication', () => {
  expect(awardPublicationDate(prize(null), legacy, true)).toEqual(legacy)
  expect(awardPublicationDate(prize(announced), legacy, true)).toEqual(announced)
  expect(awardPublicationDate(prize(null), null, true)).toBeNull()
})

test('an empty or inactive winner list is not public, even with a publication timestamp', () => {
  expect(awardPublicationDate(prize(announced, false), legacy, false)).toBeNull()
})

test('archiving is blocked until every configured prize for a live hackathon has an announced winner', () => {
  const h = { status: 'published', resultsPublishedAt: null, prizes: [prize(announced), prize(null)] }
  expect(awardsPending(h)).toBe(true)
  expect(awardsPending({ ...h, prizes: [prize(announced, false)] })).toBe(true)
  expect(awardsPending({ ...h, prizes: [prize(announced), prize(announced)] })).toBe(false)
  expect(awardsPending({ ...h, resultsPublishedAt: legacy })).toBe(false)
  expect(awardsPending({ ...h, status: 'draft' })).toBe(false)
  expect(awardsPending({ ...h, prizes: [] })).toBe(false)
})

import { z } from 'zod'

export const MAX_SPONSOR_PRIZES = 20
export const sponsorPrizeSelectionSchema = z.array(z.string().min(1)).max(MAX_SPONSOR_PRIZES).transform((ids) => [...new Set(ids)])

export type SubmissionFilters = { track?: string; sponsor?: string }

export function submissionFilterWhere({ track, sponsor }: SubmissionFilters) {
  return {
    ...(track && { trackIds: track === 'none' ? { isEmpty: true } : { has: track } }),
    ...(sponsor && { sponsorPrizeIds: { has: sponsor } }),
  }
}

export function enteredPrize(
  submission: { trackIds: string[]; sponsorPrizeIds: string[] },
  prize: { id: string; kind: string; trackId: string | null },
): boolean {
  return prize.kind === 'sponsor'
    ? submission.sponsorPrizeIds.includes(prize.id)
    : !prize.trackId || submission.trackIds.includes(prize.trackId)
}

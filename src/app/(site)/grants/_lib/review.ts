import { pageParam, textParam } from '@/lib/params'
import { GRANT_STATUSES } from './rules'

export const GRANT_REVIEW_STATUSES = GRANT_STATUSES.filter((status) => status !== 'DRAFT')

export const GRANT_REVIEW_STAGES = ['applications', 'shortlist', 'winners'] as const
export type GrantReviewStage = (typeof GRANT_REVIEW_STAGES)[number]
export const grantReviewStageLabels: Record<GrantReviewStage, string> = {
  applications: 'Applications', shortlist: 'Shortlist', winners: 'Winners',
}

export type ReviewParams = Partial<Record<'stage' | 'status' | 'q' | 'page', string | string[]>>

export function grantReviewParams(query: ReviewParams) {
  const stage = GRANT_REVIEW_STAGES.find((value) => value === textParam(query.stage)) ?? 'applications'
  return {
    stage,
    status: stage === 'applications' ? GRANT_REVIEW_STATUSES.find((status) => status === textParam(query.status)) : undefined,
    q: textParam(query.q),
    page: pageParam(query.page),
  }
}

export function grantXHref(value: string) {
  const match = /^(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com\/)?@?([A-Za-z0-9_]{1,15})\/?$/i.exec(value.trim())
  return match ? `https://x.com/${match[1]}` : null
}

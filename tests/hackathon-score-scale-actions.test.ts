import { beforeEach, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: vi.fn(), audit: vi.fn(), manage: vi.fn(), assignment: vi.fn(), transaction: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    hackathonStage: { findUniqueOrThrow: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    review: { findUnique: vi.fn(), count: vi.fn(), upsert: vi.fn() },
  },
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/db', () => ({ prisma: { judgeAssignment: { findUnique: mocks.assignment }, $transaction: mocks.transaction } }))
vi.mock('@/lib/session', () => ({ getCurrentUser: mocks.user }))
vi.mock('@/lib/audit', () => ({ recordAudit: mocks.audit }))
vi.mock('@/lib/security-events', () => ({ securityEvent: vi.fn() }))
vi.mock('@/lib/mailer', () => ({ sendMail: vi.fn() }))
vi.mock('@/app/(site)/events/_lib/hackathons/manage', () => ({ assertManage: mocks.manage }))

import { saveReview } from '@/app/(site)/events/_lib/hackathons/judging-actions'
import { saveStage } from '@/app/(site)/events/_lib/hackathons/setup-actions'

const stage = { id: 's', hackathonId: 'h', order: 0, name: 'Final', opensAt: new Date(0), closesAt: new Date(60_000), judgingClosedAt: null, scaleMin: 1, scaleMax: 5,
  criteria: [{ id: 'tech', weight: 1 }], reviewMode: 'all' as const, showCriteria: false, sameTrackOnly: true, advancedOnly: true }
const review = { assignmentId: 'assignment', scores: { tech: 3 }, conflictDeclared: false, submit: true }
const stageInput = { ...stage, hackathonId: 'h', stageId: 's', opensAt: stage.opensAt.toISOString(), closesAt: stage.closesAt.toISOString() }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.user.mockResolvedValue({ id: 'judge', permissions: new Set() })
  mocks.manage.mockResolvedValue({ event: { slug: 'test-event' } })
  mocks.transaction.mockImplementation((run) => run(mocks.tx))
  mocks.tx.hackathonStage.findUniqueOrThrow.mockResolvedValue(stage)
  mocks.tx.hackathonStage.findMany.mockResolvedValue([stage])
  mocks.assignment.mockResolvedValue({ judge: { userId: 'judge', termsAcceptedAt: new Date() }, entry: { stage, teamSnapshot: [], submission: { status: 'active', project: { members: [] } } } })
})

test('saveReview rejects scores below the minimum and saves the normalized total for a valid score', async () => {
  expect(await saveReview({ ...review, scores: { tech: 0 } })).toEqual({ ok: false, error: 'Scores go from 1 to 5' })
  expect(mocks.tx.review.upsert).not.toHaveBeenCalled()
  expect(await saveReview(review)).toEqual({ ok: true, data: null })
  expect(mocks.tx.review.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ total: 50 }) }))
})

test('saveStage rejects a degenerate range and protects an already reviewed scale', async () => {
  expect(await saveStage({ ...stageInput, scaleMax: 1 })).toEqual({ ok: false, error: 'Score maximum must be greater than the minimum' })
  expect(mocks.transaction).not.toHaveBeenCalled()
  mocks.tx.review.count.mockResolvedValue(1)
  expect(await saveStage({ ...stageInput, scaleMin: 0 })).toMatchObject({ ok: false, error: expect.stringContaining('already scored') })
  expect(mocks.tx.hackathonStage.update).not.toHaveBeenCalled()
  expect(await saveStage(stageInput)).toEqual({ ok: true, data: null })
})

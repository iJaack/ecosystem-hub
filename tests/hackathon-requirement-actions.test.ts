import { beforeEach, expect, test, vi } from 'vitest'
import { setProjectRequirement } from '@/app/(site)/events/_lib/hackathons/requirement-actions'
import { ForbiddenError } from '@/lib/action'

const mocks = vi.hoisted(() => ({
  manage: vi.fn(), audit: vi.fn(), transaction: vi.fn(),
  tx: { $queryRaw: vi.fn(), hackathon: { findUniqueOrThrow: vi.fn(), update: vi.fn() } },
}))
vi.mock('@/lib/db', () => ({ prisma: { $transaction: mocks.transaction } }))
vi.mock('@/lib/session', () => ({ getCurrentUser: async () => ({ id: 'organiser' }) }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }))
vi.mock('@/lib/security-events', () => ({ securityEvent: vi.fn() }))
vi.mock('@/lib/audit', () => ({ recordAudit: mocks.audit }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/app/(site)/events/_lib/hackathons/manage', () => ({ assertManage: mocks.manage }))

const input = { hackathonId: 'h', key: 'videoUrl', required: true } as const

beforeEach(() => {
  vi.resetAllMocks()
  mocks.manage.mockResolvedValue({ event: { slug: 'event' } })
  mocks.transaction.mockImplementation((run) => run(mocks.tx))
  mocks.tx.hackathon.findUniqueOrThrow.mockResolvedValue({ optionalProjectFields: ['videoUrl', 'techStack'] })
})

test('changing one requirement preserves unrelated keys and audits the saved change', async () => {
  expect(await setProjectRequirement(input)).toMatchObject({ ok: true })
  expect(mocks.tx.hackathon.update).toHaveBeenCalledWith({ where: { id: 'h' }, data: { optionalProjectFields: ['techStack'] } })
  expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
    before: { optionalProjectFields: ['videoUrl', 'techStack'] }, after: { optionalProjectFields: ['techStack'] },
  }))
})

test('rejects whole-array writes, unknown keys and organisers without access', async () => {
  expect(await setProjectRequirement({ ...input, optionalProjectFields: [] } as typeof input)).toMatchObject({ ok: false })
  expect(await setProjectRequirement({ ...input, key: 'name' } as unknown as typeof input)).toMatchObject({ ok: false })
  expect(mocks.manage).not.toHaveBeenCalled()
  mocks.manage.mockRejectedValue(new ForbiddenError('Forbidden'))
  expect(await setProjectRequirement(input)).toMatchObject({ ok: false })
  expect(mocks.transaction).not.toHaveBeenCalled()
  expect(mocks.audit).not.toHaveBeenCalled()
})

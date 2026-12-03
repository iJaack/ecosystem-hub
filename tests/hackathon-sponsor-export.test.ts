import { expect, it, vi } from 'vitest'

const { listSubmissions, getManagedHackathon } = vi.hoisted(() => ({ listSubmissions: vi.fn(), getManagedHackathon: vi.fn() }))
vi.mock('@/lib/session', () => ({ getCurrentUser: async () => ({ id: 'organiser' }) }))
vi.mock('@/app/(site)/events/_lib/hackathons/queries', () => ({ listSubmissions, getManagedHackathon, getStagesJudging: async () => new Map() }))

import { GET } from '@/app/(app)/manage/hackathons/[id]/export.csv/route'

it('exports the filtered rows and neutralises formula-like sponsor and project names', async () => {
  getManagedHackathon.mockResolvedValue({ id: 'hackathon', event: { slug: 'test' }, stages: [], tracks: [], prizes: [{ id: 'p', kind: 'sponsor', title: 'Prize', sponsor: '=Formula', awards: [] }] })
  listSubmissions.mockResolvedValue([{ status: 'active', trackIds: [], sponsorPrizeIds: ['p'], project: { currentVersion: { name: '=Project' }, members: [] } }])
  const res = await GET(new Request('https://example.test/export.csv?track=none&sponsor=p&q=%20demo%20'), { params: Promise.resolve({ id: 'hackathon' }) })
  expect(getManagedHackathon).toHaveBeenCalledWith('hackathon', { id: 'organiser' })
  expect(listSubmissions).toHaveBeenCalledWith('hackathon', 'demo', { track: 'none', sponsor: 'p' })
  expect(res.headers.get('Cache-Control')).toBe('no-store')
  const body = await res.text()
  expect(body).toContain('"Sponsor prizes"')
  expect(body).toContain(`"'=Formula: Prize"`)
  expect(body).toContain(`"'=Project"`)
})

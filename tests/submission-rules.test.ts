import { test } from 'vitest'
import assert from 'node:assert/strict'
import { canChooseTracks, canSubmitToStage, checkTrackSelection, MAX_SUBMISSION_TRACKS, submissionStatusLabel, teamIssues, teamRegistrationLabel, unregisteredMembers } from '@/app/(site)/events/_lib/hackathons/submissions'

test('only required hackathons with tracks reject an empty selection', () => {
  assert.deepEqual(checkTrackSelection([], ['track-a'], true), { ok: false, reason: 'Pick at least one track' })
  assert.deepEqual(checkTrackSelection([], ['track-a'], false), { ok: true })
  assert.deepEqual(checkTrackSelection([], [], true), { ok: true })
})

test('optional tracks still enforce hackathon ownership and the same selection cap', () => {
  assert.deepEqual(checkTrackSelection(['track-a'], ['track-a'], false), { ok: true })
  assert.deepEqual(checkTrackSelection(['foreign-track'], ['track-a'], false), { ok: false, reason: 'Unknown track' })
  assert.deepEqual(checkTrackSelection(['deleted-track'], [], true), { ok: false, reason: 'Unknown track' })
  const tracks = Array.from({ length: MAX_SUBMISSION_TRACKS + 1 }, (_, i) => `track-${i}`)
  assert.deepEqual(checkTrackSelection(tracks.slice(1), tracks, false), { ok: true })
  assert.deepEqual(checkTrackSelection(tracks, tracks, false), { ok: false, reason: `Pick at most ${MAX_SUBMISSION_TRACKS} tracks` })
})

test('teams with saved tracks cannot change them in later stages, while trackless teams can pick', () => {
  assert.equal(canChooseTracks(true, ['track-a']), true)
  assert.equal(canChooseTracks(false, undefined), true)
  assert.equal(canChooseTracks(false, []), true)
  assert.equal(canChooseTracks(false, ['track-a']), false)
})

const now = new Date('2026-11-05T00:00Z')
const stage = { id: 's2', order: 1, opensAt: new Date('2026-11-01T00:00Z'), closesAt: new Date('2026-11-10T00:00Z'), judgingClosedAt: null, advancedOnly: true }
const ok = {
  stage,
  isFirstStage: false,
  advancedFromPrevious: true,
  submissionStatus: 'active' as string | null,
  team: ['u1', 'u2'],
  activeParticipants: new Set(['u1', 'u2', 'u3']),
  rejectedParticipants: new Set<string>(),
  teamSizeMin: 1,
  teamSizeMax: 3 as number | null,
  submitterId: 'u1',
  now,
}

test('a full, joined, advanced team may submit while the stage is open', () => {
  assert.deepEqual(canSubmitToStage(ok), { ok: true })
})

test('first stage needs no advancement and no prior submission', () => {
  assert.deepEqual(canSubmitToStage({ ...ok, isFirstStage: true, advancedFromPrevious: false, submissionStatus: null }), { ok: true })
})

const reason = (o: Partial<typeof ok>) => {
  const r = canSubmitToStage({ ...ok, ...o })
  return r.ok ? 'ok' : r.reason
}

test('refuses outside the window', () => {
  assert.match(reason({ now: new Date('2026-10-31T00:00Z') }), /not open yet/)
  assert.match(reason({ now: new Date('2026-11-10T00:00Z') }), /closed/)
})

test('later stages only for advanced teams', () => {
  assert.match(reason({ advancedFromPrevious: false }), /advanced/)
})

test('a later stage open to all takes teams that were not advanced (or never submitted)', () => {
  assert.equal(reason({ stage: { ...stage, advancedOnly: false }, advancedFromPrevious: false, submissionStatus: null }), 'ok')
})

test('a withdrawn submission may be submitted again, a disqualified one is out', () => {
  assert.equal(reason({ submissionStatus: 'withdrawn' }), 'ok')
  assert.match(reason({ submissionStatus: 'disqualified' }), /disqualified/)
})

test('team size limits are enforced; only the submitter has to be registered', () => {
  assert.match(reason({ team: ['u1', 'u2', 'u3', 'u4'], activeParticipants: new Set(['u1', 'u2', 'u3', 'u4']) }), /at most 3/)
  assert.equal(reason({ teamSizeMax: null, team: ['u1', 'u2', 'u3', 'u4'], activeParticipants: new Set(['u1', 'u2', 'u3', 'u4']) }), 'ok')
  assert.match(reason({ teamSizeMin: 3 }), /at least 3/)
  assert.equal(reason({ team: ['u1', 'u9'] }), 'ok') // an unregistered teammate is a warning, not a blocker
  assert.match(reason({ activeParticipants: new Set(['u2']) }), /Register for the hackathon/)
  assert.match(reason({ team: ['u1', 'u9'], rejectedParticipants: new Set(['u9']) }), /wasn’t approved/) // a rejection is final
})

test('the submitter must be on the team', () => {
  assert.match(reason({ submitterId: 'u3' }), /writers and owner/)
})

test('teamIssues: team size and rejected members block, unregistered or pending teammates only warn - all with names', () => {
  const team = [{ userId: 'u1', name: 'Ada' }, { userId: 'u2', name: 'Bo' }, { userId: 'u3', name: 'Cy' }, { userId: 'u4', name: 'Di' }]
  const all = new Map(team.map((m) => [m.userId, 'active']))
  assert.deepEqual(teamIssues({ team, registrations: all, teamSizeMin: 1, teamSizeMax: 4 }), { blockers: [], warnings: [] })
  const mixed = teamIssues({ team, registrations: new Map([['u1', 'active'], ['u2', 'pending'], ['u3', 'withdrawn'], ['u4', 'rejected']]), teamSizeMin: 1, teamSizeMax: null })
  assert.deepEqual(mixed.blockers, ['The registration of Di wasn’t approved - remove them from the project team to submit.'])
  assert.equal(mixed.warnings.length, 2)
  assert.match(mixed.warnings[0]!, /^Cy isn’t registered for this hackathon\. You can submit/)
  assert.equal(mixed.warnings[1], 'The registration of Bo is still waiting for the organisers’ approval.')
  team.pop() // back to Ada, Bo, Cy for the cases below
  assert.match(teamIssues({ team, registrations: new Map([['u1', 'active']]), teamSizeMin: 1, teamSizeMax: null }).warnings[0]!, /^Bo and Cy aren’t registered/)
  assert.match(teamIssues({ team, registrations: all, teamSizeMin: 4, teamSizeMax: null }).blockers[0]!, /at least 4 members, this one has 3/)
  assert.match(teamIssues({ team, registrations: all, teamSizeMin: 1, teamSizeMax: 2 }).blockers[0]!, /at most 2 members, this one has 3/)
})

test('unregisteredMembers labels everyone without an active registration, for organisers', () => {
  const team = [{ userId: 'u1', name: 'Ada' }, { userId: 'u2', name: 'Bo' }, { userId: 'u3', name: 'Cy' }, { userId: 'u4', name: 'Di' }]
  assert.deepEqual(unregisteredMembers({ team, registrations: new Map([['u1', 'active'], ['u3', 'pending'], ['u4', 'rejected']]) }), ['Bo (not registered)', 'Cy (awaiting approval)', 'Di (not approved)'])
})

test('pending project invites never assert whether the recipient registered', () => {
  assert.equal(teamRegistrationLabel({ joined: false }), 'Registration not confirmed until the invite is accepted')
})

test('joined team members display their registration state', () => {
  for (const [status, label] of [
    ['active', 'Registered'],
    ['pending', 'Awaiting approval'],
    ['rejected', 'Not approved'],
    ['withdrawn', 'Withdrawn'],
    [undefined, 'Not registered'],
  ] as const) {
    assert.equal(teamRegistrationLabel({ joined: true, status }), label)
  }
})

test('labels actual stage entry state, including withdrawal and disqualification', () => {
  assert.equal(submissionStatusLabel(null, null), 'Draft, not submitted to this stage')
  assert.equal(submissionStatusLabel('active', null), 'Draft, not submitted to this stage')
  assert.equal(submissionStatusLabel('active', 'Thu, Dec 3, 2026, 11:00 AM CET'), 'Submitted on Thu, Dec 3, 2026, 11:00 AM CET')
  assert.equal(submissionStatusLabel('withdrawn', 'prior timestamp'), 'Withdrawn, not submitted')
  assert.equal(submissionStatusLabel('disqualified', 'prior timestamp'), 'Disqualified')
})

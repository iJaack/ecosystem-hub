import { test } from 'vitest'
import assert from 'node:assert/strict'
import { teamRegistrationLabel } from '@/app/(site)/events/_lib/hackathons/submissions'

test('pending project invites never assert whether the recipient registered', () => {
  assert.equal(teamRegistrationLabel({ joined: false }), 'Registration not confirmed until the invite is accepted')
})

test('joined team members display their registration state', () => {
  for (const [status, label] of [
    ['active', 'Registered'],
    ['pending', 'Registration awaiting approval'],
    ['rejected', 'Registration not approved'],
    ['withdrawn', 'Registration withdrawn'],
    [undefined, 'Not registered'],
  ] as const) {
    assert.equal(teamRegistrationLabel({ joined: true, status }), label)
  }
})

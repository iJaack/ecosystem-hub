import { stageState, type Check } from './rules'

export const MAX_SUBMISSION_TRACKS = 20

/** Teams can set tracks in the first stage, on their first submission, or while they have none. */
export const canChooseTracks = (isFirstStage: boolean, existingTracks: readonly string[] | undefined) => isFirstStage || !existingTracks?.length

export function checkTrackSelection(selected: readonly string[], available: readonly string[], required: boolean): Check {
  if (required && available.length && !selected.length) return { ok: false, reason: 'Pick at least one track' }
  if (selected.length > MAX_SUBMISSION_TRACKS) return { ok: false, reason: `Pick at most ${MAX_SUBMISSION_TRACKS} tracks` }
  if (selected.some((id) => !available.includes(id))) return { ok: false, reason: 'Unknown track' }
  return { ok: true }
}

// Pure: may this team submit (or update its entry) to this stage right now?

type SubmitCtx = {
  stage: { opensAt: Date; closesAt: Date; judgingClosedAt: Date | null; advancedOnly: boolean }
  isFirstStage: boolean
  /** The team's entry in the previous stage was advanced. */
  advancedFromPrevious: boolean
  /** null = no submission yet. */
  submissionStatus: string | null
  /** Current project member user ids. */
  team: string[]
  activeParticipants: ReadonlySet<string>
  /** Team members whose registration an organiser rejected (final). */
  rejectedParticipants: ReadonlySet<string>
  teamSizeMin: number
  teamSizeMax: number | null
  submitterId: string
  now: Date
}

export function canSubmitToStage(c: SubmitCtx): Check {
  const state = stageState(c.stage, c.now)
  if (state === 'upcoming') return { ok: false, reason: 'This stage is not open yet' }
  if (state !== 'open') return { ok: false, reason: 'Submissions for this stage are closed' }
  if (!c.team.includes(c.submitterId)) return { ok: false, reason: "Only the project's writers and owner can submit it" }
  // A withdrawn submission may come back while the stage is open (submitting reactivates it); a disqualification is the organisers' call and stays.
  if (c.submissionStatus === 'disqualified') return { ok: false, reason: 'This submission was disqualified' }
  if (!c.isFirstStage && c.stage.advancedOnly && !c.advancedFromPrevious) return { ok: false, reason: 'Only teams advanced from the previous stage can submit here' }
  if (c.team.length < c.teamSizeMin) return { ok: false, reason: `Teams need at least ${c.teamSizeMin} members - invite teammates on the project` }
  if (c.teamSizeMax != null && c.team.length > c.teamSizeMax) return { ok: false, reason: `Teams can have at most ${c.teamSizeMax} members` }
  // Only the submitter has to be registered. Teammates who aren't are a warning (teamIssues) and flagged for the
  // organisers (unregisteredMembers) - a team must not miss the deadline because one member didn't register.
  if (!c.activeParticipants.has(c.submitterId)) return { ok: false, reason: 'Register for the hackathon before you submit' }
  // A rejection is final: a rejected person can't take part through a teammate's project.
  if (c.team.some((u) => c.rejectedParticipants.has(u))) return { ok: false, reason: 'A team member’s registration wasn’t approved - remove them from the project team to submit' }
  return { ok: true }
}

const names = (list: string[]) => new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(list)

type Team = { team: { userId: string; name: string }[]; /** user id -> participant status in this hackathon */ registrations: ReadonlyMap<string, string> }

/**
 * What the submit page tells a team before it fills in the form, with names. `blockers` are the team rules of
 * canSubmitToStage (size, rejected members); `warnings` don't stop a submission (teammates not registered or pending).
 */
export function teamIssues(c: Team & { teamSizeMin: number; teamSizeMax: number | null }): { blockers: string[]; warnings: string[] } {
  const blockers: string[] = []
  if (c.team.length < c.teamSizeMin) blockers.push(`Teams need at least ${c.teamSizeMin} members, this one has ${c.team.length} - invite teammates on the project.`)
  if (c.teamSizeMax != null && c.team.length > c.teamSizeMax) blockers.push(`Teams can have at most ${c.teamSizeMax} members, this one has ${c.team.length}.`)
  const status = (m: { userId: string }) => c.registrations.get(m.userId) ?? ''
  const rejected = c.team.filter((m) => status(m) === 'rejected').map((m) => m.name)
  if (rejected.length) blockers.push(`The registration of ${names(rejected)} wasn’t approved - remove them from the project team to submit.`)
  const warnings: string[] = []
  const pending = c.team.filter((m) => status(m) === 'pending').map((m) => m.name)
  const missing = c.team.filter((m) => !['active', 'pending', 'rejected'].includes(status(m))).map((m) => m.name)
  if (missing.length) warnings.push(`${names(missing)} ${missing.length === 1 ? 'isn’t' : 'aren’t'} registered for this hackathon. You can submit, but the organisers see it - ask them to register on the event page.`)
  if (pending.length) warnings.push(`The registration of ${names(pending)} is still waiting for the organisers’ approval.`)
  return { blockers, warnings }
}

/** Participant status → label, one wording for builders and organisers. No row (or an unknown status) = not registered. */
const REGISTRATION: Record<string, string> = { active: 'registered', pending: 'awaiting approval', rejected: 'not approved', withdrawn: 'withdrawn' }
const registrationLabel = (status: string | undefined) => REGISTRATION[status ?? ''] ?? 'not registered'

/** An invitation alone cannot confirm a person's registration. Only joined team members have readable status. */
export function teamRegistrationLabel(member: { joined: false } | { joined: true; status?: string }) {
  if (!member.joined) return 'Registration not confirmed until the invite is accepted'
  const label = registrationLabel(member.status)
  return label[0]!.toUpperCase() + label.slice(1)
}

/** For organisers: team members without an active registration, e.g. ["Bo (not registered)", "Cy (awaiting approval)"]. */
export function unregisteredMembers(c: Team): string[] {
  return c.team.filter((m) => c.registrations.get(m.userId) !== 'active').map((m) => `${m.name} (${registrationLabel(c.registrations.get(m.userId))})`)
}

/** References a stage entry, not whether the project itself has a sealed version. */
export function submissionStatusLabel(status: string | null, submittedAtLabel: string | null): string {
  if (status === 'withdrawn') return 'Withdrawn, not submitted'
  if (status === 'disqualified') return 'Disqualified'
  return status === 'active' && submittedAtLabel ? `Submitted on ${submittedAtLabel}` : 'Draft, not submitted to this stage'
}

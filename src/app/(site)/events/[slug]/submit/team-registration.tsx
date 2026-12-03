import { teamRegistrationLabel } from '../../_lib/hackathons/submissions'

export function TeamRegistration({
  team, registrations, pendingInvites,
}: {
  team: { userId: string; name: string }[]
  registrations: ReadonlyMap<string, string>
  pendingInvites: { id: string; email: string }[]
}) {
  return (
    <section aria-labelledby="team-registration-heading" className="mb-6 space-y-2">
      <h2 id="team-registration-heading" className="text-base font-semibold">Team registration</h2>
      <ul className="space-y-1 text-sm text-fg-body">
        {team.map((member) => (
          <li key={member.userId} className="break-words">
            {member.name}: {teamRegistrationLabel({ joined: true, status: registrations.get(member.userId) })}
          </li>
        ))}
        {pendingInvites.map((invite) => (
          <li key={invite.id} className="break-words">
            {invite.email}: {teamRegistrationLabel({ joined: false })}
          </li>
        ))}
      </ul>
    </section>
  )
}

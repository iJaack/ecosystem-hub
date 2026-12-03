import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { listMyProjects } from '@/app/(app)/projects/_lib/queries'
import { missingForSubmission, TEAM_ROLES } from '@/app/(app)/projects/_lib/rules'
import { Markdown } from '@/components/markdown'
import { COUNTRIES } from '@/lib/countries'
import { formatEventRange } from '@/lib/dates'
import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/guards'
import { getMySubmissions, getPublicHackathon, getTeamRegistrations, listPendingTeamInvites } from '../../_lib/hackathons/queries'
import { advancedStageIds, pickOpenStage } from '../../_lib/hackathons/rules'
import { canChooseTracks, teamIssues } from '../../_lib/hackathons/submissions'
import { getPublicEvent } from '../../_lib/queries'
import { SubmitForm } from './submit-form'
import { TeamRegistration } from './team-registration'

export const metadata: Metadata = { title: 'Submit', robots: { index: false } }

function Notice({ title, children, slug }: { title: string; children: React.ReactNode; slug: string }) {
  return (
    <div className="container-page max-w-2xl py-20 text-center">
      <h1 className="text-3xl">{title}</h1>
      <p className="mt-3 text-fg-muted">{children}</p>
      <Link href={`/events/${slug}`} className="mt-8 inline-block underline decoration-brand underline-offset-4">Back to the hackathon</Link>
    </div>
  )
}

export default async function SubmitPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ project?: string }> }) {
  const { slug } = await params
  const { project: picked } = await searchParams
  const user = await requireUser()
  const event = await getPublicEvent(slug)
  if (!event) notFound()
  const h = await getPublicHackathon(event.id, user.id)
  if (!h) notFound()
  if (!h.joined) return <Notice slug={slug} title="Join first">Join the hackathon before you submit.</Notice>
  const now = new Date()
  const [myProjects, mines, me] = await Promise.all([listMyProjects(user.id, TEAM_ROLES), getMySubmissions(h.id, user.id, true), prisma.user.findUnique({ where: { id: user.id }, select: { country: true } })])
  const eligibleMines = mines.filter((m) => m.status !== 'withdrawn')
  const idx = pickOpenStage(h.stages, now, advancedStageIds(eligibleMines))
  const stage = h.stages[idx]
  if (!stage) return <Notice slug={slug} title="No stage is open">Submissions open with the next stage - see the timeline.</Notice>
  // Which of my projects may be picked: later "advanced only" stages only advanced teams; one submission per person unless multiple are allowed.
  const advanced = idx > 0 && stage.advancedOnly ? eligibleMines.filter((m) => m.entries.find((e) => e.stageId === h.stages[idx - 1]!.id)?.advancedAt) : null
  if (advanced && !advanced.length) {
    return <Notice slug={slug} title={`${stage.name} is for advanced teams`}>Only teams the organisers advanced from {h.stages[idx - 1]!.name} can submit to this stage.</Notice>
  }
  const only = advanced ?? (!h.allowMultipleSubmissions && eligibleMines.length ? eligibleMines.slice(0, 1) : null)
  // Version of each project already submitted to this stage; submitted projects first.
  const submittedTo = (id: string) => mines.find((m) => m.projectId === id && m.status === 'active')?.entries.find((e) => e.stageId === stage.id)?.projectVersion.number ?? null
  const projects = (only ? myProjects.filter((p) => only.some((m) => m.projectId === p.id)) : myProjects).toSorted((a, b) => Number(!!submittedTo(b.id)) - Number(!!submittedTo(a.id)))
  const projectId = projects.find((p) => p.id === picked)?.id ?? projects[0]?.id ?? ''
  const selectedVersion = projects.find((p) => p.id === projectId)?.currentVersion
  const submission = mines.find((m) => m.projectId === projectId)
  const mine = submission?.status === 'withdrawn' ? undefined : submission
  const entry = mine?.entries.find((e) => e.stageId === stage.id)
  const [fields, team, pendingInvites, sharedDraft] = await Promise.all([
    prisma.formField.findMany({ where: { stageId: stage.id }, orderBy: { order: 'asc' } }),
    projectId ? getTeamRegistrations(h.id, projectId) : null,
    projectId ? listPendingTeamInvites(projectId, user.id) : [],
    projectId && !submission ? prisma.hackathonProject.findUnique({ where: { hackathonId_projectId: { hackathonId: h.id, projectId } }, select: { projectId: true } }) : null,
  ])
  // Told up front, with names - not as an error after the whole form is filled in.
  const issues = team ? teamIssues({ ...team, teamSizeMin: h.teamSizeMin, teamSizeMax: h.teamSizeMax }) : { blockers: [], warnings: [] }
  return (
    <div className="container-page max-w-3xl py-14">
      <p><Link href={`/events/${slug}`} className="text-fg-muted underline-offset-4 hover:text-fg-heading hover:underline">{event.name}</Link></p>
      <h1 className="mt-2 text-3xl sm:text-4xl">{h.stages.length === 1 ? 'Submit your project' : `Submit to ${stage.name}`}</h1>
      <p className="mt-2 text-fg-muted">Open until {formatEventRange(stage.closesAt, null, h.timezone)}. You can update your submission until then.</p>
      {stage.descriptionMd && <Markdown className="mt-6">{stage.descriptionMd}</Markdown>}
      <div className="mt-10 rounded-xl border border-line bg-surface-2 p-6 sm:p-8">
        <SubmitForm
          key={projectId}
          submitPath={`/events/${slug}/submit`}
          hackathonId={h.id}
          stageId={stage.id}
          projects={projects.map((p) => ({ id: p.id, slug: p.slug, name: p.currentVersion?.name ?? '', tagline: p.currentVersion?.shortDescription ?? '', imageUrl: p.currentVersion?.logoUrl ?? p.currentVersion?.coverUrl ?? null, maturity: p.currentVersion?.maturity ?? null, versionNumber: p.currentVersion?.number ?? 0, sealed: !!p.currentVersion?.sealedAt, members: p._count.members, submittedVersion: submittedTo(p.id), missing: p.currentVersion ? missingForSubmission(p.currentVersion) : [] }))}
          projectId={projectId}
          hackathonName={event.name}
          confirmation={selectedVersion && team ? { versionId: selectedVersion.id, updatedAt: selectedVersion.updatedAt.toISOString(), teamUserIds: team.team.map((m) => m.userId) } : null}
          teamNames={team?.team.map((m) => m.name) ?? []}
          projectLinks={selectedVersion ? [selectedVersion.websiteUrl, selectedVersion.videoUrl, ...selectedVersion.githubRepos, ...selectedVersion.demoLinks].filter((link): link is string => !!link) : []}
          submissionStatus={submission?.status ?? null}
          submittedAtLabel={entry && mine?.status === 'active' ? formatEventRange(entry.submittedAt, null, h.timezone) : null}
          draftShared={!!sharedDraft}
          canCreate={!only}
          tracks={h.tracks}
          sponsorPrizes={h.prizes.filter((p) => p.kind === 'sponsor').map(({ id, title, sponsor, amount, description, eligibilityHint }) => ({ id, title, sponsor, amount, description, eligibilityHint }))}
          initialSponsorPrizeIds={mine?.sponsorPrizeIds ?? []}
          teamRegistration={team && <TeamRegistration {...team} pendingInvites={pendingInvites} />}
          blockers={issues.blockers}
          warnings={issues.warnings}
          chooseTracks={canChooseTracks(idx === 0, mine?.trackIds)}
          requireTrackSelection={h.requireTrackSelection && !mine}
          initialTrackIds={mine?.trackIds ?? []}
          fields={fields}
          initialAnswers={(entry?.answers as Record<string, unknown>) ?? {}}
          initialPreexisting={entry?.preexistingIdea ?? false}
          initialBuilt={entry?.builtDuringEvent ?? ''}
          submittedVersion={mine?.status === 'active' ? entry?.projectVersion.number ?? null : null}
          countries={COUNTRIES}
          defaultCountry={me?.country ?? null}
        />
      </div>
    </div>
  )
}

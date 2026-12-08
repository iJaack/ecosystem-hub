import { notFound } from 'next/navigation'
import { BackLink } from '@/components/back-link'
import { getManagedHackathon, getRegistrations } from '@/app/(site)/events/_lib/hackathons/queries'
import { managedSubmissionStatusLabel, registrationStatusLabel } from '@/app/(site)/events/_lib/hackathons/submission-presentation'
import type { SubmittedMember } from '@/app/(site)/events/_lib/hackathons/submission-team'
import { AnswerList } from '@/components/answer-fields'
import { BuiltDuringEvent } from '@/components/built-during-event'
import { ProjectVersionView } from '@/components/project-version-view'
import { SectionCard } from '@/components/section-card'
import { StatusPill } from '@/components/status-pill'
import { formatEventRange } from '@/lib/dates'
import { prisma } from '@/lib/db'
import { requireUser } from '@/lib/guards'
import { fromParam } from '@/lib/params'
import { SubmissionTeamEditor } from '../../_components/submission-team-editor'

export const metadata = { title: 'Submission' }

export default async function SubmissionPage({ params, searchParams }: { params: Promise<{ id: string; submissionId: string }>; searchParams: Promise<{ from?: string | string[] }> }) {
  const user = await requireUser()
  const { id, submissionId } = await params
  const h = await getManagedHackathon(id, user)
  if (!h) notFound()
  const s = await prisma.submission.findFirst({
    where: { id: submissionId, hackathonId: h.id },
    include: { entries: { include: { projectVersion: true, assignments: { include: { judge: { select: { email: true, user: { select: { name: true } } } }, review: true } } } } },
  })
  if (!s) notFound()
  const registrations = await getRegistrations(h.id, s.entries.flatMap((entry) => (entry.teamSnapshot as SubmittedMember[]).map((m) => m.userId)))
  const corrections = await prisma.projectActivity.findMany({
    where: { projectId: s.projectId, program: 'hackathon', targetId: h.id, event: 'team_corrected' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20,
    select: { id: true, createdAt: true, targetName: true, reason: true },
  })
  return (
    <div className="space-y-8">
      <BackLink href={`/manage/hackathons/${h.id}/submissions${fromParam((await searchParams).from)}`}>Submissions</BackLink>
      <p><StatusPill tone={s.status === 'active' ? 'success' : s.status === 'disqualified' ? 'danger' : 'neutral'}>{managedSubmissionStatusLabel(s.status)}</StatusPill></p>
      {h.stages.map((st) => {
        const e = s.entries.find((x) => x.stageId === st.id)
        if (!e) return null
        const team = e.teamSnapshot as SubmittedMember[]
        const showScores = !!st.judgingClosedAt
        return (
          <SectionCard key={st.id} title={`${st.name} - version ${e.projectVersion.number}`} actions={e.advancedAt ? <StatusPill tone="success">Advanced</StatusPill> : undefined}>
            <div className="mb-6 space-y-3">
              <h3 className="text-sm font-medium">Submitted team</h3>
              <ul className="flex flex-wrap gap-3 text-sm">
                {team.map((m) => <li key={m.userId} className="flex items-center gap-2">{m.name}<StatusPill tone={registrations.get(m.userId) === 'active' ? 'success' : 'warning'}>{registrationStatusLabel(registrations.get(m.userId))}</StatusPill></li>)}
              </ul>
              {s.status === 'active' && <SubmissionTeamEditor hackathonId={h.id} entryId={e.id} stageLabel={`${st.name} (${h.stages.indexOf(st) + 1})`} members={team} />}
            </div>
            <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
              <div className="min-w-0 space-y-8">
                <ProjectVersionView version={e.projectVersion} />
                <div className="mt-8"><BuiltDuringEvent preexisting={e.preexistingIdea} text={e.builtDuringEvent} /></div>
                <AnswerList fields={st.fields} answers={e.answers as Record<string, unknown>} />
              </div>
              <aside>
                <h3 className="mb-3 text-sm text-fg-muted">Reviews</h3>
                <ul className="space-y-3 text-sm">
                  {e.assignments.map((a) => (
                    <li key={a.id} className="rounded-lg border border-line p-3">
                      <div className="flex justify-between gap-2">
                        <span className="truncate text-fg-heading">{a.judge.user?.name ?? a.judge.email}</span>
                        {a.review?.conflictDeclared ? <StatusPill tone="warning">Conflict</StatusPill> : a.review?.submittedAt ? (showScores ? <span className="tabular-nums">{a.review.total}</span> : <StatusPill tone="success">Done</StatusPill>) : <StatusPill>Pending</StatusPill>}
                      </div>
                      {showScores && a.review?.submittedAt && !a.review.conflictDeclared && (
                        <dl className="mt-2 space-y-1 text-fg-muted">
                          {st.criteria.map((c) => (
                            <div key={c.id} className="flex justify-between gap-2">
                              <dt className="truncate">{c.name}</dt>
                              <dd className="tabular-nums">{(a.review!.scores as Record<string, number>)[c.id] ?? '-'}<span className="text-fg-faint">/{st.scaleMax}</span></dd>
                            </div>
                          ))}
                        </dl>
                      )}
                      {showScores && a.review?.comment && <p className="mt-2 whitespace-pre-wrap text-fg-muted">{a.review.comment}</p>}
                    </li>
                  ))}
                  {e.assignments.length === 0 && <li className="text-fg-muted">No judges assigned yet.</li>}
                </ul>
                {!showScores && e.assignments.length > 0 && <p className="mt-3 text-xs text-fg-faint">Scores are revealed when you close judging for this stage.</p>}
              </aside>
            </div>
          </SectionCard>
        )
      })}
      {corrections.length > 0 && <SectionCard title="Recent team corrections" description="Only organisers can see the correction reasons.">
        <ul className="space-y-3 text-sm">
          {corrections.map((c) => <li key={c.id}>
            <p className="text-fg-muted">{c.targetName} · {formatEventRange(c.createdAt, null, h.timezone)}</p>
            <p className="whitespace-pre-wrap">{c.reason}</p>
          </li>)}
        </ul>
      </SectionCard>}
    </div>
  )
}

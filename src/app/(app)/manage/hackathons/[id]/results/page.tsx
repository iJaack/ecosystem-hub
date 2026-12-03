import { notFound } from 'next/navigation'
import { Download, Trophy } from 'lucide-react'
import { getManagedHackathon, getStageJudging, listAwardableSubmissions } from '@/app/(site)/events/_lib/hackathons/queries'
import { rankEntries } from '@/app/(site)/events/_lib/hackathons/judging'
import { placeTitle, prizePlaces } from '@/app/(site)/events/_lib/hackathons/rules'
import { enteredPrize } from '@/app/(site)/events/_lib/hackathons/sponsor-prizes'
import { SectionCard } from '@/components/section-card'
import { Button } from '@/components/ui/button'
import { requireUser } from '@/lib/guards'
import { AwardSelect, PublishResultsButton } from '../_components/results-controls'

export const metadata = { title: 'Results' }

export default async function ResultsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser()
  const h = await getManagedHackathon((await params).id, user)
  if (!h) notFound()
  const last = h.stages.at(-1)
  const [judged, awardable] = await Promise.all([last ? getStageJudging(last.id) : [], listAwardableSubmissions(h.id)])
  const entries = judged.filter((e) => e.submission.status === 'active')
  const ranked = last?.judgingClosedAt
    ? rankEntries(entries.map((e) => ({ entryId: e.id, submittedAt: e.submittedAt, totals: e.assignments.flatMap((a) => (a.review?.submittedAt && !a.review.conflictDeclared && a.review.total != null ? [a.review.total] : [])) })))
    : entries.map((e) => ({ entryId: e.id, rank: null, mean: null }))
  const byId = new Map(entries.map((e) => [e.id, e]))
  const inLast = new Set(entries.map((e) => e.submission.id))
  // Overall prizes: teams of the last stage, ranked. Track and sponsor prizes also include entrants from earlier stages.
  const options = (prize: (typeof h.prizes)[number]) => [
    ...ranked
      .map((r) => byId.get(r.entryId)!)
      .filter((e) => enteredPrize(e.submission, prize))
      .map((e) => {
        const r = ranked.find((x) => x.entryId === e.id)!
        return { id: e.submission.id, label: `${r.rank ? `#${r.rank} ` : ''}${e.projectVersion.name}${r.mean != null ? ` (${r.mean})` : ''}` }
      }),
    ...(prize.trackId || prize.kind === 'sponsor'
      ? awardable
          .filter((s) => !inLast.has(s.id) && enteredPrize(s, prize) && s.entries[0])
          .map((s) => ({ id: s.id, label: `${s.entries[0]!.projectVersion.name} (left in ${s.entries[0]!.stage.name})` }))
      : []),
  ]
  // An awardee disqualified (or withdrawn) later is no longer an option - keep it visible so it can be cleared.
  const withCurrent = (opts: { id: string; label: string }[], current?: string) =>
    current && !opts.some((o) => o.id === current) ? [...opts, { id: current, label: '(disqualified)' }] : opts
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-fg-muted">
          {last?.judgingClosedAt ? `Teams from ${last.name}, best first.` : `Close judging of ${last?.name ?? 'the last stage'} to see the ranking here.`} Results appear on the public page once published.
        </p>
        <div className="flex gap-2">
          <Button asChild variant="outline"><a href={`/manage/hackathons/${h.id}/export.csv`}><Download aria-hidden /> Export CSV</a></Button>
          <PublishResultsButton hackathonId={h.id} published={!!h.resultsPublishedAt} />
        </div>
      </div>
      {h.prizes.length === 0 ? (
        <p className="text-fg-muted">Add prizes under Tracks &amp; prizes first.</p>
      ) : (
        <SectionCard title="Prizes">
          <ul className="divide-y divide-line">
            {h.prizes.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Trophy className="size-4 shrink-0 text-brand" aria-hidden />
                  <div className="min-w-0">
                    <p className="truncate text-fg-heading">{p.title}{p.amount && <span className="text-fg-muted"> - {p.amount}</span>}</p>
                    <p className="text-xs text-fg-muted">{p.kind === 'sponsor' ? p.sponsor : p.trackId ? h.tracks.find((t) => t.id === p.trackId)?.name : 'Overall'}</p>
                  </div>
                </div>
                <div className="flex flex-col gap-2 sm:w-96">
                  {prizePlaces(p).map((place) => (
                    <AwardSelect key={place} hackathonId={h.id} prizeId={p.id} placement={place} label={p.placementTo ? placeTitle(place) : undefined} value={p.awards.find((a) => a.placement === place)?.submissionId ?? null} options={withCurrent(options(p), p.awards.find((a) => a.placement === place)?.submissionId)} />
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
    </div>
  )
}

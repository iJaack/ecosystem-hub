import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getManagedHackathon, getRegistrations, listSubmissions } from '@/app/(site)/events/_lib/hackathons/queries'
import { sponsorPrizeLabel } from '@/app/(site)/events/_lib/hackathons/sponsor-prizes'
import { managedSubmissionStatusLabel } from '@/app/(site)/events/_lib/hackathons/submission-presentation'
import type { SubmittedMember } from '@/app/(site)/events/_lib/hackathons/submission-team'
import { unregisteredMembers } from '@/app/(site)/events/_lib/hackathons/submissions'
import { canEditProject } from '@/app/(app)/projects/_lib/rules'
import { DataTable, type DataTableRow } from '@/components/data-table'
import { FilterChip } from '@/components/filter-chip'
import { Pager } from '@/components/layout/pager'
import { SearchForm } from '@/components/layout/search-form'
import { StatusPill } from '@/components/status-pill'
import { Button } from '@/components/ui/button'
import { requireUser } from '@/lib/guards'
import { pageParam, sortParams, textParam, withFrom } from '@/lib/params'
import { PROJECT_MATURITY, type ProjectMaturity } from '@/lib/project-maturity'
import { compareSortValues } from '@/lib/table-sort'
import { SubmissionStatusButton } from '../_components/submission-controls'

export const metadata = { title: 'Submissions' }

const PAGE_SIZE = 20

export default async function SubmissionsPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ q?: string | string[]; track?: string | string[]; sponsor?: string | string[]; page?: string | string[]; sort?: string | string[]; dir?: string | string[] }>
}) {
  const user = await requireUser()
  const h = await getManagedHackathon((await params).id, user)
  if (!h) notFound()
  const sp = await searchParams
  const q = textParam(sp.q)
  const page = pageParam(sp.page)
  const filters = { track: textParam(sp.track), sponsor: textParam(sp.sponsor) }
  const sponsorPrizes = h.prizes.filter((p) => p.kind === 'sponsor')
  const subs = await listSubmissions(h.id, q, filters)
  // A team may submit with members who aren't registered (or not approved) - flag them here.
  const teams = new Map(subs.map((s) => [s.id, (s.entries.at(-1)?.teamSnapshot as SubmittedMember[] | undefined)
    ?? s.project.members.filter((m) => canEditProject(m.role)).map((m) => ({ userId: m.userId, name: m.user.name }))]))
  const registrations = await getRegistrations(h.id, [...teams.values()].flatMap((team) => team.map((m) => m.userId)))
  const trackName = (id: string) => h.tracks.find((t) => t.id === id)?.name
  const columns = [
    { key: 'project', label: 'Project', sortable: true, hideable: false },
    { key: 'team', label: 'Team', sortable: true },
    { key: 'maturity', label: 'Project stage', sortable: true },
    ...h.stages.map((st) => ({ key: `stage-${st.id}`, label: st.name, sortable: true, className: 'whitespace-nowrap' })),
    { key: 'status', label: 'Status', sortable: true },
    { key: 'actions', label: '', hideable: false, className: 'text-right' },
  ]
  // 'createdAt' = no column highlighted, submission order (as loaded).
  const sort = sortParams(sp, ['createdAt', ...columns.filter((c) => c.sortable).map((c) => c.key)], { key: 'createdAt', dir: 'asc' })
  const listParams = { ...filters, q, sort: sort.key, dir: sort.dir }
  const filterHref = (next: typeof filters) => {
    const qs = new URLSearchParams(Object.entries({ ...listParams, ...next }).filter((e): e is [string, string] => !!e[1]))
    return `?${qs}`
  }
  const exportParams = new URLSearchParams(Object.entries({ ...filters, q }).filter((e): e is [string, string] => !!e[1]))
  const rows: DataTableRow[] = subs.map((s) => {
    const roster = teams.get(s.id) ?? []
    const team = roster.map((m) => m.name).join(', ')
    const unregistered = unregisteredMembers({ team: roster, registrations })
    // Stage of the version the team submitted last (what judges see), not the live draft.
    const maturity = PROJECT_MATURITY[s.entries.at(-1)?.projectVersion.maturity as ProjectMaturity]?.label
    const entries = h.stages.map((st) => [st.id, s.entries.find((x) => x.stageId === st.id)] as const)
    return {
      id: s.id,
      // Stage sort: advanced first, then submitted, then missing.
      sort: { project: s.project.currentVersion?.name, team, maturity, status: s.status, ...Object.fromEntries(entries.map(([id, e]) => [`stage-${id}`, e ? (e.advancedAt ? 2 : 1) : null])) },
      cells: {
        project: (
          <>
            <Link href={withFrom(`/manage/hackathons/${h.id}/submissions/${s.id}`, { ...listParams, page: String(page) })} className="text-fg-heading hover:underline">{s.project.currentVersion?.name}</Link>
            <div className="text-xs text-fg-muted">{s.trackIds.map(trackName).filter(Boolean).join(', ')}</div>
            {s.sponsorPrizeIds.length > 0 && <div className="text-xs text-fg-muted">{sponsorPrizes.filter((p) => s.sponsorPrizeIds.includes(p.id)).map(sponsorPrizeLabel).join(', ')}</div>}
          </>
        ),
        team: unregistered.length ? <>{team}<div className="mt-1"><StatusPill tone="warning">Not registered: {unregistered.join(', ')}</StatusPill></div></> : team,
        maturity: maturity ?? <span className="text-fg-faint">-</span>,
        ...Object.fromEntries(entries.map(([id, e]) => [`stage-${id}`, e ? <>v{e.projectVersion.number}{e.advancedAt && <StatusPill tone="success" className="ml-2">Advanced</StatusPill>}</> : <span className="text-fg-faint">-</span>])),
        status: <StatusPill tone={s.status === 'active' ? 'success' : s.status === 'disqualified' ? 'danger' : 'neutral'}>{managedSubmissionStatusLabel(s.status)}</StatusPill>,
        actions: <SubmissionStatusButton hackathonId={h.id} submissionId={s.id} status={s.status} />,
      },
    }
  })
  // ponytail: sorts + pages in memory so team/stage sorts work across pages; move to SQL if a hackathon gets thousands of submissions.
  if (sort.key !== 'createdAt') rows.sort((a, b) => compareSortValues(a.sort?.[sort.key], b.sort?.[sort.key], sort.dir))
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  return (
    <section className="min-w-0">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchForm className="mb-0 flex-1 basis-56" q={q} placeholder="Search project or team member" keep={Object.fromEntries(Object.entries({ track: filters.track, sponsor: filters.sponsor, ...((sort.key !== 'createdAt' || sort.dir !== 'asc') && { sort: sort.key, dir: sort.dir }) }).filter((e): e is [string, string] => !!e[1]))} />
        <Button asChild variant="outline"><a href={`/manage/hackathons/${h.id}/export.csv?${exportParams}`}>Export CSV</a></Button>
      </div>
      {(h.tracks.length > 0 || filters.track) && <div role="group" aria-label="Track filter" className="mb-3 flex flex-wrap gap-2">
        <FilterChip href={filterHref({ ...filters, track: undefined })} active={!filters.track}>All tracks</FilterChip>
        <FilterChip href={filterHref({ ...filters, track: 'none' })} active={filters.track === 'none'}>No track</FilterChip>
        {h.tracks.map((t) => <FilterChip key={t.id} href={filterHref({ ...filters, track: t.id })} active={filters.track === t.id}>{t.name}</FilterChip>)}
      </div>}
      {(sponsorPrizes.length > 0 || filters.sponsor) && <div role="group" aria-label="Sponsor prize filter" className="mb-4 flex flex-wrap gap-2">
        <FilterChip href={filterHref({ ...filters, sponsor: undefined })} active={!filters.sponsor}>All sponsor prizes</FilterChip>
        {sponsorPrizes.map((p) => <FilterChip key={p.id} href={filterHref({ ...filters, sponsor: p.id })} active={filters.sponsor === p.id}>{sponsorPrizeLabel(p)}</FilterChip>)}
      </div>}
      <DataTable id="manage-submissions" total={rows.length} noun={['project', 'projects']} sort={sort} empty={page > 1 && shown.length === 0 ? 'Nothing on this page.' : q || filters.track || filters.sponsor ? 'No submissions found.' : 'No submissions yet.'} columns={columns} rows={shown} />
      <Pager page={page} hasMore={rows.length > page * PAGE_SIZE} params={listParams} total={rows.length} pageSize={PAGE_SIZE} empty={shown.length === 0} />
    </section>
  )
}

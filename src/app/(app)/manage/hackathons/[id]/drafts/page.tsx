import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getManagedHackathon, listManagedDrafts } from '@/app/(site)/events/_lib/hackathons/queries'
import { BackLink } from '@/components/back-link'
import { DataTable } from '@/components/data-table'
import { Pager } from '@/components/layout/pager'
import { SectionCard } from '@/components/section-card'
import { formatEventRange } from '@/lib/dates'
import { requireUser } from '@/lib/guards'
import { pageParam, withFrom } from '@/lib/params'

export const metadata = { title: 'Not submitted', robots: { index: false } }
const PAGE_SIZE = 20

export default async function DraftListPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ page?: string | string[] }>
}) {
  const h = await getManagedHackathon((await params).id, await requireUser())
  if (!h) notFound()
  const page = pageParam((await searchParams).page)
  const { drafts, total } = await listManagedDrafts(h.id, (page - 1) * PAGE_SIZE, PAGE_SIZE)
  return (
    <div>
      <BackLink href={`/manage/hackathons/${h.id}/submissions`}>Submissions</BackLink>
      <SectionCard title="Not submitted" description="Projects teams explicitly shared with organisers but never submitted. Judges cannot see these drafts.">
        <DataTable id="manage-hackathon-drafts" total={total} noun={['draft', 'drafts']} empty={page > 1 ? 'Nothing on this page.' : 'No shared drafts.'}
          columns={[{ key: 'name', label: 'Project', hideable: false }, { key: 'shared', label: 'Shared with organisers' }]}
          rows={drafts.map((d) => ({ id: d.projectId, cells: {
            name: <Link href={withFrom(`/manage/hackathons/${h.id}/drafts/${d.projectId}`, { page: String(page) })} className="inline-flex min-h-11 items-center text-fg-heading hover:underline">{d.project.currentVersion?.name ?? 'Untitled project'}</Link>,
            shared: formatEventRange(d.createdAt, null, h.timezone),
          } }))}
        />
        <Pager page={page} hasMore={total > page * PAGE_SIZE} params={{}} total={total} pageSize={PAGE_SIZE} empty={drafts.length === 0} />
      </SectionCard>
    </div>
  )
}

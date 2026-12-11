import type { Metadata } from 'next'
import Link from 'next/link'
import { Check, ChevronDown } from 'lucide-react'
import { GrantStatusPill } from '@/app/(site)/grants/_components/grant-status'
import { GRANT_REVIEW_PAGE_SIZE, listGrantReviewBatches, listReviewGrants } from '@/app/(site)/grants/_lib/queries'
import { GRANT_REVIEW_STATUSES, grantReviewBatch, grantReviewBatchStart, grantReviewParams } from '@/app/(site)/grants/_lib/review'
import { grantStatusLabels } from '@/app/(site)/grants/_lib/rules'
import { DataTable } from '@/components/data-table'
import { FilterChip } from '@/components/filter-chip'
import { PageHeader } from '@/components/layout/page-header'
import { Pager } from '@/components/layout/pager'
import { SearchForm } from '@/components/layout/search-form'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { requirePermission } from '@/lib/guards'
import { formatUtc } from '@/lib/dates'
import { withFrom } from '@/lib/params'

export const metadata: Metadata = { title: 'Grants' }

export default async function StaffGrantList({ searchParams }: { searchParams: Promise<Parameters<typeof grantReviewParams>[0]> }) {
  await requirePermission('grants.review')
  const { status, q, batch, page } = grantReviewParams(await searchParams)
  const [{ rows, total }, batches] = await Promise.all([listReviewGrants({ status, q, batch, page }), listGrantReviewBatches()])
  const params = { status, q, batch, page: page > 1 ? String(page) : undefined }
  const batchStart = grantReviewBatchStart(batch)
  const batchLabel = batchStart === undefined ? 'All batches' : grantReviewBatch(batchStart).label
  function filterHref(statusFilter?: string, batchFilter?: string) {
    const query = new URLSearchParams()
    if (q) query.set('q', q)
    if (statusFilter) query.set('status', statusFilter)
    if (batchFilter) query.set('batch', batchFilter)
    return query.size ? `/admin/grants?${query}` : '/admin/grants'
  }
  const filters = [undefined, ...GRANT_REVIEW_STATUSES].map((filter) => ({
    label: filter ? grantStatusLabels[filter] : 'All',
    href: filterHref(filter, batch),
    active: filter === status,
  }))

  return (
    <>
      <PageHeader title="Grants" description="Review submitted Mini Grant applications and deliveries on approved milestones." />
      <div className="@container mb-4">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <SearchForm q={q} placeholder="Search project or applicant" keep={{ ...(status && { status }), ...(batch && { batch }) }} className="mb-0 min-w-0 max-w-none flex-1 basis-56" />
          <nav aria-label="Filter by application status" className="hidden shrink-0 items-center gap-2 whitespace-nowrap @min-[56rem]:flex">
            {filters.map(({ href, label, active }) => <FilterChip key={href} href={href} active={active}>{label}</FilterChip>)}
          </nav>
          <div className="max-w-[45%] shrink-0 @min-[56rem]:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="min-h-11 max-w-full px-3 sm:px-4">
                  <span className="min-w-0 truncate">Status: {status ? grantStatusLabels[status] : 'All'}</span>
                  <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                {filters.map(({ href, label, active }) => (
                  <DropdownMenuItem key={href} asChild className="min-h-10">
                    <Link href={href} aria-current={active ? 'true' : undefined}>
                      <Check aria-hidden className={active ? undefined : 'invisible'} /> {label}
                    </Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" aria-label={`Review batch: ${batchLabel}`} className="min-h-11 shrink-0 px-3 sm:px-4">
                {batch ? `Batch: ${batchLabel}` : batchLabel}<ChevronDown aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-72 min-w-44 overflow-y-auto">
              {[{ value: undefined, label: 'All batches' }, ...batches].map(({ value, label }) => (
                <DropdownMenuItem key={label} asChild className="min-h-11">
                  <Link href={filterHref(status, value)} aria-current={value === batch ? 'true' : undefined}>
                    <Check aria-hidden className={value === batch ? undefined : 'invisible'} /> {label}
                  </Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <DataTable
        id="admin-grants"
        total={total}
        noun={['application', 'applications']}
        empty={total > 0 ? 'No applications on this page.' : q || status || batch ? 'No applications match these filters.' : 'No submitted applications yet.'}
        columns={[
          { key: 'project', label: 'Project', hideable: false },
          { key: 'batch', label: 'Review batch' },
          { key: 'applicant', label: 'Applicant' },
          { key: 'status', label: 'Status' },
          { key: 'submitted', label: 'Submitted (UTC)' },
        ]}
        rows={rows.map((grant) => ({
          id: grant.id,
          label: grant.projectName,
          cells: {
            project: <Link href={withFrom(`/admin/grants/applications/${grant.id}`, params)} className="text-fg-heading hover:underline">{grant.projectName}</Link>,
            batch: <span className="whitespace-nowrap">{grant.batch.label}</span>,
            applicant: grant.applicantName,
            status: <GrantStatusPill status={grant.status} />,
            submitted: grant.submittedAt ? <time dateTime={grant.submittedAt.toISOString()}>{formatUtc(grant.submittedAt)}</time> : '-',
          },
        }))}
      />
      <Pager page={page} hasMore={page * GRANT_REVIEW_PAGE_SIZE < total} params={{ status, q, batch }} total={total} pageSize={GRANT_REVIEW_PAGE_SIZE} empty={rows.length === 0} />
    </>
  )
}

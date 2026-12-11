import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { notFound } from 'next/navigation'
import { GrantDecisionButtons } from '@/app/(site)/grants/_components/case-actions'
import { GrantCaseDetails, GrantDecisionHistory } from '@/app/(site)/grants/_components/grant-case'
import { GrantStatusPill } from '@/app/(site)/grants/_components/grant-status'
import { canReviewGrantProject, getNextReviewGrant, getReviewGrant } from '@/app/(site)/grants/_lib/queries'
import { grantReviewParams, grantReviewStageLabels } from '@/app/(site)/grants/_lib/review'
import { canReviewGrant, grantStatusLabels } from '@/app/(site)/grants/_lib/rules'
import { PROJECT_ROLES, type ProjectRole } from '@/app/(app)/projects/_lib/rules'
import { BackLink } from '@/components/back-link'
import { PageHeader } from '@/components/layout/page-header'
import { ProjectVersionView } from '@/components/project-version-view'
import { SectionCard } from '@/components/section-card'
import { StatusPill } from '@/components/status-pill'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatUtc } from '@/lib/dates'
import { prisma } from '@/lib/db'
import { requirePermission } from '@/lib/guards'
import { fromParam } from '@/lib/params'

export const metadata: Metadata = { title: 'Review grant application' }

export default async function StaffGrantPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ from?: string | string[] }>
}) {
  const reviewer = await requirePermission('grants.review')
  const [{ id }, { from }] = await Promise.all([params, searchParams])
  const grant = await getReviewGrant(id)
  if (!grant) notFound()
  const canAct = await canReviewGrantProject(prisma, grant, reviewer.id)
  const backQuery = fromParam(from)
  const fromQuery = new URLSearchParams(backQuery)
  const context = grantReviewParams(Object.fromEntries(fromQuery))
  const winnersQuery = new URLSearchParams(fromQuery)
  winnersQuery.set('stage', 'winners')
  winnersQuery.delete('status')
  winnersQuery.delete('page')
  const latestDecision = grant.decisions[0]
  const next = canAct && grant.submittedAt && latestDecision?.outcome === grant.status
    ? await getNextReviewGrant({ id, submittedAt: grant.submittedAt, reviewerId: reviewer.id, ...context })
    : null
  const nextHref = next && `/admin/grants/applications/${next.id}${backQuery ? `?from=${encodeURIComponent(backQuery)}` : ''}`
  const reviewAt = canAct && canReviewGrant(grant.status) ? grant.submittedAt : null

  return (
    <>
      <BackLink href={'/admin/grants' + backQuery}>{context.stage === 'applications' ? 'Grant applications' : grantReviewStageLabels[context.stage]}</BackLink>
      <PageHeader title={grant.projectName} description={`Mini Grant application from ${grant.applicantName}`}>
        {grant.status === 'CHANGES_REQUESTED' ? <StatusPill tone="warning">Awaiting applicant reply</StatusPill> : <GrantStatusPill status={grant.status} />}
        {canAct && grant.shortlistedAt && <Badge variant="secondary">Shortlisted</Badge>}
      </PageHeader>
      <div className="mb-5 space-y-3 empty:hidden">
        {grant.submittedAt && <p className="text-sm text-fg-muted">Submitted <time dateTime={grant.submittedAt.toISOString()}>{formatUtc(grant.submittedAt)}</time></p>}
        {reviewAt && <GrantDecisionButtons id={grant.id} submittedAt={reviewAt.toISOString()} shortlistedAt={grant.shortlistedAt?.toISOString() ?? null} winnersHref={`/admin/grants?${winnersQuery}`} />}
        {nextHref && <Button asChild><Link href={nextHref}>Next application to review <ArrowRight aria-hidden /></Link></Button>}
        {!canAct && <p className="text-fg-muted">{grant.applicantId === reviewer.id ? 'You cannot review your own application.' : 'You cannot review a grant for a project you belong to.'}</p>}
      </div>
      {/* One column: the admin shell leaves too little width for two. The decision buttons sit above, like on Tooling. */}
      <div className="space-y-5">
        <SectionCard title="Team" description="Current project members.">
          <ul className="flex flex-wrap gap-2">
            {grant.team.map((member) => (
              <li key={member.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm">
                <span className="text-fg-heading">{member.name}</span>
                <Badge variant="secondary">{PROJECT_ROLES[member.role as ProjectRole]?.label ?? member.role}</Badge>
                {member.id === grant.applicantId && <Badge variant="outline">Applicant</Badge>}
              </li>
            ))}
          </ul>
        </SectionCard>
        {grant.earlier.length > 0 && (
          <SectionCard title="Earlier applications" description="Other Mini Grant applications of this project, newest first.">
            <ol className="space-y-3">
              {grant.earlier.map((earlier) => (
                <li key={earlier.id} className="rounded-lg border border-line p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link href={`/admin/grants/applications/${earlier.id}`} className="text-fg-heading underline-offset-4 hover:underline">
                      {earlier.submittedAt ? `Submitted ${formatUtc(earlier.submittedAt)}` : 'Not submitted'}
                    </Link>
                    <GrantStatusPill status={earlier.status} />
                  </div>
                  {earlier.latestDecision && (
                    <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-fg-muted">
                      {grantStatusLabels[earlier.latestDecision.outcome]}: {earlier.latestDecision.note}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </SectionCard>
        )}
        {/* Reviewer names and internal notes only for reviewers who may act: a recused team member never sees them. */}
        <GrantDecisionHistory grant={grant} decisionReviewers={canAct ? grant.decisionReviewers : undefined} decisionNotes={canAct ? grant.decisionNotes : undefined} />
        {grant.submittedProject && (
          <SectionCard title="Submitted Hub project" description={`Version ${grant.submittedProject.number}. Later project edits are not shown here.`}>
            <ProjectVersionView version={grant.submittedProject} />
          </SectionCard>
        )}
        <GrantCaseDetails grant={grant} staff canAct={canAct} deliveryReviewers={canAct ? grant.deliveryReviewers : undefined} deliveryNotes={canAct ? grant.deliveryNotes : undefined} />
      </div>
    </>
  )
}

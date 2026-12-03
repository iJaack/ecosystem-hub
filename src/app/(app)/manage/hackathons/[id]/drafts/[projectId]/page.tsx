import { notFound } from 'next/navigation'
import { getManagedDraft, getManagedHackathon } from '@/app/(site)/events/_lib/hackathons/queries'
import { BackLink } from '@/components/back-link'
import { ProjectVersionView } from '@/components/project-version-view'
import { SectionCard } from '@/components/section-card'
import { requireUser } from '@/lib/guards'
import { fromParam } from '@/lib/params'

export const metadata = { title: 'Hackathon draft', robots: { index: false } }

export default async function DraftPage({ params, searchParams }: {
  params: Promise<{ id: string; projectId: string }>
  searchParams: Promise<{ from?: string | string[] }>
}) {
  const { id, projectId } = await params
  const h = await getManagedHackathon(id, await requireUser())
  if (!h) notFound()
  const draft = await getManagedDraft(h.id, projectId)
  if (!draft?.project.currentVersion) notFound()
  return (
    <div className="space-y-6">
      <BackLink href={`/manage/hackathons/${h.id}/drafts${fromParam((await searchParams).from)}`}>Not submitted</BackLink>
      <SectionCard title="Draft, not submitted" description="This is the project's current version. It can change and cannot be judged until submitted.">
        <p className="text-sm">Team: {draft.project.members.map((m) => m.user.name).join(', ')}</p>
      </SectionCard>
      <ProjectVersionView version={draft.project.currentVersion} />
    </div>
  )
}

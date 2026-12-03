import type { Metadata } from 'next'
import { PageHeader } from '@/components/layout/page-header'
import { COUNTRIES } from '@/lib/countries'
import { prisma } from '@/lib/db'
import { reportRejectedNext, requireUser } from '@/lib/guards'
import { textParam } from '@/lib/params'
import { safeNext } from '@/lib/safe-next'
import { ProjectForm } from '../_components/project-form'
import { projectRequirementsForReturn } from '../_lib/queries'

export const metadata: Metadata = { title: 'New project', robots: { index: false } }

export default async function NewProjectPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const user = await requireUser()
  const nextParam = textParam((await searchParams).next, 2000)
  await reportRejectedNext(nextParam)
  const next = nextParam ? safeNext(nextParam) : null
  const [me, optionalProjectFields] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.id }, select: { country: true } }),
    projectRequirementsForReturn(next),
  ])
  return (
    <div>
      <PageHeader title="New project" description="You can change everything later - each save becomes a new version." />
      <ProjectForm next={next} optionalProjectFields={optionalProjectFields} countries={COUNTRIES} defaultCountry={me?.country} />
    </div>
  )
}

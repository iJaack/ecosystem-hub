import 'server-only'
import type { OverviewSource } from '@/app/admin/_lib/overview'
import { can } from '@/lib/permissions'
import { getGrantReviewCounts } from './queries'

export const grantsOverview: OverviewSource[] = [{
  group: 'Grants',
  show: (user) => can(user, 'grants.review'),
  load: async () => {
    const { applications, evidence } = await getGrantReviewCounts()
    return { todos: [
      { label: 'Grant applications awaiting review', count: applications, href: '/admin/grants?status=SUBMITTED' },
      { label: 'Grant milestone deliveries awaiting review', count: evidence, href: '/admin/grants?stage=winners' },
    ] }
  },
}]

'use client'

import { setAward, setPrizePublished, setResultsPublished } from '@/app/(site)/events/_lib/hackathons/judging-actions'
import { NativeSelect } from '@/components/ui/native-select'
import { Button } from '@/components/ui/button'
import { useActionToast } from '@/hooks/use-action-toast'

/** One winner slot; a range prize renders one per place, labelled with the place. */
export function AwardSelect({ hackathonId, prizeId, placement, label, value, options }: { hackathonId: string; prizeId: string; placement: number; label?: string; value: string | null; options: { id: string; label: string }[] }) {
  const { pending, run } = useActionToast()
  const select = (
    <NativeSelect
      aria-label={label ? `Winner, ${label}` : 'Winner'}
      disabled={pending}
      value={value ?? ''}
      onChange={(e) => run(() => setAward({ hackathonId, prizeId, placement, submissionId: e.target.value }), e.target.value ? 'Winner set. Publish this prize to announce the change.' : 'Winner cleared')}
      className="min-w-0 flex-1"
    >
      <option value="">No winner yet</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </NativeSelect>
  )
  if (!label) return <div className="flex">{select}</div>
  return (
    <div className="flex items-center gap-3">
      <span className="w-20 shrink-0 text-sm text-fg-muted">{label}</span>
      {select}
    </div>
  )
}

export function PublishResultsButton({ hackathonId, action, disabled }: { hackathonId: string; action: 'publish' | 'hide'; disabled: boolean }) {
  const { pending, run } = useActionToast()
  const published = action === 'publish'
  return (
    <Button variant={published ? 'default' : 'outline'} disabled={pending || disabled} onClick={() => run(() => setResultsPublished({ hackathonId, published }), published ? 'Awarded prizes published' : 'Results hidden')}>
      {published ? 'Publish all awarded prizes' : 'Hide all results'}
    </Button>
  )
}

export function PublishPrizeButton({ hackathonId, prizeId, prizeTitle, published, hasWinner }: { hackathonId: string; prizeId: string; prizeTitle: string; published: boolean; hasWinner: boolean }) {
  const { pending, run } = useActionToast()
  const label = published ? 'Hide this prize' : 'Publish this prize'
  return (
    <Button variant="outline" aria-label={`${label}: ${prizeTitle}`} disabled={pending || (!published && !hasWinner)} onClick={() => run(() => setPrizePublished({ hackathonId, prizeId, published: !published }), published ? 'Prize hidden' : 'Prize winner published')}>
      {label}
    </Button>
  )
}

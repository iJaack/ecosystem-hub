import { PlayCircle } from 'lucide-react'
import { videoPreview } from '@/lib/demo-video'

export function DemoVideoPreview({ url, allowLegacyLink = false }: { url: string | null; allowLegacyLink?: boolean }) {
  const video = url ? videoPreview(url) : null
  // Existing versions are immutable and may predate direct-video validation.
  const href = video?.url ?? (allowLegacyLink && /^https?:\/\//i.test(url ?? '') ? url : null)
  if (!href) return null
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-surface-1 p-4 hover:border-brand">
      <PlayCircle aria-hidden className="size-6 shrink-0 text-brand" />
      <span>
        <span className="block text-fg-heading">Demo video{video ? ` · ${video.provider}` : ''}</span>
        <span className="block text-xs text-fg-muted">Opens in a new tab</span>
      </span>
    </a>
  )
}

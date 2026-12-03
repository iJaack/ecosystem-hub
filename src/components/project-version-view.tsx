import { Code2, Globe } from 'lucide-react'
import type { ProjectVersion } from '@prisma/client'
import { DemoVideoPreview } from '@/components/demo-video-preview'
import { CopyButton } from '@/components/copy-button'
import { LightboxImage } from '@/components/image-lightbox'
import { Markdown } from '@/components/markdown'
import { SocialIcon, socialPlatform } from '@/components/social-icon'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { initials } from '@/lib/utils'
import { countryName, flagEmoji } from '@/lib/countries'
import { networkLabel } from '@/lib/project-networks'
import { PROJECT_MATURITY, type ProjectMaturity } from '@/lib/project-maturity'
import { socialLabel } from '@/lib/social-platforms'

type Tagged = { tag: string; url: string }
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '')
  } catch {
    return u
  }
}

function LinkButton({ href, icon, children }: { href: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer nofollow" className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg border border-line px-4 text-sm transition-colors hover:border-brand">
      {icon} <span className="truncate">{children}</span>
    </a>
  )
}

/**
 * Read-only rendering of one immutable project version (project page, submissions, judging, /tooling).
 * `hideCountry`: the country is where the team is based - pages that show no team data hide it. `titleAs="h1"` when the name is the page title.
 */
export function ProjectVersionView({ version: v, hideCountry = false, titleAs: Title = 'h2' }: { version: ProjectVersion; hideCountry?: boolean; titleAs?: 'h1' | 'h2' }) {
  const country = hideCountry ? null : v.country
  const websites = (v.websites as Tagged[]) ?? []
  const socials = (v.socials as Tagged[]) ?? []
  const addresses = (v.deployedAddresses as { tag: string; address: string; network?: string }[]) ?? []
  const maturity = PROJECT_MATURITY[v.maturity as ProjectMaturity] as (typeof PROJECT_MATURITY)[ProjectMaturity] | undefined
  const categories = v.categories.map((c) => (c === 'Other (Specify)' ? v.otherCategory : c)).filter(Boolean)
  const images = [...(v.coverUrl ? [v.coverUrl] : []), ...v.screenshots]
  return (
    <article className="space-y-8">
      {v.coverUrl && <LightboxImage images={images} index={0} label="Open cover image" className="aspect-video w-full rounded-xl border border-line object-cover" />}
      <header className="flex items-start gap-5">
        {v.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- own CDN upload
          <img src={v.logoUrl} alt="" className="size-16 shrink-0 rounded-2xl border border-line object-cover" />
        ) : (
          <span className="grid size-16 shrink-0 place-items-center rounded-2xl border border-line bg-surface-1 text-xl text-brand">{initials(v.name)}</span>
        )}
        <div className="min-w-0">
          <Title className="text-2xl sm:text-3xl">{v.name}</Title>
          <p className="mt-1 text-lg text-fg-muted">{v.shortDescription}</p>
          {(maturity || country || v.launchDate || categories.length > 0) && (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-fg-faint">
              {maturity && <Badge variant="outline" title={maturity.hint}>Stage: {maturity.label}</Badge>}
              {country && <span>{flagEmoji(country)} {countryName(country)}</span>}
              {v.launchDate && <span>Launched {new Date(v.launchDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</span>}
              {categories.join(' / ')}
            </p>
          )}
          {v.websiteUrl && (
            <a href={v.websiteUrl} target="_blank" rel="noreferrer nofollow" className={buttonVariants({ className: 'mt-3 max-w-full' })}>
              <Globe className="size-4 shrink-0" aria-hidden /> <span className="truncate">{host(v.websiteUrl)}</span>
            </a>
          )}
        </div>
      </header>

      {(v.githubRepos.length > 0 || v.demoLinks.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {v.githubRepos.map((u) => <LinkButton key={u} href={u} icon={socialPlatform(u) === 'github' ? <SocialIcon platform="github" className="size-4 shrink-0" /> : <Code2 className="size-4 shrink-0" aria-hidden />}>{host(u) === 'github.com' ? new URL(u).pathname.slice(1) : host(u)}</LinkButton>)}
          {v.demoLinks.map((u) => <LinkButton key={u} href={u} icon={<Globe className="size-4 shrink-0" aria-hidden />}>{host(u)}</LinkButton>)}
        </div>
      )}

      <DemoVideoPreview url={v.videoUrl} allowLegacyLink />

      {v.techStack.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Tech stack">
          {v.techStack.map((t) => <li key={t}><Badge variant="secondary" className="rounded-md">{t}</Badge></li>)}
        </ul>
      )}

      {v.fullDescription && <Markdown>{v.fullDescription}</Markdown>}

      {v.techDescription && (
        <section>
          <h3 className="mb-3 text-lg">How it&apos;s made</h3>
          <Markdown>{v.techDescription}</Markdown>
        </section>
      )}

      {v.screenshots.length > 0 && (
        <section>
          <h3 className="mb-3 text-lg">Screenshots</h3>
          <ul className="grid gap-3 sm:grid-cols-2">
            {v.screenshots.map((u, i) => (
              <li key={u}>
                <LightboxImage images={images} index={images.length - v.screenshots.length + i} label={`Open screenshot ${i + 1}`} className="aspect-video w-full rounded-lg border border-line object-cover transition-opacity hover:opacity-90" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {(addresses.length > 0 || websites.length > 0 || socials.length > 0) && (
        <dl className="grid gap-6 border-t border-line pt-6 text-sm sm:grid-cols-2">
          {addresses.length > 0 && (
            <div className="sm:col-span-2">
              <dt className="mb-2 text-fg-muted">Deployed contracts</dt>
              <dd className="space-y-1">
                {addresses.map((a) => <p key={a.address} className="flex items-center gap-3"><span className="w-28 shrink-0 truncate text-fg-faint">{a.tag || 'Contract'}</span>{a.network && <Badge variant="outline" className="shrink-0">{networkLabel(a.network)}</Badge>}<code className="min-w-0 truncate">{a.address}</code><CopyButton value={a.address} label={`Copy ${a.tag || 'contract'} address`} /></p>)}
              </dd>
            </div>
          )}
          {[[v.websiteUrl ? 'Other websites' : 'Websites', websites], ['Socials', socials]].map(([label, links]) =>
            (links as Tagged[]).length ? (
              <div key={label as string}>
                <dt className="mb-2 text-fg-muted">{label as string}</dt>
                <dd className="space-y-1">
                  {(links as Tagged[]).map((l) => (
                    <a key={l.url} href={l.url} target="_blank" rel="noreferrer nofollow" className="flex items-center gap-1.5 text-fg-body hover:text-fg-heading">
                      <SocialIcon platform={socialPlatform(l.url)} className="size-3.5 shrink-0 text-fg-muted" /> {socialLabel(l)}
                    </a>
                  ))}
                </dd>
              </div>
            ) : null,
          )}
        </dl>
      )}
    </article>
  )
}

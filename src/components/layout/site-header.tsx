import { Suspense } from 'react'
import Link from 'next/link'
import { getCurrentUser, type CurrentUser } from '@/lib/session'
import { getHackathonRoles } from '@/app/(site)/events/_lib/hackathons/queries'
import { isFlagOn } from '@/lib/flag-store'
import { can, holdsAny } from '@/lib/permissions'
import { Button } from '@/components/ui/button'
import { Logo } from './logo'
import { ThemeToggle } from './theme-toggle'
import { MobileNav } from './mobile-nav'
import { SignInLink } from './sign-in-link'
import { UserMenu, type UserMenuUser } from './user-menu'

/** What the account menu shows for `user`. */
async function userMenuUser(user: CurrentUser): Promise<UserMenuUser> {
  const [roles, showApplications] = await Promise.all([getHackathonRoles(user.id), isFlagOn('grants')])
  return { name: user.name, email: user.email, image: user.image, showAdmin: holdsAny(user), showJudging: !!roles.judge, showManage: !!roles.organizer || can(user, 'hackathons.manage'), showApplications }
}

/** Signed-in-only desktop links. */
async function SignedInLinks() {
  if (!(await getCurrentUser())) return null
  return (
    <>
      <span aria-hidden className="h-4 w-px bg-line" />
      <Link href="/dashboard" className="text-fg-muted transition-colors hover:text-fg-heading">Dashboard</Link>
      <Link href="/projects" className="text-fg-muted transition-colors hover:text-fg-heading">My Projects</Link>
    </>
  )
}

async function AccountMobileNav() {
  const [user, grantsOn] = await Promise.all([getCurrentUser(), isFlagOn('grants')])
  return <MobileNav signedIn={!!user} grantsOn={grantsOn} />
}

const grantsLinkClass = 'text-fg-muted transition-colors hover:text-fg-heading'

function ExternalGrantsLink() {
  return <a href="https://build.avax.network/grants" target="_blank" rel="noopener noreferrer" className={grantsLinkClass}>Grants</a>
}

async function GrantsLink() {
  return await isFlagOn('grants') ? <Link href="/grants" className={grantsLinkClass}>Grants</Link> : <ExternalGrantsLink />
}

/** Account menu, or sign-in links for guests. */
async function Account() {
  const user = await getCurrentUser()
  if (user) return <UserMenu user={await userMenuUser(user)} />
  return <GuestLinks />
}

function GuestLinks() {
  return (
    <>
      <SignInLink className="hidden h-10 items-center px-2 text-sm text-fg-muted transition-colors hover:text-fg-heading sm:flex">Sign in</SignInLink>
      <Button asChild size="sm" className="h-10 px-4">
        <SignInLink>Join</SignInLink>
      </Button>
    </>
  )
}

/** Static shell renders at once; the user-dependent parts stream in (getCurrentUser is cached per request, so they share one lookup). */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-50 h-16 border-b border-line bg-surface-0/80 backdrop-blur-md">
      <div className="container-page flex h-full items-center justify-between gap-4 lg:grid lg:grid-cols-[1fr_auto_1fr]">
        <Logo className="justify-self-start" />
        <nav aria-label="Main" className="hidden items-center gap-6 text-sm whitespace-nowrap lg:flex">
          <Link href="/events" className="text-fg-muted transition-colors hover:text-fg-heading">Events</Link>
          <Link href="/education" className="text-fg-muted transition-colors hover:text-fg-heading">Education</Link>
          <Link href="/ecosystem" className="text-fg-muted transition-colors hover:text-fg-heading">Ecosystem</Link>
          <Suspense fallback={<ExternalGrantsLink />}><GrantsLink /></Suspense>
          <Suspense fallback={null}><SignedInLinks /></Suspense>
        </nav>
        <div className="flex items-center gap-1 justify-self-end sm:gap-2">
          <Suspense fallback={<MobileNav signedIn={false} />}><AccountMobileNav /></Suspense>
          <ThemeToggle />
          {/* Placeholder = the guest links, invisible (not focusable): guests (most public visitors) get no layout shift. */}
          <Suspense fallback={<div aria-hidden className="invisible flex items-center gap-1 sm:gap-2"><GuestLinks /></div>}><Account /></Suspense>
        </div>
      </div>
    </header>
  )
}

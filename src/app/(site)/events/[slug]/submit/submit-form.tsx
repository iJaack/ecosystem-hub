'use client'

import { useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { ProjectForm } from '@/app/(app)/projects/_components/project-form'
import { buildAnswersSchema } from '@/app/(site)/events/_lib/hackathons/rules'
import type { SubmissionConfirmation } from '@/app/(site)/events/_lib/hackathons/submission-confirmation'
import { saveHackathonDraft, submitToStage } from '@/app/(site)/events/_lib/hackathons/submission-actions'
import { checkTrackSelection, MAX_SUBMISSION_TRACKS, submissionStatusLabel } from '@/app/(site)/events/_lib/hackathons/submissions'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { ConfirmButton } from '@/components/confirm-button'
import { ChipToggle } from '@/components/chip-toggle'
import { MAX_SPONSOR_PRIZES, sponsorPrizeLabel } from '@/app/(site)/events/_lib/hackathons/sponsor-prizes'
import { StatusPill } from '@/components/status-pill'
import { AnswerFields, type AnswerField, type Answers } from '@/components/answer-fields'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field } from '@/components/field'
import { Textarea } from '@/components/ui/textarea'
import { useActionToast } from '@/hooks/use-action-toast'
import { PROJECT_MATURITY, type ProjectMaturity } from '@/lib/project-maturity'
import { cn } from '@/lib/utils'

type ProjectOption = { id: string; slug: string; name: string; tagline: string; imageUrl: string | null; maturity: string | null; versionNumber: number; sealed: boolean; members: number; submittedVersion: number | null; missing: string[] }

type CountryProps = { countries: { code: string; name: string }[]; defaultCountry: string | null }

function NewProjectDialog({ onCreated, primary, countries, defaultCountry }: { onCreated: (id: string) => void; primary?: boolean } & CountryProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant={primary ? 'default' : 'outline'} size={primary ? 'default' : 'sm'}><Plus aria-hidden /> New project</Button>
      </DialogTrigger>
      {/* A long form: a stray tap outside or Escape must not close it and throw the input away. Cancel and the X still do. */}
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-5xl" onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Create it here - it’s selected for this submission when you save. Invite teammates from the project page.</DialogDescription>
        </DialogHeader>
        <ProjectForm
          countries={countries}
          defaultCountry={defaultCountry}
          onCancel={() => setOpen(false)}
          onSaved={({ id }) => {
            setOpen(false)
            onCreated(id)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

export function SubmitForm(props: {
  submitPath: string
  hackathonName: string
  confirmation: SubmissionConfirmation | null
  teamNames: string[]
  projectLinks: string[]
  hackathonId: string
  stageId: string
  submissionStatus: string | null
  submittedAtLabel: string | null
  draftShared: boolean
  projects: ProjectOption[]
  /** Selected project (`?project=`); the page re-renders with its existing submission. */
  projectId: string
  /** false = the project is fixed (advanced team, or one submission per person). */
  canCreate: boolean
  /** teamIssues of the selected project: `blockers` = the server will refuse (team size), `warnings` = it won't (unregistered teammates). */
  /** Server-rendered registration status of the selected project's team. */
  teamRegistration?: ReactNode
  blockers: string[]
  warnings: string[]
  tracks: { id: string; name: string }[]
  sponsorPrizes: { id: string; title: string; sponsor: string | null; amount: string | null; description: string | null; eligibilityHint: string | null }[]
  initialSponsorPrizeIds: string[]
  chooseTracks: boolean
  requireTrackSelection: boolean
  initialTrackIds: string[]
  fields: AnswerField[]
  initialAnswers: Answers
  initialPreexisting: boolean
  initialBuilt: string
  submittedVersion: number | null
} & CountryProps) {
  const router = useRouter()
  const projectId = props.projectId
  const setProjectId = (id: string) => router.replace(`${props.submitPath}?project=${encodeURIComponent(id)}`, { scroll: false })
  const [trackIds, setTrackIds] = useState(props.initialTrackIds)
  const [sponsorPrizeIds, setSponsorPrizeIds] = useState(props.initialSponsorPrizeIds)
  const [answers, setAnswers] = useState<Answers>(props.initialAnswers)
  const [preexistingIdea, setPreexisting] = useState(props.initialPreexisting)
  const [builtDuringEvent, setBuilt] = useState(props.initialBuilt)
  const { pending, run } = useActionToast()
  const project = props.projects.find((p) => p.id === projectId)
  const submitButton = useRef<HTMLButtonElement>(null)
  const [preview, setPreview] = useState<{ confirmation: SubmissionConfirmation; name: string; number: number; teamNames: string[]; links: string[] } | null>(null)
  const back = encodeURIComponent(`${props.submitPath}?project=${projectId}`)

  if (!props.projects.length) {
    return (
      <div className="text-center">
        <p className="text-fg-body">You need a project to submit. Create one - your teammates join it by invite.</p>
        <div className="mt-6"><NewProjectDialog primary onCreated={setProjectId} countries={props.countries} defaultCountry={props.defaultCountry} /></div>
      </div>
    )
  }

  return (
    <>
    <form
      className="grid gap-10"
      onSubmit={(e) => {
        // The "New project" dialog and its milestone dialogs are React children of this form: their submit
        // events bubble up here through the portal and would submit the selected project too.
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        if (props.chooseTracks) {
          const tracks = checkTrackSelection(trackIds, props.tracks.map((t) => t.id), props.requireTrackSelection)
          if (!tracks.ok) return void toast.error(tracks.reason)
        }
        if (!project || !props.confirmation || props.submissionStatus === 'disqualified') return
        const parsed = buildAnswersSchema(props.fields).safeParse(answers)
        if (!parsed.success) {
          const issue = parsed.error.issues[0]
          const control = document.getElementById(`ans-${String(issue?.path[0])}`)
          if (control instanceof HTMLFieldSetElement) control.querySelector('button')?.focus()
          else control?.focus()
          return void toast.error(issue?.message ?? 'Check your answers')
        }
        if (preexistingIdea && !builtDuringEvent.trim()) {
          document.getElementById('built')?.focus()
          return void toast.error('Explain what you built during the hackathon')
        }
        setPreview({ confirmation: props.confirmation, name: project.name, number: project.versionNumber, teamNames: props.teamNames, links: props.projectLinks })
      }}
    >
      {project && <div role="status" className="rounded-lg border border-line p-4 text-sm">
        <p className="font-medium text-fg-heading">{submissionStatusLabel(props.submissionStatus, props.submittedAtLabel)}</p>
        {props.draftShared && <p className="mt-1 text-fg-muted">Shared with organisers only. Judges cannot see this draft.</p>}
      </div>}
      <fieldset>
        <div className="mb-3 flex items-center justify-between gap-3">
          <legend className="text-lg">Project</legend>
          {props.canCreate && <NewProjectDialog onCreated={setProjectId} countries={props.countries} defaultCountry={props.defaultCountry} />}
        </div>
        <div className="grid gap-3">
          {props.projects.map((p) => (
            <label key={p.id} className={cn('flex cursor-pointer items-center gap-4 rounded-xl border p-4 transition-colors', projectId === p.id ? 'border-brand bg-brand/5' : 'border-line hover:border-fg-faint')}>
              <input type="radio" name="project" className="accent-[var(--color-brand)]" checked={projectId === p.id} onChange={() => setProjectId(p.id)} />
              {p.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- own CDN upload
                <img src={p.imageUrl} alt="" className="size-12 shrink-0 rounded-lg border border-line object-cover" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-fg-heading">{p.name}</p>
                  {p.submittedVersion && (p.submittedVersion === p.versionNumber && p.sealed
                    ? <StatusPill tone="success">Submitted · v{p.submittedVersion}</StatusPill>
                    : <StatusPill tone="warning">Submitted v{p.submittedVersion} · changed since</StatusPill>)}
                </div>
                <p className="truncate text-sm text-fg-muted">{p.tagline}</p>
                <p className="mt-1 text-xs text-fg-body">Stage: {PROJECT_MATURITY[p.maturity as ProjectMaturity]?.label ?? <span className="text-destructive">not set</span>}</p>
              </div>
              <p className="shrink-0 text-right text-xs text-fg-faint">Version {p.versionNumber}{p.sealed ? '' : ' · draft'}<br />{p.members} {p.members === 1 ? 'member' : 'members'}</p>
            </label>
          ))}
        </div>
        {project && project.missing.length > 0 && (
          <p role="alert" className="mt-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            This project isn&apos;t complete yet - missing: {project.missing.join(', ')}.{' '}
            <Link href={`/projects/${project.slug}/edit?next=${back}`} className="underline decoration-brand underline-offset-2">Complete it</Link>
          </p>
        )}
        {project && props.teamRegistration}
        {/* Shown, never enforced here: the check ran when the page loaded and a teammate may have fixed it since - the server decides on submit. */}
        {project && props.blockers.length + props.warnings.length > 0 && (
          <div role="alert" className="mt-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            {props.blockers.length > 0 && <p>This team can&apos;t submit yet:</p>}
            <ul className="mt-1 list-disc space-y-1 pl-5">{[...props.blockers, ...props.warnings].map((b) => <li key={b}>{b}</li>)}</ul>
            <p className="mt-2"><Link href={`/projects/${project.slug}`} className="underline decoration-brand underline-offset-2">Open the project team</Link></p>
          </div>
        )}
        {project && (
          <p className="mt-3 text-sm text-fg-muted">
            {props.submittedVersion && props.submittedVersion === project.versionNumber && project.sealed
              ? `You submitted version ${project.versionNumber} and haven’t changed the project since.`
              : project.sealed
                ? `Submits version ${project.versionNumber}.`
                : `Submitting seals your project as version ${project.versionNumber} - exactly what judges see. Later edits start a new draft and don’t change this submission unless you update it here.`}{' '}
            <Link href={`/projects/${project.slug}/edit?next=${back}`} className="underline decoration-brand underline-offset-2">Edit the project first</Link>
          </p>
        )}
      </fieldset>

      {props.chooseTracks && props.tracks.length > 0 && (
        <fieldset>
          <legend className="text-lg">Tracks{props.requireTrackSelection ? <span className="text-brand"> *</span> : ' (optional)'}</legend>
          <p className="mb-3 mt-1 text-sm text-fg-muted">{props.requireTrackSelection ? 'Pick at least one.' : 'You can submit without entering a track.'}{props.tracks.length > MAX_SUBMISSION_TRACKS && ` Pick up to ${MAX_SUBMISSION_TRACKS} tracks.`}</p>
          <ChipToggle label="Tracks" options={props.tracks.map((t) => ({ value: t.id, label: t.name }))} value={trackIds} onChange={setTrackIds} />
        </fieldset>
      )}

      {props.sponsorPrizes.length > 0 && (
        <fieldset className="space-y-3">
          <legend className="text-lg">Sponsor prizes (optional)</legend>
          <p className="text-sm text-fg-muted">These choices are separate from tracks.</p>
          {props.sponsorPrizes.map((p) => {
            const selected = sponsorPrizeIds.includes(p.id)
            return (
              <div key={p.id} className="text-sm">
                <label className="flex min-h-11 items-start gap-3">
                  <Checkbox className="mt-0.5" checked={selected} disabled={!selected && sponsorPrizeIds.length >= MAX_SPONSOR_PRIZES} onCheckedChange={(checked) => setSponsorPrizeIds((ids) => checked === true ? [...ids, p.id] : ids.filter((id) => id !== p.id))} />
                  <span>{sponsorPrizeLabel(p)}{p.amount && <span className="text-fg-muted"> - {p.amount}</span>}{p.eligibilityHint && <span className="block text-fg-muted">{p.eligibilityHint}</span>}</span>
                </label>
                {/* Native disclosure outside the label, so opening the details never toggles the checkbox. */}
                {p.description && (
                  <details className="pl-7">
                    <summary className="flex min-h-11 cursor-pointer items-center text-fg-muted hover:text-fg-heading">Details</summary>
                    <p className="whitespace-pre-line text-fg-body">{p.description}</p>
                  </details>
                )}
              </div>
            )
          })}
          {sponsorPrizeIds.length >= MAX_SPONSOR_PRIZES && <p role="status" className="text-sm text-fg-muted">That&apos;s the limit: a team can opt in to {MAX_SPONSOR_PRIZES} sponsor prizes. Untick one to pick another.</p>}
        </fieldset>
      )}

      <fieldset className="space-y-3">
        <legend className="mb-1 text-lg">Built during the hackathon?</legend>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox className="mt-0.5" checked={preexistingIdea} onCheckedChange={(c) => setPreexisting(c === true)} />
          <span>This project is based on a pre-existing idea or codebase</span>
        </label>
        {preexistingIdea && (
          <Field id="built" label="Explain what was built during the hackathon" required hint="Clearly separate pre-existing work from new contributions, and mention significant changes or optimisations.">
            <Textarea id="built" required rows={5} value={builtDuringEvent} onChange={(e) => setBuilt(e.target.value)} maxLength={5000} placeholder="New features, functionality or improvements developed during this event." />
          </Field>
        )}
      </fieldset>

      {props.fields.length > 0 && (
        <fieldset>
          <legend className="mb-4 text-lg">Questions</legend>
          <AnswerFields fields={props.fields} value={answers} onChange={setAnswers} />
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button ref={submitButton} type="submit" size="lg" disabled={pending || !props.confirmation || !!project?.missing.length || props.submissionStatus === 'disqualified'}>{props.submittedVersion ? 'Update submission' : 'Submit project'}</Button>
        {project && !props.submissionStatus && !props.draftShared && (
          <ConfirmButton destructive={false} disabled={pending} size="default"
            message="Share this project's current version and team with the organisers? They can see later edits until you submit. This does not submit the project."
            onConfirm={() => void run(() => saveHackathonDraft({ hackathonId: props.hackathonId, projectId }), 'Draft shared. Your project is not submitted.')}>
            Share draft with organisers
          </ConfirmButton>
        )}
      </div>
    </form>
    <Dialog open={!!preview} onOpenChange={(open) => { if (!open && !pending) setPreview(null) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" onCloseAutoFocus={(event) => {
        event.preventDefault()
        submitButton.current?.focus()
      }}>
        <DialogHeader>
          <DialogTitle>Confirm {props.submittedVersion ? 'submission update' : 'submission'}</DialogTitle>
          <DialogDescription>Review the version and team judges will see for {props.hackathonName}.</DialogDescription>
        </DialogHeader>
        {preview && <div className="space-y-3 text-sm">
          <p><strong className="text-fg-heading">{preview.name}</strong> · Version {preview.number}</p>
          <p>Team: {preview.teamNames.join(', ')}</p>
          {preview.links.length > 0 && <ul aria-label="Project links" className="space-y-1">
            {[...new Set(preview.links)].map((url) => <li key={url} className="break-all">{url}</li>)}
          </ul>}
        </div>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={pending} onClick={() => setPreview(null)}>Back to form</Button>
          <Button type="button" disabled={pending || !preview} onClick={() => {
            if (!preview) return
            run(async () => {
              const result = await submitToStage({ hackathonId: props.hackathonId, stageId: props.stageId, projectId, confirmation: preview.confirmation, trackIds, sponsorPrizeIds: props.sponsorPrizes.length ? sponsorPrizeIds : undefined, answers, preexistingIdea, builtDuringEvent })
              if (result.ok) router.push(`/events/${result.data.slug}`)
              // The preview may be stale (project or team changed): back to the form with fresh data.
              else { setPreview(null); router.refresh() }
              return result
            }, props.submittedVersion ? 'Submission updated' : 'Submitted')
          }}>Confirm {props.submittedVersion ? 'update' : 'submission'}</Button>
        </div>
      </DialogContent>
    </Dialog>
    </>
  )
}

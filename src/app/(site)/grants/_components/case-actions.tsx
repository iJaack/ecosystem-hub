'use client'

import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Pencil, PencilLine, X } from 'lucide-react'
import { MILESTONE_STATUS } from '@/app/(app)/projects/_lib/rules'
import { ConfirmButton } from '@/components/confirm-button'
import { Field } from '@/components/field'
import { FormDialog } from '@/components/form-dialog'
import { MilestoneDialog } from '@/components/milestone-dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useActionToast } from '@/hooks/use-action-toast'
import { decideGrant, reviewGrantDelivery, saveGrantProjectMilestone, setGrantShortlist, updateGrantVersion, withdrawGrant } from '../_lib/actions'
import { DELIVERY_OUTCOMES, GRANT_OUTCOMES } from '../_lib/rules'

type LiveMilestone = { id: string; title: string; description: string | null; deliverable: string | null; targetDate: string; status: string; updatedAt: Date }

/** The project page's "Update" on a milestone of a submitted application: saved on the project, done asks for the delivery link. */
export function GrantMilestoneUpdateButton({ projectId, milestone, delivered }: { projectId: string; milestone: LiveMilestone; delivered: boolean }) {
  const { pending, run } = useActionToast()
  const router = useRouter()
  const { id, updatedAt, ...initial } = milestone
  return (
    <MilestoneDialog
      key={JSON.stringify(milestone)}
      trigger={<Button type="button" variant="outline" size="sm"><Pencil aria-hidden /> Update</Button>}
      title="Update milestone"
      description="Saved on your project. The terms submitted with this application stay as they were."
      initial={initial}
      statuses={MILESTONE_STATUS}
      withDelivery
      delivered={delivered}
      deliverableRequired
      pending={pending}
      onSubmit={async (m, update) => {
        const ok = await run(() => saveGrantProjectMilestone({
          projectId, id, loadedAt: updatedAt.toISOString(), ...m, status: m.status as keyof typeof MILESTONE_STATUS, description: m.description ?? '', deliverable: m.deliverable ?? '', update,
        }), 'Milestone saved')
        if (!ok) router.refresh() // e.g. changed elsewhere: load the latest
        return ok
      }}
    />
  )
}

export function WithdrawGrantButton({ id }: { id: string }) {
  const { pending, run } = useActionToast()
  return <ConfirmButton size="default" disabled={pending} message="Withdraw this application? It will no longer be considered." onConfirm={() => void run(() => withdrawGrant({ id }), 'Application withdrawn')}>Withdraw application</ConfirmButton>
}

/** Sends the project's newer version to an application in review, like "Update submission" on a hackathon. */
export function UpdateGrantVersionButton({ id, number }: { id: string; number: number }) {
  const { pending, run } = useActionToast()
  return (
    <FormDialog
      trigger={<Button disabled={pending}>Update submission</Button>}
      title={`Send version ${number}`}
      description="Your answers stay as submitted."
      submitLabel="Update submission"
      pending={pending}
      onSubmit={() => run(() => updateGrantVersion({ id }), 'Submission updated')}
    >
      <p className="text-sm text-fg-body">Version {number} is saved as it is now and replaces your submitted version. Reviewers see it from now on; later edits don&apos;t change it.</p>
    </FormDialog>
  )
}

type Notes = { note: string; internalNote: string }
type ReviewChoice<T> = { outcome: T; label: string; title: string; description: string; icon: React.ReactNode; variant?: 'outline' | 'ghost'; className?: string }

/** One outcome: a button that opens a dialog for the applicant-visible note (required) and the internal note (optional). */
function ReviewChoiceButton<T extends string>({ choice, pending, submit }: {
  choice: ReviewChoice<T>; pending: boolean; submit: (outcome: T, notes: Notes) => Promise<boolean>
}) {
  const id = useId()
  const empty = { note: '', internalNote: '' }
  const [notes, setNotes] = useState<Notes>(empty)
  const { outcome, label, title, description, icon, variant, className } = choice
  return (
    <FormDialog
      trigger={<Button variant={variant} className={className} disabled={pending}>{icon} {label}</Button>}
      title={title}
      description={description}
      submitLabel={label}
      pending={pending}
      onOpenChange={(open) => !open && setNotes(empty)}
      onSubmit={() => submit(outcome, { note: notes.note.trim(), internalNote: notes.internalNote.trim() })}
    >
      <Field id={`${id}-note`} label="Note to the applicant" hint="The applicant will see this note. Explain what happens next or what they need to change." required>
        <Textarea id={`${id}-note`} required maxLength={2000} rows={4} value={notes.note} onChange={(e) => setNotes({ ...notes, note: e.target.value })} />
      </Field>
      <Field id={`${id}-internal`} label="Internal note (optional)" hint="Internal: only reviewers see it, not the applicant.">
        <Textarea id={`${id}-internal`} maxLength={2000} rows={3} value={notes.internalNote} onChange={(e) => setNotes({ ...notes, internalNote: e.target.value })} />
      </Field>
    </FormDialog>
  )
}

function ReviewButtons<T extends string>({ choices, pending, submit, children }: {
  choices: ReviewChoice<T>[]; pending: boolean; submit: (outcome: T, notes: Notes) => Promise<boolean>; children?: React.ReactNode
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {children}
      {choices.map((choice) => <ReviewChoiceButton key={choice.outcome} choice={choice} pending={pending} submit={submit} />)}
    </div>
  )
}

const caseActionClass = 'gap-1.5 px-2.5 has-[>svg]:px-2.5'
const primaryCaseActionClass = `${caseActionClass} border-y-[6px] border-transparent bg-clip-padding`

const decisionChoices: ReviewChoice<(typeof GRANT_OUTCOMES)[number]>[] = [
  { outcome: 'APPROVED', label: 'Approve grant', title: 'Approve application', description: 'Approval is the award decision. The team then marks each milestone done on their project, with its delivery link.', icon: <Check aria-hidden />, className: primaryCaseActionClass },
  { outcome: 'CHANGES_REQUESTED', label: 'Request clarification', title: 'Request clarification', description: 'In your note, list the specific questions to answer or details to provide. The applicant can update and resubmit this application. Funding has not been approved.', icon: <PencilLine aria-hidden />, variant: 'ghost', className: caseActionClass },
  { outcome: 'REJECTED', label: 'Not approve', title: 'Not approve application', description: 'Closes this application. The project can apply again with a new application.', icon: <X aria-hidden />, variant: 'ghost', className: caseActionClass },
]

/** Staff decision on a submitted application. `submittedAt` is the submission this page showed, so a newer one is never decided by a stale page. */
export function GrantDecisionButtons({ id, submittedAt, shortlistedAt, winnersHref }: { id: string; submittedAt: string; shortlistedAt: string | null; winnersHref: string }) {
  const { pending, run } = useActionToast()
  const router = useRouter()
  const shortlisted = shortlistedAt !== null
  return (
    <ReviewButtons
      choices={shortlisted ? decisionChoices : decisionChoices.filter(({ outcome }) => outcome !== 'APPROVED')}
      pending={pending}
      submit={(outcome, notes) => run(
        () => decideGrant({ id, submittedAt, outcome, ...notes }),
        'Decision recorded',
        outcome === 'APPROVED' ? () => router.push(winnersHref) : undefined,
      )}
    >
      <Button
        variant={shortlisted ? 'ghost' : 'default'}
        className={shortlisted ? caseActionClass : primaryCaseActionClass}
        aria-disabled={pending}
        onClick={() => {
          if (pending) return
          void run(
            () => setGrantShortlist({ id, submittedAt, expectedShortlistedAt: shortlistedAt, shortlisted: !shortlisted }),
            shortlisted ? 'Removed from shortlist' : 'Added to shortlist',
          )
        }}
      >
        {shortlisted ? 'Remove from shortlist' : 'Shortlist'}
      </Button>
    </ReviewButtons>
  )
}

const deliveryChoices = (position: number): ReviewChoice<(typeof DELIVERY_OUTCOMES)[number]>[] => [
  { outcome: 'VERIFIED', label: 'Verify', title: `Verify milestone ${position}`, description: 'Confirms the latest delivery link shows this milestone is delivered.', icon: <Check aria-hidden /> },
  { outcome: 'RETURNED', label: 'Return for changes', title: `Return milestone ${position}`, description: 'The team can add a newer delivery link to this milestone on their project.', icon: <X aria-hidden />, variant: 'outline' },
]

/** Staff review of the project milestone's latest evidence (`evidenceId`, the one this page showed). */
export function DeliveryReviewButtons({ id, milestoneId, evidenceId, position }: { id: string; milestoneId: string; evidenceId: string; position: number }) {
  const { pending, run } = useActionToast()
  return (
    <ReviewButtons
      choices={deliveryChoices(position)}
      pending={pending}
      submit={(outcome, notes) => run(() => reviewGrantDelivery({ id, milestoneId, evidenceId, outcome, ...notes }), 'Review recorded')}
    />
  )
}

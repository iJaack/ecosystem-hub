'use client'

import { useId, useState } from 'react'
import { correctSubmissionTeam } from '@/app/(site)/events/_lib/hackathons/team-actions'
import type { SubmittedMember } from '@/app/(site)/events/_lib/hackathons/submission-team'
import { Field } from '@/components/field'
import { FormDialog } from '@/components/form-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { useActionToast } from '@/hooks/use-action-toast'

export function SubmissionTeamEditor({ hackathonId, entryId, stageLabel, members }: { hackathonId: string; entryId: string; stageLabel: string; members: SubmittedMember[] }) {
  const id = useId()
  const [addEmail, setAddEmail] = useState('')
  const [removeUserId, setRemoveUserId] = useState('')
  const [reason, setReason] = useState('')
  const { pending, run } = useActionToast()
  return (
    <FormDialog
      trigger={<Button variant="outline" type="button">Correct submitted team</Button>}
      title={`Correct submitted team: ${stageLabel}`}
      description="Changes this round’s submitted team, not project access or the pinned project version. If a team resubmits while submissions are open, the entry snapshots the project team again."
      submitLabel="Save team correction"
      pending={pending}
      onOpenChange={(open) => {
        if (!open) return
        setAddEmail('')
        setRemoveUserId('')
        setReason('')
      }}
      onSubmit={() => run(() => correctSubmissionTeam({ hackathonId, entryId, addEmail, removeUserId, reason }), 'Submitted team corrected')}
    >
      <Field id={`${id}-add`} label="Add a builder (optional)" hint="Enter the email of a builder already registered and approved for this hackathon.">
        <Input id={`${id}-add`} type="email" autoComplete="off" value={addEmail} onChange={(e) => setAddEmail(e.target.value)} maxLength={320} />
      </Field>
      <Field id={`${id}-remove`} label="Remove or replace a member (optional)">
        <NativeSelect id={`${id}-remove`} value={removeUserId} onChange={(e) => setRemoveUserId(e.target.value)}>
          <option value="">Keep all current members</option>
          {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
        </NativeSelect>
      </Field>
      <Field id={`${id}-reason`} label="Reason" required hint="Only organisers can see the reason. Do not include personal data.">
        <Textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required />
      </Field>
    </FormDialog>
  )
}

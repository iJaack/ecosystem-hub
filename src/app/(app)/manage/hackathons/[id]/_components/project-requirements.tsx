'use client'

import { setProjectRequirement } from '@/app/(site)/events/_lib/hackathons/requirement-actions'
import { Checkbox } from '@/components/ui/checkbox'
import { useActionToast } from '@/hooks/use-action-toast'
import { PROJECT_REQUIREMENTS, PROJECT_REQUIREMENT_KEYS } from '@/lib/project-requirements'

export function ProjectRequirements({ hackathonId, optional }: { hackathonId: string; optional: string[] }) {
  const { pending, run } = useActionToast()
  return (
    <fieldset className="grid gap-x-4 sm:grid-cols-2">
      <legend className="sr-only">Required project questions</legend>
      {PROJECT_REQUIREMENT_KEYS.map((key) => (
        <label key={key} className="flex min-h-11 items-center gap-3 text-sm">
          <Checkbox checked={!optional.includes(key)} disabled={pending} onCheckedChange={(checked) => run(() => setProjectRequirement({ hackathonId, key, required: checked === true }), 'Requirements saved')} />
          {PROJECT_REQUIREMENTS[key]}
        </label>
      ))}
    </fieldset>
  )
}

export type SubmissionConfirmation = { versionId: string; updatedAt: string; teamUserIds: string[] }

/** The project contents and set of teammates must still match the builder's preview. */
export function matchesSubmissionConfirmation(current: { id: string; updatedAt: Date }, teamUserIds: string[], confirmation: SubmissionConfirmation): boolean {
  const confirmed = new Set(confirmation.teamUserIds)
  return current.id === confirmation.versionId && current.updatedAt.toISOString() === confirmation.updatedAt
    && teamUserIds.length === confirmed.size && teamUserIds.every((id) => confirmed.has(id))
}

/** References a stage entry, not whether the project itself has a sealed version. */
export function submissionStatusLabel(status: string | null, submittedAtLabel: string | null): string {
  if (status === 'withdrawn') return 'Withdrawn, not submitted'
  if (status === 'disqualified') return 'Disqualified'
  return status === 'active' && submittedAtLabel ? `Submitted on ${submittedAtLabel}` : 'Draft, not submitted to this stage'
}

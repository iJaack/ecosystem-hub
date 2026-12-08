const participantLabels: Record<string, string> = {
  active: 'Registered', pending: 'Awaiting approval', rejected: 'Rejected', withdrawn: 'Withdrawn',
}
const submissionLabels: Record<string, string> = {
  active: 'Submitted', withdrawn: 'Withdrawn', disqualified: 'Disqualified',
}

export const registrationStatusLabel = (status: string | null | undefined) => status == null
  ? 'Not registered'
  : Object.hasOwn(participantLabels, status) ? participantLabels[status] : 'Unknown status'

export const managedSubmissionStatusLabel = (status: string) => Object.hasOwn(submissionLabels, status)
  ? submissionLabels[status] : 'Unknown status'

/** Legacy results remain public until the first award publication edit converts them. */
export function awardPublicationDate(prize: { publishedAt: Date | null }, legacyPublishedAt: Date | null, hasWinner: boolean): Date | null {
  return hasWinner ? prize.publishedAt ?? legacyPublishedAt : null
}

export function awardsPending(hackathon: { status: string; resultsPublishedAt: Date | null; prizes: { publishedAt: Date | null; awards: readonly unknown[] }[] }): boolean {
  return hackathon.status === 'published' && hackathon.prizes.some((prize) => prize.awards.length > 0 && !awardPublicationDate(prize, hackathon.resultsPublishedAt, true))
}

/** Use prizes with active awards only in `awards`. Hiding also clears stale publication dates. */
export function prizesChangingPublication<T extends { publishedAt: Date | null; awards: readonly unknown[] }>(prizes: readonly T[], published: boolean): T[] {
  return prizes.filter((prize) => published ? !prize.publishedAt && prize.awards.length > 0 : !!prize.publishedAt)
}

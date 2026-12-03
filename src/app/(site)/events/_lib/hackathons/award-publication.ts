/** Legacy results remain public until the first award publication edit converts them. */
export function awardPublicationDate(prize: { publishedAt: Date | null }, legacyPublishedAt: Date | null, hasWinner: boolean): Date | null {
  return hasWinner ? prize.publishedAt ?? legacyPublishedAt : null
}

export function awardsPending(hackathon: { status: string; resultsPublishedAt: Date | null; prizes: { publishedAt: Date | null; awards: readonly unknown[] }[] }): boolean {
  return hackathon.status === 'published' && hackathon.prizes.some((prize) => !awardPublicationDate(prize, hackathon.resultsPublishedAt, prize.awards.length > 0))
}

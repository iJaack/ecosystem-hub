// Also used by the event refresh worker, so do not import server-only here.
import type { Prisma } from '@prisma/client'
import { awardsPending } from './award-publication'

export const activeAward = { submission: { status: 'active', entries: { some: {} } } } satisfies Prisma.AwardWhereInput
export const AWARDS_PENDING_MESSAGE = 'Publish the pending awards before archiving this event.'

export async function lockAwardPublication(tx: Prisma.TransactionClient, hackathonId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${hackathonId}))`
}

/** Lift the legacy global flag once, inside the same lock as the requested results edit. */
export async function convertLegacyPublication(tx: Prisma.TransactionClient, hackathonId: string) {
  const h = await tx.hackathon.findUniqueOrThrow({ where: { id: hackathonId }, select: { resultsPublishedAt: true } })
  if (!h.resultsPublishedAt) return
  await tx.hackathonPrize.updateMany({ where: { hackathonId, publishedAt: null, awards: { some: {} } }, data: { publishedAt: h.resultsPublishedAt } })
  await tx.hackathon.update({ where: { id: hackathonId }, data: { resultsPublishedAt: null } })
}

export async function eventHasPendingAwards(tx: Prisma.TransactionClient, eventId: string) {
  const hackathon = await tx.hackathon.findUnique({ where: { eventId }, select: { id: true } })
  if (!hackathon) return false
  await lockAwardPublication(tx, hackathon.id)
  const current = await tx.hackathon.findUnique({
    where: { id: hackathon.id },
    select: { status: true, resultsPublishedAt: true, prizes: { select: { publishedAt: true, awards: { where: activeAward, take: 1, select: { id: true } } } } },
  })
  return !!current && awardsPending(current)
}

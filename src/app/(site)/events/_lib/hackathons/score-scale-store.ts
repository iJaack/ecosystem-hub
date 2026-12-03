import 'server-only'
import type { Prisma } from '@prisma/client'

/** Read the scale and check/write reviews under the same row lock as scale edits. */
export async function lockStageScores(tx: Prisma.TransactionClient, stageId: string, hackathonId: string) {
  await tx.$queryRaw`SELECT id FROM hackathon_stages WHERE id = ${stageId} AND "hackathonId" = ${hackathonId} FOR UPDATE`
}

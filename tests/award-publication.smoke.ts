// Apply the repo migrations to a disposable PostgreSQL database before running:
// AWARDS_SMOKE_DATABASE_URL='postgresql://…/disposable_db' pnpm exec tsx tests/award-publication.smoke.ts
// This is opt-in and not part of the DB-less Vitest suite. All fixture writes roll back.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import { awardPublicationDate } from '../src/app/(site)/events/_lib/hackathons/award-publication'
import { activeAward, convertLegacyPublication, eventHasPendingAwards, lockAwardPublication } from '../src/app/(site)/events/_lib/hackathons/award-publication-store'

async function run() {
  const connectionString = process.env.AWARDS_SMOKE_DATABASE_URL?.trim()
  if (!connectionString || !/^postgres(?:ql)?:\/\//.test(connectionString)) {
    throw new Error('Set AWARDS_SMOKE_DATABASE_URL to an explicit disposable PostgreSQL database URL.')
  }

  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
  const rollback = new Error('Roll back successful smoke fixtures')
  try {
    await db.$transaction(async (tx) => {
      const fixture = `awards-smoke-${randomUUID()}`
      const legacyAt = new Date('2026-11-25T10:00:00Z')
      const trackPublishedAt = new Date('2026-11-26T10:00:00Z')
      const event = await tx.event.create({ data: { lumaEventId: `evt-${fixture}`, lumaUrl: `https://example.test/${fixture}`, startAt: legacyAt, timezone: 'UTC', slug: fixture, name: 'Award smoke fixture' } })
      const h = await tx.hackathon.create({ data: { eventId: event.id, status: 'published', resultsPublishedAt: legacyAt } })
      const scope = { hackathonId: h.id }
      const overall = await tx.hackathonPrize.create({ data: { ...scope, title: 'Overall' } })
      const track = await tx.hackathonTrack.create({ data: { ...scope, name: 'Track' } })
      const trackPrize = await tx.hackathonPrize.create({ data: { ...scope, trackId: track.id, title: 'Track Prize' } })
      const user = await tx.user.create({ data: { id: fixture, name: 'Award smoke fixture', email: `${fixture}@example.test` } })
      const project = await tx.project.create({ data: { slug: fixture, ownerId: user.id } })
      const version = await tx.projectVersion.create({ data: { projectId: project.id, number: 1, name: 'Award smoke project', shortDescription: 'Short', fullDescription: 'Full' } })
      const stage = await tx.hackathonStage.create({ data: { ...scope, name: 'Final', opensAt: legacyAt, closesAt: trackPublishedAt, order: 0 } })
      const submission = await tx.submission.create({ data: { ...scope, projectId: project.id, trackIds: [track.id] } })
      await tx.stageEntry.create({ data: { submissionId: submission.id, stageId: stage.id, projectVersionId: version.id } })
      const award = (prizeId: string) => tx.award.create({ data: { prizeId, submissionId: submission.id, placement: 1 } })
      const pending = () => eventHasPendingAwards(tx, event.id)

      // Exercise the same visibility predicate as the public read without loading Next.js.
      async function visible() {
        const current = await tx.hackathon.findUniqueOrThrow({
          where: { id: h.id },
          select: {
            resultsPublishedAt: true,
            prizes: {
              select: {
                id: true,
                publishedAt: true,
                awards: {
                  where: { ...activeAward, prize: { OR: [{ publishedAt: { not: null } }, { hackathon: { resultsPublishedAt: { not: null } } }] } },
                  select: { id: true },
                },
              },
            },
          },
        })
        return Object.fromEntries(current.prizes.flatMap((prize) => {
          const publishedAt = awardPublicationDate(prize, current.resultsPublishedAt, prize.awards.length > 0)
          return publishedAt ? [[prize.id, publishedAt]] : []
        }))
      }

      await award(overall.id)
      assert.deepEqual(await visible(), { [overall.id]: legacyAt }, 'Legacy publication shows only awarded winners')
      assert.equal(await pending(), false, 'An unawarded prize does not block archiving')

      await lockAwardPublication(tx, h.id)
      await convertLegacyPublication(tx, h.id)
      assert.equal((await tx.hackathon.findUniqueOrThrow({ where: { id: h.id } })).resultsPublishedAt, null, 'Conversion clears the global timestamp')
      assert.deepEqual((await tx.hackathonPrize.findUniqueOrThrow({ where: { id: overall.id } })).publishedAt, legacyAt, 'Conversion preserves the original winner timestamp')
      assert.equal((await tx.hackathonPrize.findUniqueOrThrow({ where: { id: trackPrize.id } })).publishedAt, null, 'Conversion does not publish an unawarded prize')

      await award(trackPrize.id)
      assert.deepEqual(await visible(), { [overall.id]: legacyAt }, 'A new winner does not inherit legacy publication')
      assert.equal(await pending(), true, 'An active unpublished winner blocks archiving')

      await tx.hackathonPrize.update({ where: { id: trackPrize.id }, data: { publishedAt: trackPublishedAt } })
      assert.deepEqual(await visible(), { [overall.id]: legacyAt, [trackPrize.id]: trackPublishedAt }, 'Publishing a track prize leaves the overall prize unchanged')
      assert.equal(await pending(), false, 'Published active winners do not block archiving')

      await tx.hackathonPrize.update({ where: { id: trackPrize.id }, data: { publishedAt: null } })
      assert.deepEqual(await visible(), { [overall.id]: legacyAt }, 'Hiding a track prize leaves the overall prize public')
      assert.equal(await pending(), true, 'A hidden active winner blocks archiving')

      await tx.submission.update({ where: { id: submission.id }, data: { status: 'disqualified' } })
      assert.deepEqual(await visible(), {}, 'Inactive winners are not public')
      assert.equal(await pending(), false, 'An inactive unpublished winner does not block archiving')

      throw rollback
    }, { timeout: 30_000 })
  } catch (error) {
    if (error !== rollback) throw error
  } finally {
    await db.$disconnect()
  }
  process.stdout.write('PostgreSQL award smoke passed: legacy conversion, independent publish/hide, and archive gating. Fixtures rolled back.\n')
}

void run()

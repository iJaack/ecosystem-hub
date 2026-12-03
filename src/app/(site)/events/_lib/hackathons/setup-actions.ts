'use server'

import crypto from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { action, ActionError } from '@/lib/action'
import { recordAudit, recordAudits } from '@/lib/audit'
import { prisma } from '@/lib/db'
import { brandedShell, button, CELL, esc, PARA } from '@/lib/email-template'
import { IMAGE_KINDS } from '@/lib/image-kinds'
import { sendMail } from '@/lib/mailer'
import { linkListSchema } from '@/lib/link-schemas'
import { isOwnUpload } from '@/lib/storage'
import { isTimeZone } from '@/lib/timezones'
import { isReachable } from '../status'
import { verifiedUserIdByEmail } from './bind'
import { ineligibleAssignments, judgesWithoutTrack } from './judging'
import { assertManage } from './manage'
import { FIELD_TYPES, publishChecklist, reopensJudging, validateStages } from './rules'

// Organiser console actions (/manage/hackathons/[id]). Every action re-checks
// canManageHackathon - organisers are per-hackathon data, not a permission.

const siteUrl = () => process.env.NEXT_PUBLIC_SITE_URL || 'https://hub.team1.network'
const id = z.string().min(1)
const optText = (max: number, label?: string) => z.string().trim().max(max, label && `${label}: max ${max.toLocaleString('en-US')} characters`).optional().transform((v) => v || null)
const optUrl = z
  .union([z.string().trim().url('Enter a full link').refine((u) => /^https?:\/\//i.test(u), 'Link must start with https://'), z.literal('')])
  .optional()
  .transform((v) => v || null)
const optDate = z
  .union([z.iso.datetime({ offset: true }), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? new Date(v) : null))
const date = z.iso.datetime({ offset: true, error: 'Pick a date and time' }).transform((v) => new Date(v))
const timezone = z.string().refine(isTimeZone, 'Pick a timezone')

function revalidate(h: { id: string; event: { slug: string } }) {
  revalidatePath(`/manage/hackathons/${h.id}`, 'layout')
  revalidatePath(`/events/${h.event.slug}`, 'layout')
}

/** Stages with entries are locked against structural edits that would change what was judged. */
async function stageHasReviews(stageId: string) {
  return (await prisma.review.count({ where: { submittedAt: { not: null }, assignment: { entry: { stageId } } } })) > 0
}

// ── create ─────────────────────────────────────────────────────────────────

export const createHackathon = action(
  { schema: z.object({ eventId: id, opensAt: date, closesAt: date, timezone }).refine((v) => v.opensAt < v.closesAt, { message: 'Submissions must open before they close', path: ['closesAt'] }), permission: 'hackathons.manage' },
  async ({ eventId, opensAt, closesAt, timezone }, user) => {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: { hackathon: { select: { id: true } } } })
  if (!event) throw new ActionError('Event not found')
  if (event.hackathon) return { id: event.hackathon.id }
  const h = await prisma.hackathon.create({
    data: {
      eventId,
      timezone,
      tagline: '',
      aboutMd: event.descriptionMd ?? '',
      organizers: { create: { email: user.email.toLowerCase(), userId: user.id, invitedById: user.id } },
      stages: {
        create: {
          order: 0,
          name: 'Project submission',
          opensAt,
          closesAt,
          criteria: { create: [{ name: 'Technical execution', weight: 2, order: 0 }, { name: 'Innovation', weight: 1, order: 1 }, { name: 'Ecosystem Impact', weight: 1, order: 2 }] },
        },
      },
    },
  })
  await recordAudit({ actorId: user.id, action: 'hackathon.create', entityType: 'Hackathon', entityId: h.id, after: { eventId } })
  revalidatePath('/admin/events', 'layout')
  return { id: h.id }
  },
)

// ── overview ───────────────────────────────────────────────────────────────

export const updateOverview = action(
  {
    schema: z
      .object({
        hackathonId: id,
        timezone,
        tagline: z.string().trim().max(140),
        aboutMd: z.string().trim().max(30_000, 'About: max 30,000 characters'),
        rulesMd: optText(30_000, 'Rules'),
        termsUrl: optUrl,
        registrationOpensAt: optDate,
        registrationClosesAt: optDate,
        teamSizeMin: z.coerce.number().int().min(1).max(50),
        teamSizeMax: z.union([z.coerce.number().int().min(1).max(50), z.literal(''), z.null()]).optional().transform((v) => (v === '' || v == null ? null : v)),
        maxParticipants: z.union([z.coerce.number().int().min(1).max(100_000), z.literal(''), z.null()]).optional().transform((v) => (v === '' || v == null ? null : v)),
        allowMultipleSubmissions: z.boolean(),
        resourceLinks: linkListSchema,
        showBuilderHubLinks: z.boolean(),
      })
      .refine((v) => v.teamSizeMax == null || v.teamSizeMin <= v.teamSizeMax, { message: 'Minimum team size can’t be above the maximum', path: ['teamSizeMin'] })
      .refine((v) => !v.registrationOpensAt || !v.registrationClosesAt || v.registrationOpensAt < v.registrationClosesAt, { message: 'Registration must open before it closes' }),
    permission: 'user',
  },
  async ({ hackathonId, ...data }, user) => {
    const h = await assertManage(hackathonId, user)
    const before = await prisma.hackathon.findUnique({ where: { id: hackathonId }, select: { timezone: true, tagline: true, termsUrl: true, teamSizeMin: true, teamSizeMax: true, maxParticipants: true, allowMultipleSubmissions: true, registrationOpensAt: true, registrationClosesAt: true, resourceLinks: true, showBuilderHubLinks: true } })
    await prisma.hackathon.update({ where: { id: hackathonId }, data })
    await recordAudit({ actorId: user.id, action: 'hackathon.overview.update', entityType: 'Hackathon', entityId: hackathonId, before, after: { timezone: data.timezone, tagline: data.tagline, termsUrl: data.termsUrl, teamSizeMin: data.teamSizeMin, teamSizeMax: data.teamSizeMax, maxParticipants: data.maxParticipants, allowMultipleSubmissions: data.allowMultipleSubmissions, registrationOpensAt: data.registrationOpensAt, registrationClosesAt: data.registrationClosesAt, resourceLinks: data.resourceLinks, showBuilderHubLinks: data.showBuilderHubLinks } })
    revalidate(h)
    return null
  },
)

// ── tracks & prizes ────────────────────────────────────────────────────────

export const saveTrack = action(
  { schema: z.object({ hackathonId: id, trackId: id.optional(), name: z.string().trim().min(1, 'Name the track').max(60), descriptionMd: optText(5000, 'Description'), sponsor: optText(80), sponsorLogoUrl: z.string().url().nullable().optional().transform((v) => v ?? null) }), permission: 'user' },
  async ({ hackathonId, trackId, ...data }, user) => {
    const h = await assertManage(hackathonId, user)
    if (data.sponsorLogoUrl && !isOwnUpload(data.sponsorLogoUrl, IMAGE_KINDS['sponsor-logo'].category, hackathonId)) throw new ActionError('Upload the sponsor logo here')
    if (trackId) {
      const r = await prisma.hackathonTrack.updateMany({ where: { id: trackId, hackathonId }, data })
      if (!r.count) throw new ActionError('Track not found')
    } else {
      const order = await prisma.hackathonTrack.count({ where: { hackathonId } })
      await prisma.hackathonTrack.create({ data: { hackathonId, order, ...data } })
    }
    await recordAudit({ actorId: user.id, action: trackId ? 'hackathon.track.update' : 'hackathon.track.create', entityType: 'Hackathon', entityId: hackathonId, after: data })
    revalidate(h)
    return null
  },
)

/** A judge's open assignments (no submitted review, judging not closed), with what eligibility needs. */
async function openAssignments(tx: Prisma.TransactionClient, judgeId: string) {
  const rows = await tx.judgeAssignment.findMany({
    where: { judgeId, entry: { stage: { judgingClosedAt: null } }, OR: [{ review: null }, { review: { submittedAt: null } }] },
    select: { id: true, entryId: true, entry: { select: { stage: { select: { sameTrackOnly: true } }, submission: { select: { trackIds: true } } } } },
  })
  return rows.map((a) => ({ id: a.id, entryId: a.entryId, entryTrackIds: a.entry.submission.trackIds, sameTrackOnly: a.entry.stage.sameTrackOnly }))
}

export const deleteTrack = action({ schema: z.object({ hackathonId: id, trackId: id }), permission: 'user' }, async ({ hackathonId, trackId }, user) => {
  const h = await assertManage(hackathonId, user)
  const used = await prisma.submission.count({ where: { hackathonId, trackIds: { has: trackId } } })
  if (used) throw new ActionError(`${used} submission(s) entered this track - it can't be deleted`)
  // Judges limited to this track lose it, else they'd keep an id no picker can show (and saveJudge rejects).
  const judges = await prisma.$transaction(async (tx) => {
    const r = await tx.hackathonTrack.deleteMany({ where: { id: trackId, hackathonId } })
    if (!r.count) throw new ActionError('Track not found')
    const changed = judgesWithoutTrack(await tx.hackathonJudge.findMany({ where: { hackathonId, trackIds: { has: trackId } }, select: { id: true, userId: true, trackIds: true } }), trackId)
    const out: { judgeId: string; trackIds: string[]; unassigned: number }[] = []
    for (const j of changed) {
      const stale = ineligibleAssignments(j, await openAssignments(tx, j.id))
      await tx.hackathonJudge.update({ where: { id: j.id }, data: { trackIds: j.trackIds } })
      if (stale.length) await tx.judgeAssignment.deleteMany({ where: { id: { in: stale } } })
      out.push({ judgeId: j.id, trackIds: j.trackIds, unassigned: stale.length })
    }
    return out
  })
  await recordAudit({ actorId: user.id, action: 'hackathon.track.delete', entityType: 'Hackathon', entityId: hackathonId, before: { trackId }, after: { judges } })
  revalidate(h)
  return null
})

export const savePrize = action(
  {
    schema: z.object({
      hackathonId: id,
      prizeId: id.optional(),
      kind: z.enum(['placement', 'sponsor']).default('placement'),
      sponsor: optText(80),
      eligibilityHint: optText(500),
      trackId: z.string().optional().transform((v) => v || null),
      placement: z.coerce.number().int().min(1).max(100),
      placementTo: z.union([z.literal(''), z.coerce.number().int().min(1).max(100)]).optional().transform((v) => v || null),
      title: z.string().trim().min(1, 'Name the prize').max(80),
      amount: optText(40),
      description: optText(500),
    }).refine((d) => !d.placementTo || d.placementTo >= d.placement, { message: 'The range must end at or after its first place', path: ['placementTo'] })
      .transform((d) => ({ ...d, placementTo: d.placementTo === d.placement ? null : d.placementTo })),
    permission: 'user',
  },
  async ({ hackathonId, prizeId, ...data }, user) => {
    const h = await assertManage(hackathonId, user)
    if (data.kind === 'sponsor') {
      if (!data.sponsor) throw new ActionError('Name the sponsor')
      if (data.trackId || data.placement !== 1 || data.placementTo) throw new ActionError('Sponsor prizes are separate from track and placement prizes')
    } else if (data.sponsor || data.eligibilityHint) throw new ActionError('Sponsor details are only for sponsor prizes')
    if (data.trackId && !(await prisma.hackathonTrack.count({ where: { id: data.trackId, hackathonId } }))) throw new ActionError('Unknown track')
    if (prizeId) {
      const r = await prisma.hackathonPrize.updateMany({ where: { id: prizeId, hackathonId, kind: data.kind }, data })
      if (!r.count) throw new ActionError('Prize not found')
      // places that left the range lose their winner
      await prisma.award.deleteMany({ where: { prizeId, NOT: { placement: { gte: data.placement, lte: data.placementTo ?? data.placement } } } })
    } else {
      const order = await prisma.hackathonPrize.count({ where: { hackathonId } })
      await prisma.hackathonPrize.create({ data: { hackathonId, order, ...data } })
    }
    await recordAudit({ actorId: user.id, action: prizeId ? 'hackathon.prize.update' : 'hackathon.prize.create', entityType: 'Hackathon', entityId: hackathonId, after: data })
    revalidate(h)
    return null
  },
)

export const setPrizePool = action({ schema: z.object({ hackathonId: id, prizePool: optText(40) }), permission: 'user' }, async ({ hackathonId, prizePool }, user) => {
  const h = await assertManage(hackathonId, user)
  await prisma.hackathon.update({ where: { id: hackathonId }, data: { prizePool } })
  await recordAudit({ actorId: user.id, action: 'hackathon.prizePool.set', entityType: 'Hackathon', entityId: hackathonId, before: { prizePool: h.prizePool }, after: { prizePool } })
  revalidate(h)
  return null
})

export const deletePrize = action({ schema: z.object({ hackathonId: id, prizeId: id }), permission: 'user' }, async ({ hackathonId, prizeId }, user) => {
  const h = await assertManage(hackathonId, user)
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${hackathonId}))`
    const prize = await tx.hackathonPrize.findFirst({ where: { id: prizeId, hackathonId } })
    if (!prize) throw new ActionError('Prize not found')
    if (prize.kind === 'sponsor' && await tx.submission.findFirst({ where: { hackathonId, sponsorPrizeIds: { has: prizeId } }, select: { id: true } })) {
      throw new ActionError('Teams entered this sponsor prize, so it cannot be deleted')
    }
    await tx.hackathonPrize.deleteMany({ where: { id: prizeId, hackathonId } })
  })
  await recordAudit({ actorId: user.id, action: 'hackathon.prize.delete', entityType: 'Hackathon', entityId: hackathonId, before: { prizeId } })
  revalidate(h)
  return null
})

// ── stages & criteria ──────────────────────────────────────────────────────

const stageSchema = z
  .object({
    hackathonId: id,
    stageId: id.optional(),
    name: z.string().trim().min(1, 'Name the stage').max(60),
    descriptionMd: optText(10_000, 'What teams submit'),
    opensAt: date,
    closesAt: date,
    reviewMode: z.enum(['all', 'random']),
    judgesPerSubmission: z.union([z.coerce.number().int().min(1).max(20), z.literal(''), z.null()]).optional().transform((v) => (v === '' || v == null ? null : v)),
    scaleMax: z.coerce.number().int().min(1).max(100),
    showCriteria: z.boolean(),
    advancedOnly: z.boolean(),
    sameTrackOnly: z.boolean(),
  })
  .refine((s) => s.reviewMode !== 'random' || s.judgesPerSubmission, { message: 'Set how many judges review each submission', path: ['judgesPerSubmission'] })

export const saveStage = action({ schema: stageSchema, permission: 'user' }, async ({ hackathonId, stageId, ...data }, user) => {
  const h = await assertManage(hackathonId, user)
  const stages = await prisma.hackathonStage.findMany({ where: { hackathonId }, orderBy: { order: 'asc' } })
  const existing = stageId ? stages.find((s) => s.id === stageId) : undefined
  if (stageId && !existing) throw new ActionError('Stage not found')
  if (existing && (await stageHasReviews(existing.id))) {
    // Judged scores must stay comparable: no new scale. The window may move (the dialog warns: windowChangeWarnings).
    if (existing.scaleMax !== data.scaleMax) throw new ActionError('Judges already scored this stage - the scale can’t change now')
  }
  const next = existing
    ? stages.map((s) => (s.id === stageId ? { ...s, ...data } : s))
    : [...stages, { ...data, order: stages.length, judgingClosedAt: null }]
  const errors = validateStages(next)
  if (errors.length) throw new ActionError(errors[0]!)
  if (existing) await prisma.hackathonStage.update({ where: { id: existing.id }, data: { ...data, ...(reopensJudging(existing, data, new Date()) && { judgingClosedAt: null }) } })
  else await prisma.hackathonStage.create({ data: { hackathonId, order: stages.length, ...data } })
  await recordAudit({ actorId: user.id, action: existing ? 'hackathon.stage.update' : 'hackathon.stage.create', entityType: 'Hackathon', entityId: hackathonId, before: existing ? { name: existing.name, opensAt: existing.opensAt, closesAt: existing.closesAt, reviewMode: existing.reviewMode, judgesPerSubmission: existing.judgesPerSubmission, advancedOnly: existing.advancedOnly, sameTrackOnly: existing.sameTrackOnly } : undefined, after: { name: data.name, opensAt: data.opensAt, closesAt: data.closesAt, reviewMode: data.reviewMode, judgesPerSubmission: data.judgesPerSubmission, advancedOnly: data.advancedOnly, sameTrackOnly: data.sameTrackOnly } })
  revalidate(h)
  return null
})

/** "Open submissions" (until closesAt) / "Close submissions" (now) - allowed in any state; the button warns first. */
export const setSubmissionsOpen = action(
  { schema: z.object({ hackathonId: id, stageId: id, open: z.boolean(), closesAt: date.optional() }), permission: 'user' },
  async ({ hackathonId, stageId, open, closesAt }, user) => {
    const h = await assertManage(hackathonId, user)
    const stage = await prisma.hackathonStage.findFirst({ where: { id: stageId, hackathonId } })
    if (!stage) throw new ActionError('Stage not found')
    const now = new Date()
    if (open && !(closesAt && closesAt > now)) throw new ActionError('Pick a closing time in the future')
    const next = { opensAt: stage.opensAt < now ? stage.opensAt : now, closesAt: open ? closesAt! : now }
    await prisma.hackathonStage.update({ where: { id: stageId }, data: { ...next, ...(reopensJudging(stage, next, now) && { judgingClosedAt: null }) } })
    await recordAudit({ actorId: user.id, action: open ? 'hackathon.stage.open' : 'hackathon.stage.close', entityType: 'HackathonStage', entityId: stageId, before: { opensAt: stage.opensAt, closesAt: stage.closesAt, judgingClosedAt: stage.judgingClosedAt }, after: next })
    revalidate(h)
    return null
  },
)

export const duplicateStage = action({ schema: z.object({ hackathonId: id, stageId: id }), permission: 'user' }, async ({ hackathonId, stageId }, user) => {
  const h = await assertManage(hackathonId, user)
  const src = await prisma.hackathonStage.findFirst({ where: { id: stageId, hackathonId }, include: { criteria: true, fields: true } })
  if (!src) throw new ActionError('Stage not found')
  const last = await prisma.hackathonStage.findFirst({ where: { hackathonId }, orderBy: { order: 'desc' }, select: { order: true } })
  // The copy goes last with the same window - stages may overlap, edit its dates afterwards.
  const copy = await prisma.hackathonStage.create({
    data: {
      hackathonId,
      order: last!.order + 1,
      name: `${src.name} (copy)`.slice(0, 60),
      descriptionMd: src.descriptionMd,
      opensAt: src.opensAt,
      closesAt: src.closesAt,
      reviewMode: src.reviewMode,
      judgesPerSubmission: src.judgesPerSubmission,
      sameTrackOnly: src.sameTrackOnly,
      scaleMax: src.scaleMax,
      showCriteria: src.showCriteria,
      advancedOnly: src.advancedOnly,
      criteria: { create: src.criteria.map(({ name, description, weight, order }) => ({ name, description, weight, order })) },
      fields: { create: src.fields.map(({ label, help, type, required, options, maxLength, order }) => ({ hackathonId, label, help, type, required, options, maxLength, order })) },
    },
  })
  await recordAudit({ actorId: user.id, action: 'hackathon.stage.duplicate', entityType: 'Hackathon', entityId: hackathonId, after: { stageId: copy.id, fromStageId: src.id, name: copy.name } })
  revalidate(h)
  return null
})

export const deleteStage = action({ schema: z.object({ hackathonId: id, stageId: id }), permission: 'user' }, async ({ hackathonId, stageId }, user) => {
  const h = await assertManage(hackathonId, user)
  const stages = await prisma.hackathonStage.findMany({ where: { hackathonId }, orderBy: { order: 'asc' }, select: { id: true } })
  if (!stages.some((s) => s.id === stageId)) throw new ActionError('Stage not found')
  if (await prisma.stageEntry.count({ where: { stageId } })) throw new ActionError('Teams already submitted to this stage - it can’t be deleted')
  await prisma.$transaction([
    prisma.hackathonStage.delete({ where: { id: stageId } }),
    ...stages.filter((s) => s.id !== stageId).map((s, i) => prisma.hackathonStage.update({ where: { id: s.id }, data: { order: i } })),
  ])
  await recordAudit({ actorId: user.id, action: 'hackathon.stage.delete', entityType: 'Hackathon', entityId: hackathonId, before: { stageId } })
  revalidate(h)
  return null
})

export const saveCriterion = action(
  { schema: z.object({ hackathonId: id, stageId: id, criterionId: id.optional(), name: z.string().trim().min(1, 'Name the criterion').max(60), description: optText(500), weight: z.coerce.number().int().min(1).max(100) }), permission: 'user' },
  async ({ hackathonId, stageId, criterionId, ...data }, user) => {
    const h = await assertManage(hackathonId, user)
    if (!(await prisma.hackathonStage.count({ where: { id: stageId, hackathonId } }))) throw new ActionError('Stage not found')
    if (await stageHasReviews(stageId)) throw new ActionError('Judges already scored this stage - criteria are locked')
    if (criterionId) {
      const r = await prisma.criterion.updateMany({ where: { id: criterionId, stageId }, data })
      if (!r.count) throw new ActionError('Criterion not found')
    } else {
      const order = await prisma.criterion.count({ where: { stageId } })
      await prisma.criterion.create({ data: { stageId, order, ...data } })
    }
    await recordAudit({ actorId: user.id, action: criterionId ? 'hackathon.criterion.update' : 'hackathon.criterion.create', entityType: 'Hackathon', entityId: hackathonId, after: { stageId, ...data } })
    revalidate(h)
    return null
  },
)

export const deleteCriterion = action({ schema: z.object({ hackathonId: id, stageId: id, criterionId: id }), permission: 'user' }, async ({ hackathonId, stageId, criterionId }, user) => {
  const h = await assertManage(hackathonId, user)
  if (await stageHasReviews(stageId)) throw new ActionError('Judges already scored this stage - criteria are locked')
  const r = await prisma.criterion.deleteMany({ where: { id: criterionId, stage: { id: stageId, hackathonId } } })
  if (!r.count) throw new ActionError('Criterion not found')
  await recordAudit({ actorId: user.id, action: 'hackathon.criterion.delete', entityType: 'Hackathon', entityId: hackathonId, before: { criterionId } })
  revalidate(h)
  return null
})

// ── form fields (registration questions + stage fields) ──────────────────────

export const saveField = action(
  {
    schema: z
      .object({
        hackathonId: id,
        fieldId: id.optional(),
        stageId: z.string().optional().transform((v) => v || null),
        label: z.string().trim().min(1, 'Write the question').max(200),
        help: optText(500),
        type: z.enum(FIELD_TYPES),
        required: z.boolean(),
        options: z.array(z.string().trim().min(1).max(80)).max(30).transform((o) => [...new Set(o)]),
        maxLength: z.union([z.coerce.number().int().min(1).max(20_000), z.literal(''), z.null()]).optional().transform((v) => (v === '' || v == null ? null : v)),
      })
      .refine((f) => !['select', 'multi_select'].includes(f.type) || f.options.length >= 2, { message: 'Add at least two options', path: ['options'] }),
    permission: 'user',
  },
  async ({ hackathonId, fieldId, ...data }, user) => {
    const h = await assertManage(hackathonId, user)
    if (data.stageId && !(await prisma.hackathonStage.count({ where: { id: data.stageId, hackathonId } }))) throw new ActionError('Stage not found')
    const clean = { ...data, options: ['select', 'multi_select'].includes(data.type) ? data.options : [] }
    if (fieldId) {
      const r = await prisma.formField.updateMany({ where: { id: fieldId, hackathonId }, data: clean })
      if (!r.count) throw new ActionError('Question not found')
    } else {
      const order = await prisma.formField.count({ where: { hackathonId, stageId: data.stageId } })
      await prisma.formField.create({ data: { hackathonId, order, ...clean } })
    }
    await recordAudit({ actorId: user.id, action: fieldId ? 'hackathon.field.update' : 'hackathon.field.create', entityType: 'Hackathon', entityId: hackathonId, after: { label: data.label, type: data.type, stageId: data.stageId } })
    revalidate(h)
    return null
  },
)

export const deleteField = action({ schema: z.object({ hackathonId: id, fieldId: id }), permission: 'user' }, async ({ hackathonId, fieldId }, user) => {
  const h = await assertManage(hackathonId, user)
  // Answers are keyed by field id; existing answers simply stop being shown.
  const r = await prisma.formField.deleteMany({ where: { id: fieldId, hackathonId } })
  if (!r.count) throw new ActionError('Question not found')
  await recordAudit({ actorId: user.id, action: 'hackathon.field.delete', entityType: 'Hackathon', entityId: hackathonId, before: { fieldId } })
  revalidate(h)
  return null
})

// ── registration (approval + invite link) ─────────────────────────────────

export const setRequireApproval = action({ schema: z.object({ hackathonId: id, requireApproval: z.boolean() }), permission: 'user' }, async ({ hackathonId, requireApproval }, user) => {
  const h = await assertManage(hackathonId, user)
  await prisma.hackathon.update({ where: { id: hackathonId }, data: { requireApproval } })
  await recordAudit({ actorId: user.id, action: 'hackathon.registration.update', entityType: 'Hackathon', entityId: hackathonId, before: { requireApproval: h.requireApproval }, after: { requireApproval } })
  revalidate(h)
  return null
})

/** enabled: issue a new link (the old one stops working); false: no link. */
export const setInviteLink = action({ schema: z.object({ hackathonId: id, enabled: z.boolean() }), permission: 'user' }, async ({ hackathonId, enabled }, user) => {
  const h = await assertManage(hackathonId, user)
  await prisma.hackathon.update({ where: { id: hackathonId }, data: { inviteToken: enabled ? crypto.randomBytes(16).toString('base64url') : null } })
  // Never the token itself in the audit log.
  await recordAudit({ actorId: user.id, action: enabled ? 'hackathon.invite_link.rotate' : 'hackathon.invite_link.disable', entityType: 'Hackathon', entityId: hackathonId })
  revalidate(h)
  return null
})

export const reviewRegistration = action(
  { schema: z.object({ hackathonId: id, participantIds: z.array(id).min(1).max(100), approve: z.boolean() }), permission: 'user' },
  async ({ hackathonId, participantIds, approve }, user) => {
    const h = await assertManage(hackathonId, user)
    // Approve: pending or (undo) rejected. Reject: pending only - active builders may already be on a team.
    const from = approve ? ['pending', 'rejected'] : ['pending']
    const ps = await prisma.participant.findMany({ where: { id: { in: participantIds }, hackathonId, status: { in: from } }, include: { user: { select: { email: true } } } })
    if (!ps.length) throw new ActionError('Registration not found')
    const status = approve ? 'active' : 'rejected'
    // Capacity check + update in one serializable transaction: two organisers approving at once can't overfill.
    await prisma.$transaction(async (tx) => {
      if (approve && h.maxParticipants != null) {
        const left = h.maxParticipants - (await tx.participant.count({ where: { hackathonId, status: 'active' } }))
        if (ps.length > left) throw new ActionError(left > 0 ? `Only ${left} place${left === 1 ? '' : 's'} left - raise the participant limit or approve fewer` : 'The hackathon is full - raise the participant limit first')
      }
      await tx.participant.updateMany({ where: { id: { in: ps.map((p) => p.id) }, status: { in: from } }, data: { status } })
    }, { isolationLevel: 'Serializable' }).catch((err) => {
      if (err?.code === 'P2034') throw new ActionError('Someone else changed registrations at the same time - try again')
      throw err
    })
    await recordAudits(ps.map((p) => ({ actorId: user.id, action: approve ? 'hackathon.registration.approve' : 'hackathon.registration.reject', entityType: 'Participant', entityId: p.id, before: { status: p.status }, after: { status } })))
    if (approve) {
      const url = `${siteUrl()}/events/${h.event.slug}`
      // ponytail: up to 100 mails after the response, through the mailer's connection pool - a pg-boss job if delivery must survive a deploy
      after(() => Promise.allSettled(ps.map((p) =>
        sendMail({
          kind: 'registration-approved',
          to: p.user.email,
          subject: `You're in - ${h.event.name}`,
          text: `Your registration for "${h.event.name}" was approved.\n\n${url}`,
          html: brandedShell({ preheader: `Your registration for ${h.event.name} was approved`, body: `<tr><td class="m-px" style="${CELL}"><p style="${PARA}">Your registration for <strong>${esc(h.event.name)}</strong> was approved. Teams form around projects - create one or get invited to one, then submit.</p>${button(url, 'Go to the hackathon')}</td></tr>` }),
        }).catch(() => {}), // logged by sendMail
      )))
    }
    revalidate(h)
    return { count: ps.length }
  },
)

// ── people ─────────────────────────────────────────────────────────────────

const email = z.string().trim().toLowerCase().email('Enter a valid email')

/** Sent after the response - errors are only logged, so the organiser doesn't wait on SMTP. */
function sendRoleInvite(to: string, role: 'organiser' | 'judge', h: { id: string; event: { name: string; slug: string } }, inviter: string) {
  const url = role === 'judge' ? `${siteUrl()}/judge` : `${siteUrl()}/manage/hackathons/${h.id}`
  const what = role === 'judge' ? 'judge' : 'help organise'
  after(() => sendMail({
    kind: `${role}-invite`,
    to,
    subject: `${inviter} invited you to ${what} ${h.event.name}`,
    text: `${inviter} invited you to ${what} "${h.event.name}" on the team1 Ecosystem Hub.\n\nSign in with ${to} to get started:\n${url}`,
    html: brandedShell({
      preheader: `You're invited to ${what} ${h.event.name}`,
      body: `<tr><td class="m-px" style="${CELL}">
        <p style="${PARA}">${esc(inviter)} invited you to ${what} <strong>${esc(h.event.name)}</strong> on the team1 Ecosystem Hub.</p>
        <p style="${PARA}">Sign in with <strong>${esc(to)}</strong> to get started.</p>
        ${button(url, role === 'judge' ? 'Open judging' : 'Open the hackathon')}
      </td></tr>`,
    }),
  }).catch(() => {})) // logged by sendMail
}

export const inviteOrganizer = action({ schema: z.object({ hackathonId: id, email }), permission: 'user' }, async ({ hackathonId, email }, user) => {
  const h = await assertManage(hackathonId, user)
  const exists = await prisma.hackathonOrganizer.findUnique({ where: { hackathonId_email: { hackathonId, email } } })
  if (exists) throw new ActionError('Already an organiser')
  await prisma.hackathonOrganizer.create({ data: { hackathonId, email, userId: await verifiedUserIdByEmail(email), invitedById: user.id } })
  sendRoleInvite(email, 'organiser', h, user.name)
  await recordAudit({ actorId: user.id, action: 'hackathon.organizer.add', entityType: 'Hackathon', entityId: hackathonId, after: { email } })
  revalidate(h)
  return null
})

export const removeOrganizer = action({ schema: z.object({ hackathonId: id, organizerId: id }), permission: 'user' }, async ({ hackathonId, organizerId }, user) => {
  const h = await assertManage(hackathonId, user)
  const count = await prisma.hackathonOrganizer.count({ where: { hackathonId } })
  if (count <= 1) throw new ActionError('A hackathon needs at least one organiser')
  const o = await prisma.hackathonOrganizer.findFirst({ where: { id: organizerId, hackathonId } })
  if (!o) throw new ActionError('Organiser not found')
  await prisma.hackathonOrganizer.delete({ where: { id: o.id } })
  await recordAudit({ actorId: user.id, action: 'hackathon.organizer.remove', entityType: 'Hackathon', entityId: hackathonId, before: { email: o.email } })
  revalidate(h)
  return null
})

export const saveJudge = action(
  { schema: z.object({ hackathonId: id, judgeId: id.optional(), email: email.optional(), trackIds: z.array(z.string()).max(50) }), permission: 'user' },
  async ({ hackathonId, judgeId, email, trackIds }, user) => {
    const h = await assertManage(hackathonId, user)
    const valid = await prisma.hackathonTrack.findMany({ where: { hackathonId, id: { in: trackIds } }, select: { id: true } })
    if (valid.length !== new Set(trackIds).size) throw new ActionError('Unknown track')
    if (judgeId) {
      const judge = await prisma.hackathonJudge.findFirst({ where: { id: judgeId, hackathonId } })
      if (!judge) throw new ActionError('Judge not found')
      // Narrowed tracks: drop open assignments the judge is no longer eligible for (submitted reviews stay).
      const stale = ineligibleAssignments({ ...judge, trackIds }, await openAssignments(prisma, judgeId))
      await prisma.$transaction([
        prisma.hackathonJudge.update({ where: { id: judgeId }, data: { trackIds } }),
        prisma.judgeAssignment.deleteMany({ where: { id: { in: stale } } }),
      ])
      await recordAudit({ actorId: user.id, action: 'hackathon.judge.update', entityType: 'Hackathon', entityId: hackathonId, before: { trackIds: judge.trackIds }, after: { judgeId, trackIds, unassigned: stale.length } })
    } else {
      if (!email) throw new ActionError('Enter the judge’s email')
      if (await prisma.hackathonJudge.findUnique({ where: { hackathonId_email: { hackathonId, email } } })) throw new ActionError('Already a judge')
      await prisma.hackathonJudge.create({ data: { hackathonId, email, trackIds, userId: await verifiedUserIdByEmail(email), invitedById: user.id } })
      sendRoleInvite(email, 'judge', h, user.name)
      await recordAudit({ actorId: user.id, action: 'hackathon.judge.add', entityType: 'Hackathon', entityId: hackathonId, after: { email, trackIds } })
    }
    revalidate(h)
    return null
  },
)

export const removeJudge = action({ schema: z.object({ hackathonId: id, judgeId: id }), permission: 'user' }, async ({ hackathonId, judgeId }, user) => {
  const h = await assertManage(hackathonId, user)
  const j = await prisma.hackathonJudge.findFirst({ where: { id: judgeId, hackathonId }, include: { _count: { select: { assignments: { where: { review: { submittedAt: { not: null } } } } } } } })
  if (!j) throw new ActionError('Judge not found')
  if (j._count.assignments) throw new ActionError(`${j.email} already submitted ${j._count.assignments} review(s) - they can’t be removed`)
  await prisma.hackathonJudge.delete({ where: { id: j.id } })
  await recordAudit({ actorId: user.id, action: 'hackathon.judge.remove', entityType: 'Hackathon', entityId: hackathonId, before: { email: j.email } })
  revalidate(h)
  return null
})

// ── publish ────────────────────────────────────────────────────────────────

export const setHackathonStatus = action({ schema: z.object({ hackathonId: id, status: z.enum(['draft', 'published']) }), permission: 'user' }, async ({ hackathonId, status }, user) => {
  const h = await assertManage(hackathonId, user)
  if (status === 'published') {
    const full = await prisma.hackathon.findUniqueOrThrow({ where: { id: hackathonId }, include: { stages: { include: { criteria: { select: { weight: true } } } } } })
    const problems = publishChecklist({ ...full, eventPublished: isReachable(h.event.status) })
    if (problems.length) throw new ActionError(problems[0]!)
  }
  await prisma.hackathon.update({ where: { id: hackathonId }, data: { status } })
  await recordAudit({ actorId: user.id, action: 'hackathon.status.set', entityType: 'Hackathon', entityId: hackathonId, before: { status: h.status }, after: { status } })
  revalidate(h)
  return null
})

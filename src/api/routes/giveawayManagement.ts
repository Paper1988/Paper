import { insights, event, chronology, profiles, pageProfiles } from '@/Systems/GiveawayInsights.js'
import { actorFor, scopeFor } from '@/Systems/GiveawayPermissions.js'
import {
    publishGiveaway,
    defaults,
    type Input,
    validInput,
    writable,
    snow,
    integer
} from '@/Systems/GiveawayPublish.js'
import { giveawayChanged } from '@/Systems/GiveawayEvents.js'
import type { FastifyInstance } from 'fastify'
import { ChannelType } from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Giveaway from '@/Structures/Schemas/Giveaway.js'
import type { IGiveaway } from '../../../types/giveaway.js'
import { updatePanel } from '@/Systems/GiveawayPanel.js'
import { editPanel, active } from '@/Systems/GiveawayLifecycle.js'
import { getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'

const base = '/api/guilds/:guildId/giveaways'
const states = ['ACTIVE', 'PAUSED', 'ENDED', 'CANCELLED', 'FAILED', 'DRAWING']
type Params = { guildId: string; messageId?: string; action?: string }
function summary(g: IGiveaway) {
    const {
        messageId,
        guildId,
        channelId,
        prize,
        winnerCount,
        startAt,
        endAt,
        endedAt,
        remainingMs,
        hostedBy
    } = g
    return {
        messageId,
        guildId,
        channelId,
        prize,
        winnerCount,
        startAt,
        endAt,
        endedAt,
        remainingMs,
        hostedBy,
        participantCount: g.participants.length,
        state: g.state ?? (g.hasError ? 'FAILED' : g.ended ? 'ENDED' : 'ACTIVE'),
        revision: g.updatedAt?.getTime() ?? 0,
        url:
            'https://discord.com/channels/' +
            guildId +
            '/' +
            channelId +
            '/' +
            (g.replacementId || messageId)
    }
}
export function registerManagement(app: FastifyInstance, client: PaperClient, limit: RateLimit) {
    for (const [method, path] of [
        ['GET', ''],
        ['GET', '/options'],
        ['GET', '/stats'],
        ['GET', '/:messageId'],
        ['GET', '/:messageId/:action'],
        ['POST', ''],
        ['PATCH', '/:messageId'],
        ['POST', '/:messageId/:action']
    ] as const) {
        app.route<{
            Params: Params
            Querystring: { page?: string; state?: string; q?: string; kind?: string }
            Body: Record<string, unknown>
        }>({
            method,
            url: base + path,
            preHandler: limit(method === 'GET' ? 60 : 10, 60000),
            async handler(req, reply) {
                const { guildId, messageId, action } = req.params
                const member = await getGuildMember(client, req, reply, guildId)
                if (!member) return
                const actor = actorFor(member, guildId)
                const manager = actor.manager
                const scope = { ...scopeFor(actor), archived: { $ne: true } }
                const bad = (message = '參數格式不正確') => reply.code(400).send({ message })
                const denied = () => reply.code(403).send({ message: '沒有管理此活動或頻道的權限' })
                const conflict = () =>
                    reply.code(409).send({ message: '活動狀態已改變，請重新整理。' })
                const guild = member.guild
                if (path === '/options') {
                    if (!manager) return denied()
                    return {
                        channels: guild.channels.cache
                            .filter((c) => !!writable(member, c.id))
                            .map((c) => ({ id: c.id, name: c.name })),
                        roles: guild.roles.cache
                            .filter((r) => r.id !== guildId)
                            .map((r) => ({ id: r.id, name: r.name, color: r.hexColor }))
                    }
                }
                const page = Number(req.query.page ?? 1)
                if (!integer(page, 1, 10000)) return bad()
                const offset = (page - 1) * 25
                if (method === 'GET' && !messageId) {
                    const { q, state } = req.query
                    if (
                        (q !== undefined && (typeof q !== 'string' || q.length > 100)) ||
                        (state !== undefined && !states.includes(state))
                    ) {
                        return bad()
                    }
                    const filter = {
                        ...scope,
                        ...(q
                            ? { prize: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }
                            : {}),
                        ...(state
                            ? {
                                  $or: [
                                      { state: state as NonNullable<IGiveaway['state']> },
                                      ...(['ACTIVE', 'ENDED'].includes(state)
                                          ? [
                                                {
                                                    state: null,
                                                    ended: state === 'ENDED',
                                                    hasError: { $ne: true }
                                                }
                                            ]
                                          : state === 'FAILED'
                                            ? [{ state: null, hasError: true }]
                                            : [])
                                  ]
                              }
                            : {})
                    }
                    if (path === '/stats') return insights(actor)
                    const [rows, total] = await Promise.all([
                        Giveaway.find(filter)
                            .sort({ createdAt: -1, _id: -1 })
                            .skip(offset)
                            .limit(25),
                        Giveaway.countDocuments(filter)
                    ])
                    return { items: rows.map(summary), page, total, canCreate: manager }
                }
                const body = req.body ?? {}
                if (!messageId) {
                    if (!manager) return denied()
                    if (!snow(body.channelId)) return bad()
                    const channel = writable(member, body.channelId)
                    if (channel?.type !== ChannelType.GuildText) return denied()
                    const v = { ...defaults, ...body } as Input
                    if (!validInput(v, member)) return bad()
                    return reply
                        .code(201)
                        .send(await publishGiveaway(client, member, channel, v, guildId))
                }
                if (!snow(messageId)) return bad()
                const g = await Giveaway.findOne({ ...scope, messageId })
                if (!g) return reply.code(404).send({ message: '找不到活動或無權存取' })
                if (method === 'GET') {
                    if (action === 'export') {
                        const { kind } = req.query
                        if (kind !== 'participants' && kind !== 'winners') return bad()
                        const ids = kind === 'participants' ? g.participants : g.winners
                        const batch = ids.slice((page - 1) * 1000, page * 1000)
                        const people = profiles(guild, batch)
                        const winners = new Set(g.winners)
                        return {
                            page,
                            total: ids.length,
                            revision: summary(g).revision,
                            items: batch.map((id) => ({
                                id,
                                name: people[id]?.name ?? '',
                                winner: winners.has(id)
                            }))
                        }
                    }
                    if (action === 'participants') {
                        const items = g.participants.slice(offset, offset + 25)
                        return {
                            page,
                            total: g.participants.length,
                            items,
                            profiles: await pageProfiles(guild, items)
                        }
                    }
                    if (action === 'history') {
                        const timeline = chronology(g)
                        const rounds = g.rounds ?? []
                        return {
                            rounds,
                            winners: g.winners,
                            timeline,
                            profiles: profiles(guild, [
                                ...timeline.map((e) => e.actor),
                                ...rounds.flatMap((r) => [...r.previous, ...r.winners])
                            ])
                        }
                    }
                    if (action) return bad()
                    return {
                        ...summary(g),
                        profiles: await pageProfiles(guild, [g.hostedBy, ...g.winners]),
                        roleNames: Object.fromEntries(
                            [...(g.requiredRoles ?? []), ...(g.blacklistedRoles ?? [])].map(
                                (id) => [id, guild.roles.cache.get(id)?.name ?? id]
                            )
                        ),
                        failureReason: g.failureReason,
                        failedAt: g.failedAt,
                        attempts: g.attempts,
                        recoverable:
                            !!g.drawId && !!g.rounds?.some((round) => round.id === g.drawId),
                        description: g.description,
                        requiredRoles: g.requiredRoles,
                        blacklistedRoles: g.blacklistedRoles,
                        minAccountAge: g.minAccountAge,
                        minServerTime: g.minServerTime,
                        winners: g.winners
                    }
                }
                if (method === 'POST' && (action === 'recover' || action === 'republish')) {
                    if (
                        !Number.isSafeInteger(body.revision) ||
                        body.revision !== summary(g).revision ||
                        g.state !== 'FAILED'
                    ) {
                        return conflict()
                    }
                    if (
                        action === 'republish' &&
                        (!manager ||
                            g.failureReason !== 'MISSING' ||
                            !writable(member, g.channelId))
                    ) {
                        return denied()
                    }
                    try {
                        const winners = await client.giveawaysManager.recover(
                            g,
                            { ...actor, revision: body.revision as number },
                            action === 'republish'
                        )
                        if (!winners) return conflict()
                        return { ok: true, winners }
                    } catch {
                        return reply.code(503).send({ message: '復原尚未完成，請查看最新狀態。' })
                    }
                }
                const op = method === 'PATCH' ? 'edit' : action
                if (!op || !['edit', 'extend', 'pause', 'resume', 'cancel', 'sync'].includes(op)) {
                    return bad()
                }
                const state = summary(g).state
                const now = Date.now()
                if (
                    !['ACTIVE', 'PAUSED'].includes(state) &&
                    !(op === 'sync' && state === 'CANCELLED')
                ) {
                    return conflict()
                }
                if (state === 'ACTIVE' && g.endAt.getTime() <= now) return conflict()
                const channel = guild.channels.cache.get(g.channelId)
                if (
                    channel?.type !== ChannelType.GuildText ||
                    !channel.permissionsFor(member)?.has('ViewChannel')
                ) {
                    return denied()
                }
                const patch: Partial<IGiveaway> = {}
                if (op === 'edit') {
                    const fields = [
                        'prize',
                        'description',
                        'winnerCount',
                        'requiredRoles',
                        'blacklistedRoles',
                        'minAccountAge',
                        'minServerTime'
                    ]
                    const keys = Object.keys(body).filter((k) => k !== 'revision')
                    if (!keys.length || keys.some((k) => !fields.includes(k))) return bad()
                    if (
                        g.participants.length &&
                        keys.some((k) => !['description', 'prize'].includes(k))
                    ) {
                        return bad('已有參加者，無法變更名額或資格。')
                    }
                    const v = { ...defaults, ...g.toObject(), ...body, durationMinutes: 1 }
                    if (!validInput(v, member)) return bad()
                    Object.assign(patch, Object.fromEntries(keys.map((k) => [k, body[k]])))
                } else if (op === 'pause') {
                    if (state !== 'ACTIVE') return conflict()
                    patch.state = 'PAUSED'
                    patch.remainingMs = g.endAt.getTime() - now
                } else if (op === 'resume') {
                    if (state !== 'PAUSED' || !g.remainingMs) return conflict()
                    patch.state = 'ACTIVE'
                    patch.endAt = new Date(now + g.remainingMs)
                    patch.remainingMs = 0
                } else if (op === 'extend') {
                    patch.reminded = false
                    if (!integer(body.minutes, 1, 525600)) return bad()
                    const remaining =
                        (state === 'PAUSED' ? (g.remainingMs ?? 0) : g.endAt.getTime() - now) +
                        Number(body.minutes) * 60000
                    if (remaining > 525600 * 60000) return bad()
                    if (state === 'PAUSED') patch.remainingMs = remaining
                    else patch.endAt = new Date(now + remaining)
                } else if (op === 'cancel') {
                    patch.state = 'CANCELLED'
                    patch.ended = true
                    patch.endedAt = new Date()
                }
                if (op !== 'sync' && body.revision !== summary(g).revision) return conflict()
                const saved =
                    op === 'sync'
                        ? g
                        : await Giveaway.findOneAndUpdate(
                              {
                                  ...scope,
                                  _id: g._id,
                                  updatedAt: g.updatedAt ?? { $exists: false },
                                  ...(state === 'ACTIVE'
                                      ? { ...active, endAt: { $gt: new Date() } }
                                      : { state: 'PAUSED' }),
                                  ...(op === 'edit' && !g.participants.length
                                      ? { 'participants.0': { $exists: false } }
                                      : {})
                              },
                              {
                                  $set: patch,
                                  $push: event(
                                      op,
                                      member.id,
                                      op === 'extend'
                                          ? String(body.minutes)
                                          : op === 'edit'
                                            ? Object.keys(patch)
                                                  .filter(
                                                      (key) =>
                                                          JSON.stringify(
                                                              patch[key as keyof IGiveaway]
                                                          ) !==
                                                          JSON.stringify(g[key as keyof IGiveaway])
                                                  )
                                                  .join(',')
                                            : undefined
                                  ),
                                  ...(op === 'edit' &&
                                      !g.participants.length && { $inc: { eligibilityVersion: 1 } })
                              },
                              { returnDocument: 'after', runValidators: true }
                          )
                if (!saved) return conflict()
                if (op !== 'sync') giveawayChanged(saved)
                if (saved.state === 'ACTIVE') {
                    client.giveawaysManager.scheduleEnd(
                        messageId,
                        saved.endAt.getTime() - Date.now()
                    )
                }
                try {
                    await editPanel(messageId, async () => {
                        const latest = await Giveaway.findOne({ _id: g._id })
                        if (
                            !latest ||
                            !['ACTIVE', 'PAUSED', 'CANCELLED'].includes(summary(latest).state)
                        ) {
                            return
                        }
                        await channel.messages.edit(messageId, updatePanel(latest))
                    })
                    if (op === 'sync') {
                        await Giveaway.updateOne(
                            { _id: g._id, archived: { $ne: true } },
                            { $push: event('sync', member.id) }
                        )
                    }
                    if (op === 'sync') giveawayChanged(saved)
                    return { ...summary(saved), synced: true }
                } catch {
                    return reply.code(202).send({
                        ...summary(saved),
                        synced: false,
                        message: '已儲存，請重試同步 Discord 訊息。'
                    })
                }
            }
        })
    }
}

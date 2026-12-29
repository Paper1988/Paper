import type { FastifyInstance } from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import Plans from '@/Structures/Schemas/GiveawayPlan.js'
import { planChanged } from '@/Systems/GiveawayPlanner.js'
import {
    validInput,
    defaults,
    writable,
    snow,
    integer,
    type Input
} from '@/Systems/GiveawayPublish.js'
import { getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'

export function registerPlans(app: FastifyInstance, client: PaperClient, limit: RateLimit) {
    for (const method of ['GET', 'POST'] as const) {
        app.route<{
            Params: { guildId: string }
            Body: Record<string, unknown>
            Querystring: { page?: string; from?: string; to?: string; calendar?: string }
        }>({
            method,
            url: '/api/guilds/:guildId/giveaways/plans',
            preHandler: limit(method === 'GET' ? 60 : 10, 60000),
            async handler(req, reply) {
                const { guildId } = req.params
                const member = await getGuildMember(client, req, reply, guildId)
                if (!member) return
                if (!member.permissions.has('ManageGuild')) {
                    return reply.code(403).send({ message: '需要管理伺服器權限。' })
                }
                const scope = { guildId, hostedBy: member.id }
                const bad = (message = '參數格式不正確') => reply.code(400).send({ message })
                const conflict = () =>
                    reply.code(409).send({ message: '項目已更新或正在發布，請重新整理。' })
                if (method === 'GET') {
                    const page = Number(req.query.page ?? 1)
                    if (!integer(page, 1, 10000)) return bad()
                    const { calendar, from, to } = req.query
                    const start = Number(from),
                        end = Number(to)
                    const range = from !== undefined || to !== undefined
                    if (
                        (calendar || range) &&
                        (!integer(start, 0, 8640000000000000) ||
                            !integer(end, start + 1, 8640000000000000) ||
                            end - start > 32 * 86400000)
                    ) {
                        return bad()
                    }
                    const filter = range
                        ? {
                              ...scope,
                              state: 'SCHEDULED' as const,
                              publishAt: { $gte: new Date(start), $lt: new Date(end) }
                          }
                        : scope
                    if (calendar === '1') {
                        const posts = await Plans.find(filter).select('publishAt -_id').lean()
                        return { times: posts.map((p) => p.publishAt) }
                    }
                    const [items, total] = await Promise.all([
                        Plans.find(filter)
                            .sort(range ? { publishAt: 1, _id: 1 } : { updatedAt: -1, _id: -1 })
                            .skip((page - 1) * 25)
                            .limit(25)
                            .lean(),
                        Plans.countDocuments(filter)
                    ])
                    return { items, total, page }
                }
                const body = req.body ?? {}
                const { id, revision, mode } = body
                if (
                    id !== undefined &&
                    (typeof id !== 'string' ||
                        !/^[a-f0-9]{24}$/.test(id) ||
                        !integer(revision, 1, Number.MAX_SAFE_INTEGER))
                ) {
                    return bad()
                }
                const filter = {
                    ...scope,
                    _id: String(id),
                    revision: Number(revision),
                    state: { $ne: 'PUBLISHING' as const }
                }
                if (mode === 'RECONCILE') {
                    if (!id) return bad()
                    const plan = await Plans.findOneAndUpdate(
                        { ...filter, state: 'FAILED', sentId: { $exists: true } },
                        {
                            $set: { state: 'SCHEDULED', publishAt: new Date() },
                            $inc: { revision: 1 }
                        },
                        { returnDocument: 'after' }
                    )
                    if (!plan) return conflict()
                    planChanged(plan)
                    return { ok: true }
                }
                if (mode === 'DELETE') {
                    if (!id) return bad()
                    const removed = await Plans.findOneAndDelete(filter)
                    if (!removed) return conflict()
                    planChanged(removed)
                    return { ok: true }
                }
                if (
                    mode !== 'DRAFT' &&
                    mode !== 'TEMPLATE' &&
                    mode !== 'SCHEDULED' &&
                    mode !== 'NOW'
                ) {
                    return bad()
                }
                const schedule = mode === 'SCHEDULED' || mode === 'NOW'
                const publishAt =
                    mode === 'NOW'
                        ? new Date()
                        : mode === 'SCHEDULED' && typeof body.publishAt === 'string'
                          ? new Date(body.publishAt)
                          : null
                if (mode === 'SCHEDULED' && (!publishAt || !(publishAt.getTime() > Date.now()))) {
                    return bad('請選擇未來的發布時間。')
                }
                const channelId = body.channelId ?? ''
                if (channelId !== '' && !snow(channelId)) return bad()
                if ((schedule || channelId) && (!channelId || !writable(member, channelId))) {
                    return bad('請選擇可發布的頻道。')
                }
                const input = Object.fromEntries(
                    ['prize', 'durationMinutes', 'winnerCount', ...Object.keys(defaults)].map(
                        (key) => [key, body[key] ?? defaults[key as keyof typeof defaults]]
                    )
                ) as Input
                if (!validInput(input, member)) return bad('請確認獎品、時間、名額與身分組。')
                input.prize = input.prize.trim()
                const fields = {
                    channelId,
                    input,
                    publishAt,
                    state: mode === 'NOW' ? 'SCHEDULED' : mode
                } as const
                const plan = id
                    ? await Plans.findOneAndUpdate(
                          { ...filter, sentId: { $exists: false } },
                          { $set: fields, $unset: { failure: 1 }, $inc: { revision: 1 } },
                          { returnDocument: 'after', runValidators: true }
                      )
                    : await Plans.create({ ...scope, ...fields })
                if (!plan) return conflict()
                planChanged(plan)
                return { id: plan.id, state: plan.state, revision: plan.revision }
            }
        })
    }
}

import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { aggregateWeeklyStats } from '@/jobs/weeklyAggregation.js'
import BotStatusHistory from '@/Structures/Schemas/BotStatusHistory.js'
import GuildConfig from '@/Structures/Schemas/GuildConfig.js'
import { Logger } from '@/libs/utils/logger.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { authorizeGuildManager } from '../authorization.js'

type GuildListItem = {
    id: string
    name: string
    icon: string | null
    memberCount: number
    ownerId: string
}
import type { RateLimit } from '../rateLimit.js'

export function registerCoreRoutes(
    fastify: FastifyInstance,
    client: PaperClient,
    rateLimit: RateLimit
) {
    const guildListCache = new Map<string, { expiresAt: number; guilds: GuildListItem[] }>()
    const guildListRequests = new Map<string, Promise<GuildListItem[]>>()

    fastify.get('/health', async (_request, reply) => {
        return reply.code(200).send({ status: 'OK', timestamp: new Date().toISOString() })
    })

    fastify.get('/api/bot-status', async (_request, reply) => {
        if (client.isReady()) {
            const nodes = client.musicManager?.getDiagnostics?.()
            return reply.send({
                musicReady: nodes ? nodes.readyCount > 0 : undefined,
                status: 'online',
                username: client.user?.tag,
                guildCount: client.guilds.cache.size,
                memberCount: client.guilds.cache.reduce(
                    (total, guild) => total + guild.memberCount,
                    0
                )
            })
        }
        return reply.code(503).send({ status: 'offline', message: '機器人已離線' })
    })

    fastify.get<{ Querystring: { hours?: string } }>(
        '/api/bot-status/history',
        {
            config: { rateLimit: { max: 60, timeWindow: 60_000 } },
            preHandler: rateLimit(60, 60_000)
        },
        async (request, reply) => {
            const hours = request.query.hours === undefined ? 24 : Number(request.query.hours)
            if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
                return reply.code(400).send({ message: 'hours 必須是 1 到 168 之間的整數' })
            }

            try {
                const since = new Date(Date.now() - hours * 60 * 60 * 1000)
                const records = await BotStatusHistory.find(
                    { timestamp: { $gte: since } },
                    { _id: 0, timestamp: 1, status: 1 }
                )
                    .sort({ timestamp: 1 })
                    .lean()

                return reply.send(
                    records.map((record) => ({
                        timestamp: record.timestamp.toISOString(),
                        status: record.status as 0 | 1
                    }))
                )
            } catch (error) {
                fastify.log.error(error, '無法讀取機器人狀態歷史')
                return reply.code(500).send({ message: '無法讀取機器人狀態歷史' })
            }
        }
    )

    fastify.get(
        '/api/guilds',
        {
            config: { rateLimit: { max: 20, timeWindow: 60_000 } },
            preHandler: rateLimit(20, 60_000)
        },
        async (request: FastifyRequest, reply) => {
            if (!client.isReady()) {
                return reply.code(503).send({ message: 'Bot is not ready yet.' })
            }

            const userId = request.headers['x-discord-id']
            if (typeof userId !== 'string' || !/^\d{17,20}$/.test(userId)) {
                return reply.code(400).send({ message: 'userId is required' })
            }

            try {
                const now = Date.now()
                const cached = guildListCache.get(userId)
                if (cached && cached.expiresAt > now) {
                    return reply.send(cached.guilds)
                }
                if (cached) guildListCache.delete(userId)

                let guildRequest = guildListRequests.get(userId)
                if (!guildRequest) {
                    guildRequest = (async () => {
                        const guilds = [...client.guilds.cache.values()]
                        const results: Array<GuildListItem | null> = new Array(guilds.length).fill(
                            null
                        )
                        let nextIndex = 0
                        let cacheable = true

                        const worker = async () => {
                            while (true) {
                                const index = nextIndex++
                                if (index >= guilds.length) return

                                const guild = guilds[index]!
                                if (guild.ownerId === userId) {
                                    results[index] = {
                                        id: guild.id,
                                        name: guild.name,
                                        icon: guild.iconURL(),
                                        memberCount: guild.memberCount,
                                        ownerId: guild.ownerId
                                    }
                                    continue
                                }

                                try {
                                    if (!guild.members.cache.has(userId)) {
                                        await guild.members.fetch(userId)
                                    }
                                    results[index] = {
                                        id: guild.id,
                                        name: guild.name,
                                        icon: guild.iconURL(),
                                        memberCount: guild.memberCount,
                                        ownerId: guild.ownerId
                                    }
                                } catch (error) {
                                    // Unknown Member is expected; other errors may be transient.
                                    if ((error as { code?: number }).code !== 10007) {
                                        cacheable = false
                                    }
                                }
                            }
                        }

                        await Promise.all(
                            Array.from({ length: Math.min(5, guilds.length) }, () => worker())
                        )

                        const userGuilds = results.filter(
                            (guild): guild is GuildListItem => guild !== null
                        )

                        if (cacheable) {
                            if (guildListCache.size >= 5_000) {
                                for (const [cachedUserId, entry] of guildListCache) {
                                    if (entry.expiresAt <= Date.now()) {
                                        guildListCache.delete(cachedUserId)
                                    }
                                }
                            }
                            if (guildListCache.size >= 5_000) {
                                const oldestKey = guildListCache.keys().next().value
                                if (oldestKey) guildListCache.delete(oldestKey)
                            }
                            guildListCache.set(userId, {
                                expiresAt: Date.now() + 30_000,
                                guilds: userGuilds
                            })
                        }

                        return userGuilds
                    })()
                    guildListRequests.set(userId, guildRequest)
                }

                try {
                    return reply.send(await guildRequest)
                } finally {
                    if (guildListRequests.get(userId) === guildRequest) {
                        guildListRequests.delete(userId)
                    }
                }
            } catch (error) {
                fastify.log.error(error, '抓取伺服器資料失敗')
                return reply.code(500).send({ message: '抓取伺服器資料失敗' })
            }
        }
    )

    fastify.get(
        '/api/guilds/:guildId',
        {
            config: { rateLimit: { max: 30, timeWindow: 60_000 } },
            preHandler: rateLimit(30, 60_000)
        },
        async (request: FastifyRequest<{ Params: { guildId: string } }>, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildManager(client, request, reply, guildId))) return
            const guild = client.guilds.cache.get(guildId)
            if (!guild) return reply.code(404).send({ message: '在快取中找不到伺服器' })

            return reply.send({
                id: guild.id,
                name: guild.name,
                icon: guild.iconURL(),
                memberCount: guild.memberCount,
                ownerId: guild.ownerId,
                description: guild.description,
                features: guild.features,
                preferredLocale: guild.preferredLocale,
                verificationLevel: guild.verificationLevel,
                channels: guild.channels.cache.map((channel) => ({
                    id: channel.id,
                    name: channel.name,
                    type: channel.type
                }))
            })
        }
    )

    fastify.get(
        '/api/guilds/:guildId/config',
        {
            config: { rateLimit: { max: 30, timeWindow: 60_000 } },
            preHandler: rateLimit(30, 60_000)
        },
        async (request: FastifyRequest<{ Params: { guildId: string } }>, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildManager(client, request, reply, guildId))) return

            try {
                const config = await GuildConfig.findOne({ guildId }).lean()
                return reply.send({
                    guildId,
                    disabledCommands: config?.disabledCommands ?? [],
                    availableCommands: client.getAvailableConfigCommands()
                })
            } catch (error) {
                fastify.log.error(error, '讀取伺服器設定失敗')
                return reply.code(500).send({ message: '讀取伺服器設定失敗' })
            }
        }
    )

    fastify.put(
        '/api/guilds/:guildId/config',
        {
            config: { rateLimit: { max: 10, timeWindow: 60_000 } },
            preHandler: rateLimit(10, 60_000)
        },
        async (
            request: FastifyRequest<{
                Params: { guildId: string }
                Body: { disabledCommands?: unknown }
            }>,
            reply
        ) => {
            const { guildId } = request.params
            if (!(await authorizeGuildManager(client, request, reply, guildId))) return

            const disabledCommands = request.body?.disabledCommands
            if (
                !Array.isArray(disabledCommands) ||
                !disabledCommands.every(
                    (command): command is string => typeof command === 'string'
                ) ||
                new Set(disabledCommands).size !== disabledCommands.length
            ) {
                return reply.code(400).send({ message: 'disabledCommands 必須是無重複字串陣列' })
            }

            const availableCommands = new Set(
                client.getAvailableConfigCommands().map((command) => command.name)
            )
            if (disabledCommands.some((command) => !availableCommands.has(command))) {
                return reply.code(400).send({ message: '包含無法設定的指令' })
            }

            try {
                const config = await GuildConfig.findOneAndUpdate(
                    { guildId },
                    { $set: { disabledCommands } },
                    {
                        returnDocument: 'after',
                        upsert: true,
                        runValidators: true,
                        setDefaultsOnInsert: true
                    }
                ).lean()

                return reply.send({
                    guildId,
                    disabledCommands: config?.disabledCommands ?? [],
                    availableCommands: client.getAvailableConfigCommands()
                })
            } catch (error) {
                fastify.log.error(error, '更新伺服器設定失敗')
                return reply.code(500).send({ message: '更新伺服器設定失敗' })
            }
        }
    )

    fastify.get(
        '/aggregateWeeklyStats',
        { config: { rateLimit: { max: 1, timeWindow: 60_000 } }, preHandler: rateLimit(1, 60_000) },
        async (_request, reply) => {
            try {
                await aggregateWeeklyStats()
                return reply.code(200).send({ ok: true })
            } catch (error) {
                Logger.error(error as Error)
                return reply.code(500).send({ ok: false, message: '週統計彙整失敗' })
            }
        }
    )
}

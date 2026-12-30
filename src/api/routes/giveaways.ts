import { actorFor } from '@/Systems/GiveawayPermissions.js'
import { registerPlans } from './giveawayPlans.js'
import { registerGiveawayEvents } from './giveawayEvents.js'
import { registerManagement } from './giveawayManagement.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { FastifyInstance } from 'fastify'
import { getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'
export function registerGiveawayRoutes(
    fastify: FastifyInstance,
    client: PaperClient,
    rateLimit: RateLimit
) {
    registerPlans(fastify, client, rateLimit)
    registerGiveawayEvents(fastify, client, rateLimit)
    registerManagement(fastify, client, rateLimit)
    for (const action of ['end', 'reroll'] as const) {
        fastify.post<{ Params: { guildId: string; messageId: string } }>(
            '/api/guilds/:guildId/giveaways/:messageId/' + action,
            { preHandler: rateLimit(10, 60000) },
            async (request, reply) => {
                const { guildId, messageId } = request.params
                const member = await getGuildMember(client, request, reply, guildId)
                if (!member) return
                if (!/^\d{17,20}$/.test(messageId)) {
                    return reply.code(400).send({ message: '無效活動 ID' })
                }
                const revision = (request.body as { revision?: number } | undefined)?.revision
                if (revision !== undefined && !Number.isSafeInteger(revision)) {
                    return reply.code(400).send({ message: '版本格式錯誤' })
                }
                try {
                    const winners = await client.giveawaysManager[action](messageId, {
                        ...actorFor(member, guildId),
                        ...(revision !== undefined && { revision })
                    })
                    if (!winners) {
                        return reply
                            .code(409)
                            .send({ message: '活動不存在、狀態已變更或不符合操作條件。' })
                    }
                    return reply.send({ ok: true, winners })
                } catch (error) {
                    fastify.log.error(error, '抽獎操作失敗')
                    return reply
                        .code(503)
                        .send({ message: '無法確認發布結果，請先查看 Discord 活動訊息。' })
                }
            }
        )
    }
}

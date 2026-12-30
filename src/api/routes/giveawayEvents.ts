import { canView } from '@/Systems/GiveawayPermissions.js'
import type { FastifyInstance } from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { subscribeGiveaways } from '@/Systems/GiveawayEvents.js'
import { getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'

export function registerGiveawayEvents(
    app: FastifyInstance,
    client: PaperClient,
    limit: RateLimit
) {
    const connections = new Set<() => void>()
    app.addHook('preClose', async () => {
        for (const close of connections) close()
    })
    app.get<{ Params: { guildId: string } }>(
        '/api/guilds/:guildId/giveaways/events',
        { preHandler: limit(20, 60000) },
        async (req, reply) => {
            const { guildId } = req.params
            const member = await getGuildMember(client, req, reply, guildId)
            if (!member || reply.raw.destroyed) return
            const viewerId = member.id
            reply.hijack()
            const res = reply.raw
            res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'private, no-store, no-transform',
                'X-Accel-Buffering': 'no'
            })
            const viewer = () =>
                client.isReady() && client.guilds.cache.get(guildId)?.members.cache.get(viewerId)
            function send(event: string) {
                if (res.destroyed || res.writableEnded) return close()
                if (!res.write('event: ' + event + '\ndata: {}\n\n')) close()
            }
            const unsubscribe = subscribeGiveaways(
                guildId,
                ({ channelId, hostedBy, privatePlan }) => {
                    const current = viewer()
                    if (!current) return close()
                    if (privatePlan) {
                        if (current.id === hostedBy && current.permissions.has('ManageGuild')) {
                            send('change')
                        }
                        return
                    }
                    if (current.id !== hostedBy && !current.permissions.has('ManageGuild')) return
                    if (!canView(current, channelId)) return
                    send('change')
                }
            )
            const heartbeat = setInterval(() => (viewer() ? send('ping') : close()), 15000)
            const lifetime = setTimeout(close, 240000)
            function close() {
                if (!connections.delete(close)) return
                unsubscribe()
                clearTimeout(lifetime)
                clearInterval(heartbeat)
                if (!res.destroyed && !res.writableEnded) res.end()
            }
            connections.add(close)
            res.once('close', close)
            res.once('error', close)
            send('ready')
        }
    )
}

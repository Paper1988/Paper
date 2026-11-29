import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { authorizeGuildManager } from '../authorization.js'

export function registerMusicRoutes(fastify: FastifyInstance, client: PaperClient) {
    type MusicParams = { Params: { guildId: string } }

    const musicRouteRateLimit = {
        max: 30,
        timeWindow: '1 minute'
    }

    const getPlayer = (guildId: string) => client.musicManager?.getPlayer(guildId)

    fastify.get<MusicParams>('/api/guilds/:guildId/music/queue', {
        config: { rateLimit: musicRouteRateLimit },
        handler: async (request, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildManager(client, request, reply, guildId))) return
            const player = await getPlayer(guildId)

            if (!player || !player.playing) {
                return reply.send({ playing: false, tracks: [] })
            }

            reply.send({
                playing: true,
                paused: player.paused,
                repeatMode: player.loop,
                volume: player.volume,
                currentTrack: {
                    title: player.currentTrack?.title,
                    url: player.currentTrack?.uri,
                    duration: player.currentTrack?.duration,
                    thumbnail: player.currentTrack?.artworkUrl,
                    author: player.currentTrack?.author,
                    requestedBy: player.currentTrack?.requesterId
                },
                tracks: player.queue.map((track) => ({
                    title: track.title,
                    url: track.uri,
                    duration: track.duration,
                    thumbnail: track.artworkUrl,
                    author: track.author,
                    requestedBy: track.requesterId
                }))
            })
        }
    })

    fastify.post<MusicParams>('/api/guilds/:guildId/music/skip', {
        config: { rateLimit: musicRouteRateLimit },
        handler: async (request, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildManager(client, request, reply, guildId))) return
            const player = await getPlayer(guildId)

            if (!player || !player.playing) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }

            await client.musicManager!.skip(guildId)
            reply.send({ ok: true })
        }
    })

    fastify.post<MusicParams>('/api/guilds/:guildId/music/pause', {
        config: { rateLimit: musicRouteRateLimit },
        handler: async (request, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildManager(client, request, reply, guildId))) return
            const player = await getPlayer(guildId)

            if (!player || !player.playing) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }

            if (player.paused) {
                return reply.code(400).send({ message: '音樂已經是暫停狀態' })
            }

            await client.musicManager!.pause(guildId)
            reply.send({ ok: true })
        }
    })

    fastify.post<MusicParams>('/api/guilds/:guildId/music/resume', {
        config: { rateLimit: musicRouteRateLimit },
        handler: async (request, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildManager(client, request, reply, guildId))) return
            const player = await getPlayer(guildId)

            if (!player || !player.playing) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }

            if (!player.paused) {
                return reply.code(400).send({ message: '音樂沒有在暫停狀態' })
            }

            await client.musicManager!.resume(guildId)
            reply.send({ ok: true })
        }
    })

    fastify.delete<MusicParams>('/api/guilds/:guildId/music/queue', {
        config: { rateLimit: musicRouteRateLimit },
        handler: async (request, reply) => {
            const { guildId } = request.params
            if (!(await authorizeGuildManager(client, request, reply, guildId))) return
            const player = await getPlayer(guildId)

            if (!player) {
                return reply.code(400).send({ message: '目前沒有在播放音樂' })
            }

            await client.musicManager!.destroyPlayer(guildId)
            reply.send({ ok: true })
        }
    })
}

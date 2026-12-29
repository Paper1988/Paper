import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { resolveMusicAccess } from '@/Systems/Music/MusicPermissions.js'
import { getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'
import type { GuildMember } from 'discord.js'

const epoch = randomUUID()
let version = 0
type Params = { Params: { guildId: string } }

// Both transports use exactly the same projection. Never expose encoded tracks.
async function snapshot(client: PaperClient, member: GuildMember) {
    const stamp = { epoch, version: ++version }
    const access = await resolveMusicAccess(client, member, 'read')
    const { player, permissions } = access
    const controls = {
        canControl: permissions.player,
        stayConnected: player?.stayConnected,
        canControlTrack: permissions.track,
        canEnqueue: permissions.enqueue,
        canAdjustVolume: permissions.enqueue && !!player
    }
    if (!player?.currentTrack) {
        return {
            ...stamp,
            playing: false,
            playbackId: player?.playbackId.description,
            tracks: [],
            ...controls
        }
    }

    return {
        ...stamp,
        playing: true,
        playbackId: player.playbackId.description,
        ...controls,
        paused: player.paused,
        position: player.position ?? 0,
        repeatMode: player.loop,
        volume: player.volume,
        autoPlay: player.autoPlay,
        queueLength: player.queue.length,
        previousAvailable: player.previousCount > 0,
        currentTrack: {
            title: player.currentTrack?.title,
            url: player.currentTrack?.uri,
            duration: player.currentTrack?.duration,
            position: player.position,
            thumbnail: player.currentTrack?.artworkUrl,
            author: player.currentTrack?.author,
            requestedBy: player.currentTrack?.requesterId,
            isStream: player.currentTrack?.isStream,
            playbackSource: player.currentTrack?.playbackSource
        },
        tracks: player.queue.slice(0, 10).map((track) => ({
            title: track.title,
            url: track.uri,
            duration: track.duration,
            thumbnail: track.artworkUrl,
            author: track.author,
            requestedBy: track.requesterId
        }))
    }
}

export function registerPlaybackRoutes(
    app: FastifyInstance,
    client: PaperClient,
    limit: RateLimit
) {
    app.get<Params>(
        '/api/guilds/:guildId/music/queue',
        { preHandler: limit(30, 60000) },
        async (request, reply) => {
            const member = await getGuildMember(client, request, reply, request.params.guildId)
            if (member) return snapshot(client, member)
        }
    )

    const connections = new Set<() => void>()
    app.addHook('preClose', async () => {
        for (const close of connections) close()
    })
    app.get<Params>(
        '/api/guilds/:guildId/music/events',
        { preHandler: limit(20, 60000) },
        async (request, reply) => {
            const { guildId } = request.params
            const member = await getGuildMember(client, request, reply, guildId)
            if (!member || reply.raw.destroyed) return
            const viewer = member
            reply.hijack()
            const res = reply.raw
            res.writeHead(200, {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'private, no-cache, no-store, no-transform',
                'X-Accel-Buffering': 'no'
            })
            let closed = false
            let running = false
            let dirty = false
            let timer: NodeJS.Timeout | undefined
            const allowed = () =>
                client.isReady() && client.guilds.cache.get(guildId)?.members.cache.has(member.id)
            function close() {
                if (closed) return
                closed = true
                unsubscribe()
                connections.delete(close)
                clearTimeout(timer)
                clearInterval(heartbeat)
                clearInterval(calibration)
                clearTimeout(lifetime)
                if (!res.destroyed && !res.writableEnded) res.end()
            }
            function send(data: string) {
                if (!closed && !res.write(data) && res.writableLength > 262144) close()
            }
            function schedule() {
                if (closed) return
                dirty = true
                if (running || timer) return
                timer = setTimeout(() => {
                    timer = undefined
                    void flush()
                }, 80)
            }
            async function flush() {
                if (closed || !allowed()) return close()
                running = true
                dirty = false
                try {
                    const state = await snapshot(client, viewer)
                    if (!allowed()) return close()
                    send(
                        'id: ' +
                            state.epoch +
                            ':' +
                            state.version +
                            '\ndata: ' +
                            JSON.stringify(state) +
                            '\n\n'
                    )
                } catch (error) {
                    request.log.warn({ err: error, guildId }, 'Playback stream interrupted')
                    close()
                } finally {
                    running = false
                    if (dirty) schedule()
                }
            }
            const unsubscribe = client.musicSessions.subscribe(guildId, schedule)
            const heartbeat = setInterval(
                () => (allowed() ? send('event: ping\ndata: {}\n\n') : close()),
                15000
            )
            const calibration = setInterval(schedule, 60000)
            // Renew the NextAuth session and guild membership on each reconnect.
            const lifetime = setTimeout(close, 240000)
            connections.add(close)
            res.once('close', close)
            res.once('error', close)
            void flush()
        }
    )
}

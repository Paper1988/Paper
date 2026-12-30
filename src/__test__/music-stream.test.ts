import assert from 'node:assert/strict'
import Fastify from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { MusicSessionManager } from '@/Systems/Music/MusicSessionManager.js'
import { MusicManager } from '@/Systems/Music/MusicManager.js'
import type { MusicAdapter } from '@/Systems/Music/MusicAdapter.js'
import { registerPlaybackRoutes } from '@/api/routes/playback.js'
import { createRateLimiter } from '@/api/rateLimit.js'

describe('Playback SSE', () => {
    it('streams only authorized guild snapshots and closes on revocation and shutdown', async () => {
        const id = '123456789012345678'
        const members = new Map()
        const guild = {
            id,
            members: {
                cache: members,
                fetch: async () => {
                    throw Error('not a member')
                }
            }
        }
        members.set(id, { id, guild, voice: { channelId: 'vc', channel: { id: 'vc' } } })
        const sessions = new MusicSessionManager()
        let position = 0
        let playing = false
        let snapshots = 0
        const adapter = {
            getPlayer: async () => {
                snapshots++
                return playing
                    ? {
                          guildId: id,
                          voiceChannelId: 'vc',
                          playbackId: Symbol('first'),
                          position,
                          currentTrack: { title: 'Demo', encoded: 'private-audio' },
                          queue: [],
                          playing: true,
                          paused: false
                      }
                    : null
            },
            seek: async (_id: string, ms: number) => {
                position = ms
            }
        } as unknown as MusicAdapter
        const music = new MusicManager(adapter, sessions)
        const client = {
            isReady: () => true,
            guilds: { cache: new Map([[id, guild]]) },
            musicSessions: sessions,
            musicManager: music
        } as unknown as PaperClient
        const app = Fastify()
        registerPlaybackRoutes(app, client, createRateLimiter())
        const original = MusicDB.findOne
        MusicDB.findOne = (async () => ({ DJModeEnabled: false })) as unknown as typeof original
        try {
            const base =
                (await app.listen({ host: '127.0.0.1', port: 0 })) + '/api/guilds/' + id + '/music/'
            const headers = { 'x-discord-id': id }
            const connect = () =>
                fetch(base + 'events', { headers, signal: AbortSignal.timeout(3500) })
            assert.equal((await fetch(base + 'events')).status, 401)
            assert.equal(
                (
                    await fetch(base + 'events', {
                        headers: { 'x-discord-id': '222222222222222222' }
                    })
                ).status,
                403
            )
            const stream = await connect()
            assert.match(stream.headers.get('content-type')!, /text\/event-stream/)
            const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
            let buffer = ''
            async function read() {
                while (!buffer.includes('\n\n')) {
                    const { value, done } = await reader.read()
                    assert.ok(!done)
                    buffer += value
                }
                const end = buffer.indexOf('\n\n')
                const event = buffer.slice(0, end)
                buffer = buffer.slice(end + 2)
                assert.ok(!event.includes('private-audio'))
                return JSON.parse(event.split('data: ')[1]!)
            }
            const initial = await read()
            assert.equal(initial.playing, false)
            playing = true
            sessions.changed('other')
            await new Promise((resolve) => setTimeout(resolve, 110))
            assert.equal(snapshots, 1)
            await music.seek(id, 10)
            await music.seek(id, 900)
            const next = await read()
            assert.equal(snapshots, 2)
            assert.equal(next.canControl, true)
            assert.equal(next.position, 900)
            assert.equal(next.epoch, initial.epoch)
            assert.ok(next.version > initial.version)
            const rest = await (await fetch(base + 'queue', { headers })).json()
            assert.deepEqual({ ...rest, version: next.version }, next)
            members.delete(id)
            sessions.changed(id)
            assert.ok((await reader.read()).done)
            members.set(id, { id, guild, voice: {} })
            const again = await connect()
            const second = again.body!.getReader()
            assert.ok(!(await second.read()).done)
            await app.close()
            assert.ok((await second.read()).done)
        } finally {
            MusicDB.findOne = original
            await app.close()
        }
    })
})

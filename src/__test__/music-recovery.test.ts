import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { EventEmitter } from 'node:events'
import { setImmediate as flush } from 'node:timers/promises'
import { Client, Collection } from 'discord.js'
import { type LavalinkManager } from 'lavalink-client'
import { batches, checkpoint, installRecovery, usable } from '../Systems/Music/PlaybackRecovery.js'
import { MusicSessionManager } from '../Systems/Music/MusicSessionManager.js'
import { MusicMetrics } from '../Systems/Music/MusicMetrics.js'
import { LavalinkClientAdapter } from '../Systems/Music/adapters/LavalinkClientAdapter.js'
import type { MusicPlayerSnapshot, PlaybackCheckpoint } from '../Systems/Music/types.js'
import type { PaperClient } from '../Structures/classes/PaperClient.js'

const track = {
    encoded: 'song',
    identifier: 'id',
    title: 'Title',
    author: 'Artist',
    uri: 'https://example.org',
    sourceName: 'youtube',
    duration: 100000000,
    isStream: false
}
function player(): MusicPlayerSnapshot {
    return {
        guildId: '1',
        voiceChannelId: '2',
        textChannelId: '3',
        playing: true,
        connected: true,
        paused: false,
        position: 5000,
        volume: 35,
        loop: 'queue',
        autoPlay: true,
        currentTrack: track,
        queue: [{ ...track, encoded: 'next' }],
        playerId: Symbol(),
        playbackId: Symbol(),
        previousCount: 0
    }
}

function fixture() {
    const sessions = new MusicSessionManager()
    const music = Object.assign(new EventEmitter(), {
        getPlayer: async () => p,
        shutdownRecovery: async () => {},
        recover: async (s: PlaybackCheckpoint) => {
            calls.push(s)
            return 'rebuilt'
        }
    })
    let p: MusicPlayerSnapshot | null = player()
    let occupied = true
    const calls: PlaybackCheckpoint[] = []
    const storage = new Map<string, PlaybackCheckpoint>()
    const channel = {
        isVoiceBased: () => true,
        isTextBased: () => true,
        members: { some: () => occupied },
        permissionsFor: () => ({ has: () => true })
    }
    const guild = {
        id: '1',
        voiceStates: { cache: { some: () => true } },
        members: { me: { voice: { channelId: null } } },
        channels: {
            cache: new Map([
                ['2', channel],
                ['3', channel]
            ])
        }
    }
    const client = {
        user: { id: '9' },
        musicManager: music,
        musicSessions: sessions,
        guilds: { cache: new Collection([['1', guild]]) }
    }
    installRecovery(
        client as unknown as PaperClient,
        {
            read: async (k) => storage.get(k) ?? null,
            write: async (k, v) => {
                storage.set(k, structuredClone(v))
            },
            remove: async (k) => {
                storage.delete(k)
            }
        },
        true
    )
    return {
        music,
        sessions,
        calls,
        storage,
        setPlayer: (v: MusicPlayerSnapshot | null) => {
            p = v
        },
        empty: () => {
            occupied = false
        }
    }
}

describe('Playback recovery', () => {
    it('rejects expired, invalid and cross-guild data; streams start live', () => {
        const s = checkpoint(player(), '4', 100)!
        assert.ok(usable(s, '1', 120099))
        assert.ok(!usable(s, '1', 120100))
        assert.ok(!usable(s, '2', 101))
        assert.ok(!usable({ ...s, position: -1 }, '1', 101))
        assert.ok(!usable({ ...s, queue: [{ ...track, encoded: '' }] }, '1', 101))
        assert.equal(
            checkpoint({ ...player(), currentTrack: { ...track, isStream: true } })?.position,
            0
        )
    })

    it('keeps only the latest state through 24 simulated hours, then retires on stop', async () => {
        mock.timers.enable({ apis: ['Date', 'setInterval'], now: 10000 })
        const f = fixture()
        try {
            const live = player()
            f.setPlayer(live)
            f.sessions.changed('1')
            await flush()
            for (let i = 1; i <= 5760; i++) {
                live.position += 15000
                mock.timers.tick(15000)
                await flush()
            }
            assert.equal(f.storage.size, 1)
            assert.equal(f.storage.get('paper:music:v1:9:1')?.position, live.position)
            f.sessions.retireCheckpoint?.('1')
            await flush()
            assert.equal(f.storage.size, 0)
        } finally {
            await f.music.shutdownRecovery()
            mock.timers.reset()
        }
    })

    it('reconnect uses the frozen checkpoint and rejects replacement tracks', async () => {
        const f = fixture()
        try {
            f.sessions.changed('1')
            await flush()
            f.music.emit('nodeDisconnect')
            f.music.emit('nodeReady')
            await flush()
            assert.equal(f.calls.length, 1)
            f.music.emit('nodeDisconnect')
            f.setPlayer(player())
            f.music.emit('nodeReady')
            await flush()
            assert.equal(f.calls.length, 1)
        } finally {
            await f.music.shutdownRecovery()
        }
    })

    for (const mode of ['cold', 'empty', 'busy', 'stopped']) {
        it('restart guard: ' + mode, async () => {
            mock.timers.enable({ apis: ['setTimeout'] })
            const f = fixture()
            try {
                f.storage.set('paper:music:v1:9:1', checkpoint({ ...player(), paused: true }, '4')!)
                if (mode !== 'busy') f.setPlayer(null)
                if (mode === 'empty') f.empty()
                f.music.emit('nodeReady')
                if (mode === 'stopped') f.sessions.retireCheckpoint?.('1')
                mock.timers.tick(17000)
                await flush()
                assert.equal(f.calls.length, mode === 'cold' ? 1 : 0)
                if (mode === 'cold') assert.equal(f.calls[0]?.paused, true)
            } finally {
                await f.music.shutdownRecovery()
                mock.timers.reset()
            }
        })
    }

    it('limits 500 guild restores to five concurrent jobs', async () => {
        let peak = 0,
            running = 0,
            count = 0
        await batches(Array.from({ length: 500 }), async () => {
            peak = Math.max(peak, ++running)
            await flush()
            running--
            count++
        })
        assert.equal(peak, 5)
        assert.equal(count, 500)
    })

    it('reconciles an existing node track without playback and skips conflicts', async () => {
        const adapter = new LavalinkClientAdapter(new Client({ intents: [] }), {
            host: 'localhost',
            port: 443,
            password: 'test',
            secure: true
        })
        const manager = (adapter as unknown as { manager: LavalinkManager }).manager
        const node = manager.nodeManager.nodes.get('Main Node')!
        const remote = {
            guildId: '1',
            track: { encoded: 'song' },
            paused: true,
            state: { position: 321 }
        }
        Object.defineProperties(node, {
            connected: { value: true },
            sessionId: { value: 'session' },
            rawRequest: { value: async () => ({ response: Response.json(remote) }) }
        })
        const p = {
            guildId: '1',
            queue: { current: null, previous: [], tracks: [] },
            getData: () => false,
            paused: false,
            lastPosition: 0
        }
        Object.defineProperty(manager, 'getPlayer', { value: () => p })
        const local = await adapter.getPlayer('1')
        const saved = checkpoint(player())!
        assert.equal(await adapter.recover(saved, local), 'resumed')
        assert.equal(p.lastPosition, 321)
        assert.equal(p.paused, true)
        remote.track.encoded = 'new'
        assert.equal(await adapter.recover(saved, local), 'skipped')
    })

    it('rebuilds a missing player with noReplace, queue, pause and position, never on session errors', async () => {
        const adapter = new LavalinkClientAdapter(new Client({ intents: [] }), {
            host: 'localhost',
            port: 443,
            password: 'test',
            secure: true
        })
        const manager = (adapter as unknown as { manager: LavalinkManager }).manager
        const node = manager.nodeManager.nodes.get('Main Node')!
        let message = 'Session not found'
        const calls: unknown[] = []
        Object.defineProperties(node, {
            connected: { value: true },
            sessionId: { value: 'session' },
            rawRequest: {
                value: async () => ({ response: Response.json({ message }, { status: 404 }) })
            },
            updatePlayer: {
                value: async (data: unknown) => {
                    calls.push(data)
                    return { track: { encoded: 'song' } }
                }
            }
        })
        const p = {
            guildId: '1',
            queue: {
                current: null,
                utils: { save: async () => {} },
                add: async (items: { encoded: string }[]) => calls.push(items.map((t) => t.encoded))
            },
            setRepeatMode: async () => {},
            setData: () => {},
            connect: async () => calls.push('connect'),
            lavalinkVolume: 35
        }
        let created = false
        Object.defineProperties(manager, {
            getPlayer: { value: () => (created ? p : undefined) },
            createPlayer: {
                value: () => {
                    created = true
                    return p
                }
            }
        })
        const saved = checkpoint({ ...player(), paused: true })!
        await assert.rejects(adapter.recover(saved, null), /Cannot verify/)
        assert.equal(created, false)
        message = 'Player not assigned to a worker.'
        assert.equal(await adapter.recover(saved, null), 'rebuilt')
        assert.deepEqual(calls.slice(0, 2), [['next'], 'connect'])
        assert.deepEqual(calls[2], {
            guildId: '1',
            noReplace: true,
            playerOptions: {
                track: { encoded: 'song', userData: {} },
                volume: 35,
                position: 5000,
                paused: true,
                voice: undefined
            }
        })
    })

    it('reports latency and status totals without guild labels', () => {
        const m = new MusicMetrics()
        m.record(200, 30, 10, 4)
        m.record(504, 70, 30, 6)
        assert.match(m.report().join(' '), /5xx 1, 504 1.*API 50ms.*20ms.*5ms/)
    })
})

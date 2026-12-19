import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { Client, type MessageEditOptions } from 'discord.js'
import type { LavalinkManager, Player, Track } from 'lavalink-client'
import type { PaperClient } from '../Structures/classes/PaperClient.js'
import { registerMusicEvents } from '../Systems/MusicEvents.js'
import { MusicController } from '../Systems/Music/MusicController.js'
import { MusicManager } from '../Systems/Music/MusicManager.js'
import { MusicRepository } from '../Systems/Music/MusicRepository.js'
import { MusicSessionManager } from '../Systems/Music/MusicSessionManager.js'
import { LavalinkClientAdapter } from '../Systems/Music/adapters/LavalinkClientAdapter.js'

function gate() {
    let release!: () => void
    const waiting = new Promise<void>((resolve) => {
        release = resolve
    })
    return { release, waiting }
}

function fixture() {
    const client = new Client({ intents: [] }) as PaperClient
    const adapter = new LavalinkClientAdapter(client, {
        host: 'localhost',
        port: 2333,
        password: 'test',
        secure: false
    })
    const manager = (adapter as unknown as { manager: LavalinkManager }).manager
    const sessions = new MusicSessionManager()
    const music = new MusicManager(adapter, sessions)
    Object.assign(client, { musicManager: music, musicSessions: sessions })
    registerMusicEvents(client)

    const effects: string[] = []
    const edits: MessageEditOptions[] = []
    const message = {
        id: 'controller',
        edit: async (status?: MessageEditOptions) => {
            if (status) edits.push(status)
            effects.push('edit')
            return message
        },
        delete: async () => {
            effects.push('delete')
        }
    }
    const channel = {
        isTextBased: () => true,
        messages: { cache: new Map([[message.id, message]]), fetch: async () => message },
        send: async () => {
            effects.push('send')
            return message
        }
    }
    client.channels.cache.set('text', channel as never)
    const track = {
        encoded: 'same',
        requester: { id: 'user' },
        pluginInfo: {},
        info: {
            identifier: 'id',
            title: 'Song',
            author: 'Artist',
            duration: 120000,
            uri: 'https://example.com/song',
            sourceName: 'youtube',
            isStream: false
        }
    } as unknown as Track
    function create(guildId = 'g') {
        const player = {
            guildId,
            textChannelId: 'text',
            voiceChannelId: 'voice',
            volume: 50,
            repeatMode: 'off',
            position: 0,
            playing: false,
            paused: false,
            queue: { current: null, tracks: [], previous: [] },
            getData: () => false,
            setVolume: async () => {
                effects.push('volume:' + guildId)
            },
            setRepeatMode: async () => {
                effects.push('loop:' + guildId)
            },
            destroy: async () => {
                effects.push('destroy')
                manager.players.delete(guildId)
                manager.emit('playerDestroy', player, 'test')
            }
        } as unknown as Player
        manager.players.set(guildId, player)
        manager.emit('playerCreate', player)
        return player
    }
    function start(player: Player, song = track) {
        player.queue.current = song
        player.playing = true
        manager.emit('trackStart', player, song, { track: song } as never)
    }
    function end(player: Player) {
        player.queue.current = null
        player.playing = false
        manager.emit('queueEnd', player, track, {} as never)
    }
    const drain = (guildId = 'g') => sessions.serialize(guildId, async () => {})
    return {
        client,
        sessions,
        music,
        manager,
        create,
        start,
        end,
        track,
        message,
        channel,
        effects,
        edits,
        drain
    }
}

describe('Music lifecycle ordering', () => {
    let f: ReturnType<typeof fixture>
    const settings = MusicRepository.fetchGuildSettings
    beforeEach(() => {
        mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
        MusicRepository.fetchGuildSettings = async () => ({
            volume: 50,
            repeatMode: 'off',
            autoplay: false
        })
        f = fixture()
    })
    afterEach(async () => {
        MusicRepository.fetchGuildSettings = settings
        f.message.edit = async () => f.message
        f.sessions.cleanupAll()
        await f.sessions.drain()
        mock.timers.reset()
    })

    function assertCompleted() {
        assert.equal(f.edits.length, 1)
        assert.deepEqual(f.edits[0]?.components, [])
        const embed = JSON.parse(JSON.stringify(f.edits[0]?.embeds?.[0]))
        assert.equal(embed.color, 0xa3a3a3)
        assert.equal(embed.footer.text, '播放已結束')
        assert.match(embed.description, /Song/)
        assert.equal(f.sessions.peek('g')?.progressUpdater, undefined)
        assert.equal(f.sessions.getControllerMessageId('g'), undefined)
    }

    it('completes a paused player once on direct destroy, even with an evicted message', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        player.paused = true
        f.channel.messages.cache.clear()
        const fetch = mock.method(f.channel.messages, 'fetch')
        await f.music.destroyPlayer('g')
        f.manager.emit('playerDestroy', player, 'late')
        await f.drain()
        assert.equal(fetch.mock.callCount(), 1)
        assertCompleted()
    })

    it('uses the displayed song when queueEnd has no track and coalesces duplicate events', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        player.queue.current = null
        player.playing = false
        f.manager.emit('queueEnd', player, null as never, {} as never)
        f.end(player)
        await f.drain()
        assertCompleted()
        assert.ok(f.sessions.peek('g')?.queueEndTimeout)
    })

    it('completes after stop even if the node never emits an end event', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        player.stopPlaying = async () => player
        await f.music.stop('g')
        await f.drain()
        await MusicController.updatePlayerStatus({ guildId: 'g' }, f.client)
        assertCompleted()
        f.end(player)
        await f.drain()
        assertCompleted()
    })

    it('completes when Discord disconnects the player without a queue event', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        f.manager.players.delete('g')
        f.manager.emit('playerDestroy', player, 'disconnect')
        await f.drain()
        assertCompleted()
    })

    it('handles a raw disconnect without waiting for playerDestroy', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        f.manager.emit('playerDisconnect', player, 'voice')
        await f.drain()
        assertCompleted()
    })

    it('completes a controller sent while the player was being destroyed', async () => {
        const entered = gate()
        const release = gate()
        f.channel.send = async () => {
            entered.release()
            await release.waiting
            return f.message
        }
        f.start(f.create())
        await entered.waiting
        await f.music.destroyPlayer('g')
        release.release()
        await f.drain()
        assertCompleted()
    })

    it('completes a failed last track even if the provider retains the stopped track', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        player.playing = false
        f.manager.emit('trackEnd', player, f.track, { reason: 'loadFailed' } as never)
        await f.drain()
        assertCompleted()
    })

    it('recovers a lost queueEnd on the progress tick but leaves paused tracks alone', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        player.playing = false
        player.paused = true
        mock.timers.tick(10000)
        await f.drain()
        assert.equal(f.edits.length, 0)
        player.paused = false
        player.queue.current = null
        mock.timers.tick(10000)
        await f.drain()
        assertCompleted()
    })

    it('waits for the final edit before graceful shutdown returns', async () => {
        f.start(f.create())
        await f.drain()
        mock.method(f.manager.nodeManager, 'disconnectAll', async () => {})
        await f.music.destroy()
        assertCompleted()
    })

    it('does not replace a deleted controller during teardown', async () => {
        f.start(f.create())
        await f.drain()
        f.message.edit = async () => {
            throw { code: 10008 }
        }
        await f.music.destroyPlayer('g')
        await f.drain()
        assert.equal(f.effects.filter((e) => e === 'send').length, 1)
        assert.equal(f.sessions.peek('g'), undefined)
    })

    it('fetches an evicted controller, then uses the cached message without extra sends', async () => {
        f.start(f.create())
        await f.drain()
        f.channel.messages.cache.clear()
        const fetch = mock.method(f.channel.messages, 'fetch', async () => {
            f.channel.messages.cache.set(f.message.id, f.message)
            return f.message
        })
        await MusicController.updatePlayerStatus({ guildId: 'g' }, f.client)
        mock.timers.tick(10000)
        await f.drain()
        assert.equal(fetch.mock.callCount(), 1)
        assert.deepEqual(f.effects.slice(-3), ['send', 'edit', 'edit'])
        assert.equal(f.sessions.getControllerMessageId('g'), 'controller')
    })

    for (const phase of ['fetch', 'edit']) {
        it('replaces a confirmed deletion exactly once during ' + phase, async () => {
            f.start(f.create())
            await f.drain()
            const deleted = async () => {
                throw Object.assign(new Error('Unknown Message'), { code: 10008 })
            }
            if (phase === 'fetch') {
                f.channel.messages.cache.clear()
                f.channel.messages.fetch = deleted
            } else f.message.edit = deleted
            const replacement = { ...f.message, id: 'new', edit: async () => f.message }
            f.channel.messages.cache.set('new', replacement)
            const send = mock.method(f.channel, 'send', async () => replacement)
            await Promise.all(
                [1, 2].map(() => MusicController.updatePlayerStatus({ guildId: 'g' }, f.client))
            )
            assert.equal(send.mock.callCount(), 1)
            assert.equal(f.sessions.getControllerMessageId('g'), 'new')
        })
    }

    it('retains the ID on temporary or permission errors and backs off automatic fetches', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        f.channel.messages.cache.clear()
        const log = mock.method(console, 'error', () => {})
        const fetch = mock.method(f.channel.messages, 'fetch', async () => {
            throw new Error('network')
        })
        try {
            f.start(player)
            await f.drain()
            mock.timers.tick(30000)
            await f.drain()
            assert.equal(fetch.mock.callCount(), 1)
            fetch.mock.restore()
            f.message.edit = async () => {
                throw { code: 50013 }
            }
            await MusicController.updatePlayerStatus({ guildId: 'g' }, f.client)
            assert.equal(f.sessions.getControllerMessageId('g'), 'controller')
            assert.equal(f.effects.filter((e) => e === 'send').length, 1)
            assert.equal(log.mock.callCount(), 2)
        } finally {
            log.mock.restore()
        }
    })

    it('drops a delayed recovery when an identical track starts again', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        f.channel.messages.cache.clear()
        const entered = gate()
        const fetch = gate()
        f.channel.messages.fetch = async () => {
            entered.release()
            await fetch.waiting
            return f.message
        }
        const pending = MusicController.updatePlayerStatus({ guildId: 'g' }, f.client)
        await entered.waiting
        f.start(player)
        fetch.release()
        await pending
        await f.drain()
        assert.equal(f.effects.filter((e) => e === 'edit').length, 1)
        assert.equal(f.sessions.getControllerMessageId('g'), 'controller')
        assert.ok(f.sessions.peek('g')?.progressUpdater)
    })

    it('stops before editing Discord and protects a player recreated during the edit', async () => {
        f.start(f.create())
        await f.drain()
        const entered = gate()
        const edit = gate()
        f.message.edit = async () => {
            entered.release()
            await edit.waiting
            return f.message
        }
        const player = (await f.music.getPlayer('g'))!
        const stopping = f.music.destroyPlayer(player.guildId)
        await entered.waiting
        assert.ok(f.effects.includes('destroy'))
        assert.equal(await f.music.getPlayer('g'), null)
        f.start(f.create())
        edit.release()
        await stopping
        await f.drain()
        const current = f.sessions.peek('g')
        assert.notEqual(current?.playbackId, player.playbackId)
        assert.ok(current?.progressUpdater)
        assert.equal(current?.controllerMessageId, 'controller')
    })

    it('invalidates a blocked start even when a loop reuses the track object, independently per guild', async () => {
        const player = f.create()
        const entered = gate()
        const db = gate()
        const fetch = MusicRepository.fetchGuildSettings
        MusicRepository.fetchGuildSettings = async (guild) => {
            if (guild === 'g') {
                entered.release()
                await db.waiting
            }
            return fetch(guild)
        }
        f.start(player)
        await entered.waiting
        const first = f.sessions.peek('g')!
        player.repeatMode = 'track'
        f.start(player)
        assert.notEqual(first.playbackId, f.sessions.peek('g')?.playbackId)
        f.start(f.create('other'))
        await f.drain('other')
        assert.deepEqual(f.effects, ['volume:other', 'loop:other', 'send'])
        db.release()
        await f.drain()
        assert.equal(f.effects.filter((item) => item === 'volume:g').length, 1)
        assert.ok(f.sessions.peek('g')?.progressUpdater)
    })

    it('discards a delayed send after replacement and ignores late end events', async () => {
        const player = f.create()
        const entered = gate()
        const sent = gate()
        const send = f.channel.send
        f.channel.send = async () => {
            entered.release()
            await sent.waiting
            return { ...f.message, id: 'stale' }
        }
        f.start(player)
        await entered.waiting
        f.channel.send = send
        f.start(player, { ...f.track, encoded: 'replacement' })
        sent.release()
        await f.drain()
        const timer = f.sessions.peek('g')?.progressUpdater
        assert.ok(timer)
        assert.equal(f.effects.filter((e) => e === 'delete').length, 1)
        f.manager.emit('trackEnd', player, f.track, { reason: 'replaced' } as never)
        f.manager.emit('queueEnd', player, f.track, {} as never)
        await f.drain()
        assert.equal(f.sessions.getControllerMessageId('g'), 'controller')
        assert.equal(f.sessions.peek('g')?.progressUpdater, timer)
        assert.equal(f.sessions.peek('g')?.queueEndTimeout, undefined)
    })

    it('serializes a delayed completion edit before a repeated track and rejects stale cleanup', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        const entered = gate()
        const edit = gate()
        const original = f.message.edit
        f.message.edit = async () => {
            entered.release()
            await edit.waiting
            f.effects.push('completed')
            return f.message
        }
        f.end(player)
        await entered.waiting
        f.message.edit = original
        f.start(player, { ...f.track })
        edit.release()
        await f.drain()
        assert.deepEqual(f.effects.slice(-4), ['completed', 'volume:g', 'loop:g', 'edit'])
        assert.ok(f.sessions.peek('g')?.progressUpdater)
        assert.equal(f.sessions.peek('g')?.queueEndTimeout, undefined)
    })

    it('ignores an older identical queue entry while the actual end is still pending', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        const repeated = { ...f.track }
        f.start(player, repeated)
        await f.drain()
        const timer = f.sessions.peek('g')?.progressUpdater
        assert.ok(timer)
        player.queue.current = null
        player.playing = false
        f.manager.emit('trackEnd', player, f.track, { reason: 'finished' } as never)
        f.manager.emit('queueEnd', player, f.track, {} as never)
        await f.drain()
        assert.equal(f.sessions.peek('g')?.progressUpdater, timer)
        assert.equal(f.sessions.getControllerMessageId('g'), 'controller')
        f.manager.emit('trackEnd', player, repeated, { reason: 'finished' } as never)
        f.manager.emit('queueEnd', player, repeated, {} as never)
        await f.drain()
        assert.equal(f.sessions.peek('g')?.progressUpdater, undefined)
        assert.ok(f.sessions.peek('g')?.queueEndTimeout)
        assert.equal(f.effects.filter((e) => e === 'send').length, 2)
    })

    it('cancels an already running idle check when playback restarts', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        f.end(player)
        await f.drain()
        const entered = gate()
        const read = gate()
        const get = f.music.getPlayer.bind(f.music)
        f.music.getPlayer = async (guildId) => {
            const snapshot = await get(guildId)
            entered.release()
            await read.waiting
            return snapshot
        }
        mock.timers.tick(30000)
        await entered.waiting
        f.start(player)
        read.release()
        await f.drain()
        assert.ok(!f.effects.includes('destroy'))
        assert.ok(f.sessions.peek('g')?.progressUpdater)
    })

    it('does not recreate a destroyed session from an in-flight progress tick', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        const entered = gate()
        const read = gate()
        const get = f.music.getPlayer.bind(f.music)
        f.music.getPlayer = async (guildId) => {
            const snapshot = await get(guildId)
            entered.release()
            await read.waiting
            return snapshot
        }
        mock.timers.tick(10000)
        await entered.waiting
        await f.music.destroyPlayer('g')
        read.release()
        await f.drain()
        assert.equal(f.sessions.peek('g'), undefined)
        // Only the final edit runs, never the stale progress edit.
        assertCompleted()
    })

    it('recovers from a rejected controller send without poisoning the guild queue', async () => {
        const player = f.create()
        const send = f.channel.send
        const failure = new Error('Discord unavailable')
        const log = mock.method(console, 'error', () => {})
        try {
            f.channel.send = async () => {
                throw failure
            }
            f.start(player)
            await f.drain()
            assert.equal(log.mock.calls[0]?.arguments[2], failure)
            f.channel.send = send
            f.start(player)
            await f.drain()
            assert.ok(f.sessions.peek('g')?.progressUpdater)
        } finally {
            log.mock.restore()
        }
    })

    it('keeps a recreated player and its idle timer across late destroy events and promise resolution', async () => {
        const player = f.create()
        f.start(player)
        await f.drain()
        const destroying = gate()
        player.destroy = (async () => {
            await destroying.waiting
        }) as unknown as Player['destroy']
        const done = f.music.destroyPlayer('g')
        const next = f.create()
        f.start(next)
        await f.drain()
        f.end(next)
        await f.drain()
        const timer = f.sessions.peek('g')?.queueEndTimeout
        assert.ok(timer)
        f.manager.emit('playerDestroy', player, 'late')
        f.manager.emit('queueEnd', player, f.track, {} as never)
        destroying.release()
        await done
        await f.drain()
        assert.equal(f.sessions.peek('g')?.queueEndTimeout, timer)
        mock.timers.tick(30000)
        await f.drain()
        assert.equal(f.effects.filter((e) => e === 'destroy').length, 1)
        assert.equal(f.sessions.peek('g'), undefined)
    })
})

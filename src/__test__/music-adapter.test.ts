import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { Manager } from 'moonlink.js'
import { MoonlinkAdapter } from '../Systems/Music/adapters/MoonlinkAdapter.js'
import { MusicManager } from '../Systems/Music/MusicManager.js'
import type { MusicAdapter } from '../Systems/Music/MusicAdapter.js'
import type { MusicPlayerSnapshot } from '../Systems/Music/types.js'
import { MusicSessionManager } from '../Systems/Music/MusicSessionManager.js'

describe('Music migration foundation', () => {
    it('preserves requester on normalized search results', async () => {
        const manager = {
            search: async () => ({
                loadType: 'track',
                tracks: [
                    {
                        encoded: 'encoded',
                        identifier: 'id',
                        title: 'title',
                        author: 'artist',
                        duration: 1000,
                        uri: 'https://example.com',
                        sourceName: 'test',
                        isStream: false
                    }
                ]
            })
        } as unknown as Manager
        const adapter = new MoonlinkAdapter(manager)
        const result = await adapter.search({ query: 'test', requesterId: '123' })
        assert.equal(result.tracks[0]?.requesterId, '123')
    })

    it('does not register duplicate listeners and unsubscribes correctly', () => {
        const emitter = new EventEmitter()
        const adapter = new MoonlinkAdapter(emitter as unknown as Manager)
        let calls = 0
        const listener = () => {
            calls++
        }
        adapter.on('nodeConnect', listener)
        adapter.on('nodeConnect', listener)
        emitter.emit('nodeConnected', { identifier: 'test' })
        assert.equal(calls, 1)
        adapter.off('nodeConnect', listener)
        assert.equal(emitter.listenerCount('nodeConnected'), 0)
    })

    it('normalizes queue and track-end events with independent snapshots', () => {
        const emitter = new EventEmitter()
        const adapter = new MoonlinkAdapter(emitter as unknown as Manager)
        const track = {
            encoded: 'encoded',
            identifier: 'id',
            title: 'title',
            author: 'artist',
            duration: 1000,
            uri: 'https://example.com',
            sourceName: 'test',
            isStream: false,
            requester: '123',
            position: 500
        }
        const player = {
            guildId: 'guild',
            current: track,
            previous: [],
            queue: { tracks: [track] },
            playing: true,
            paused: false,
            loop: 'off'
        }
        let events = 0
        adapter.on('queueAdd', ({ player: snapshot, tracks }) => {
            assert.equal(snapshot.guildId, 'guild')
            assert.equal(snapshot.position, 500)
            assert.equal(snapshot.previousCount, 0)
            assert.equal(tracks[0]?.requesterId, '123')
            assert.notEqual(snapshot.queue[0], track)
            events++
        })
        adapter.on('trackEnd', ({ player: snapshot, track: ended, reason }) => {
            assert.equal(reason, 'finished')
            assert.equal(ended.encoded, track.encoded)
            assert.equal(snapshot.queue.length, 1)
            events++
        })
        emitter.emit('queueAdd', player, track)
        emitter.emit('queueAdd', player, [track])
        emitter.emit('trackEnd', player, track, 'finished')
        assert.equal(events, 3)
    })

    it('shares concurrent player creation and rejects a different voice channel', async () => {
        let player: MusicPlayerSnapshot | null = null
        let creates = 0
        let connects = 0
        const adapter = {
            getPlayer: async () => player,
            createPlayer: async () => {
                creates++
                player = {
                    guildId: 'g',
                    voiceChannelId: 'v',
                    connected: false
                } as MusicPlayerSnapshot
            },
            connect: async () => {
                connects++
                if (player) player.connected = true
            }
        } as unknown as MusicAdapter
        const music = new MusicManager(adapter, new MusicSessionManager())
        const options = { guildId: 'g', voiceChannelId: 'v', textChannelId: 't' }
        await Promise.all([music.getOrCreatePlayer(options), music.getOrCreatePlayer(options)])
        assert.equal(creates, 1)
        assert.equal(connects, 1)
        await assert.rejects(music.getOrCreatePlayer({ ...options, voiceChannelId: 'other' }))
    })

    it('cleans every guild session', () => {
        const sessions = new MusicSessionManager()
        sessions.setControllerMessageId('a', '1')
        sessions.setControllerMessageId('b', '2')
        sessions.setProgressUpdater(
            'a',
            setInterval(() => {}, 1000)
        )
        sessions.setQueueEndTimeout(
            'b',
            setTimeout(() => {}, 1000)
        )
        sessions.cleanupAll()
        assert.equal(sessions.getControllerMessageId('a'), undefined)
        assert.equal(sessions.getControllerMessageId('b'), undefined)
        assert.equal(sessions.get('a').progressUpdater, undefined)
        assert.equal(sessions.get('b').queueEndTimeout, undefined)
    })
})

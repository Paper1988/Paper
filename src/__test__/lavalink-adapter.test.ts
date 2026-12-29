import assert from 'node:assert/strict'
import { Client } from 'discord.js'
import { LavalinkManager, NodeType, type Player, type Track } from 'lavalink-client'
import { LavalinkClientAdapter } from '../Systems/Music/adapters/LavalinkClientAdapter.js'

describe('Lavalink client adapter (offline)', () => {
    function setup() {
        const client = new Client({ intents: [] })
        const adapter = new LavalinkClientAdapter(client, {
            host: 'localhost',
            port: 2333,
            password: 'test',
            secure: false
        })
        const manager = (adapter as unknown as { manager: LavalinkManager }).manager
        return { adapter, manager, client }
    }

    it('configures NodeLink and reports an offline node without network access', async () => {
        const { adapter, manager } = setup()
        assert.equal(manager.nodeManager.nodes.get('Main Node')?.nodeType, NodeType.NodeLink)
        assert.equal(adapter.getDiagnostics().readyCount, 0)
        const result = await adapter.search({ query: 'test', requesterId: '123' })
        assert.equal(result.loadType, 'error')
        assert.deepEqual(result.tracks, [])
    })

    it('normalizes search and retains requester and queue metadata across a copied track', async () => {
        const { adapter, manager } = setup()
        const original = manager.utils.buildTrack(
            {
                encoded: 'test-encoded',
                info: {
                    identifier: 'id',
                    title: 'Song',
                    author: 'Artist',
                    duration: 1000,
                    uri: 'https://example.com/song',
                    sourceName: 'youtube',
                    artworkUrl: null,
                    isStream: false,
                    isSeekable: true,
                    isrc: null
                },
                pluginInfo: { albumName: 'album' }
            },
            { id: '123' }
        )
        const node = {
            sessionId: 'ready',
            search: async () => ({
                loadType: 'track',
                tracks: [original],
                playlist: null,
                exception: null
            })
        } as unknown as ReturnType<LavalinkManager['nodeManager']['leastUsedNodes']>[number]
        manager.nodeManager.leastUsedNodes = () => [node]
        const result = await adapter.search({ query: 'Song', requesterId: '123' })
        assert.equal(result.tracks[0]?.requesterId, '123')
        const tracks: Track[] = []
        const player = {
            guildId: 'g',
            voiceChannelId: 'v',
            textChannelId: 't',
            position: 0,
            queue: {
                current: null,
                previous: [],
                tracks,
                add: async (items: Track[]) => tracks.push(...items)
            },
            getData: () => false
        } as unknown as Player
        manager.players.set('g', player)
        await adapter.enqueue('g', [result.tracks[0]!, { ...result.tracks[0]! }])
        assert.equal(tracks.length, 2)
        assert.equal(tracks[0]?.pluginInfo.albumName, 'album')
        assert.deepEqual(tracks[1]?.requester, { id: '123' })
        assert.equal((await adapter.getPlayer('g'))?.queue[1]?.requesterId, '123')
    })

    it('routes playback controls to the correct guild and preserves queue order', async () => {
        const { adapter, manager } = setup()
        function track(id: string) {
            return manager.utils.buildTrack(
                {
                    encoded: id,
                    info: {
                        identifier: id,
                        title: id,
                        author: 'Artist',
                        duration: 1000,
                        uri: 'https://example.com/song',
                        sourceName: 'youtube',
                        artworkUrl: null,
                        isStream: false,
                        isSeekable: true,
                        isrc: null
                    },
                    pluginInfo: {}
                },
                { id: '123' }
            )
        }
        function mockPlayer(guildId: string) {
            const calls: unknown[][] = []
            const tracks = [track('a'), track('b'), track('c')]
            const previous = [track('previous')]
            const data = new Map<string, unknown>()
            const player = {
                guildId,
                voiceChannelId: guildId + '-voice',
                textChannelId: guildId + '-text',
                connected: true,
                playing: true,
                paused: false,
                volume: 50,
                position: 0,
                repeatMode: 'off',
                options: {},
                queue: {
                    current: track('current'),
                    tracks,
                    previous,
                    splice: async (index: number, amount: number, items: Track[] = []) =>
                        tracks.splice(index, amount, ...items),
                    shiftPrevious: async () => previous.shift(),
                    shuffle: async () => {
                        tracks.reverse()
                    }
                },
                play: async (options?: { clientTrack: Track }) => {
                    calls.push(['play', options?.clientTrack.info.identifier])
                },
                pause: async () => {
                    calls.push(['pause'])
                },
                resume: async () => {
                    calls.push(['resume'])
                },
                skip: async (...args: unknown[]) => {
                    calls.push(['skip', ...args])
                },
                node: {
                    sessionId: 'ready',
                    rawRequest: async (
                        _path: string,
                        modify: (opts: { headers: object; body?: string }) => void
                    ) => {
                        const opts = { headers: {}, body: '' }
                        modify(opts)
                        const { position } = JSON.parse(opts.body)
                        calls.push(['seek', position])
                        return {
                            response: Response.json({
                                track: { encoded: 'current' },
                                state: { position }
                            })
                        }
                    }
                },
                stopPlaying: async (...args: unknown[]) => {
                    calls.push(['stop', ...args])
                },
                setVolume: async (value: number) => {
                    calls.push(['volume', value])
                },
                setRepeatMode: async (value: string) => {
                    calls.push(['repeat', value])
                },
                setData: (key: string, value: unknown) => data.set(key, value),
                getData: (key: string) => data.get(key)
            }
            manager.players.set(guildId, player as unknown as Player)
            return { calls, tracks, previous }
        }
        const moving = mockPlayer('moving')
        const snapshot = (await adapter.getPlayer('moving'))!
        const moved = await adapter.moveQueueTrack('moving', 2, 0, snapshot.queue)
        assert.deepEqual(
            moved?.map((item) => item.identifier),
            ['c', 'a', 'b']
        )
        assert.equal(await adapter.moveQueueTrack('moving', 2, 0, snapshot.queue), null)
        const current = snapshot.currentTrack!
        const selected = { ...snapshot.queue[0]!, requesterId: 'other' }
        const player = manager.getPlayer('moving')!
        let replacement: Track | undefined
        player.play = (async ({ clientTrack }: { clientTrack: Track }) => {
            replacement = clientTrack
            player.queue.current = clientTrack
        }) as unknown as Player['play']
        assert.equal(await adapter.replaceTrack('moving', current, selected), true)
        assert.deepEqual(replacement?.requester, { id: '123' })
        assert.equal(replacement?.encoded, 'a')
        assert.equal(await adapter.replaceTrack('moving', current, selected), false)
        assert.deepEqual(
            moving.tracks.map((item) => item.encoded),
            ['c', 'a', 'b']
        )

        const first = mockPlayer('first')
        const second = mockPlayer('second')
        await adapter.play('first')
        await adapter.pause('first')
        await adapter.resume('first')
        await adapter.seek('first', 500)
        const active = manager.getPlayer('first')!
        assert.equal(active.lastPosition, 500)
        for (const [status, code] of [
            [409, 'SEEK_REJECTED'],
            [504, 'PLAYER_TIMEOUT'],
            [200, 'SEEK_UNCONFIRMED']
        ] as const) {
            active.node.rawRequest = async () => ({
                response: Response.json({ track: { encoded: 'current' } }, { status }),
                options: {} as never
            })
            await assert.rejects(adapter.seek('first', 600), { code })
            assert.equal(active.lastPosition, 500)
        }
        let reads = 0
        active.node.rawRequest = async () => {
            if (reads++ === 0) throw new DOMException('timed out', 'TimeoutError')
            return {
                response: Response.json({
                    track: { encoded: 'current' },
                    paused: true,
                    state: { position: 560 }
                }),
                options: {} as never
            }
        }
        await assert.rejects(adapter.seek('first', 700), { name: 'TimeoutError' })
        assert.equal(active.lastPosition, 560)
        assert.equal(active.paused, true)
        assert.equal(reads, 2)
        await adapter.setVolume('first', 75)
        await adapter.setLoop('first', 'track')
        await adapter.setLoop('first', 'queue')
        await adapter.setAutoPlay('first', true)
        await adapter.skip('first')
        await adapter.skip('first', 1)
        await assert.rejects(adapter.skip('first', 99), /Invalid queue position/)
        await adapter.previous('first')
        await adapter.shuffle('first')
        assert.deepEqual(
            first.tracks.map((item) => item.info.identifier),
            ['c', 'a']
        )
        assert.equal(first.previous.length, 0)
        assert.equal((await adapter.getPlayer('first'))?.autoPlay, true)
        assert.equal((await adapter.getPlayer('second'))?.autoPlay, false)
        await adapter.clearQueue('first')
        await adapter.stop('first')
        assert.deepEqual(first.calls, [
            ['play', undefined],
            ['pause'],
            ['resume'],
            ['seek', 500],
            ['volume', 75],
            ['repeat', 'track'],
            ['repeat', 'queue'],
            ['skip', 0, false],
            ['play', 'b'],
            ['play', 'previous'],
            ['stop', true, false]
        ])
        assert.equal(first.tracks.length, 0)
        assert.deepEqual(
            second.tracks.map((item) => item.info.identifier),
            ['a', 'b', 'c']
        )
        assert.deepEqual(second.calls, [])
    })

    it('initializes only once across concurrent calls and removes the raw listener on failure or shutdown', async () => {
        const { adapter, manager, client } = setup()
        await assert.rejects(adapter.initialize(), /Discord client is not ready/)
        Object.defineProperty(client, 'user', { value: { id: '123', username: 'Paper test' } })
        let attempts = 0
        manager.init = async () => {
            attempts++
            await Promise.resolve()
            if (attempts === 1) throw new Error('offline')
            manager.initiated = true
            return manager
        }
        await assert.rejects(adapter.initialize(), /offline/)
        assert.equal(client.listenerCount('raw'), 0)
        await Promise.all([adapter.initialize(), adapter.initialize()])
        assert.equal(attempts, 2)
        assert.equal(client.listenerCount('raw'), 1)
        await adapter.initialize()
        assert.equal(attempts, 2)
        let packets = 0
        manager.sendRawData = async () => {
            packets++
        }
        client.emit('raw', { t: 'VOICE_STATE_UPDATE', d: {} })
        assert.equal(packets, 1)
        let disconnected = false
        manager.nodeManager.disconnectAll = async () => {
            disconnected = true
            return 1
        }
        await adapter.destroy()
        assert.equal(disconnected, true)
        assert.equal(client.listenerCount('raw'), 0)
    })

    it('translates node lifecycle events and exposes the actual reconnect attempt', () => {
        const { adapter, manager } = setup()
        const node = manager.nodeManager.nodes.get('Main Node')!
        const observed: unknown[] = []
        Object.defineProperty(node, 'reconnectionAttemptCount', { value: 3 })
        adapter.on('nodeConnect', (payload) => observed.push(['connect', payload.identifier]))
        adapter.on('nodeReconnect', (payload) =>
            observed.push(['retry', payload.attempt, payload.delay])
        )
        adapter.on('nodeError', (payload) => observed.push(['error', payload.error.message]))
        manager.nodeManager.emit('connect', node)
        manager.nodeManager.emit('reconnecting', node)
        manager.nodeManager.emit('error', node, new Error('test'))
        assert.deepEqual(observed, [
            ['connect', 'Main Node'],
            ['retry', 3, 5000],
            ['error', 'test']
        ])
    })

    it('autoplay excludes recently played tracks and does not override a manual playback or disabled setting', async () => {
        const { manager } = setup()
        const autoplay = manager.options.playerOptions!.onEmptyQueue!.autoPlayFunction!
        function track(id: string) {
            return manager.utils.buildTrack(
                {
                    encoded: id,
                    info: {
                        identifier: id,
                        title: id,
                        author: 'Artist',
                        duration: 1000,
                        uri: 'https://example.com/song',
                        sourceName: 'youtube',
                        artworkUrl: null,
                        isStream: false,
                        isSeekable: true,
                        isrc: null
                    },
                    pluginInfo: {}
                },
                { id: '123' }
            )
        }
        const last = track('last')
        const previous = track('previous')
        const next = track('next')
        const tracks: Track[] = []
        let enabled = false
        let searches = 0
        let duringSearch = () => {}
        const queue = {
            current: null as Track | null,
            previous: [previous],
            tracks,
            add: async (item: Track) => {
                tracks.push(item)
            }
        }
        const player = {
            guildId: 'g',
            queue,
            getData: () => enabled,
            node: {
                search: async () => {
                    searches++
                    duringSearch()
                    return { tracks: [last, previous, next] }
                }
            }
        } as unknown as Player
        manager.players.set('g', player)
        await autoplay(player, last)
        assert.equal(searches, 0)
        enabled = true
        await autoplay(player, last)
        assert.deepEqual(tracks, [next])
        tracks.length = 0
        duringSearch = () => {
            enabled = false
        }
        await autoplay(player, last)
        assert.equal(tracks.length, 0)
        enabled = true
        duringSearch = () => {
            queue.current = track('manual')
        }
        await autoplay(player, last)
        assert.equal(tracks.length, 0)
        queue.current = null
        duringSearch = () => {
            tracks.push(track('manual'))
        }
        await autoplay(player, last)
        assert.deepEqual(
            tracks.map((item) => item.info.identifier),
            ['manual']
        )
    })
    it('deduplicates event subscriptions and supports unsubscription', () => {
        const { adapter, manager } = setup()
        const node = manager.nodeManager.nodes.get('Main Node')!
        let calls = 0
        const listener = () => {
            calls++
        }
        adapter.on('nodeConnect', listener)
        adapter.on('nodeConnect', listener)
        manager.nodeManager.emit('connect', node)
        assert.equal(calls, 1)
        adapter.off('nodeConnect', listener)
        manager.nodeManager.emit('connect', node)
        assert.equal(calls, 1)
    })

    it('emits independent normalized track-end and queue-end snapshots', () => {
        const { adapter, manager } = setup()
        const track = manager.utils.buildTrack(
            {
                encoded: 'test-encoded',
                info: {
                    identifier: 'id',
                    title: 'Song',
                    author: 'Artist',
                    duration: 1000,
                    uri: 'https://example.com/song',
                    sourceName: 'youtube',
                    artworkUrl: null,
                    isStream: false,
                    isSeekable: true,
                    isrc: null
                },
                pluginInfo: {}
            },
            { id: '123' }
        )
        const player = {
            guildId: 'guild',
            position: 500,
            queue: { current: track, previous: [], tracks: [track] },
            getData: () => false
        } as unknown as Player
        let events = 0
        adapter.on('trackEnd', ({ player: snapshot, track: ended, reason }) => {
            assert.equal(snapshot.guildId, 'guild')
            assert.equal(snapshot.position, 500)
            assert.equal(ended.requesterId, '123')
            assert.equal(reason, 'finished')
            assert.notEqual(snapshot.queue[0], track)
            events++
        })
        adapter.on('queueEnd', ({ player: snapshot, track: ended }) => {
            assert.equal(snapshot.currentTrack, null)
            assert.equal(ended?.encoded, 'test-encoded')
            events++
        })
        manager.emit('trackEnd', player, track, { reason: 'finished' } as never)
        player.queue.current = null
        manager.emit('queueEnd', player, track, { reason: 'finished' } as never)
        assert.equal(events, 2)
    })
})

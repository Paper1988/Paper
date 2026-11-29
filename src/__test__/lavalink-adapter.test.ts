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
        return { adapter, manager }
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
})

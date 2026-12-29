import assert from 'node:assert/strict'
import Fastify from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { registerMusicRoutes } from '@/api/routes/music.js'

describe('Dashboard server playback', () => {
    it('preserves paused status in cache and excludes idle and inaccessible guilds', async () => {
        const app = Fastify()
        const user = '111111111111111111'
        const guilds = ['playing', 'paused', 'idle', 'hidden'].map((id) => ({
            id,
            members: {
                cache: new Map(),
                fetch: async () => (id === 'hidden' ? null : { id: user })
            }
        }))
        let reads = 0
        const client = {
            isReady: () => true,
            guilds: { cache: new Map(guilds.map((g) => [g.id, g])) },
            musicManager: {
                getPlayer: async (id: string) => {
                    reads++
                    return {
                        currentTrack: { title: id, author: 'artist', encoded: 'secret' },
                        playing: id === 'playing',
                        paused: id === 'paused' || id === 'hidden'
                    }
                }
            }
        } as unknown as PaperClient
        registerMusicRoutes(app, client, () => async () => {})
        try {
            for (let i = 0; i < 2; i++) {
                const response = await app.inject({
                    method: 'GET',
                    url: '/api/music/servers',
                    headers: { 'x-discord-id': user }
                })
                assert.deepEqual(response.json(), {
                    tracks: {
                        playing: { title: 'playing', author: 'artist' },
                        paused: { title: 'paused', author: 'artist' }
                    },
                    playingGuildIds: ['playing', 'paused'],
                    pausedGuildIds: ['paused']
                })
            }
            assert.equal(reads, 3)
        } finally {
            await app.close()
        }
    })
})

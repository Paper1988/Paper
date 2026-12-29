import { mock } from 'node:test'
import Playlist from '@/Structures/Schemas/Playlist.js'
import { MusicSessionManager } from '@/Systems/Music/MusicSessionManager.js'
import assert from 'node:assert/strict'
import { ChannelType } from 'discord.js'
import Fastify from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { registerMusicRoutes } from '@/api/routes/music.js'

describe('Dashboard playlist enqueue', () => {
    const id = '111111111111111111'
    const url = 'https://example.com/playlist'
    const tracks = Array.from({ length: 100 }, (_, i) => ({
        title: String(i),
        uri: `https://example.com/song/${i}`,
        encoded: String(i)
    }))
    function setup() {
        const app = Fastify()
        const members = new Map()
        const guild = { id, members: { cache: members, me: { voice: { channelId: 'vc' } } } }
        const channel = {
            id: 'vc',
            guild,
            type: ChannelType.GuildVoice,
            isVoiceBased: () => true,
            joinable: true,
            speakable: true
        }
        members.set(id, { id, guild, voice: { channelId: 'vc', channel } })
        const player = {
            playerId: Symbol(),
            voiceChannelId: 'vc',
            playing: false,
            paused: false,
            queue: [] as typeof tracks
        }
        let starts = 0
        const batches: (typeof tracks)[] = []
        const client = {
            isReady: () => true,
            guilds: { cache: new Map([[id, guild]]) },
            musicSessions: new MusicSessionManager(),
            musicManager: {
                getPlayer: async () => player,
                getOrCreatePlayer: async () => player,
                search: async ({ query, requesterId }: { query: string; requesterId: string }) => {
                    assert.equal(requesterId, id)
                    if (query === 'missing') throw new Error('unavailable')
                    if (query.startsWith('song:')) {
                        return { loadType: 'track', tracks: [tracks[Number(query.slice(5))]] }
                    }
                    return {
                        loadType: query === url ? 'playlist' : 'search',
                        playlistName: 'Demo',
                        tracks
                    }
                },
                enqueue: async (_: string, batch: typeof tracks) => {
                    batches.push(batch)
                    player.queue.push(...batch)
                },
                play: async () => {
                    starts++
                }
            }
        } as unknown as PaperClient
        registerMusicRoutes(app, client, () => async () => {})
        const post = (action: string, payload: Record<string, unknown>) =>
            app.inject({
                method: 'POST',
                url: `/api/guilds/${id}/music/${action}`,
                headers: { 'x-discord-id': id },
                payload
            })
        return { app, player, post, batches, starts: () => starts }
    }

    it('creates private playlists under the authenticated account and rejects bad names or duplicates', async () => {
        const f = setup()
        const create = mock.method(
            Playlist,
            'create',
            async (data: { name: string; userId: string }) => {
                assert.equal(data.userId, id)
                if (data.name === 'duplicate') throw Object.assign(new Error(), { code: 11000 })
                return { ...data, songs: [], updatedAt: new Date(1234) }
            }
        )
        try {
            const res = await f.post('playlist', {
                action: 'create',
                name: '  A:B  ',
                userId: 'other'
            })
            assert.equal(res.statusCode, 200, res.body)
            assert.equal(res.json().name, 'A:B')
            assert.equal(res.json().isPrivate, true)
            assert.equal(res.json().revision, 1234)
            assert.equal(
                (await f.post('playlist', { action: 'create', name: ' ' })).statusCode,
                400
            )
            assert.equal(
                (await f.post('playlist', { action: 'create', name: 'duplicate' })).statusCode,
                409
            )
        } finally {
            create.mock.restore()
            await f.app.close()
        }
    })
    it('guards metadata changes and deletion by owner and revision', async () => {
        const f = setup()
        const key = 'a'.repeat(24)
        const filter = { userId: id, _id: key, updatedAt: new Date(42) }
        const update = mock.method(
            Playlist,
            'findOneAndUpdate',
            async (query: unknown, data: unknown) => {
                assert.deepEqual(query, filter)
                assert.deepEqual(data, { $set: { name: 'B', isPrivate: false } })
                return { name: 'B', songs: [], isPrivate: false }
            }
        )
        const remove = mock.method(Playlist, 'findOneAndDelete', async (query: unknown) => {
            assert.deepEqual(query, filter)
            return null
        })
        try {
            const change = { id: key, revision: 42, userId: 'other' }
            assert.equal(
                (
                    await f.post('playlist', {
                        ...change,
                        action: 'update',
                        name: 'B',
                        isPrivate: false
                    })
                ).statusCode,
                200
            )
            assert.equal(
                (await f.post('playlist', { ...change, action: 'delete' })).statusCode,
                409
            )
            assert.equal((await f.post('playlist', { id: key, action: 'delete' })).statusCode, 400)
            assert.equal(remove.mock.callCount(), 1)
        } finally {
            remove.mock.restore()
            update.mock.restore()
            await f.app.close()
        }
    })
    it('previews ten but enqueues all tracks in order and starts idle playback once', async () => {
        const f = setup()
        try {
            const preview = (await f.post('search', { query: url })).json()
            assert.deepEqual(preview.playlist, { name: 'Demo', count: 100 })
            assert.equal(preview.tracks.length, 10)
            assert.equal(f.batches.length, 0)
            const response = await f.post('add', { url, playlist: true })
            assert.equal(response.statusCode, 200, response.body)
            assert.equal(response.json().addedCount, 100)
            assert.deepEqual(f.batches, [tracks])
            assert.equal(f.starts(), 1)
        } finally {
            await f.app.close()
        }
    })
    it('preserves playing and paused queues and keeps single adds opt-in for batching', async () => {
        const f = setup()
        try {
            f.player.playing = true
            await f.post('add', { url })
            await f.post('add', { url, playlist: true })
            f.player.playing = false
            f.player.paused = true
            await f.post('add', { url, playlist: true })
            assert.deepEqual(f.batches, [[tracks[0]], tracks, tracks])
            assert.equal(f.starts(), 0)
        } finally {
            await f.app.close()
        }
    })
    it('rejects non-playlists and a mismatched voice channel without enqueueing', async () => {
        const f = setup()
        try {
            assert.equal((await f.post('add', { url: 'song', playlist: true })).statusCode, 409)
            f.player.voiceChannelId = 'other'
            assert.equal((await f.post('add', { url, playlist: true })).statusCode, 409)
            assert.equal(f.batches.length, 0)
        } finally {
            await f.app.close()
        }
    })

    it('only loads the signed-in owner’s playlists, including private ones', async () => {
        const f = setup()
        const playlistId = '1234567890abcdef12345678'
        const find = mock.method(Playlist, 'findOne', (filter: Record<string, string>) => ({
            select: () => ({
                lean: async () =>
                    filter.userId === id && filter._id === playlistId
                        ? { songs: [], isPrivate: true }
                        : null
            })
        }))
        const aggregate = mock.method(Playlist, 'aggregate', async () => [
            { id: playlistId, name: 'Private', count: 0, isPrivate: true }
        ])
        try {
            const res = await f.app.inject({
                url: `/api/guilds/${id}/music/favorites`,
                headers: { 'x-discord-id': id }
            })
            assert.equal(res.json().lists[0].count, 0)
            assert.deepEqual(aggregate.mock.calls[0]?.arguments[0]?.[0], { $match: { userId: id } })
            assert.equal((await f.post('add', { playlistId: 'bad' })).statusCode, 400)
            assert.equal(
                (await f.post('add', { playlistId: 'a'.repeat(24), userId: 'other' })).statusCode,
                404
            )
            assert.deepEqual(find.mock.calls[0]?.arguments[0], { _id: 'a'.repeat(24), userId: id })
            assert.equal((await f.post('add', { playlistId })).json().code, 'EMPTY_PLAYLIST')
            assert.equal(f.batches.length, 0)
        } finally {
            find.mock.restore()
            aggregate.mock.restore()
            await f.app.close()
        }
    })

    it('adds saved songs in order, skips broken links and rejects stale continuations', async () => {
        const f = setup()
        const playlistId = 'a'.repeat(24)
        const songs = Array.from({ length: 26 }, (_, i) => ({
            url: i === 1 ? 'missing' : 'song:' + i
        }))
        const find = mock.method(Playlist, 'findOne', () => ({
            select: () => ({ lean: async () => ({ songs, updatedAt: new Date(100) }) })
        }))
        const update = mock.method(Playlist, 'updateOne', async () => ({}))
        try {
            const first = await f.post('add', { playlistId })
            assert.equal(first.statusCode, 200, first.body)
            assert.equal(first.json().progress.skipped, 1)
            assert.equal(first.json().addedCount, 23)
            assert.equal(f.starts(), 1)
            f.player.paused = true
            const next = {
                playlistId,
                offset: 24,
                revision: '100',
                continuationChannel: 'vc',
                continuing: true
            }
            assert.equal((await f.post('add', { ...next, revision: 'old' })).statusCode, 409)
            assert.equal(
                (await f.post('add', { ...next, continuationChannel: 'elsewhere' })).statusCode,
                409
            )
            assert.equal((await f.post('add', next)).json().addedCount, 2)
            assert.equal(update.mock.callCount(), 1)
            assert.deepEqual(
                f.player.queue,
                tracks.slice(0, 26).filter((_, i) => i !== 1)
            )
            assert.equal(f.starts(), 1)
            f.player.paused = false
            f.player.queue = []
            assert.equal((await f.post('add', next)).statusCode, 409)
            assert.equal(f.starts(), 1)
        } finally {
            find.mock.restore()
            update.mock.restore()
            await f.app.close()
        }
    })

    it('edits owned song identities, rejects forged rows and detects concurrent writes', async () => {
        const f = setup()
        const listId = 'a'.repeat(24)
        const original = ['1', '2', '3'].map((n) => n.repeat(24))
        const songs = original.map((_id, i) => ({
            _id,
            url: 'same',
            title: 'Track ' + i,
            author: { name: 'Artist' }
        }))
        const list = { name: 'Private', songs, updatedAt: new Date(120) }
        const realUpdate = Playlist.updateOne.bind(Playlist)
        let matchedCount = 1
        const find = mock.method(Playlist, 'findOne', (filter: Record<string, string>) => ({
            select: () => ({
                lean: async () => (filter.userId === id && filter._id === listId ? list : null)
            })
        }))
        const update = mock.method(Playlist, 'updateOne', async () => ({ matchedCount }))
        const path = `/api/guilds/${id}/music/playlist`
        const headers = { 'x-discord-id': id }
        const put = (order: string[], extras: Record<string, unknown> = {}) =>
            f.app.inject({
                method: 'PUT',
                url: path,
                headers,
                payload: { id: listId, original, order, ...extras }
            })
        try {
            const details = await f.app.inject({ url: path + '?id=' + listId, headers })
            assert.deepEqual(
                details.json().songs.map((song: { id: string }) => song.id),
                original
            )
            assert.equal(details.json().songs[0].author, 'Artist')
            const foreign = 'b'.repeat(24)
            assert.equal(
                (await f.app.inject({ url: path + '?id=' + foreign, headers })).statusCode,
                404
            )
            assert.equal((await put([], { id: foreign })).statusCode, 404)
            assert.equal((await put([foreign])).statusCode, 400)
            assert.equal((await put([original[0]!, original[0]!])).statusCode, 400)
            assert.equal((await put([], { original: original.slice().reverse() })).statusCode, 409)
            assert.equal(update.mock.callCount(), 0)
            const saved = await put([original[2]!, original[0]!], { songs: [{ url: 'forged' }] })
            assert.equal(saved.statusCode, 200, saved.body)
            const [filter, change] = update.mock.calls[0]!.arguments
            assert.deepEqual(filter, {
                _id: listId,
                userId: id,
                updatedAt: list.updatedAt,
                $expr: { $eq: [original, '$songs._id'] }
            })
            const doc = new Playlist({ songs })
            const query = realUpdate(
                { ...filter, $expr: { $eq: [doc.songs.map((song) => song._id), '$songs._id'] } },
                { $set: { songs: [] } }
            )
            assert.doesNotThrow(() => query.cast(Playlist))
            assert.deepEqual(change, { $set: { songs: [songs[2], songs[0]] }, $inc: { __v: 1 } })
            assert.equal((await put([])).statusCode, 200)
            matchedCount = 0
            assert.equal((await put([])).statusCode, 409)
        } finally {
            find.mock.restore()
            update.mock.restore()
            await f.app.close()
        }
    })
})

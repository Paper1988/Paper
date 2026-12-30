import { mock } from 'node:test'
import { MusicRenderer } from '@/Systems/Music/MusicRenderer.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import assert from 'node:assert/strict'
import { MessageFlags, type ButtonInteraction } from 'discord.js'
import { execute } from '@/Systems/Music/interactions/Router.js'
import { remember, lookup, type Choice } from '@/Systems/Music/interactions/Session.js'
import { form, listView } from '@/Systems/Music/interactions/Views.js'
import { MusicSessionManager } from '@/Systems/Music/MusicSessionManager.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { MusicTrack } from '@/Systems/Music/types.js'
const track: MusicTrack = {
    identifier: 'a',
    title: 'Song',
    author: 'Artist',
    uri: 'https://example.com/' + 'x'.repeat(200),
    encoded: 'a',
    duration: 60000,
    isStream: false,
    sourceName: 'youtube'
}
const item: Choice = { kind: 'search', page: 0, tracks: [track], playback: 'p' }
const user = { guildId: 'g', user: { id: 'u' } }
function fixture() {
    const session = new MusicSessionManager()
    session.begin('g', Symbol(), Symbol('p'))
    session.setControllerMessageId('g', 'panel')
    const members = { cache: new Map(), me: { voice: { channelId: 'vc' } } }
    const guild = { id: 'g', members }
    members.cache.set('u', { id: 'u', guild, voice: { channelId: 'vc', channel: { id: 'vc' } } })
    const calls: string[] = []
    const player = {
        volume: 70,
        voiceChannelId: 'vc',
        guildId: 'g',
        currentTrack: track,
        queue: [],
        playbackId: session.peek('g')!.playbackId
    }
    const client = {
        channels: { cache: new Map() },
        users: { cache: new Map() },
        musicSessions: session,
        musicManager: {
            getPlayer: async () => player,
            isCurrent: () => true,
            pause: async () => calls.push('pause'),
            stop: async () => calls.push('stop'),
            clearQueue: async () => calls.push('clear'),
            search: async () => {
                calls.push('search')
                return { loadType: 'playlist', tracks: [track, track] }
            },
            enqueue: async (_: string, tracks: MusicTrack[]) =>
                calls.push('enqueue:' + tracks.length)
        }
    } as unknown as PaperClient
    const response: {
        content?: string
        components?: { toJSON: () => { components: { custom_id?: string }[] } }[]
    } = {}
    async function send(customId: string, values: string[] = [], message = 'panel') {
        const i = {
            ...user,
            createdTimestamp: Date.now(),
            guild,
            customId,
            values,
            message: {
                id: message,
                flags: {
                    has: (flag: number) => message === 'private' && flag === MessageFlags.Ephemeral
                }
            },
            isStringSelectMenu: () => values.length > 0,
            isModalSubmit: () => customId.includes(':find:'),
            fields: { getTextInputValue: () => track.uri, getStringSelectValues: () => ['0'] },
            deferReply: async (opts: { flags: number }) => {
                assert.equal(opts.flags, MessageFlags.Ephemeral)
                calls.push('private')
            },
            deferred: false,
            deferUpdate: async () => {
                i.deferred = true
                calls.push('update')
            },
            followUp: async (data: object) => {
                calls.push('followUp')
                await i.reply(data)
            },
            reply: async (data: object) => {
                const payload = JSON.parse(JSON.stringify(data))
                assert.deepEqual(payload.flags, [
                    MessageFlags.IsComponentsV2,
                    MessageFlags.Ephemeral
                ])
                assert.equal(payload.components[0].type, 17)
                response.content = payload.components[0].components[0].content
            },
            update: async (data: object) => i.editReply(data),
            editReply: async (data: object) => {
                const payload = JSON.parse(JSON.stringify(data))
                assert.equal(payload.flags, MessageFlags.IsComponentsV2)
                assert.ok(!('content' in payload || 'embeds' in payload))
                const card = payload.components[0]
                assert.equal(card.type, 17)
                response.content = card.components
                    .map((part: { content?: string }) => part.content)
                    .join('\n')
                response.components = card.components
                    .filter((part: { type: number }) => part.type === 1)
                    .map((part: object) => ({ toJSON: () => part }))
            }
        }
        await execute(i as unknown as ButtonInteraction, client)
        return response
    }
    return { send, calls, player, client }
}
describe('Music V2', () => {
    it('binds choices to user and guild, allowing only one consumption', () => {
        const key = remember(user, item)
        assert.equal(lookup({ ...user, guildId: 'x' }, key, true), undefined)
        assert.equal(lookup({ ...user, user: { id: 'x' } }, key, true), undefined)
        assert.equal(lookup(user, key, true), item)
        assert.equal(lookup(user, key), undefined)
    })
    it('renders labeled modal controls and short option IDs even for long URLs', () => {
        const modal = form('find', 'p', '搜尋', '曲名', 1000).toJSON()
        assert.equal(modal.components.length, 3)
        const view = listView(item, 'token', 'g')
        assert.ok(!JSON.stringify(view).includes(track.uri))
    })
    it('keeps the volume controls and progress in one private container', async () => {
        const { send } = fixture()
        const result = await send('music:volume:p')
        assert.match(result.content!, /音量 · 70%/)
        assert.ok(result.content!.includes('`▁▁▂▂▂▃▃▃▄▄▅▅▆▆······`'))
        assert.equal(result.components?.length, 2)
        assert.equal(result.components?.[0]?.toJSON().components.length, 5)
    })
    it('disables ineffective controls at the volume limits', async () => {
        const { player, send } = fixture()
        for (const volume of [0, 100]) {
            player.volume = volume
            const result = await send('music:volume:p')
            const buttons = result.components![0]!.toJSON().components as { disabled?: boolean }[]
            assert.deepEqual(
                buttons.map((b) => !!b.disabled),
                volume === 0 ? [true, true, true, false, false] : [false, false, false, true, true]
            )
        }
    })
    it('updates the queue container in place on page changes', async () => {
        const { send, player } = fixture()
        Object.assign(player, {
            queue: Array.from({ length: 6 }, (_, i) => ({ ...track, title: 'Song ' + i }))
        })
        const first = await send('music:queue:p')
        assert.match(first.content!, /第 1 \/ 2 頁/)
        const next = first.components![1]!.toJSON().components[1]!.custom_id!
        const last = await send(next, [], 'private')
        assert.match(last.content!, /第 2 \/ 2 頁/)
        assert.match(last.content!, /Song 5/)
    })
    it('acknowledges direct controls silently and suppresses rapid repeated presses', async () => {
        const { send, calls } = fixture()
        const find = mock.method(MusicDB, 'findOne', async () => ({ DJModeEnabled: false }))
        try {
            const first = await send('music:pause:p')
            await send('music:pause:p')
            assert.equal(first.content, undefined)
            assert.deepEqual(calls, ['update', 'pause', 'update'])
        } finally {
            find.mock.restore()
        }
    })
    it('reports a failed direct control privately without editing the panel', async () => {
        const { send, calls, client } = fixture()
        const find = mock.method(MusicDB, 'findOne', async () => ({ DJModeEnabled: false }))
        const pause = mock.method(client.musicManager!, 'pause', async () => {
            throw Object.assign(new Error(), { name: 'TimeoutError' })
        })
        try {
            const result = await send('music:pause:p')
            assert.match(result.content!, /逾時/)
            assert.deepEqual(calls, ['update', 'followUp'])
        } finally {
            find.mock.restore()
            pause.mock.restore()
        }
    })
    it('rejects old panels and playback IDs before accepting any command', async () => {
        const { send, calls } = fixture()
        assert.match((await send('music:skip:p', [], 'old')).content!, /過期/)
        assert.match((await send('music:skip:old')).content!, /過期/)
        assert.deepEqual(calls, [])
    })
    it('defers privately before search, adds the playlist once without re-searching', async () => {
        const { send, calls } = fixture()
        const result = await send('music:find:p')
        assert.deepEqual(calls, ['private', 'search'])
        const action = result.components![1]!.toJSON().components[0]!.custom_id!
        await send(action, [], 'private')
        await send(action, [], 'private')
        assert.equal(calls.filter((c) => c === 'enqueue:2').length, 1)
        assert.equal(calls.filter((c) => c === 'search').length, 1)
    })
    it('rejects a changed playback when selecting search results', async () => {
        const { send, calls, player } = fixture()
        const key = remember(user, item)
        player.playbackId = Symbol('changed')
        await send('music:pick:' + key, ['0'], 'private')
        assert.ok(!calls.some((c) => c.startsWith('enqueue')))
    })

    it('serializes a real V2 player, including artwork, without an embed or repeated control IDs', () => {
        const { player, client } = fixture()
        const panel = MusicRenderer.buildPlayerStatus(
            {
                ...player,
                playerId: Symbol(),
                playbackId: Symbol('panel-id'),
                connected: true,
                playing: true,
                paused: false,
                volume: 30,
                autoPlay: false,
                loop: 'off',
                previousCount: 0,
                textChannelId: 't',
                position: 200
            },
            client,
            { ...track, artworkUrl: 'https://example.com/song.png' }
        )
        assert.equal(panel.flags, MessageFlags.IsComponentsV2)
        const payload = JSON.stringify(panel)
        assert.ok(payload.includes('`00:00` - `01:00`'))
        assert.ok(payload.includes('音量 `30%`  循環 `關閉`  自動播放 `關閉`'))
        const controls = JSON.parse(payload)
            .components[0].components.filter((component: { type: number }) => component.type === 1)
            .slice(0, 2)
            .flatMap((r: { components: unknown[] }) => r.components)
        assert.equal(controls.length, 9)
        for (const control of controls) {
            assert.ok(control.emoji.id)
            assert.equal(control.label, undefined)
        }
        assert.ok(!payload.includes('"embeds"'))
        const ids = Array.from(payload.matchAll(/"custom_id":"([^"]+)"/g), (m) => m[1]!)
        assert.equal(ids.length, 10)
        assert.equal(new Set(ids).size, 10)
        assert.ok(ids.every((id) => id.length <= 100 && id.endsWith(':panel-id')))
    })
    it('expires abandoned menus after two minutes', () => {
        const key = remember(user, item)
        const now = Date.now()
        const clock = mock.method(Date, 'now', () => now + 120001)
        try {
            assert.equal(lookup(user, key), undefined)
        } finally {
            clock.mock.restore()
        }
    })
    it('saves the song captured when opening a collection even after a track change', async () => {
        const { player, send } = fixture()
        const key = remember(user, { ...item, kind: 'save' })
        player.playbackId = Symbol('replacement')
        player.currentTrack = { ...track, uri: 'https://example.com/replacement' }
        let saved = ''
        const method = mock.method(
            Playlist,
            'updateMany',
            async (filter: { userId: string }, update: { $push: { songs: { url: string } } }) => {
                assert.equal(filter.userId, user.user.id)
                saved = update.$push.songs.url
                return { modifiedCount: 1 }
            }
        )
        try {
            await send('music:store:' + key, ['abc'], 'private')
            assert.equal(saved, track.uri)
        } finally {
            method.mock.restore()
        }
    })
    it('requires confirmation for stop and ignores duplicate submissions', async () => {
        const { send, calls } = fixture()
        const find = mock.method(MusicDB, 'findOne', async () => ({ DJModeEnabled: false }))
        const render = mock.method(MusicController, 'updatePlayerStatus', async () => {})
        try {
            const r = await send('music:more:p', ['stop'])
            const action = r.components![0]!.toJSON().components[0]!.custom_id!
            assert.ok(!calls.includes('stop'))
            await Promise.all([send(action, [], 'private'), send(action, [], 'private')])
            assert.equal(calls.filter((c) => c === 'stop').length, 1)
        } finally {
            find.mock.restore()
            render.mock.restore()
        }
    })
    it('rejects a stale queue confirmation if a new track was enqueued', async () => {
        const { send, calls } = fixture()
        const key = remember(user, { ...item, kind: 'queue' })
        const find = mock.method(MusicDB, 'findOne', async () => ({ DJModeEnabled: false }))
        const render = mock.method(MusicController, 'updatePlayerStatus', async () => {})
        try {
            const r = await send('music:confirmclear:' + key, [], 'private')
            assert.match(r.content!, /已變更/)
            assert.ok(!calls.includes('clear'))
        } finally {
            find.mock.restore()
            render.mock.restore()
        }
    })
})

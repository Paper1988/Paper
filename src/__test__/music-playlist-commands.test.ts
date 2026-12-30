import assert from 'node:assert/strict'
import { mock } from 'node:test'
import command from '@/Commands/System/Music/playlist.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import { legacyPage, viewList, playlistCommand } from '@/Systems/Music/interactions/Playlists.js'
describe('Discord playlist', () => {
    it('registers ten subcommands matching their handlers', () => {
        const data = command.data.toJSON()
        assert.equal(data.name, 'playlist')
        assert.deepEqual(
            data.options?.map((o) => o.name),
            [
                'list',
                'play',
                'create',
                'edit',
                'add',
                'remove',
                'share',
                'import',
                'export',
                'delete'
            ]
        )
        for (const option of data.options ?? []) {
            assert.equal(
                playlistCommand(option.name as Parameters<typeof playlistCommand>[0]).subCommand,
                'playlist.' + option.name
            )
        }
    })
    it('checks visibility and paginates with stable identifiers', async () => {
        const id = 'a'.repeat(24)
        const find = mock.method(Playlist, 'findOne', async (query: unknown) => {
            assert.deepEqual(query, { _id: id, $or: [{ userId: 'me' }, { isPrivate: false }] })
            return new Playlist({
                _id: id,
                userId: 'me',
                name: 'a:b',
                isPrivate: true,
                songs: Array.from({ length: 21 }, (_, n) => ({ title: 'Song ' + n }))
            })
        })
        try {
            const json = JSON.stringify((await viewList('me', id, 1)).components[0]!.toJSON())
            assert.match(json, /Song 10/)
            assert.ok(json.includes('library:view:2:' + id))
            assert.ok(json.includes('playlist-play:' + id))
            assert.ok(!json.includes('playlist-import'))
        } finally {
            find.mock.restore()
        }
    })
    it('upgrades old pages with colon names to private V2 views using stable IDs', async () => {
        const owner = '1008313564349616169'
        const id = '123456789012345678901234'
        const find = mock.method(Playlist, 'findOne', async (query: unknown) => {
            assert.deepEqual(query, { userId: owner, name: 'A:B', isPrivate: false })
            return {
                _id: id,
                userId: owner,
                name: 'A:B',
                isPrivate: false,
                songs: Array.from({ length: 23 }, (_, n) => ({ title: 'Song ' + n }))
            }
        })
        try {
            const result = JSON.stringify(
                await legacyPage('visitor', 'playlist-page:' + owner + ':A:B:next:1')
            )
            assert.match(result, /Song 10/)
            assert.ok(result.includes('library:view:2:' + id))
            assert.ok(!result.includes('playlist-page:'))
            assert.ok(
                !JSON.stringify(
                    await legacyPage('visitor', 'playlist-page:' + owner + ':A:B:next:bad')
                ).includes('Song')
            )
            assert.equal(find.mock.callCount(), 1)
        } finally {
            find.mock.restore()
        }
    })
    it('never discloses a private list from an old public component', async () => {
        const find = mock.method(Playlist, 'findOne', async () => ({
            userId: '1008313564349616169',
            isPrivate: true,
            name: 'SECRET'
        }))
        try {
            const result = JSON.stringify(
                await legacyPage('visitor', 'playlist-page:1008313564349616169:test:prev:2')
            )
            assert.ok(!result.includes('SECRET'))
            assert.match(result, /存取權限/)
        } finally {
            find.mock.restore()
        }
    })
})

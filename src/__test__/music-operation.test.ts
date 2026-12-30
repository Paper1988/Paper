import assert from 'node:assert/strict'
import { seekLatest } from '@/Systems/Music/MusicOperation.js'
import { MusicSessionManager } from '@/Systems/Music/MusicSessionManager.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { MusicPlayerSnapshot } from '@/Systems/Music/types.js'

describe('Music operation ordering', () => {
    const player = { guildId: 'g', playbackId: Symbol('a') } as MusicPlayerSnapshot
    function setup() {
        const calls: number[] = []
        const client = {
            musicSessions: new MusicSessionManager(),
            musicManager: {
                isCurrent: () => true,
                seek: async (_: string, position: number) => calls.push(position)
            }
        } as unknown as PaperClient
        return { client, calls }
    }
    it('only dispatches the latest queued seek and checks permission again', async () => {
        const { client, calls } = setup()
        const first = seekLatest(client, player, 100, async () => true)
        const second = seekLatest(client, player, 200, async () => true)
        await assert.rejects(first, { code: 'SEEK_SUPERSEDED' })
        assert.equal(await second, true)
        assert.equal(await seekLatest(client, player, 300, async () => false), false)
        assert.deepEqual(calls, [200])
    })
    it('does not seek the replacement track while waiting for permission', async () => {
        const { client, calls } = setup()
        await assert.rejects(
            seekLatest(client, player, 100, async () => {
                client.musicManager!.isCurrent = () => false
                return true
            }),
            { code: 'STALE_PLAYBACK' }
        )
        assert.deepEqual(calls, [])
    })
})

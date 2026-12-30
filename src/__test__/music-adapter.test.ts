import assert from 'node:assert/strict'
import { MusicManager } from '../Systems/Music/MusicManager.js'
import type { MusicAdapter } from '../Systems/Music/MusicAdapter.js'
import type { MusicPlayerSnapshot } from '../Systems/Music/types.js'
import { MusicSessionManager } from '../Systems/Music/MusicSessionManager.js'

describe('Music migration foundation', () => {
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

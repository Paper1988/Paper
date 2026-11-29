import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { Manager } from 'moonlink.js'
import { MoonlinkAdapter } from '../Systems/Music/adapters/MoonlinkAdapter.js'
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

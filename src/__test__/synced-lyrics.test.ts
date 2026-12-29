import assert from 'node:assert/strict'
import { parseLrc, searchLyrics } from '@/libs/utils/searchLyrics.js'

describe('Dashboard timed lyrics', () => {
    it('normalizes fractions and repeated stamps to sorted milliseconds', () => {
        assert.deepEqual(parseLrc('[ar:artist]\n[00:04.5][00:01.05] A\r\n[00:02.023]B\n[01:00]C'), [
            { time: 1050, text: 'A' },
            { time: 2023, text: 'B' },
            { time: 4500, text: 'A' },
            { time: 60000, text: 'C' }
        ])
        assert.deepEqual(parseLrc('plain text'), [])
        assert.deepEqual(parseLrc(null), [])
    })

    const original = globalThis.fetch
    afterEach(() => {
        globalThis.fetch = original
    })

    it('removes redundant YouTube artist credits before searching', async () => {
        let url = ''
        globalThis.fetch = async (input) => {
            url = String(input)
            return Response.json([
                { trackName: 'Song', artistName: 'Artist', syncedLyrics: '[00:01]A', id: 1 }
            ])
        }
        const songs = await searchLyrics(
            'Artist - Song (Official Video)',
            'Artist - Topic',
            async () => null
        )
        assert.equal(new URL(url).searchParams.get('track_name'), 'Song')
        assert.equal(new URL(url).searchParams.get('artist_name'), 'Artist')
        assert.equal(songs[0]?.source, 'LRCLIB')
    })

    it('keeps a synchronized original without querying the node', async () => {
        let calls = 0
        globalThis.fetch = async () =>
            Response.json([
                { trackName: 'Song', artistName: 'Artist', syncedLyrics: '[00:03.12]A', id: 1 }
            ])
        const songs = await searchLyrics('Song', 'Artist', async () => {
            calls++
            return null
        })
        assert.equal(calls, 0)
        assert.equal(songs[0]?.lines?.[0]?.time, 3120)
        assert.equal(await songs[0]?.lyrics(), 'A')
    })

    it('prioritizes timed NodeLink lines and keeps plain lyrics selectable', async () => {
        globalThis.fetch = async () =>
            Response.json([
                { trackName: 'Song', artistName: 'Artist', plainLyrics: 'Original', id: 1 }
            ])
        const songs = await searchLyrics('Song', 'Artist', async () => ({
            text: 'Translation',
            lines: [{ time: 500, text: 'Translation' }]
        }))
        assert.equal(songs[0]?.source, 'NodeLink')
        assert.equal(songs[0]?.lines?.[0]?.time, 500)
        assert.equal(await songs[1]?.lyrics(), 'Original')
    })

    it('keeps plain text when native lyrics time out', async () => {
        globalThis.fetch = async () =>
            Response.json([
                { trackName: 'Song', artistName: 'Artist', plainLyrics: 'Original', id: 1 }
            ])
        const songs = await searchLyrics('Song', 'Artist', async () => {
            throw new Error('timeout')
        })
        assert.equal(await songs[0]?.lyrics(), 'Original')
        assert.equal(songs[0]?.lines?.length, 0)
    })
    it('accepts explicit instrumental flags only for the matching recording', async () => {
        globalThis.fetch = async () =>
            Response.json([
                {
                    trackName: 'Song',
                    artistName: 'Artist',
                    instrumental: true,
                    duration: 180,
                    id: 1
                }
            ])
        const native = async () => ({ text: 'Alternative' })
        assert.equal((await searchLyrics('Song', 'Artist', native, 180000))[0]?.instrumental, true)
        assert.equal((await searchLyrics('Song', 'Other', native, 180000))[0]?.source, 'NodeLink')
        assert.equal((await searchLyrics('Song', 'Artist', native, 220000))[0]?.source, 'NodeLink')
    })
})

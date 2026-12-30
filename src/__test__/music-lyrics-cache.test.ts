import assert from 'node:assert/strict'
import { LyricsService } from '../Systems/Music/LyricsService.js'
const track = {
    identifier: '1',
    uri: 'https://example.com/1',
    title: 'Example',
    author: 'Artist',
    duration: 20000,
    isStream: false,
    encoded: 'encoded',
    sourceName: 'youtube'
}
const native = async () => null
function fixture() {
    const records = new Map<string, string>()
    let calls = 0,
        now = 0,
        ttl = 0
    const cache = {
        read: async (k: string) => JSON.parse(records.get(k) ?? 'null'),
        write: async (k: string, v: unknown, t: number) => {
            ttl = t
            records.set(k, JSON.stringify(v))
        }
    }
    let fail = false,
        missing = false
    const search = async () => {
        const n = ++calls
        if (fail) throw Error('offline')
        return missing
            ? []
            : [
                  {
                      source: 'LRCLIB',
                      title: 'Example',
                      artist: { name: 'Artist' },
                      lines: [{ time: 123, text: 'line' }],
                      lyrics: async () => String(n)
                  }
              ]
    }
    const create = () => new LyricsService(cache, search, () => now)
    const service = create()
    return {
        create,
        service,
        stats: () => ({ calls, ttl }),
        advance: (seconds: number) => {
            now += seconds * 1000
        },
        offline: (v: boolean) => {
            fail = v
        },
        empty: () => {
            missing = true
        }
    }
}
describe('Shared lyrics cache', () => {
    it('coalesces concurrent lookups, restores timestamps and text from serialized cache', async () => {
        const f = fixture()
        await Promise.all(Array.from({ length: 10 }, () => f.service.load(track, native)))
        const result = await f.create().load({ ...track, encoded: 'other' }, native)
        assert.equal(await result[0]?.lyrics(), '1')
        assert.equal(result[0]?.lines?.[0]?.time, 123)
        assert.deepEqual(f.stats(), { calls: 1, ttl: 604800 })
        await f.service.load({ ...track, identifier: '2' }, native)
        assert.equal(f.stats().calls, 2)
    })
    it('serves stale immediately and refreshes once in the background', async () => {
        const f = fixture()
        await f.service.load(track, native)
        f.advance(86401)
        const results = await Promise.all([
            f.service.load(track, native),
            f.service.load(track, native)
        ])
        assert.equal(await results[0]?.[0]?.lyrics(), '1')
        await new Promise((r) => setImmediate(r))
        assert.equal(await (await f.service.load(track, native))[0]?.lyrics(), '2')
        assert.equal(f.stats().calls, 2)
    })
    it('retains stale results on outages and never caches errors as misses', async () => {
        const f = fixture()
        f.offline(true)
        await assert.rejects(f.service.load(track, native))
        f.offline(false)
        await f.service.load(track, native)
        f.advance(90000)
        f.offline(true)
        assert.equal(await (await f.service.load(track, native))[0]?.lyrics(), '2')
        await new Promise((r) => setImmediate(r))
        assert.equal(await (await f.service.load(track, native))[0]?.lyrics(), '2')
        f.advance(604800)
        await assert.rejects(f.service.load(track, native))
    })
    it('expires empty results after thirty minutes', async () => {
        const f = fixture()
        f.empty()
        await f.service.load(track, native)
        await f.service.load(track, native)
        assert.deepEqual(f.stats(), { calls: 1, ttl: 1800 })
        f.advance(1801)
        await f.service.load(track, native)
        assert.equal(f.stats().calls, 2)
    })
})

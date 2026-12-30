import { createHash } from 'node:crypto'
import { cacheGetJson, cacheSetJsonWithTTL } from '@/libs/utils/redis.js'
import { searchLyrics } from '@/libs/utils/searchLyrics.js'
import type { MusicTrack, TrackLyrics } from './types.js'

type Match = Awaited<ReturnType<typeof searchLyrics>>[number]
type Stored = Omit<Match, 'lyrics'> & { text?: string }
type Entry = { refreshed: number; songs: Stored[] }
const DAY = 86400
const WEEK = 7 * DAY
const MISS = 1800
const lifetime = (entry: Entry) => (entry.songs.length ? WEEK : MISS)
type Store = {
    read: (key: string) => Promise<Entry | null>
    write: (key: string, entry: Entry, seconds: number) => Promise<void>
}
const store: Store = { read: (key) => cacheGetJson<Entry>(key), write: cacheSetJsonWithTTL }

export class LyricsService {
    private memory = new Map<string, Entry & { checked: number }>()
    private pending = new Map<string, Promise<Entry>>()
    private refreshing = new Map<string, Promise<Entry>>()
    private retryAt = new Map<string, number>()
    constructor(
        private cache = store,
        private search = searchLyrics,
        private now = Date.now
    ) {}
    private keep(key: string, entry: Entry) {
        this.memory.delete(key)
        this.memory.set(key, { ...entry, checked: this.now() })
        if (this.memory.size > 100) this.memory.delete(this.memory.keys().next().value!)
    }
    private once(map: Map<string, Promise<Entry>>, key: string, work: () => Promise<Entry>) {
        const running = map.get(key)
        if (running) return running
        const promise = Promise.resolve()
            .then(work)
            .finally(() => map.delete(key))
        map.set(key, promise)
        return promise
    }
    private async get(key: string, fetchSongs: () => Promise<Stored[]>) {
        return this.once(this.pending, key, async () => {
            const local = this.memory.get(key)
            let entry: Entry | undefined = local
            if (
                !local ||
                this.now() - local.checked >= 3600000 ||
                this.now() - local.refreshed >= lifetime(local) * 1000
            ) {
                const shared = await this.cache.read(key).catch(() => null)
                if (
                    shared &&
                    Array.isArray(shared.songs) &&
                    Number.isFinite(shared.refreshed) &&
                    (!entry || entry.refreshed <= shared.refreshed)
                ) {
                    entry = shared
                    this.keep(key, shared)
                }
            }
            const age = entry ? (this.now() - entry.refreshed) / 1000 : Infinity
            const usable = entry && age < lifetime(entry)
            if (usable && age < DAY) return entry!
            const refresh = () =>
                this.once(this.refreshing, key, async () => {
                    const songs = await fetchSongs()
                    // A transient empty provider response must not erase usable lyrics.
                    if (usable && !songs.length) throw new Error('Empty refresh')
                    const next = { songs, refreshed: this.now() }
                    this.keep(key, next)
                    this.retryAt.delete(key)
                    await this.cache.write(key, next, lifetime(next)).catch(() => undefined)
                    return next
                })
            if (usable) {
                if ((this.retryAt.get(key) ?? 0) <= this.now()) {
                    void refresh().catch(() => {
                        if (this.retryAt.size >= 100) {
                            this.retryAt.delete(this.retryAt.keys().next().value!)
                        }
                        this.retryAt.set(key, this.now() + 60000)
                    })
                }
                return entry!
            }
            return refresh()
        })
    }
    async load(track: MusicTrack, native: () => Promise<TrackLyrics | null>): Promise<Match[]> {
        const identity = [
            track.sourceName,
            track.identifier || track.uri,
            track.title,
            track.author,
            track.duration,
            track.playbackSource
        ]
        const key =
            'paper:lyrics:v1:' + createHash('sha256').update(JSON.stringify(identity)).digest('hex')
        const search = () => this.search(track.title, track.author, native, track.duration)
        const { songs } = await this.get(key, async () => {
            const found = await search()
            return Promise.all(
                found.map(async (song, index) => {
                    // Other Genius pages are lazy. Never scrape all candidates during preload.
                    const text =
                        song.source === 'Genius' && index > 0
                            ? undefined
                            : (await song.lyrics()).slice(0, 20000)
                    return {
                        title: song.title,
                        source: song.source,
                        artist: { name: song.artist.name },
                        url: song.url,
                        instrumental: song.instrumental,
                        lines: song.lines?.slice(0, 1500),
                        text
                    }
                })
            )
        })
        return songs.map(({ text, ...song }) => ({
            ...song,
            lyrics: async () => {
                if (text !== undefined) return text
                if (!song.url) return ''
                const version = await this.get(
                    key + ':' + encodeURIComponent(song.url),
                    async () => {
                        const match = (await search()).find(
                            (candidate) => candidate.url === song.url
                        )
                        if (!match) return []
                        const body = await match.lyrics()
                        return body.trim() ? [{ ...song, text: body.slice(0, 20000) }] : []
                    }
                )
                return version.songs[0]?.text ?? ''
            }
        }))
    }
}
export const lyricsService = new LyricsService()

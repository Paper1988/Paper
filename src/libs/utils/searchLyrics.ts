import type { TimedLine, TrackLyrics } from '@/Systems/Music/types.js'
import Genius from 'genius-lyrics-axios'
import { cleanGeniusLyrics } from './cleanGeniusLyrics.js'

type Recording = {
    instrumental?: boolean
    duration?: number
    id: number
    trackName: string
    artistName: string
    syncedLyrics?: string | null
    plainLyrics: string | null
}

type Match = {
    instrumental?: boolean
    source: string
    title: string
    artist: { name: string }
    url?: string
    lines?: TimedLine[]
    lyrics: () => Promise<string>
}

export function parseLrc(input?: string | null): TimedLine[] {
    const lines: TimedLine[] = []
    for (const row of input?.split(/\r?\n/) ?? []) {
        const stamps = /\[(\d+):([0-5]\d)(?:[.:](\d{1,3}))?\]/g
        const text = row.replace(stamps, '').trim()
        for (const [, min, sec, fraction = ''] of row.matchAll(stamps)) {
            const time = (+min! * 60 + +sec!) * 1000 + Number(fraction.padEnd(3, '0'))
            if (Number.isSafeInteger(time)) lines.push({ time, text })
        }
    }
    return lines.sort((a, b) => a.time - b.time)
}

async function searchLrcLib(title: string, author: string, durationMs?: number) {
    const artist = author.replace(/\s*-\s*Topic$/i, '').trim()
    // Japanese music videos often repeat the artist before a translated title.
    // Split only when the credit matches the channel, preserving slashes in song names.
    const credit = title.match(/^(.+?)\s+\/\s+(.+?)(?:\s+[-–—]\s+.*)?$/u)
    const track = credit && credit[2]?.trim() === artist ? credit[1]! : title
    const cleaned = track
        .replace(/\s*[[(](?:official\s+)?(?:music video|video|audio|lyrics?|mv)[\])]\s*$/i, '')
        .trim()
    // YouTube uploads frequently repeat the channel credit in the title.
    const prefix = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/u)
    const name = prefix && prefix[1]?.toLowerCase() === artist.toLowerCase() ? prefix[2]! : cleaned
    const query = new URLSearchParams({ track_name: name })
    if (artist) query.set('artist_name', artist)
    const response = await fetch(`https://lrclib.net/api/search?${query}`, {
        headers: { 'User-Agent': 'Paper/3.0' },
        signal: AbortSignal.timeout(3500)
    })
    if (!response.ok) throw new Error(`LRCLIB HTTP ${response.status}`)
    const records: Recording[] = await response.json()
    const score = (record: Recording) =>
        (record.trackName.toLowerCase() === name.toLowerCase() ? 2 : 0) +
        (record.artistName.toLowerCase() === artist.toLowerCase() ? 1 : 0)
    // A fuzzy result or another version alone cannot establish an instrumental.
    const exact = records.filter(
        (record) =>
            artist &&
            score(record) === 3 &&
            (!durationMs ||
                !record.duration ||
                Math.abs(record.duration * 1000 - durationMs) <= 3000)
    )
    if (
        exact.length &&
        exact.every(
            (record) =>
                record.instrumental === true &&
                !record.plainLyrics?.trim() &&
                !record.syncedLyrics?.trim()
        )
    ) {
        return [
            {
                source: 'LRCLIB',
                title: name,
                artist: { name: artist },
                instrumental: true,
                lyrics: async () => ''
            }
        ]
    }
    return records
        .filter((record) => record.plainLyrics?.trim() || record.syncedLyrics?.trim())
        .sort((a, b) => score(b) - score(a))
        .slice(0, 6)
        .map((record) => {
            const lines = parseLrc(record.syncedLyrics)
            return {
                source: 'LRCLIB',
                title: record.trackName,
                artist: { name: record.artistName },
                url: `https://lrclib.net/api/get/${record.id}`,
                lines,
                lyrics: async () =>
                    record.plainLyrics?.trim() ||
                    lines
                        .map((line) => line.text)
                        .join('\n')
                        .trim()
            }
        })
}

export async function searchLyrics(
    title: string,
    author: string,
    loadNative: () => Promise<TrackLyrics | null>,
    durationMs?: number
): Promise<Match[]> {
    const matches: Match[] = []
    let failure: unknown
    try {
        matches.push(...(await searchLrcLib(title, author, durationMs)))
        if (matches[0]?.instrumental) return matches
    } catch (error) {
        failure = error
    }
    if (!matches[0]?.lines?.some((line) => line.text)) {
        try {
            const native = await loadNative()
            if (native) {
                const match = {
                    source: 'NodeLink',
                    title,
                    artist: { name: author },
                    lines: native.lines,
                    lyrics: async () => native.text
                }
                if (native.lines?.length) matches.unshift(match)
                else matches.push(match)
            }
        } catch (error) {
            failure = error
        }
    }
    if (matches.length) return matches.slice(0, 6)
    const plain = await searchGenius(title, author)
    if (!plain.length && failure) throw failure
    return plain
}

async function searchGenius(title: string, author: string): Promise<Match[]> {
    const genius = new Genius.Client(undefined, { requestOptions: { timeout: 2200 } })
    const songs = await genius.songs.search([title, author].filter(Boolean).join(' '))
    const first = songs[0]
    // Check the first page before caching, since search can succeed while lyrics fail.
    if (first) {
        const initial = cleanGeniusLyrics(await first.lyrics())
        if (initial) {
            return songs.slice(0, 6).map((song) => ({
                source: 'Genius',
                title: song.title,
                artist: song.artist,
                url: song.url,
                lyrics: async () =>
                    song === first ? initial : cleanGeniusLyrics(await song.lyrics())
            }))
        }
    }

    return []
}

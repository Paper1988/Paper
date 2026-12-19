import type { TimedLine, TrackLyrics } from '@/Systems/Music/types.js'
import Genius from 'genius-lyrics-axios'
import { cleanGeniusLyrics } from './cleanGeniusLyrics.js'

type Recording = {
    id: number
    trackName: string
    artistName: string
    syncedLyrics?: string | null
    plainLyrics: string | null
}

type Match = {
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

async function searchLrcLib(title: string, author: string) {
    const artist = author.replace(/\s*-\s*Topic$/i, '').trim()
    // Japanese music videos often repeat the artist before a translated title.
    // Split only when the credit matches the channel, preserving slashes in song names.
    const credit = title.match(/^(.+?)\s+\/\s+(.+?)(?:\s+[-–—]\s+.*)?$/u)
    const track = credit && credit[2]?.trim() === artist ? credit[1]! : title
    const name = track
        .replace(/\s*[[(](?:official\s+)?(?:music video|video|audio|lyrics?|mv)[\])]\s*$/i, '')
        .trim()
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
    loadNative: () => Promise<TrackLyrics | null>
): Promise<Match[]> {
    const matches: Match[] = []
    try {
        matches.push(...(await searchLrcLib(title, author)))
    } catch {
        // Native lookup uses the encoded track even when metadata search fails.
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
            if (!matches.length) {
                const plain = await searchGenius(title, author)
                if (plain.length) return plain
                throw error
            }
        }
    }
    return matches.length ? matches.slice(0, 6) : searchGenius(title, author)
}

async function searchGenius(title: string, author: string): Promise<Match[]> {
    try {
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
    } catch {
        // The other providers completed without finding a match.
    }
    return []
}

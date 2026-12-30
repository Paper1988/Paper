import type { PaperClient } from '../../Structures/classes/PaperClient.js'
import { cacheDel, cacheGetJson, cacheSetJsonWithTTL } from '../../libs/utils/redis.js'
import { musicMetrics } from './MusicMetrics.js'
import type { MusicPlayerSnapshot, PlaybackCheckpoint, MusicTrack } from './types.js'

const ttl = 120
export function checkpoint(
    p: MusicPlayerSnapshot,
    controllerMessageId?: string,
    savedAt = Date.now()
): PlaybackCheckpoint | undefined {
    if (!p.currentTrack || (!p.playing && !p.paused)) return
    const {
        guildId,
        voiceChannelId,
        textChannelId,
        volume,
        loop,
        autoPlay,
        stayConnected,
        paused,
        currentTrack,
        queue
    } = p
    return {
        guildId,
        voiceChannelId,
        textChannelId,
        volume,
        loop,
        autoPlay,
        stayConnected,
        paused,
        currentTrack,
        queue,
        savedAt,
        controllerMessageId,
        position: currentTrack.isStream ? 0 : Math.max(0, Math.floor(p.position))
    }
}

export function usable(s: PlaybackCheckpoint | null, id: string, now = Date.now()): boolean {
    const valid = (t: MusicTrack) =>
        typeof t?.encoded === 'string' &&
        t.encoded.length > 0 &&
        typeof t.identifier === 'string' &&
        typeof t.title === 'string' &&
        typeof t.author === 'string' &&
        typeof t.sourceName === 'string' &&
        typeof t.uri === 'string' &&
        typeof t.isStream === 'boolean' &&
        Number.isFinite(t.duration) &&
        t.duration >= 0
    return (
        !!s &&
        s.guildId === id &&
        Number.isSafeInteger(s.savedAt) &&
        now >= s.savedAt &&
        now - s.savedAt < ttl * 1000 &&
        /^\d+$/.test(s.voiceChannelId) &&
        /^\d+$/.test(s.textChannelId) &&
        (!s.controllerMessageId || /^\d+$/.test(s.controllerMessageId)) &&
        valid(s.currentTrack) &&
        Array.isArray(s.queue) &&
        s.queue.every(valid) &&
        Number.isInteger(s.position) &&
        s.position >= 0 &&
        (s.currentTrack.isStream || s.position < s.currentTrack.duration) &&
        Number.isFinite(s.volume) &&
        s.volume >= 0 &&
        s.volume <= 100 &&
        typeof s.paused === 'boolean' &&
        typeof s.autoPlay === 'boolean' &&
        (s.stayConnected === undefined || typeof s.stayConnected === 'boolean') &&
        ['off', 'track', 'queue'].includes(s.loop)
    )
}

export async function batches<T>(values: T[], run: (item: T) => Promise<void>) {
    for (let i = 0; i < values.length; i += 5) await Promise.all(values.slice(i, i + 5).map(run))
}

const redisStore = {
    read: (key: string) => cacheGetJson<PlaybackCheckpoint>(key),
    write: (key: string, value: PlaybackCheckpoint) => cacheSetJsonWithTTL(key, value, ttl),
    remove: cacheDel
}
export function installRecovery(
    client: PaperClient,
    store = process.env.REDIS_URL ? redisStore : undefined,
    restart = process.env.MUSIC_RESTORE_ON_START === 'true'
) {
    const music = client.musicManager!
    const sessions = client.musicSessions
    const bot = client.user?.id
    if (!bot) return
    const key = (id: string) => `paper:music:v1:${bot}:${id}`

    const active = new Map<string, { saved: PlaybackCheckpoint; playback: symbol }>()
    const writes = new Map<string, Promise<void>>()
    const dirty = new Map<string, boolean>()
    const touched = new Set<string>()
    let starting = restart && !!store
    let stopped = false
    let offline = false
    let recovering = false
    let generation = 0
    let startup: NodeJS.Timeout | undefined
    function failure() {
        musicMetrics.errors++
    }

    // At most one write plus one coalesced follow-up per guild. Never block a control on Redis.
    function save(id: string, retire = false) {
        if (stopped) return
        if (starting) touched.add(id)
        dirty.set(id, retire)
        if (writes.has(id)) return
        const task = Promise.resolve().then(async () => {
            while (dirty.has(id)) {
                const remove = dirty.get(id)
                dirty.delete(id)
                try {
                    if (remove) {
                        active.delete(id)
                        await store?.remove(key(id))
                        continue
                    }
                    const p = await music.getPlayer(id)
                    if (offline && p?.currentTrack && !sessions.peek(id)?.ended) continue
                    const saved =
                        p &&
                        !sessions.peek(id)?.ended &&
                        checkpoint(p, sessions.getControllerMessageId(id))
                    if (p && saved && usable(saved, id)) {
                        active.set(id, { saved, playback: p.playbackId })
                        await store?.write(key(id), saved)
                        musicMetrics.snapshots++
                    } else if (active.delete(id) || starting) {
                        await store?.remove(key(id))
                    }
                } catch {
                    failure()
                }
            }
            if (writes.get(id) === task) writes.delete(id)
        })
        writes.set(id, task)
    }
    sessions.checkpoint = save
    sessions.retireCheckpoint = (id) => {
        active.delete(id)
        save(id, true)
    }
    const timer = setInterval(() => {
        if (!offline && !recovering) for (const id of active.keys()) save(id)
    }, 15000)
    timer.unref()

    const restore = async (id: string, cold: boolean, epoch: number) => {
        try {
            const entry = active.get(id)
            const saved = cold ? await store?.read(key(id)) : entry?.saved
            if (!saved) return
            await sessions.runExclusive(id, async () => {
                const local = await music.getPlayer(id)
                const guild = client.guilds.cache.get(id)
                const me = guild?.members.me
                const voice = guild?.channels.cache.get(saved.voiceChannelId)
                const text = guild?.channels.cache.get(saved.textChannelId)
                if (
                    stopped ||
                    offline ||
                    epoch !== generation ||
                    !usable(saved, id) ||
                    (cold
                        ? local || touched.has(id)
                        : !local ||
                          !entry ||
                          entry.playback !== local.playbackId ||
                          local.currentTrack?.encoded !== saved.currentTrack.encoded ||
                          local.voiceChannelId !== saved.voiceChannelId ||
                          active.get(id) !== entry) ||
                    !me ||
                    (me.voice.channelId && me.voice.channelId !== saved.voiceChannelId) ||
                    !voice?.isVoiceBased() ||
                    !voice.members.some((m) => !m.user.bot) ||
                    !voice.permissionsFor(me)?.has(['ViewChannel', 'Connect', 'Speak']) ||
                    !text?.isTextBased() ||
                    !text.permissionsFor(me)?.has(['ViewChannel', 'SendMessages'])
                ) {
                    musicMetrics.skipped++
                    return
                }
                const result = await music.recover(saved, local)
                musicMetrics[result]++
                if (result === 'skipped') return
                const session = sessions.peek(id)
                if (cold && session && !session.controllerMessageId) {
                    session.controllerMessageId = saved.controllerMessageId
                }
                sessions.changed(id)
            })
        } catch {
            failure()
        }
    }
    music.on('nodeDisconnect', () => {
        offline = true
        generation++
        musicMetrics.disconnects++
        clearTimeout(startup)
    })
    music.on('nodeReady', () => {
        const epoch = ++generation
        const reconnect = offline
        offline = false
        if (reconnect) {
            recovering = true
            void batches([...active.keys()], (id) => restore(id, false, epoch)).finally(() => {
                if (generation === epoch) recovering = false
            })
        }
        if (starting) {
            clearTimeout(startup)
            // Let the previous process's 15s NodeLink session expire before rejoining.
            startup = setTimeout(async () => {
                const ids = client.guilds.cache
                    .filter((g) =>
                        g.voiceStates.cache.some(
                            (v) => v.channelId && v.member && !v.member.user.bot
                        )
                    )
                    .map((g) => g.id)
                await batches(ids, (id) => restore(id, true, epoch))
                if (generation === epoch) {
                    starting = false
                    touched.clear()
                }
            }, 17000)
            startup.unref()
        }
    })
    music.shutdownRecovery = async () => {
        clearInterval(timer)
        clearTimeout(startup)
        sessions.checkpoint = undefined
        sessions.retireCheckpoint = undefined
        if (!offline) for (const id of active.keys()) save(id)
        stopped = true
        await Promise.all(writes.values())
    }
}

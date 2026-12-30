import { stalePlayback } from './MusicOperation.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import type { MusicPlayerSnapshot, MusicLoopMode } from './types.js'
import { MusicController } from './MusicController.js'
export type Action =
    | 'pause'
    | 'resume'
    | 'skip'
    | 'previous'
    | 'shuffle'
    | 'stop'
    | 'disconnect'
    | 'loop'
    | 'autoplay'
    | 'stayConnected'
    | 'clear'
export async function applyAction(
    client: PaperClient,
    player: MusicPlayerSnapshot,
    action: Action,
    value?: unknown
) {
    const music = client.musicManager!
    const id = player.guildId
    if (!music.isCurrent(player)) throw stalePlayback()
    switch (action) {
        case 'stop':
            await music.stop(id)
            return
        case 'disconnect':
            await music.destroyPlayer(id)
            return
        case 'clear':
            await music.clearQueue(id)
            break
        case 'previous':
            await music.previous(id, typeof value === 'number' ? value : 0)
            break
        case 'stayConnected': {
            if (typeof value !== 'boolean') throw new Error('設定無效')
            const updated = await MusicDB.findOneAndUpdate(
                { GuildID: id },
                { $set: { stayConnected: value } },
                { upsert: true, returnDocument: 'after' }
            )
            if (!updated) throw new Error('設定未儲存')
            // The guild setting also applies if the same player advanced during the write.
            const current = await music.getPlayer(id)
            if (!current || current.playerId !== player.playerId) return
            await music.setStayConnected(id, value)
            client.musicSessions.clearQueueEndTimeout(id)
            const latest = await music.getPlayer(id)
            if (
                !value &&
                latest &&
                !latest.currentTrack &&
                !latest.playing &&
                !latest.paused &&
                !latest.queue.length
            ) {
                MusicController.scheduleAutoLeave(latest, client, false)
            }
            break
        }
        case 'loop':
        case 'autoplay': {
            const loop = action === 'loop'
            if (
                loop
                    ? !['off', 'queue', 'track'].includes(String(value))
                    : typeof value !== 'boolean'
            ) {
                throw new Error('設定無效')
            }
            const change = (v: unknown) =>
                loop ? music.setLoop(id, v as MusicLoopMode) : music.setAutoPlay(id, Boolean(v))
            await change(value)
            try {
                const updated = await MusicDB.findOneAndUpdate(
                    { GuildID: id },
                    {
                        $set: loop
                            ? { repeatMode: value === 'off' ? 0 : value === 'track' ? 1 : 2 }
                            : { autoplay: value }
                    },
                    { upsert: true, returnDocument: 'after' }
                )
                if (!updated) throw new Error('設定未儲存')
            } catch (error) {
                if (music.isCurrent(player)) await change(loop ? player.loop : player.autoPlay)
                throw error
            }
            break
        }
        case 'pause':
            await music.pause(id)
            break
        case 'resume':
            await music.resume(id)
            break
        case 'skip':
            await music.skip(id)
            break
        case 'shuffle':
            await music.shuffle(id)
            break
        default:
            throw new Error('不支援的音樂操作')
    }
}
export async function runMusicAction(
    client: PaperClient,
    player: MusicPlayerSnapshot,
    action: Action,
    value?: unknown
) {
    await client.musicSessions.runExclusive(player.guildId, () =>
        applyAction(client, player, action, value)
    )
    if (!['disconnect', 'stop', 'skip', 'previous'].includes(action)) {
        MusicController.requestRefresh(player, client)
    }
}

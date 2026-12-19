import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import { MusicRepository } from '@/Systems/Music/MusicRepository.js'
import type { MusicPlayerSnapshot } from './Music/types.js'
import { MusicUtils } from '@/Systems/Music/MusicUtils.js'
import emojis from '@/libs/emoji/emoji.js'
import { Logger } from '@/libs/utils/logger.js'
import { EmbedBuilder } from 'discord.js'

const DEBUG_WEBHOOK_ID = process.env.DEBUG_WEBHOOK_ID!
const DEBUG_WEBHOOK_TOKEN = process.env.DEBUG_WEBHOOK_TOKEN!

export function registerMusicEvents(client: PaperClient): void {
    const music = client.musicManager
    if (!music) return

    /** ----- Node Events ----- */
    music.on('nodeConnect', ({ identifier }) => Logger.info(`Node ${identifier} connected!`))
    music.on('nodeDisconnect', ({ identifier, reason }) => {
        console.info(`Node ${identifier} disconnected`, { identifier, reason })
    })
    music.on('nodeError', ({ identifier, error }) =>
        Logger.error(error, `Node ${identifier} error:`, {
            identifier,
            error: {
                name: error.name,
                message: error.message,
                stack: error.stack
            }
        })
    )
    music.on('nodeReady', ({ identifier, stats }) => {
        console.info(`Node ${identifier} is ready`, stats)
    })
    music.on('nodeReconnect', ({ identifier, attempt, delay }) => {
        console.info(`[NODE] Reconnection attempt:`, {
            identifier,
            attempt,
            delay
        })
    })
    music.on('nodeDestroy', ({ identifier }) => {
        console.info(`[NODE] Destroyed:`, {
            identifier: identifier,
            timestamp: new Date().toISOString()
        })
    })

    /** ----- Player Events ----- */
    const sessions = client.musicSessions
    music.on('playerCreate', ({ guildId, playerId }) => {
        sessions.begin(guildId, playerId)
    })

    music.on('trackStart', ({ player, guildId }) => {
        if (!music.isCurrent(player)) return
        const session = sessions.begin(guildId, player.playerId, player.playbackId)
        const current = () => sessions.peek(guildId) === session && music.isCurrent(player)

        void sessions.serialize(guildId, async () => {
            if (!current()) return
            const db = await MusicRepository.fetchGuildSettings(guildId)
            if (!current()) return
            await music.setVolume(guildId, db.volume)
            if (!current()) return
            await music.setLoop(guildId, db.repeatMode)
            if (!current()) return

            const latest = await music.getPlayer(guildId)
            if (!current() || !latest?.currentTrack || latest.playbackId !== player.playbackId) {
                return
            }
            try {
                await MusicController.renderStatus(latest, client)
            } finally {
                if (current() && session.controllerMessageId) {
                    MusicController.startProgressUpdater(latest, client)
                }
            }
        })
    })

    // Lavalink may already have advanced to another track (including a repeat)
    // when trackEnd arrives. Only an idle player can complete the controller.
    const finish = (player: MusicPlayerSnapshot) => {
        const { guildId } = player
        const session = sessions.peek(guildId)
        if (
            !session ||
            session.playerId !== player.playerId ||
            (session.playbackId && session.playbackId !== player.playbackId)
        ) {
            return
        }
        void sessions.serialize(guildId, async () => {
            if (sessions.peek(guildId) !== session || session.queueEndTimeout) return
            const latest = await music.getPlayer(guildId)
            if (sessions.peek(guildId) !== session) return
            if (!latest) {
                sessions.cleanup(guildId)
                return
            }
            if (
                latest.playbackId !== player.playbackId ||
                latest.playing ||
                (latest.currentTrack &&
                    (latest.paused ||
                        latest.queue.length > 0 ||
                        latest.currentTrack.encoded !== player.currentTrack?.encoded))
            ) {
                return
            }

            try {
                await sessions.finishController(session)
            } finally {
                if (sessions.peek(guildId) === session && music.isCurrent(latest)) {
                    MusicController.scheduleAutoLeave(latest, client)
                }
            }
        })
    }

    music.on('trackEnd', ({ player, reason }) => {
        if (reason !== 'replaced') finish(player)
    })
    music.on('queueEnd', ({ player }) => finish(player))

    music.on('queueAdd', ({ player, tracks }) => {
        try {
            const track = tracks[0]
            if (!track) return
            let msg: string
            if (Array.isArray(tracks) && tracks.length > 1) {
                msg = `${emojis.plus} | 已加入 (\`${tracks.length}\`首歌) 到清單中`
            } else {
                msg = `${emojis.plus} | 已加入 [${track.title}](${track.uri}) - \`${MusicUtils.millisToDuration(track.duration)}\` 到佇列中`
            }
            MusicUtils.sendQueueMessage(player, client, msg, 'Green')?.catch(console.error)
        } catch (error) {
            MusicUtils.handleMusicError(error, client, player, '處理 queueAdd 事件時發生錯誤')
        }
    })

    music.on('trackError', async ({ player, track, error, providerHandlesRecovery }) => {
        // Do not block the terminal-state check on sending an error notification.
        finish(player)
        try {
            Logger.error('Track 播放發生異常:', error.stack)
            MusicUtils.handleMusicError(error, client, player, '播放歌曲時發生錯誤')
            const msg = `${emojis.outage} | 播放 [${track?.title ?? '未知歌曲'}] 時發生錯誤，已自動跳過`
            await MusicUtils.sendQueueMessage(player, client, msg, 'Red')
            if (!providerHandlesRecovery && music.isCurrent(player)) {
                await music.skip(player.guildId)
            }
        } catch (err) {
            Logger.error('處理 trackException 事件時發生錯誤:', err)
        }
    })

    // Destruction may be emitted during destroyPlayer or after a new player exists.
    // Invalidate immediately without awaiting another job on this guild's queue.
    const teardown = ({ guildId, playerId }: { guildId: string; playerId: symbol }) => {
        if (sessions.peek(guildId)?.playerId === playerId) sessions.cleanup(guildId)
    }
    music.on('playerDestroy', teardown)
    music.on('autoLeave', (event) => {
        if (sessions.peek(event.guildId)?.playbackId === event.playbackId) teardown(event)
    })

    music.on('playerPlay', ({ guildId }) => {
        const session = sessions.peek(guildId)
        if (!session) return
        void sessions.serialize(guildId, async () => {
            const player = await music.getPlayer(guildId)
            if (!player?.currentTrack || sessions.peek(guildId) !== session) return
            const db = await MusicRepository.fetchGuildSettings(guildId)
            if (sessions.peek(guildId) !== session || !music.isCurrent(player)) return
            await music.setVolume(guildId, db.volume)
            if (sessions.peek(guildId) !== session || !music.isCurrent(player)) return
            await music.setLoop(guildId, db.repeatMode)
        })
    })

    music.on('playerPause', ({ guildId }) => {
        void MusicController.updatePlayerStatus({ guildId }, client).catch(console.error)
    })
    music.on('playerResume', ({ guildId }) => {
        void MusicController.updatePlayerStatus({ guildId }, client).catch(console.error)
    })

    music.on('debug', async ({ message }) => {
        if (!DEBUG_WEBHOOK_ID || !DEBUG_WEBHOOK_TOKEN) return
        try {
            const webhook = await client.fetchWebhook(DEBUG_WEBHOOK_ID, DEBUG_WEBHOOK_TOKEN)
            await webhook.send({
                embeds: [
                    new EmbedBuilder()
                        .setDescription(`\`\`\`\n${message}\n\`\`\``)
                        .setTimestamp(new Date())
                ]
            })
        } catch (error) {
            Logger.error('發送調試消息時發生錯誤:', error)
        }
    })
}

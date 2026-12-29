import { Logger } from '@/libs/utils/logger.js'
import { issue, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { MusicRenderer } from '@/Systems/Music/MusicRenderer.js'
import { MusicUtils, getInterval } from '@/Systems/Music/MusicUtils.js'
import emojis from '@/libs/emoji/emoji.js'
import {
    ButtonInteraction,
    ChatInputCommandInteraction,
    EmbedBuilder,
    TextChannel,
    RESTJSONErrorCodes,
    type VoiceBasedChannel
} from 'discord.js'
import type { MusicPlayerSnapshot, MusicTrack } from './types.js'

// ==================== MusicController ====================

export class MusicController {
    // Queue at most one pending refresh per active session. Read the latest
    // snapshot when the guild queue reaches it, never render a captured state.
    static requestRefresh(
        player: Pick<MusicPlayerSnapshot, 'guildId' | 'playbackId'>,
        client: PaperClient
    ) {
        const session = client.musicSessions.peek(player.guildId)
        if (
            !session ||
            session.ended ||
            session.refreshQueued ||
            session.playbackId !== player.playbackId
        ) {
            return
        }
        session.refreshQueued = true
        setImmediate(() => {
            if (client.musicSessions.peek(player.guildId) !== session || session.ended) return
            // Merge events while waiting for the guild lock. Once the snapshot
            // starts, a new event must schedule a trailing refresh.
            void MusicController.updatePlayerStatus(player, client, false, () => {
                session.refreshQueued = false
            }).catch((error) => Logger.error('Music panel refresh failed', error))
        })
    }

    // Called only under the guild lock, including manual repairs.
    static async ensureController(player: MusicPlayerSnapshot, client: PaperClient) {
        const session = client.musicSessions.peek(player.guildId)
        if (!session || session.ended) return
        try {
            await MusicController.renderStatus(player, client)
        } finally {
            if (
                client.musicSessions.peek(player.guildId) === session &&
                !session.ended &&
                session.controllerMessageId &&
                !session.progressUpdater &&
                client.musicManager?.isCurrent(player)
            ) {
                const { guildId, playbackId } = player
                session.refreshPanel = () =>
                    MusicController.requestRefresh({ guildId, playbackId }, client)
                MusicController.startProgressUpdater(player, client)
            }
        }
    }

    // ==================== Player Lifecycle ====================

    /**
     * 清除播放器狀態並停止進度條 interval
     */
    static clearPlayer(player: Pick<MusicPlayerSnapshot, 'guildId'>, client: PaperClient): void {
        MusicController.resetPlayer(player, client)
        client.musicSessions.clearProgressUpdater(player.guildId)
    }

    /**
     * 重置播放器的訊息 ID 記錄
     */
    static resetPlayer(player: Pick<MusicPlayerSnapshot, 'guildId'>, client: PaperClient): void {
        client.musicSessions.setControllerMessageId(player.guildId, undefined)
    }

    /**
     * 啟動進度條自動更新 interval
     */
    static startProgressUpdater(player: MusicPlayerSnapshot, client: PaperClient): void {
        const { guildId } = player
        const sessions = client.musicSessions
        const session = sessions.peek(guildId)
        const music = client.musicManager
        if (!session || !player.currentTrack || !music?.isCurrent(player)) return

        let updating = false
        const interval = setInterval(() => {
            if (
                updating ||
                session.progressUpdater !== interval ||
                Date.now() < (session.nextControllerRefresh ?? 0)
            ) {
                return
            }
            updating = true
            void sessions
                .serialize(guildId, async () => {
                    if (session.progressUpdater !== interval) return
                    const latest = await music.getPlayer(guildId)
                    if (
                        sessions.peek(guildId) !== session ||
                        session.progressUpdater !== interval
                    ) {
                        return
                    }
                    // A missing end event must not leave an active controller forever.
                    if (!latest) {
                        sessions.cleanup(guildId)
                        return
                    }
                    if (latest.playbackId !== player.playbackId || latest.paused) return
                    if (!latest.playing && !latest.queue.length && music.isCurrent(latest)) {
                        await sessions.finishController(session)
                        return
                    }
                    if (latest.playing && music.isCurrent(player)) {
                        await MusicController.renderStatus(latest, client)
                    }
                })
                .then(() => {
                    updating = false
                })
        }, getInterval(player.currentTrack))
        client.musicSessions.setProgressUpdater(player.guildId, interval)
    }

    /**
     * 停止進度條更新 interval
     */
    static stopProgressUpdater(
        player: Pick<MusicPlayerSnapshot, 'guildId'>,
        client: PaperClient
    ): void {
        client.musicSessions.clearProgressUpdater(player.guildId)
    }

    /**
     * 更新音樂播放器控制訊息至最新狀態
     */
    static async updatePlayerStatus(
        player: Pick<MusicPlayerSnapshot, 'guildId'>,
        client: PaperClient,
        completed?: boolean,
        onRead?: () => void
    ): Promise<void> {
        const { guildId } = player
        const sessions = client.musicSessions
        const session = sessions.peek(guildId)
        const music = client.musicManager
        if (!session || !music) return
        await sessions.serialize(guildId, async () => {
            if (sessions.peek(guildId) !== session) return
            onRead?.()
            if (session.ended && !completed) return
            const snapshot = await music.getPlayer(guildId)
            if (
                sessions.peek(guildId) !== session ||
                !snapshot?.currentTrack ||
                !music.isCurrent(snapshot) ||
                ('playbackId' in player && player.playbackId !== snapshot.playbackId)
            ) {
                return
            }
            if (completed) await MusicController.renderStatus(snapshot, client, true)
            else await MusicController.ensureController(snapshot, client)
        })
    }

    // A cache miss is not proof of deletion. Only Discord's Unknown Message
    // response (including an edit racing deletion) permits a replacement.
    private static async editExisting(
        channel: TextChannel,
        id: string,
        current: () => boolean,
        status: ReturnType<typeof MusicRenderer.buildPlayerStatus>
    ) {
        try {
            const message = channel.messages.cache.get(id) ?? (await channel.messages.fetch(id))
            if (!current()) return 'stale'
            await message.edit({ ...status, embeds: [], content: null })
            return 'edited'
        } catch (error) {
            if (
                error &&
                typeof error === 'object' &&
                'code' in error &&
                error.code === RESTJSONErrorCodes.UnknownMessage
            ) {
                return 'deleted'
            }
            throw error
        }
    }

    // Called inside the guild lifecycle queue. Never wait on another serialized job here.
    static async renderStatus(
        player: MusicPlayerSnapshot,
        client: PaperClient,
        completed = false,
        track: MusicTrack | null = player.currentTrack
    ): Promise<void> {
        const { guildId, textChannelId } = player
        const session = client.musicSessions.peek(guildId)
        const music = client.musicManager
        if (!session || session.ended || !music || !track || !textChannelId) return
        const id = session.controllerMessageId
        const current = () =>
            client.musicSessions.peek(guildId) === session &&
            session.controllerMessageId === id &&
            music.isCurrent(player)
        if (!current()) return
        const channel = client.channels.cache.get(textChannelId) as TextChannel | undefined
        if (!channel?.isTextBased() || !('send' in channel)) return
        // Retain the panel target even after Lavalink drops its track or player.
        // The original channel and message ID survive cache eviction and reconnects.
        const remember = (messageId: string) => {
            const complete = async () => {
                const ownsMessage = () => {
                    const active = client.musicSessions.peek(guildId)
                    return (
                        active?.controllerMessageId !== messageId ||
                        active.completeController === complete
                    )
                }
                if (!ownsMessage()) return
                await MusicController.editExisting(
                    channel,
                    messageId,
                    ownsMessage,
                    MusicRenderer.buildPlayerStatus(player, client, track, true)
                )
            }
            session.completeController = complete
        }
        const status = MusicRenderer.buildPlayerStatus(player, client, track, completed)
        if (id) {
            try {
                const result = await MusicController.editExisting(channel, id, current, status)
                if (!current()) return
                session.panelFailures = 0
                session.nextControllerRefresh = undefined
                if (completed) {
                    MusicController.clearPlayer(player, client)
                    return
                }
                if (result !== 'deleted') {
                    remember(id)
                    return
                }
                session.completeController = undefined
            } catch (error) {
                // Suppress background ticks during an outage. Explicit interactions can recover now.
                if (current()) {
                    session.panelFailures = Math.min(4, (session.panelFailures ?? 0) + 1)
                    session.nextControllerRefresh =
                        Date.now() + 60_000 * 2 ** (session.panelFailures - 1)
                }
                throw error
            }
        }
        if (completed) return
        // A failed send may have reached Discord. Don't repeat it on every progress tick.
        const sent = await channel.send(status).catch((error) => {
            if (current()) {
                session.controllerMessageId = undefined
                client.musicSessions.clearProgressUpdater(guildId)
            }
            throw error
        })
        if (!current()) {
            // Discord may accept a send after the player has already gone away.
            const active = client.musicSessions.peek(guildId)
            if (!active || active === session) {
                await sent.edit(MusicRenderer.buildPlayerStatus(player, client, track, true))
            } else {
                await sent.delete().catch(() => {})
            }
            return
        }
        session.panelFailures = 0
        session.nextControllerRefresh = undefined
        session.controllerMessageId = sent.id
        remember(sent.id)
    }

    // ==================== Validation ====================

    /**
     * 檢查語音頻道的相關條件，若未通過則自動回覆錯誤訊息
     */
    static async validateVoiceChannel(
        interaction: ChatInputCommandInteraction | ButtonInteraction,
        client: PaperClient,
        voiceChannel: VoiceBasedChannel | null | undefined
    ): Promise<boolean> {
        if (!voiceChannel) {
            await sendMusicError(interaction, issue('請先加入語音頻道。', 'permission'))
            return false
        }

        const currentPlayer = await client.musicManager?.getPlayer(interaction.guildId!)
        if (currentPlayer?.voiceChannelId && voiceChannel.id !== currentPlayer.voiceChannelId) {
            await sendMusicError(
                interaction,
                issue(
                    `請先加入 Paper 所在的語音頻道 <#${currentPlayer.voiceChannelId}>。`,
                    'permission'
                )
            )
            return false
        }

        if (!voiceChannel.joinable) {
            await sendMusicError(
                interaction,
                issue(
                    `Paper 沒有權限加入 <#${voiceChannel.id}>，請聯絡伺服器管理員。`,
                    'permission'
                )
            )
            return false
        }

        return true
    }

    static scheduleAutoLeave(
        player: MusicPlayerSnapshot,
        client: PaperClient,
        announce = true
    ): void {
        const { guildId, textChannelId } = player
        const sessions = client.musicSessions
        const session = sessions.peek(guildId)
        const music = client.musicManager
        if (!session || !music || player.currentTrack || !music.isCurrent(player)) return

        if (announce && !session.queueEndAnnounced) {
            session.queueEndAnnounced = true
            MusicUtils.sendQueueMessage(
                player,
                client,
                `${emojis.musicstop} | 佇列已播放完畢${player.stayConnected ? ' · 24/7 常駐中' : ''}`,
                'Red'
            )?.catch((error) => Logger.error('清除推薦歌曲快取失敗', error))
        }

        if (player.stayConnected) return
        const timeout = setTimeout(() => {
            void sessions.serialize(guildId, async () => {
                if (session.queueEndTimeout !== timeout) return
                const latest = await music.getPlayer(guildId)
                if (sessions.peek(guildId) !== session || session.queueEndTimeout !== timeout) {
                    return
                }
                sessions.clearQueueEndTimeout(guildId)
                if (
                    !latest ||
                    latest.stayConnected ||
                    latest.currentTrack ||
                    latest.playing ||
                    latest.paused ||
                    latest.queue.length ||
                    latest.playbackId !== player.playbackId ||
                    !music.isCurrent(latest)
                ) {
                    return
                }
                await music.destroyPlayer(guildId, 'queueEndTimeout')
                if (sessions.peek(guildId)) return
                const channel = client.channels.cache.get(textChannelId)
                if (channel && channel.isTextBased() && 'send' in channel) {
                    await channel
                        .send({
                            embeds: [
                                new EmbedBuilder()
                                    .setColor('Red')
                                    .setDescription(`${emojis.disconnect} | 已自動離開語音頻道。`)
                            ]
                        })
                        .then(deleteMessageAfter)
                }
            })
        }, 30000)
        client.musicSessions.setQueueEndTimeout(player.guildId, timeout)
    }
}

export default MusicController

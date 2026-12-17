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
    MessageFlags,
    RESTJSONErrorCodes,
    type VoiceBasedChannel
} from 'discord.js'
import type { MusicPlayerSnapshot, MusicTrack } from './types.js'

// ==================== MusicController ====================

export class MusicController {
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
                        session.progressUpdater !== interval ||
                        !latest?.playing ||
                        latest.paused ||
                        !music.isCurrent(player) ||
                        latest.playbackId !== player.playbackId
                    ) {
                        return
                    }
                    await MusicController.renderStatus(latest, client)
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
        completed?: boolean
    ): Promise<void> {
        const { guildId } = player
        const sessions = client.musicSessions
        const session = sessions.peek(guildId)
        const music = client.musicManager
        if (!session || !music) return
        await sessions.serialize(guildId, async () => {
            if (sessions.peek(guildId) !== session) return
            const snapshot = await music.getPlayer(guildId)
            if (
                sessions.peek(guildId) !== session ||
                !snapshot?.currentTrack ||
                !music.isCurrent(snapshot) ||
                ('playbackId' in player && player.playbackId !== snapshot.playbackId)
            ) {
                return
            }
            await MusicController.renderStatus(snapshot, client, completed)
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
            await message.edit(status)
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
        if (!session || !music || !track || !textChannelId) return
        const id = session.controllerMessageId
        const current = () =>
            client.musicSessions.peek(guildId) === session &&
            session.controllerMessageId === id &&
            music.isCurrent(player)
        if (!current()) return
        const channel = client.channels.cache.get(textChannelId) as TextChannel | undefined
        if (!channel?.isTextBased() || !('send' in channel)) return
        const status = MusicRenderer.buildPlayerStatus(player, client, track, completed)
        if (id) {
            try {
                const result = await MusicController.editExisting(channel, id, current, status)
                if (!current()) return
                session.nextControllerRefresh = undefined
                if (completed) {
                    MusicController.clearPlayer(player, client)
                    return
                }
                if (result !== 'deleted') return
            } catch (error) {
                // Suppress background ticks during an outage. Explicit interactions can recover now.
                if (current()) session.nextControllerRefresh = Date.now() + 60_000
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
            await sent.delete().catch(() => {})
            return
        }
        session.controllerMessageId = sent.id
    }

    // Destroy immediately after authorization. A failed or slow Discord edit must
    // neither delay the stop nor clear a replacement session's controller.
    static async destroyWithStatus(player: MusicPlayerSnapshot, client: PaperClient) {
        const { guildId, textChannelId, currentTrack } = player
        const sessions = client.musicSessions
        const session = sessions.peek(guildId)
        const id =
            session?.playbackId === player.playbackId ? session.controllerMessageId : undefined
        await client.musicManager!.destroyPlayer(guildId)
        if (!id || !currentTrack) return
        await sessions.serialize(guildId, async () => {
            const current = () => !sessions.peek(guildId)
            if (!current()) return
            const channel = client.channels.cache.get(textChannelId) as TextChannel | undefined
            if (channel) {
                await MusicController.editExisting(
                    channel,
                    id,
                    current,
                    MusicRenderer.buildPlayerStatus(player, client, currentTrack, true)
                )
            }
        })
    }

    // ==================== Validation ====================

    private static respondToVoiceCheck(
        interaction: ChatInputCommandInteraction | ButtonInteraction,
        message: { content: string; embeds?: EmbedBuilder[] }
    ) {
        if (interaction.deferred || interaction.replied) return interaction.editReply(message)
        return interaction
            .reply({ ...message, flags: MessageFlags.Ephemeral })
            .then(() => interaction.fetchReply())
    }

    /**
     * 檢查語音頻道的相關條件，若未通過則自動回覆錯誤訊息
     */
    static async validateVoiceChannel(
        interaction: ChatInputCommandInteraction | ButtonInteraction,
        client: PaperClient,
        voiceChannel: VoiceBasedChannel | null | undefined
    ): Promise<boolean> {
        if (!voiceChannel) {
            await MusicController.respondToVoiceCheck(interaction, {
                content: `${emojis.warning} | 你必須待在語音頻道裡面才能使用音樂指令!`
            }).then(deleteMessageAfter)
            return false
        }

        const currentPlayer = await client.musicManager?.getPlayer(interaction.guildId!)
        if (currentPlayer?.voiceChannelId && voiceChannel.id !== currentPlayer.voiceChannelId) {
            await MusicController.respondToVoiceCheck(interaction, {
                content: `${emojis.warning} | 我已經在語音頻道 - <#${currentPlayer.voiceChannelId}> 裡播放音樂了`
            }).then(deleteMessageAfter)
            return false
        }

        if (!voiceChannel.joinable) {
            await MusicController.respondToVoiceCheck(interaction, {
                content: '',
                embeds: [
                    new EmbedBuilder()
                        .setTitle('拒絕請求')
                        .setDescription(`${emojis.warning} | 我沒有權限進入 <#${voiceChannel.id}>!`)
                        .setColor('Red')
                ]
            }).then(deleteMessageAfter)
            return false
        }

        return true
    }

    static scheduleAutoLeave(player: MusicPlayerSnapshot, client: PaperClient): void {
        const { guildId, textChannelId } = player
        const sessions = client.musicSessions
        const session = sessions.peek(guildId)
        const music = client.musicManager
        if (!session || !music || player.currentTrack || !music.isCurrent(player)) return

        MusicUtils.sendQueueMessage(
            player,
            client,
            `${emojis.musicstop} | 佇列已播放完畢`,
            'Red'
        )?.catch(console.error)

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

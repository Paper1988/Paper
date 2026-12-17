import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { MusicRenderer } from '@/Systems/Music/MusicRenderer.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { MusicUtils, getInterval } from '@/Systems/Music/MusicUtils.js'
import emojis from '@/libs/emoji/emoji.js'
import {
    ButtonInteraction,
    ChatInputCommandInteraction,
    EmbedBuilder,
    TextChannel,
    MessageFlags,
    type AnySelectMenuInteraction,
    ModalSubmitInteraction,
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
        // 清除舊的 interval（如果存在）
        client.musicSessions.clearProgressUpdater(player.guildId)
        if (!player.currentTrack) return

        let updating = false
        const interval = setInterval(async () => {
            if (updating) return
            updating = true
            try {
                const latest = await client.musicManager?.getPlayer(player.guildId)
                if (
                    !latest?.playing ||
                    latest.paused ||
                    client.musicSessions.get(player.guildId).progressUpdater !== interval
                ) {
                    return
                }
                await MusicController.renderStatus(latest, client)
            } catch (error) {
                console.error(error)
            } finally {
                updating = false
            }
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
        const snapshot = await client.musicManager?.getPlayer(player.guildId)
        if (snapshot) await MusicController.renderStatus(snapshot, client, completed)
    }

    static async renderStatus(
        player: MusicPlayerSnapshot,
        client: PaperClient,
        completed = false,
        track: MusicTrack | null = player.currentTrack
    ): Promise<void> {
        if (!player.textChannelId) return

        const musicControllerMsgId = client.musicSessions.getControllerMessageId(player.guildId)
        if (!musicControllerMsgId) return

        const channel = client.channels.cache.get(player.textChannelId) as TextChannel | undefined
        const msg = channel?.messages.cache.get(musicControllerMsgId)

        if (!msg) {
            client.musicSessions.setControllerMessageId(player.guildId, undefined)
            return
        }

        if (!track) {
            MusicController.clearPlayer(player, client)
            return
        }

        if (completed) MusicController.resetPlayer(player, client)
        await msg.edit(MusicRenderer.buildPlayerStatus(player, client, track, completed))
    }

    // ==================== Validation ====================

    /** Only members with the configured DJ role ID can use music control interactions. */
    static async validateDJRole(
        interaction: ButtonInteraction | ModalSubmitInteraction | AnySelectMenuInteraction,
        client: PaperClient
    ): Promise<boolean> {
        const guild = interaction.guild
        if (!guild) {
            await interaction
                .reply({
                    content: `${emojis.warning} | 此控制面板只能在 Discord 伺服器內使用。`,
                    flags: MessageFlags.Ephemeral
                })
                .catch(() => undefined)
            return false
        }

        const settings = await MusicDB.findOne({ GuildID: guild.id }).catch(() => null)
        if (settings?.DJModeEnabled === false) return true

        // The requester of the currently playing track may control their own song.
        const player = await client.musicManager?.getPlayer(guild.id)
        if (player?.currentTrack?.requesterId === interaction.user.id) return true

        if (!settings?.DJRoleID) {
            await interaction
                .reply({
                    content: `${emojis.warning} | 此伺服器尚未設定 DJ 身份組，請管理員使用 \`/music dj create\` 或 \`/music dj bind\` 設定。`,
                    flags: MessageFlags.Ephemeral
                })
                .catch(() => undefined)
            return false
        }

        const member = await guild.members.fetch(interaction.user.id).catch(() => null)
        if (member?.roles.cache.has(settings.DJRoleID)) return true

        await interaction
            .reply({
                content: `${emojis.warning} | 只有具備已設定 DJ 身份組的成員可以操作音樂控制面板。`,
                flags: MessageFlags.Ephemeral
            })
            .catch(() => undefined)
        return false
    }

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
        const textChannelId = player.textChannelId

        MusicUtils.sendQueueMessage(
            player,
            client,
            `${emojis.musicstop} | 佇列已播放完畢`,
            'Red'
        )?.catch(console.error)

        const timeout = setTimeout(async () => {
            try {
                const latest = await client.musicManager?.getPlayer(player.guildId)
                if (latest && !latest.playing && !latest.paused && latest.queue.length === 0) {
                    await client.musicManager?.destroyPlayer(player.guildId, 'queueEndTimeout')
                    const channel = client.channels.cache.get(textChannelId)
                    if (channel && channel.isTextBased() && 'send' in channel) {
                        await channel
                            .send({
                                embeds: [
                                    new EmbedBuilder()
                                        .setColor('Red' as `#${string}`)
                                        .setDescription(
                                            `${emojis.disconnect} | 已自動離開語音頻道。`
                                        )
                                ]
                            })
                            .then(deleteMessageAfter)
                    }
                }
            } catch (error) {
                MusicUtils.handleMusicError(error, client, player, '自動離開語音頻道時發生錯誤')
            }
        }, 30000)
        client.musicSessions.setQueueEndTimeout(player.guildId, timeout)
    }
}

export default MusicController

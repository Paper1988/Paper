import { success, issue, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import { Logger } from '@/libs/utils/logger.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { authorizeDJRoleManager } from '@/Systems/Music/DJRoleService.js'
import type { SubCommandType } from '@/typings/command.js'
import { type ChatInputCommandInteraction } from 'discord.js'

export default {
    subCommand: 'music.dj.mode',
    async execute(interaction: ChatInputCommandInteraction, _client: PaperClient) {
        const guild = await authorizeDJRoleManager(interaction)
        if (!guild) return

        const enabled = interaction.options.getBoolean('enabled', true)

        try {
            await MusicDB.findOneAndUpdate(
                { GuildID: guild.id },
                { $set: { DJModeEnabled: enabled } },
                { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
            )

            return interaction.editReply(
                success(
                    enabled
                        ? '已啟用 DJ 模式。點歌者可控制自己的歌曲。未綁定 DJ 身份組時，不會授予臨時播放器控制權。'
                        : '已停用 DJ 模式。現在所有同語音頻道的成員都可以使用音樂控制功能；原本綁定的 DJ 身份組會保留。'
                )
            )
        } catch (error) {
            Logger.error('[Music DJ Mode] Failed to update DJ mode:', error)
            return sendMusicError(interaction, issue('更新 DJ 模式失敗，請稍後再試。', 'service'))
        }
    }
} as SubCommandType

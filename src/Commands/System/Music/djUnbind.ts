import { success, issue, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import { Logger } from '@/libs/utils/logger.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { unbindDJRole, authorizeDJRoleManager } from '@/Systems/Music/DJRoleService.js'
import type { SubCommandType } from '@/typings/command.js'
import { type ChatInputCommandInteraction } from 'discord.js'

export default {
    subCommand: 'music.dj.unbind',
    async execute(interaction: ChatInputCommandInteraction, _client: PaperClient) {
        const guild = await authorizeDJRoleManager(interaction)
        if (!guild) return

        try {
            const settings = await MusicDB.findOne({ GuildID: guild.id })
            if (!settings?.DJRoleID) {
                return sendMusicError(
                    interaction,
                    issue('此伺服器目前沒有綁定 DJ 身分組。', 'warning')
                )
            }

            await unbindDJRole(guild.id)
            return interaction.editReply(
                success(
                    '已解除 DJ 身份組綁定。DJ 模式開啟時，仍可加入歌曲及控制自己點播的歌曲，但不會授予臨時播放器控制權。'
                )
            )
        } catch (error) {
            Logger.error('[Music DJ Unbind] Failed to unbind role:', error)
            return sendMusicError(
                interaction,
                issue('解除 DJ 身分組綁定失敗，請稍後再試。', 'service')
            )
        }
    }
} as SubCommandType

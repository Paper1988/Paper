import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { authorizeDJRoleManager } from '@/Systems/Music/DJRoleService.js'
import type { SubCommandType } from '@/typings/command.js'
import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js'

export default {
    subCommand: 'music.dj.permission',
    async execute(interaction: ChatInputCommandInteraction) {
        const guild = await authorizeDJRoleManager(interaction)
        if (!guild) return
        const mode = interaction.options.getString('mode', true)
        if (!['strict', 'requester', 'everyone'].includes(mode)) {
            return interaction.reply({
                content: '無效的 DJ 權限模式。',
                flags: MessageFlags.Ephemeral
            })
        }
        await MusicDB.findOneAndUpdate(
            { GuildID: guild.id },
            { $set: { DJPermissionMode: mode } },
            { upsert: true, runValidators: true }
        )
        return interaction.reply({
            content: `已將 DJ 不在語音頻道時的權限模式設定為 ${mode}。啟用 DJ 模式並綁定有效的 DJ 身份組後生效。`,
            flags: MessageFlags.Ephemeral
        })
    }
} as SubCommandType

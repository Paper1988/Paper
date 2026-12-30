import { success, issue, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import { Logger } from '@/libs/utils/logger.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { bindDJRole, authorizeDJRoleManager } from '@/Systems/Music/DJRoleService.js'
import type { SubCommandType } from '@/typings/command.js'
import { PermissionFlagsBits, type ChatInputCommandInteraction, type Role } from 'discord.js'

export default {
    subCommand: 'music.dj.create',
    async execute(interaction: ChatInputCommandInteraction, _client: PaperClient) {
        const guild = await authorizeDJRoleManager(interaction)
        if (!guild) return

        const botMember = guild.members.me ?? (await guild.members.fetchMe().catch(() => null))
        if (!botMember?.permissions.has(PermissionFlagsBits.ManageRoles)) {
            return sendMusicError(
                interaction,
                issue('Paper 需要「管理身分組」權限才能建立 DJ 身分組。', 'permission')
            )
        }

        const roleName = interaction.options.getString('name')?.trim() || 'DJ'
        let createdRole: Role | null = null

        try {
            createdRole = await guild.roles.create({
                name: roleName,
                reason: `${interaction.user.tag} 建立並綁定 Paper DJ 身份組`
            })
            await bindDJRole(guild.id, createdRole.id)
        } catch (error) {
            if (createdRole) {
                await createdRole.delete('DJ role database binding failed').catch(() => undefined)
            }
            Logger.error('[Music DJ Create] Failed to create or bind role:', error)
            return sendMusicError(
                interaction,
                issue('建立或綁定 DJ 身分組失敗，請確認 Paper 的身分組權限後再試。', 'permission')
            )
        }

        return interaction.editReply(
            success(
                `已建立並綁定 DJ 身份組：${createdRole}。之後即使更改名稱，也不會影響音樂控制權限。`
            )
        )
    }
} as SubCommandType

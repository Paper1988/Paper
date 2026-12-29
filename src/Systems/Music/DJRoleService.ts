import { issue, problems, sendMusicError } from '@/Systems/Music/MusicFeedback.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { PermissionFlagsBits, type ChatInputCommandInteraction, type Guild } from 'discord.js'

/** Only the server owner or a guild administrator can configure DJ access. */
export async function authorizeDJRoleManager(
    interaction: ChatInputCommandInteraction
): Promise<Guild | null> {
    const guild = interaction.guild
    if (!guild) {
        await sendMusicError(interaction, problems.guild)
        return null
    }

    const canConfigure =
        guild.ownerId === interaction.user.id ||
        interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) === true

    if (!canConfigure) {
        await sendMusicError(
            interaction,
            issue('你需要「管理員」權限才能設定 DJ 權限。', 'permission')
        )
        return null
    }

    return guild
}

export async function bindDJRole(guildId: string, roleId: string): Promise<void> {
    await MusicDB.findOneAndUpdate(
        { GuildID: guildId },
        { $set: { DJRoleID: roleId } },
        { upsert: true, returnDocument: 'after' }
    )
}

export async function unbindDJRole(guildId: string): Promise<void> {
    await MusicDB.findOneAndUpdate(
        { GuildID: guildId },
        { $unset: { DJRoleID: 1 } },
        { upsert: true, returnDocument: 'after' }
    )
}

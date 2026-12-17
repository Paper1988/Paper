import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { ButtonInteraction, ChatInputCommandInteraction, GuildMember } from 'discord.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from './MusicController.js'
import { MusicRepository } from './MusicRepository.js'
import { denial, resolveMusicAccess, volumeButtonTarget } from './MusicPermissions.js'
import type { MusicPlayerSnapshot } from './types.js'

type VolumeInput = number | 'up' | 'down'
type VolumeResult =
    | { ok: true; volume: number; player: MusicPlayerSnapshot }
    | { ok: false; status: number; message: string }

export async function changeVolume(
    client: PaperClient,
    member: GuildMember,
    input: VolumeInput,
    requireTrack = false
): Promise<VolumeResult> {
    const guildId = member.guild.id
    const music = client.musicManager
    if (!music) return { ok: false, status: 503, message: '音樂服務尚未初始化。' }

    // Track starts restore the saved volume on this same queue. Resolve permissions
    // and button steps inside it so queued requests never reuse an earlier grant.
    try {
        return await client.musicSessions.runExclusive<VolumeResult>(guildId, async () => {
            const access = await resolveMusicAccess(client, member, 'volume')
            const { player } = access
            if (!player || (requireTrack && !player.currentTrack)) {
                return { ok: false, status: 400, message: '目前沒有正在播放的音樂。' }
            }
            const volume =
                typeof input === 'number'
                    ? input
                    : volumeButtonTarget(player.volume, access.permissions.player, input)
            const reason = denial(access, 'volume', volume)
            if (reason) return { ok: false, status: 403, message: reason }
            if (typeof input === 'string' && volume === player.volume) {
                return { ok: false, status: 409, message: '音量已達可調整的界限。' }
            }
            const stale = {
                ok: false,
                status: 409,
                message: '播放狀態已變更，請重新操作。'
            } as const
            if (!music.isCurrent(player)) return stale

            let saved = false
            try {
                // Lavalink mutates local volume before awaiting its node response.
                await music.setVolume(guildId, volume)
                const live = await resolveMusicAccess(client, member, 'volume')
                if (!music.isCurrent(player) || live.player?.playbackId !== player.playbackId) {
                    return stale
                }
                // Reductions above 50% must be compared against the pre-change volume.
                const revoked = denial({ ...live, player }, 'volume', volume)
                if (revoked) return { ok: false, status: 403, message: revoked }
                await MusicRepository.saveVolume(guildId, volume)
                saved = true
                return { ok: true, player, volume }
            } finally {
                // Never undo a newer playback. A new track restores its own settings.
                if (!saved && music.isCurrent(player)) {
                    await music.setVolume(guildId, player.volume)
                }
            }
        })
    } catch (error) {
        console.error('Music volume update failed', guildId, error)
        return { ok: false, status: 500, message: '音量更新失敗，請稍後再試。' }
    }
}

export async function handleVolume(
    interaction: ButtonInteraction | ChatInputCommandInteraction,
    client: PaperClient,
    input: VolumeInput
) {
    await interaction.deferReply()
    const member = interaction.guild?.members.cache.get(interaction.user.id)
    if (!member) return interaction.editReply('請在你所屬的伺服器內操作。').then(deleteMessageAfter)
    const result = await changeVolume(client, member, input, true)
    if (!result.ok) return interaction.editReply(result.message).then(deleteMessageAfter)

    // Rendering also serializes by guild and must run outside the volume job.
    await MusicController.updatePlayerStatus(result.player, client)
    const icon =
        result.volume === 0
            ? '<:speaker_mute:1265561998192807936>'
            : result.volume < 50
              ? '<:speaker_low:1265561976663310386>'
              : '<:speaker:1265561928533807146>'
    return interaction
        .editReply(`${icon} | 成功設定音量: \`${result.volume}%\``)
        .then(deleteMessageAfter)
}

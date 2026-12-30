import { volumeIcon } from '@/Systems/Music/MusicPresentation.js'
import {
    success,
    deferMusic,
    problems,
    volumeIssue,
    sendMusicError,
    fromFailure
} from '@/Systems/Music/MusicFeedback.js'
import { Logger } from '@/libs/utils/logger.js'
import { MusicFailure } from './MusicOperation.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { ButtonInteraction, ChatInputCommandInteraction, GuildMember } from 'discord.js'
import { deleteMessageAfter } from '@/libs/utils/messageUtils.js'
import { MusicController } from './MusicController.js'
import { MusicRepository } from './MusicRepository.js'
import { denial, resolveMusicAccess, volumeButtonTarget } from './MusicPermissions.js'
import type { MusicPlayerSnapshot } from './types.js'

type VolumeInput = number | 'up' | 'down' | { delta: number }
type VolumeResult =
    | { ok: true; volume: number; player: MusicPlayerSnapshot }
    | { ok: false; status: number; message: string }

export async function changeVolume(
    client: PaperClient,
    member: GuildMember,
    input: VolumeInput,
    requireTrack = false,
    expectedPlayback?: symbol | string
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
            if (
                expectedPlayback !== undefined &&
                expectedPlayback !==
                    (typeof expectedPlayback === 'string'
                        ? player.playbackId.description
                        : player.playbackId)
            ) {
                return { ok: false, status: 409, message: '播放狀態已變更，請重新操作。' }
            }
            const volume =
                typeof input === 'object'
                    ? Math.min(100, Math.max(0, player.volume + input.delta))
                    : typeof input === 'number'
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
        if (error instanceof MusicFailure) {
            return { ok: false, status: error.status, message: fromFailure(error).message }
        }
        if (error instanceof Error && error.name === 'TimeoutError') {
            return { ok: false, status: 504, message: '音量調整逾時，請重新確認播放狀態。' }
        }
        Logger.error('Music volume update failed', guildId, error)
        return { ok: false, status: 500, message: '音量更新失敗，請稍後再試。' }
    }
}

export async function handleVolume(
    interaction: ButtonInteraction | ChatInputCommandInteraction,
    client: PaperClient,
    input: VolumeInput
) {
    await deferMusic(interaction)
    const member = interaction.guild?.members.cache.get(interaction.user.id)
    if (!member) return sendMusicError(interaction, problems.guild)
    const result = await changeVolume(client, member, input, true)
    if (!result.ok) return sendMusicError(interaction, volumeIssue(result))

    // Rendering also serializes by guild and must run outside the volume job.
    MusicController.requestRefresh(result.player, client)
    const icon = volumeIcon(result.volume)
    // Keep successful volume changes visible, but never publish a denial.
    await interaction.deleteReply()
    return interaction
        .followUp(success(`成功設定音量 \`${result.volume}%\``, icon))
        .then(deleteMessageAfter)
}

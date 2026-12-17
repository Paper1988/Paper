import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import MusicDB from '@/Structures/Schemas/MusicDB.js'
import { MessageFlags, type GuildMember, type RepliableInteraction } from 'discord.js'
import type { MusicPlayerSnapshot } from './types.js'

export type MusicScope = 'read' | 'enqueue' | 'track' | 'player' | 'volume'
interface Settings {
    DJModeEnabled?: boolean
    DJRoleID?: string | null
    DJPermissionMode?: string | null
}

// Never cache grants. VoiceState and role caches reflect gateway changes even while paused.
export function musicPermissions(
    member: GuildMember,
    player: MusicPlayerSnapshot | null,
    settings: Settings | null
) {
    const guild = member.guild
    const channel = member.voice.channel
    const botChannel = guild.members.me?.voice.channelId
    const enqueue =
        !!channel &&
        (!botChannel || botChannel === channel.id) &&
        (!player || player.voiceChannelId === channel.id)
    const role = settings?.DJRoleID
    const configured = !!role && role !== guild.id && guild.roles.cache.has(role)
    const requester = player?.currentTrack?.requesterId === member.id
    const mode = settings?.DJPermissionMode ?? 'requester'
    let full = settings?.DJModeEnabled === false
    if (enqueue && configured && !full) {
        full = member.roles.cache.has(role)
        if (!full && (mode === 'everyone' || (mode === 'requester' && requester))) {
            // An unresolved participant could be a DJ. Fail closed until membership is known.
            full = !guild.voiceStates.cache.some(
                (state) =>
                    state.channelId === channel.id &&
                    (!state.member || state.member.roles.cache.has(role))
            )
        }
    }
    return { enqueue, track: enqueue && (requester || full), player: enqueue && full }
}

export type MusicAccess = Awaited<ReturnType<typeof resolveMusicAccess>>

export async function resolveMusicAccess(
    client: PaperClient,
    member: GuildMember,
    scope: MusicScope
) {
    const guildId = member.guild.id
    // Enqueue is voice-only. Avoid database round trips when rechecking a long search.
    const settings = scope === 'enqueue' ? null : await MusicDB.findOne({ GuildID: guildId })
    const player = (await client.musicManager?.getPlayer(guildId)) ?? null
    const live = member.guild.members.cache.get(member.id)
    const permissions = live
        ? musicPermissions(live, player, settings)
        : { enqueue: false, track: false, player: false }
    return { player, permissions, channelId: live?.voice.channelId }
}

export function volumeButtonTarget(current: number, full: boolean, direction: 'up' | 'down') {
    if (direction === 'up') {
        const maximum = full ? 100 : 50
        return current >= maximum ? current : Math.min(maximum, current + 10)
    }
    const minimum = full ? 0 : 10
    return current <= minimum ? current : Math.max(minimum, current - 10)
}

export function denial({ permissions, player }: MusicAccess, scope: MusicScope, volume?: number) {
    if (scope === 'read') return
    if (!permissions.enqueue) return '請先加入 Paper 所在的語音頻道。'
    if (scope === 'volume') {
        if (volume == null || !Number.isFinite(volume) || volume < 0 || volume > 100)
            return '音量必須介於 0% 到 100%。'
        if (
            !permissions.player &&
            (volume < 10 || (volume > 50 && volume >= (player?.volume ?? 50)))
        )
            return '你可以將音量設為 10% 到 50%，或調低目前高於 50% 的音量。'
    }
    if (scope === 'track' && !permissions.track) return '只有 DJ 或目前歌曲的點歌者可以操作這首歌。'
    if (scope === 'player' && !permissions.player) return '你目前沒有播放器控制權，請聯絡 DJ。'
}

export async function authorizeMusic(
    interaction: RepliableInteraction,
    client: PaperClient,
    scope: MusicScope,
    volume?: number | 'up' | 'down',
    expectedChannel?: string
) {
    const member = interaction.guild?.members.cache.get(interaction.user.id)
    let content = '請在你所屬的伺服器內操作。'
    if (member) {
        const access = await resolveMusicAccess(client, member, scope)
        const target =
            typeof volume === 'string'
                ? volumeButtonTarget(access.player?.volume ?? 50, access.permissions.player, volume)
                : volume
        const reason =
            expectedChannel && access.channelId !== expectedChannel
                ? '語音頻道已變更，請重新操作。'
                : denial(access, scope, target)
        if (!reason) return { ...access, target }
        content = reason
    }
    if (interaction.deferred || interaction.replied) await interaction.editReply({ content })
    else await interaction.reply({ content, flags: MessageFlags.Ephemeral })
    return null
}

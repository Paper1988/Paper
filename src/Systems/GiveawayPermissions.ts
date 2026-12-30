import type { GuildMember } from 'discord.js'
import type { IGiveaway } from '../../types/giveaway.js'
import type { Actor } from './GiveawayLifecycle.js'

export function canView(member: GuildMember, channelId: string) {
    return !!member.guild.channels.cache.get(channelId)?.permissionsFor(member)?.has('ViewChannel')
}
export function actorFor(member: GuildMember, guildId: string): Actor {
    return {
        id: member.id,
        guildId,
        manager: member.permissions.has('ManageGuild'),
        channels: [...member.guild.channels.cache.keys()].filter((id) => canView(member, id))
    }
}
export function scopeFor(actor: Actor) {
    return {
        guildId: actor.guildId,
        channelId: { $in: actor.channels },
        ...(!actor.manager && { hostedBy: actor.id })
    }
}
export function eligibility(
    member: GuildMember,
    g: Pick<IGiveaway, 'requiredRoles' | 'blacklistedRoles' | 'minAccountAge' | 'minServerTime'>,
    now = Date.now()
) {
    const errors: string[] = []
    if (g.requiredRoles?.length && !g.requiredRoles.some((id) => member.roles.cache.has(id))) {
        errors.push('需要符合指定身分組。')
    }
    if (g.blacklistedRoles?.some((id) => member.roles.cache.has(id))) {
        errors.push('你具有排除的身分組。')
    }
    if (g.minAccountAge && now - member.user.createdTimestamp < g.minAccountAge * 86400000) {
        errors.push('帳號需建立滿 ' + g.minAccountAge + ' 天。')
    }
    if (
        g.minServerTime &&
        (!member.joinedTimestamp || now - member.joinedTimestamp < g.minServerTime * 86400000)
    ) {
        errors.push('需加入伺服器滿 ' + g.minServerTime + ' 天。')
    }
    return errors
}

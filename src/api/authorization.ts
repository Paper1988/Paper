import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { denial, resolveMusicAccess, type MusicScope } from '@/Systems/Music/MusicPermissions.js'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { GuildMember } from 'discord.js'

export async function authorizeGuildManager(
    client: PaperClient,
    request: FastifyRequest,
    reply: FastifyReply,
    guildId: string
): Promise<boolean> {
    if (!/^\d{17,20}$/.test(guildId)) {
        reply.code(400).send({ message: '伺服器 ID 格式無效' })
        return false
    }

    const userId = request.headers['x-discord-id']
    if (typeof userId !== 'string' || !/^\d{17,20}$/.test(userId)) {
        reply.code(401).send({ message: '使用者身分無效或缺失' })
        return false
    }

    if (!client.isReady()) {
        reply.code(503).send({ message: '機器人尚未上線' })
        return false
    }

    const guild = client.guilds.cache.get(guildId)
    if (!guild) {
        reply.code(404).send({ message: '找不到伺服器' })
        return false
    }

    if (guild.ownerId === userId) return true

    try {
        const member = await guild.members.fetch(userId)
        if (member.permissions.has('Administrator') || member.permissions.has('ManageGuild')) {
            return true
        }
    } catch {
        // The user is not a member of this guild, or Discord could not resolve the member.
    }

    reply.code(403).send({ message: '沒有管理此伺服器的權限' })
    return false
}

/** Resolve a Discord member who belongs to the requested guild. */
export async function getGuildMember(
    client: PaperClient,
    request: FastifyRequest,
    reply: FastifyReply,
    guildId: string
): Promise<GuildMember | null> {
    if (!/^\d{17,20}$/.test(guildId)) {
        reply.code(400).send({ message: '伺服器 ID 格式無效' })
        return null
    }

    const userId = request.headers['x-discord-id']
    if (typeof userId !== 'string' || !/^\d{17,20}$/.test(userId)) {
        reply.code(401).send({ message: '使用者身分無效或缺失' })
        return null
    }
    if (!client.isReady()) {
        reply.code(503).send({ message: '機器人尚未上線' })
        return null
    }
    const guild = client.guilds.cache.get(guildId)
    if (!guild) {
        reply.code(404).send({ message: '找不到伺服器' })
        return null
    }
    try {
        return guild.members.cache.get(userId) ?? (await guild.members.fetch(userId))
    } catch {
        reply.code(403).send({ message: '你必須是此 Discord 伺服器的成員才能使用 Dashboard' })
        return null
    }
}

/** Read-only guild access is available to every member of the guild. */
export async function authorizeGuildMember(
    client: PaperClient,
    request: FastifyRequest,
    reply: FastifyReply,
    guildId: string
): Promise<boolean> {
    return (await getGuildMember(client, request, reply, guildId)) !== null
}

export async function authorizeMusicRequest(
    client: PaperClient,
    request: FastifyRequest,
    reply: FastifyReply,
    guildId: string,
    scope: MusicScope,
    options: { expectedChannel?: string; volume?: unknown } = {}
) {
    const member = await getGuildMember(client, request, reply, guildId)
    if (!member) return null
    const { expectedChannel, volume } = options
    if (
        scope === 'volume' &&
        (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 100)
    ) {
        reply.code(400).send({ message: '音量必須介於 0% 到 100%。' })
        return null
    }
    const access = await resolveMusicAccess(client, member, scope)
    const message =
        expectedChannel && access.channelId !== expectedChannel
            ? '語音頻道已變更，請重新操作。'
            : denial(access, scope, typeof volume === 'number' ? volume : undefined)
    if (message) {
        reply.code(403).send({ message })
        return null
    }
    return access
}

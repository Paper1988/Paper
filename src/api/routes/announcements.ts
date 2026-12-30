import type { FastifyInstance } from 'fastify'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import GuildConfig from '@/Structures/Schemas/GuildConfig.js'
import BlackListGuild from '@/Structures/Schemas/BlacklistGuild.js'
import BlackListUser from '@/Structures/Schemas/BlacklistUser.js'
import { access, announcement, publishable } from '@/Systems/Announcement.js'
import { sendModeratorLog } from '@/Systems/ModeratorLog.js'
import { getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'

export function registerAnnouncements(
    server: FastifyInstance,
    client: PaperClient,
    limit: RateLimit
) {
    const path = '/api/guilds/:guildId/announcements'
    for (const method of ['GET', 'POST'] as const) {
        server.route<{ Params: { guildId: string } }>({
            url: path,
            method,
            bodyLimit: 65536,
            preHandler: limit(method === 'GET' ? 30 : 5, 60000),
            async handler(req, res) {
                const { guildId } = req.params
                const actor = await getGuildMember(client, req, res, guildId)
                if (!actor) return
                const { guild } = actor
                const [disabled, blocked, userBlocked] = await Promise.all([
                    GuildConfig.exists({ guildId, disabledCommands: 'announcement' }),
                    BlackListGuild.exists({ Guild: guildId }),
                    BlackListUser.exists({ User: actor.id })
                ])
                if (disabled || blocked || userBlocked) {
                    return res.code(403).send({ message: '目前無法使用公告功能。' })
                }
                if (method === 'GET') {
                    const channels = [...guild.channels.cache.values()]
                        .filter(publishable)
                        .sort((a, b) => a.position - b.position)
                        .flatMap((ch) => {
                            const rights = access(ch, actor)
                            return rights ? [{ id: ch.id, name: ch.name, ...rights }] : []
                        })
                    return {
                        channels,
                        author: { name: actor.user.tag, avatar: actor.user.displayAvatarURL() }
                    }
                }
                const body = req.body as { channelId?: string; requestId?: string } | null
                if (
                    typeof body?.channelId !== 'string' ||
                    !/^\d{17,20}$/.test(body.channelId) ||
                    typeof body.requestId !== 'string' ||
                    !/^(?:[a-f0-9]{20})$/.test(body.requestId)
                ) {
                    return res.code(400).send({ message: '無效的公告請求。' })
                }
                const member = await guild.members
                    .fetch({ user: actor.id, force: true })
                    .catch(() => null)
                const channel = await guild.channels
                    .fetch(body.channelId, { force: true })
                    .catch(() => null)
                const rights = channel && member && access(channel, member)
                if (!member || !channel || !publishable(channel) || !rights) {
                    return res.code(403).send({ message: '請確認你和 Paper 在目標頻道的權限。' })
                }
                const payload = announcement(body, member.user)
                if (!payload) {
                    return res.code(400).send({ message: '請檢查標題、內容、色碼、網址及字數。' })
                }
                if (payload.content && !rights.canPing) {
                    return res.code(403).send({ message: '缺少群體標註權限。' })
                }
                try {
                    const sent = await channel.send({
                        ...payload,
                        nonce: body.requestId,
                        enforceNonce: true
                    })
                    void sendModeratorLog(
                        { guild, user: member.user, channel, source: 'Dashboard' },
                        {
                            action: '發布公告',
                            details: [
                                `標題：${payload.embeds[0]!.data.title}`,
                                `公告頻道：<#${channel.id}>`,
                                `標註：${payload.content ?? '無'}`
                            ]
                        }
                    )
                    return { messageId: sent.id }
                } catch (error) {
                    server.log.error(error, '公告發送失敗')
                    return res
                        .code(502)
                        .send({ message: '無法確認發送結果，請先檢查 Discord 頻道。' })
                }
            }
        })
    }
}

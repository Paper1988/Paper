import { paperMessage } from '@/Systems/UI/PaperMessage.js'
import { createHash } from 'node:crypto'
import type { GuildMember } from 'discord.js'
import type { IGiveaway } from '../../../types/giveaway.js'
import { canView, eligibility } from '@/Systems/GiveawayPermissions.js'

export type Kind = 'start' | 'reminder' | 'win' | 'end'
type Preferences = {
    startOptIn?: boolean
    notifyReminder?: boolean
    notifyWin?: boolean
    notifyEnd?: boolean
}
export function notificationText(
    member: GuildMember,
    g: IGiveaway,
    kind: Kind,
    event: string,
    settings?: Preferences,
    now = Date.now()
) {
    if (member.user.bot || member.guild.id !== g.guildId || !canView(member, g.channelId)) return
    const link =
        'https://discord.com/channels/' +
        g.guildId +
        '/' +
        g.channelId +
        '/' +
        (g.replacementId || g.messageId)
    const prize = '**' + g.prize + '**'
    const deadline = '<t:' + Math.floor(g.endAt.getTime() / 1000) + ':R>'
    if (kind === 'start' || kind === 'reminder') {
        if (
            g.ended ||
            g.hasError ||
            (g.state && g.state !== 'ACTIVE') ||
            g.endAt.getTime() <= now ||
            eligibility(member, g, now).length
        ) {
            return
        }
        if (kind === 'start') {
            if (!settings?.startOptIn || g.participants.includes(member.id)) return
            return '🎉 新抽獎 · ' + prize + '\n截止 ' + deadline + ' · [前往活動](' + link + ')'
        }
        if (
            settings?.notifyReminder === false ||
            !g.participants.includes(member.id) ||
            event !== String(g.endAt.getTime())
        ) {
            return
        }
        return '⏰ 抽獎即將結束 · ' + prize + '\n截止 ' + deadline + ' · [查看活動](' + link + ')'
    }
    if (g.state !== 'ENDED' || g.drawId !== event || !g.participants.includes(member.id)) return
    const won = g.winners.includes(member.id)
    if (kind === 'win' && won && settings?.notifyWin !== false) {
        return '🎯 恭喜中獎 · ' + prize + '\n[查看結果](' + link + ')'
    }
    if (kind === 'end' && !won && settings?.notifyEnd !== false) {
        return '🏁 抽獎已結束 · ' + prize + '\n本輪未中獎。[查看完整得獎名單](' + link + ')'
    }
}

export async function sendGiveawayNotification(
    member: GuildMember,
    g: IGiveaway,
    kind: Kind,
    event: string,
    settings?: Preferences
) {
    const content = notificationText(member, g, kind, event, settings)
    if (content) {
        const nonce = createHash('sha256')
            .update([g.messageId, kind, event, member.id].join(':'))
            .digest('hex')
            .slice(0, 24)
        await member.send(
            paperMessage(
                { content, nonce, enforceNonce: true, allowedMentions: { parse: [] } },
                'info'
            )
        )
    }
}

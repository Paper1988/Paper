import { paperCard } from '@/Systems/UI/PaperMessage.js'
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    SeparatorBuilder,
    TextDisplayBuilder
} from 'discord.js'
import type { IGiveaway } from '../../types/giveaway.js'

type Rules = Partial<
    Pick<IGiveaway, 'requiredRoles' | 'blacklistedRoles' | 'minAccountAge' | 'minServerTime'>
>
const text = (value: string) => new TextDisplayBuilder().setContent(value)
const button = (id: string, label: string, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style)
const timestamp = (date: Date) => Math.floor(date.getTime() / 1000)

export function dashboardLink(guildId: string) {
    const base = process.env.PAPER_DASHBOARD_URL
    if (!base || !URL.canParse(base)) return
    const url = new URL(base)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return
    const page = new URL('/dashboard/giveaway', url.origin)
    page.searchParams.set('guildId', guildId)
    return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Dashboard').setURL(page.href)
}

export function giveawayPanel(
    host: { id: string },
    prize: string,
    description: string,
    winners: number,
    endAt: Date,
    rules: Rules
) {
    return render({
        hostedBy: host.id,
        prize,
        description,
        winnerCount: winners,
        endAt,
        participants: [],
        winners: [],
        state: 'ACTIVE',
        requiredRoles: rules.requiredRoles,
        blacklistedRoles: rules.blacklistedRoles,
        minAccountAge: rules.minAccountAge,
        minServerTime: rules.minServerTime
    })
}
type Panel = Rules &
    Pick<
        IGiveaway,
        | 'hostedBy'
        | 'prize'
        | 'description'
        | 'winnerCount'
        | 'endAt'
        | 'participants'
        | 'winners'
        | 'state'
        | 'remainingMs'
        | 'endedAt'
        | 'rounds'
    >
export function render(g: Panel, state = g.state ?? 'ACTIVE') {
    const ended = state === 'ENDED'
    const active = state === 'ACTIVE'
    const paused = state === 'PAUSED'
    const title = ended
        ? '🏆 開獎結果'
        : paused
          ? '⏸ 抽獎已暫停'
          : active
            ? '🎁 抽獎活動'
            : '抽獎已取消'
    const info = [
        '**參加人數** · `' + g.participants.length + '`　**得獎名額** · `' + g.winnerCount + '`'
    ]
    if (active) {
        info.push('截止 · <t:' + timestamp(g.endAt) + ':F>（<t:' + timestamp(g.endAt) + ':R>）')
    }
    if (paused) info.push('恢復後剩餘 ' + Math.ceil((g.remainingMs ?? 0) / 60000) + ' 分鐘')
    if (ended && g.endedAt) {
        info.push(
            '結束 · <t:' + timestamp(g.endedAt) + ':F>　開獎輪次 · ' + (g.rounds?.length || 1)
        )
    }
    const panel = new ContainerBuilder()
        .setAccentColor(ended ? 0x22c55e : paused ? 0xf59e0b : active ? 0x818cf8 : 0xa3a3a3)
        .addTextDisplayComponents(
            text('-# ' + title + '　·　主持人 <@' + g.hostedBy + '>\n## ' + g.prize)
        )
    if (!ended && g.description) panel.addTextDisplayComponents(text(g.description.slice(0, 1500)))
    panel
        .addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(text(info.join('\n')))
    const row = new ActionRowBuilder<ButtonBuilder>()
    if (active || paused) {
        const conditions: string[] = []
        for (const [label, ids] of [
            ['需具備其中一個身分組', g.requiredRoles],
            ['排除身分組', g.blacklistedRoles]
        ] as const) {
            if (ids?.length) {
                conditions.push(label + ' · ' + ids.map((id) => '<@&' + id + '>').join(' '))
            }
        }
        if (g.minAccountAge) conditions.push('帳號建立滿 ' + g.minAccountAge + ' 天')
        if (g.minServerTime) conditions.push('加入伺服器滿 ' + g.minServerTime + ' 天')
        if (conditions.length) {
            panel.addTextDisplayComponents(text('### 參加條件\n' + conditions.join('\n')))
        }
        row.addComponents(
            button('giveaway-join', '參加 / 退出', ButtonStyle.Primary)
                .setEmoji('🎟️')
                .setDisabled(paused)
        )
    }
    if (ended) {
        panel.addTextDisplayComponents(
            text('### 得獎者\n' + (g.winners.map((id) => '<@' + id + '>').join(' ') || '無人參加'))
        )
    }
    if (active || paused || ended) row.addComponents(button('giveaway-status', '我的狀態'))
    if (ended && g.participants.length) {
        row.addComponents(button('giveaway-reroll/' + g.hostedBy, '重新抽選').setEmoji('🎲'))
    }
    if (row.components.length) panel.addActionRowComponents(row)
    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [panel],
        allowedMentions: { parse: [] }
    }
}

// Clear legacy message fields in the same request that enables Components V2.
export function updatePanel(g: IGiveaway, state = g.state) {
    return { ...render(g, state), content: null, embeds: [] }
}
export function feedback(title: string, body: string, row?: ActionRowBuilder<ButtonBuilder>) {
    const tone = row
        ? 'confirmation'
        : /^(已完成|已發布|已參加|已退出)/.test(title)
          ? 'success'
          : /^(無法|不符合|查無|暫時)/.test(title)
            ? 'warning'
            : 'info'
    const payload = paperCard('### ' + title + '\n' + body, tone)
    if (row) payload.components[0]!.addActionRowComponents(row)
    return payload
}

export function winnerPages(winners: string[]) {
    const pages: { content: string; users: string[] }[] = []
    for (let i = 0; i < winners.length; i += 75) {
        const users = winners.slice(i, i + 75)
        pages.push({
            users,
            content:
                '🎲 重新抽獎結果 · ' +
                (i + 1) +
                '–' +
                (i + users.length) +
                ' / ' +
                winners.length +
                '\n' +
                users.map((id) => '<@' + id + '>').join(', ')
        })
    }
    return pages
}

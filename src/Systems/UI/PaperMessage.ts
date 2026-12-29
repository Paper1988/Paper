import {
    ContainerBuilder,
    MessageFlags,
    type APIEmbed,
    type JSONEncodable,
    type InteractionReplyOptions
} from 'discord.js'
import { icons, paperColors, type Tone } from './PaperTheme.js'

export function paperCard(
    text: string,
    tone: Tone = 'info',
    icon = icons[tone],
    accent: number | null = paperColors[tone]
) {
    const card = new ContainerBuilder()
    if (accent !== null) card.setAccentColor(accent)
    const prefix =
        icon && !/^\s*(?:<a?:|#|[\p{Extended_Pictographic}])/u.test(text) ? icon + ' | ' : ''
    const full =
        icon && /^#{1,3} (?!<a?:)/.test(text) && tone !== 'info'
            ? text.trim().replace(/^(#{1,3} )/, '$1' + icon + ' ')
            : prefix + text.trim()
    // Leave room for other text components. Keep surrogate pairs intact.
    const display =
        full.length > 3950 ? full.slice(0, 3940).replace(/[\uD800-\uDBFF]$/, '') + '…' : full
    card.addTextDisplayComponents((t) => t.setContent(display || '\u200b'))
    return {
        flags: MessageFlags.IsComponentsV2 as const,
        allowedMentions: { parse: [] },
        components: [card]
    }
}

type Source = Pick<
    InteractionReplyOptions,
    'components' | 'files' | 'allowedMentions' | 'fetchReply' | 'withResponse'
> & {
    content?: string | null
    embeds?: readonly (APIEmbed | JSONEncodable<APIEmbed>)[]
    flags?: number
}
function describe(e: APIEmbed) {
    const title = e.title && (e.url ? '[' + e.title + '](' + e.url + ')' : e.title)
    return [
        e.author?.name,
        title && '### ' + title,
        e.description,
        ...(e.fields ?? []).map((f) => '**' + f.name + '**\n' + f.value),
        e.footer?.text && '-# ' + e.footer.text,
        e.timestamp && '-# <t:' + Math.floor(Date.parse(e.timestamp) / 1000) + ':f>'
    ]
        .filter(Boolean)
        .join('\n')
}

// Convert older renderers at the boundary. Do not forward legacy payload fields to V2.
export function paperMessage<T extends Source>(source: T, tone: Tone) {
    const { content, embeds, components, flags, allowedMentions, ...rest } = source
    const data = (embeds ?? []).map((e) => ('toJSON' in e ? e.toJSON() : e))
    const text =
        [content, ...data.map(describe)].filter(Boolean).join('\n') ||
        (source.files?.length ? '附件已準備完成。' : '')
    const result = paperCard(text, tone)
    const media = data
        .flatMap((e) => [e.image?.url, e.thumbnail?.url])
        .filter((u): u is string => !!u && /^(https?:\/\/|attachment:\/\/)/.test(u))
        .slice(0, 10)
    if (media.length) {
        result.components[0]!.addMediaGalleryComponents((g) =>
            g.addItems(...media.map((url) => ({ media: { url } })))
        )
    }
    return {
        ...rest,
        flags: ((flags ?? 0) | MessageFlags.IsComponentsV2) as T extends { flags: number }
            ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
            : MessageFlags.IsComponentsV2,
        allowedMentions: allowedMentions ?? result.allowedMentions,
        components: [...result.components, ...(components ?? [])]
    }
}
export function paperEdit<T extends Source>(source: T, tone: Tone) {
    return {
        ...paperMessage(source, tone),
        flags: MessageFlags.IsComponentsV2 as const,
        content: null,
        embeds: []
    }
}

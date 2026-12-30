import {
    ChannelType,
    EmbedBuilder,
    PermissionFlagsBits as P,
    type GuildMember,
    type GuildBasedChannel,
    type User
} from 'discord.js'

export function access(channel: GuildBasedChannel, member: GuildMember) {
    const me = member.guild.members.me
    if (!me || channel.guildId !== member.guild.id) return
    const user = channel.permissionsFor(member),
        bot = channel.permissionsFor(me)
    const send = channel.isThread() ? P.SendMessagesInThreads : P.SendMessages
    if (
        !user?.has([P.ViewChannel, send, P.ManageMessages]) ||
        !bot?.has([P.ViewChannel, send, P.EmbedLinks])
    ) {
        return
    }
    return { canPing: user.has(P.MentionEveryone) && bot.has(P.MentionEveryone) }
}
export function publishable(channel: GuildBasedChannel) {
    return channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement
}
function validUrl(value: string) {
    try {
        const u = new URL(value)
        return value.length <= 2048 && /^https?:$/.test(u.protocol) && !u.username && !u.password
    } catch {
        return false
    }
}
export function announcement(data: unknown, user: User) {
    if (!data || typeof data !== 'object') return
    const d = data as Record<string, unknown>
    const strings = ['title', 'description', 'footer', 'color', 'ping', 'image', 'thumbnail', 'url']
    if (
        strings.some((k) => d[k] != null && typeof d[k] !== 'string') ||
        (d.timestamp != null && typeof d.timestamp !== 'boolean')
    ) {
        return
    }
    const read = (key: string) => String(d[key] ?? '').trim()
    const title = read('title'),
        description = read('description'),
        footer = read('footer'),
        color = read('color') || '#a3a3a3',
        ping = read('ping')
    if (
        !title ||
        !description ||
        title.length > 256 ||
        description.length > 4000 ||
        footer.length > 2048 ||
        title.length + description.length + footer.length + user.tag.length > 6000 ||
        !/^#[a-f0-9]{6}$/i.test(color) ||
        !['', '@here', '@everyone'].includes(ping)
    ) {
        return
    }
    const image = read('image'),
        thumbnail = read('thumbnail'),
        url = read('url')
    if ([image, thumbnail, url].some((v) => v && !validUrl(v))) return
    const embed = new EmbedBuilder()
        .setAuthor({ name: user.tag, iconURL: user.displayAvatarURL() })
        .setTitle(title)
        .setDescription(description)
        .setColor(parseInt(color.slice(1), 16))
    if (footer) embed.setFooter({ text: footer })
    if (image) embed.setImage(image)
    if (thumbnail) embed.setThumbnail(thumbnail)
    if (url) embed.setURL(url)
    if (d.timestamp) embed.setTimestamp()
    return {
        content: ping || undefined,
        embeds: [embed],
        allowedMentions: { parse: ping ? ['everyone' as const] : [] }
    }
}

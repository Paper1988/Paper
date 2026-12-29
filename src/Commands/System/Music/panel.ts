import {
    deferMusic,
    issue,
    problems,
    feedback,
    sendMusicError
} from '@/Systems/Music/MusicFeedback.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { SubCommandType } from '@/typings/command.js'
import { MusicController } from '@/Systems/Music/MusicController.js'
import { MusicRenderer } from '@/Systems/Music/MusicRenderer.js'
import { panel, row } from '@/Systems/Music/interactions/Views.js'
import {
    ButtonBuilder,
    ButtonStyle,
    type ChatInputCommandInteraction,
    PermissionFlagsBits
} from 'discord.js'

async function locate(client: PaperClient, guildId: string, userId: string) {
    const music = client.musicManager
    if (!music) return { problem: problems.unavailable }
    return client.musicSessions.runExclusive(guildId, async () => {
        const player = await music.getPlayer(guildId)
        if (!player?.currentTrack) {
            return { problem: problems.idle }
        }
        const session = client.musicSessions.peek(guildId)
        const channel = client.channels.cache.get(player.textChannelId ?? '')
        if (
            !session ||
            session.ended ||
            !channel ||
            !('guildId' in channel) ||
            channel.guildId !== guildId ||
            !channel.isTextBased()
        ) {
            return { problem: issue('目前找不到播放面板。', 'warning') }
        }
        if (
            !channel
                .permissionsFor(userId)
                ?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])
        ) {
            return { problem: issue('你沒有權限查看播放面板所在的頻道。', 'permission') }
        }
        await MusicController.ensureController(player, client)
        const id = session.controllerMessageId
        if (
            !id ||
            client.musicSessions.peek(guildId) !== session ||
            session.ended ||
            !music.isCurrent(player)
        ) {
            return { problem: issue('播放狀態已變更，請重新開啟面板。', 'warning') }
        }
        return {
            content: `播放面板位於 <#${channel.id}>。`,
            link: new ButtonBuilder()
                .setStyle(ButtonStyle.Link)
                .setLabel('前往控制面板')
                .setURL(`https://discord.com/channels/${guildId}/${channel.id}/${id}`)
        }
    })
}

export default {
    subCommand: 'music.panel',
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        const guildId = interaction.guildId
        if (!guildId) {
            return sendMusicError(interaction, problems.guild)
        }
        await deferMusic(interaction)
        const result = await locate(client, guildId, interaction.user.id)
        const links: ButtonBuilder[] = []
        if ('link' in result && result.link) links.push(result.link)
        const dashboard = MusicRenderer.dashboard(guildId)
        if (dashboard) links.push(dashboard)
        if ('problem' in result && result.problem) {
            const payload = feedback(result.problem)
            if (dashboard) payload.components[0]!.addActionRowComponents(row(dashboard).toJSON())
            return interaction.editReply(payload)
        }
        await interaction.editReply(
            panel({
                heading: '音樂控制面板',
                content: result.content,
                components: links.length ? [row(...links)] : []
            })
        )
    }
} as SubCommandType

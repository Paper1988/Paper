import { paperEdit } from '@/Systems/UI/PaperMessage.js'
import { musicMetrics } from '../../Systems/Music/MusicMetrics.js'
import { PaperClient } from '@/Structures/classes/PaperClient.js'
import {
    ChatInputCommandInteraction,
    EmbedBuilder,
    MessageFlags,
    SlashCommandBuilder
} from 'discord.js'

function getMusicNodeInfo(client: PaperClient, guildId?: string | null): string {
    if (!client.musicManager) return '音樂節點: 未啟用'
    const stats = client.musicManager.getDiagnostics(guildId ?? undefined)
    const lines = [
        `音樂節點: ${stats.onlineCount}/${stats.totalNodes} 已連線, ${stats.readyCount} 就緒`,
        `播放器: ${stats.playingCount}/${stats.playerCount} 正在播放`
    ]
    if (guildId) lines.push(`本伺服器節點: ${stats.guildNode ?? '無播放器'}`)
    const nodeLines = stats.nodes.map((node) => {
        const status =
            node.status === 'ready' ? '就緒' : node.status === 'connected' ? '連線中' : '離線'
        const ping = node.latency >= 0 ? `${node.latency}ms` : 'N/A'
        return `  ${node.identifier}: ${status} | Ping ${ping} | 本機 ${node.localPlayers} | 節點 ${node.remotePlayers ?? '-'}`
    })
    lines.push(...nodeLines, ...musicMetrics.report())
    return lines.join('\n')
}

export default {
    developer: true,
    data: new SlashCommandBuilder().setName('debug').setDescription('(僅限開發人員)'),
    async execute(interaction: ChatInputCommandInteraction, client: PaperClient) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral })

        const commandsCount = client.commands.size
        const eventsCount = client.events?.size ?? 0
        const buttonsCount = client.buttons.size
        const subsCount = client.subCommands.size
        const modalsCount = client.modals.size
        const menusCount = client.selectMenus.size
        const contextCount = client.contextMenus.size
        const guildCount = client.guilds.cache.size
        const userCount = client.users.cache.size
        const musicNodeInfo = getMusicNodeInfo(client, interaction.guildId)

        const logStr = `命令數量: ${commandsCount}\n事件數量: ${eventsCount}\n按鈕數量: ${buttonsCount}\n子命令數量: ${subsCount}\n模態對話框: ${modalsCount}\n選單數量: ${menusCount}\n右鍵菜單: ${contextCount}\n伺服器數: ${guildCount}\n用戶數: ${userCount}\n互動 ID: ${interaction.id}\n用戶 ID: ${interaction.user.id}\nNode.js 版本: ${process.version}\n機器人延遲: ${client.ws.ping}ms\n記憶體用量: ${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)} MB\n${musicNodeInfo}`

        const embed = new EmbedBuilder()
            .setColor('Blue')
            .setTitle('🔍 Debug Information')
            .setDescription('```' + logStr + '```')
            .setFooter({ text: 'Interaction Test Success!' })
            .setTimestamp()

        await interaction.editReply(paperEdit({ embeds: [embed] }, 'info'))
    }
}

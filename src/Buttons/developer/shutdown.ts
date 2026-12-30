import { paperMessage, paperEdit } from '@/Systems/UI/PaperMessage.js'
import { ButtonInteraction, EmbedBuilder, MessageFlags } from 'discord.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { interactionUtils } from '@/libs/utils/index.js'
import { Logger } from '@/libs/utils/logger.js'
import * as Sentry from '@sentry/node'
import { getTasks } from 'node-cron'
import mongoose from 'mongoose'

async function gracefulShutdown(client: PaperClient): Promise<void> {
    Logger.warn('收到開發者指令，開始安全關閉 Paper...')

    const cleanupTasks: Array<[string, () => Promise<unknown>]> = [
        ['音樂播放器', async () => client.musicManager?.destroy()],
        ['API Server', () => client.stopApiServer()],
        ['MongoDB', () => mongoose.disconnect()],
        ['Sentry', () => Sentry.close(2_000)]
    ]

    client.emit('shutdown')
    for (const task of getTasks().values()) {
        try {
            await task.stop()
        } catch (error) {
            Logger.error('停止排程失敗', error)
        }
    }

    for (const [name, cleanup] of cleanupTasks) {
        try {
            await cleanup()
            Logger.info(`安全關閉完成：${name}`)
        } catch (error) {
            Logger.error(`安全關閉時無法完成 ${name} 清理：`, error as Error)
        }
    }

    try {
        await client.destroy()
        Logger.info('Discord Gateway 已關閉，Paper 即將退出。')
    } catch (error) {
        Logger.error('關閉 Discord Gateway 時發生錯誤：', error as Error)
    }

    process.exit(0)
}

export default {
    id: 'shutdown',
    async execute(interaction: ButtonInteraction, client: PaperClient, args: string[] = []) {
        const [action, ownerId, expiresAtRaw] = args
        const expiresAt = Number(expiresAtRaw)

        if (!interactionUtils.isDeveloper(interaction.user.id)) {
            await interactionUtils.sendDeveloperError(interaction)
            return
        }

        if (!ownerId || interaction.user.id !== ownerId) {
            await interaction.reply(
                paperMessage(
                    {
                        content: '這組關機確認按鈕不屬於你。',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
            return
        }

        if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
            await interaction.update(
                paperEdit(
                    {
                        embeds: [
                            new EmbedBuilder()
                                .setColor(0xa3a3a3)
                                .setTitle('確認已逾時')
                                .setDescription('沒有執行關機，Paper 會繼續運作。')
                        ],
                        components: []
                    },
                    'warning'
                )
            )
            return
        }

        if (action === 'cancel') {
            await interaction.update(
                paperEdit(
                    {
                        embeds: [
                            new EmbedBuilder()
                                .setColor(0xa3a3a3)
                                .setTitle('已取消關機')
                                .setDescription('Paper 會繼續正常運作。')
                        ],
                        components: []
                    },
                    'success'
                )
            )
            return
        }

        if (action !== 'confirm') {
            await interaction.reply(
                paperMessage(
                    {
                        content: '無效的關機操作。',
                        flags: MessageFlags.Ephemeral
                    },
                    'warning'
                )
            )
            return
        }

        await interaction.update(
            paperEdit(
                {
                    embeds: [
                        new EmbedBuilder()
                            .setColor(0xa3a3a3)
                            .setTitle('正在安全關閉 Paper…')
                            .setDescription('正在停止排程並關閉服務與資料庫連線。')
                    ],
                    components: []
                },
                'loading'
            )
        )

        await gracefulShutdown(client)
    }
}

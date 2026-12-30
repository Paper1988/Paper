import { PaperClient } from '@/Structures/classes/PaperClient.js'
import { EmbedBuilder, Events } from 'discord.js'
import dns from 'dns'
import { schedule } from 'node-cron'
import mongoose from 'mongoose'

import { loadButtons } from '@/Structures/Handlers/buttonHandler.js'
import { loadCommands } from '@/Structures/Handlers/commandHandler.js'
import { loadMenus } from '@/Structures/Handlers/menuHandler.js'
import { loadModals } from '@/Structures/Handlers/modalHandler.js'
import { updatePresence } from '@/libs/utils/updatePresence.js'

import { registerMusicEvents } from '@/Systems/MusicEvents.js'
import { checkMongoDBHealth } from '@/libs/utils/dbHealthCheck.js'
import { Logger } from '@/libs/utils/logger.js'
import type { EventType } from '@/typings/event.js'
import * as Sentry from '@sentry/node'

// ─── Constants ────────────────────────────────────────────────────────────────

const RETRY_DELAY_MS = 5000
const PRESENCE_INTERVAL_MS = 10 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

// ─── Event ────────────────────────────────────────────────────────────────────

export default {
    name: Events.ClientReady,
    once: true,
    async execute(client: PaperClient) {
        Sentry.setContext('client', {
            username: client.user?.username,
            id: client.user?.id,
            guilds: client.guilds.cache.size
        })

        await Promise.all([
            loadCommands(client),
            loadButtons(client),
            loadModals(client),
            loadMenus(client)
        ])

        if (client.musicManager && client.user?.id) {
            try {
                registerMusicEvents(client)
                await client.musicManager.initialize()
                Logger.info('音樂系統已成功初始化並註冊事件')
            } catch (error) {
                Logger.error('音樂系統初始化失敗:', error)
            }
        }

        mongoose.set('strictQuery', false)
        await connectToDB()
        client.giveawaysManager.start()

        try {
            await client.startApiServer()
        } catch (error) {
            Logger.error('Failed to start API server:', error)
        }

        if (process.env.PAPER_API_PROBE === 'true') return

        // MongoDB 健康檢查（每 24 小時）
        const dbHealthCheckInterval = setInterval(async () => {
            const healthStatus = await checkMongoDBHealth()
            if (healthStatus.status !== 'healthy') {
                Logger.warn(`MongoDB 健康檢查失敗: ${healthStatus.details.readyStateDesc}`)
                if (healthStatus.details.error) {
                    Logger.error(`錯誤詳情: ${healthStatus.details.error}`)
                }
                if (mongoose.connection.readyState !== 1 && mongoose.connection.readyState !== 2) {
                    Logger.info('🔄 嘗試重新連線至 MongoDB...')
                    connectToDB(0, 3).catch((err) => Logger.error('健康檢查重連失敗:', err.stack))
                }
            } else {
                Logger.info(`MongoDB 健康檢查通過 (延遲: ${healthStatus.details.ping}ms)`)
            }
        }, DAY_MS)

        // 每天 09:00、21:00（台灣時間）排程重新載入音樂節點
        let nodeReloadPending = false
        let reloadInProgress = false

        const attemptNodeReload = async () => {
            if (!nodeReloadPending || reloadInProgress) return

            const music = client.musicManager
            if (!music) {
                Logger.warn('定時重新載入音樂節點：音樂服務尚未啟用，取消本次任務')
                nodeReloadPending = false
                return
            }

            const activePlayers = music.getDiagnostics().activeCount

            if (activePlayers > 0) {
                Logger.info(
                    `定時重新載入音樂節點延後：目前有 ${activePlayers} 個伺服器正在播放或暫停歌曲，將於 5 分鐘後重試`
                )
                return
            }

            try {
                reloadInProgress = true
                const count = await music.reloadNodes()
                nodeReloadPending = false
                Logger.info(`定時重新載入音樂節點完成：已重新初始化 ${count} 個節點`)
            } catch (error) {
                Logger.error('定時重新載入音樂節點失敗:', error)
            } finally {
                reloadInProgress = false
            }
        }

        const nodeReloadTask = schedule(
            '0 9,21 * * *',
            () => {
                nodeReloadPending = true
                return attemptNodeReload()
            },
            { timezone: 'Asia/Taipei' }
        )

        // 有歌曲播放或暫停時，每 5 分鐘重試，直到所有播放器都閒置
        const nodeReloadRetryInterval = setInterval(attemptNodeReload, 5 * 60 * 1000)

        // 關閉時清除所有定時器
        const presenceInterval = setInterval(() => updatePresence(client), PRESENCE_INTERVAL_MS)

        client.once('shutdown', () => {
            clearInterval(dbHealthCheckInterval)
            client.giveawaysManager.stop()
            clearInterval(nodeReloadRetryInterval)
            clearInterval(presenceInterval)
            void nodeReloadTask.stop()
        })

        mongoose.connection.on('error', (error) => {
            Logger.error('MongoDB 連線錯誤:', error)
        })

        mongoose.connection.on('disconnected', async () => {
            Logger.info('MongoDB 連線斷開，嘗試重新連線...')
            await connectToDB().catch((err) => Logger.error('重連 MongoDB 失敗:', err.stack))
        })

        // 只在正式機器人上發送 webhook 上線通知
        if (client.user?.id === process.env.CLIENTID) {
            const embed = new EmbedBuilder()
                .setColor('Green')
                .setDescription(`${client.user} 上線了!`)
                .setTimestamp()

            const webhook = await client.fetchWebhook(
                process.env.STARTUP_WEBHOOK_ID!,
                process.env.STARTUP_WEBHOOK_TOKEN!
            )
            await webhook.send({ embeds: [embed] })
        }
    }
} satisfies EventType

// ─── DB Connection ────────────────────────────────────────────────────────────

/** 使用 for loop 取代遞迴，避免多次重試時的 call stack 增長 */
const connectToDB = async (startRetry = 0, maxRetries = 5): Promise<void> => {
    for (let attempt = startRetry; attempt <= maxRetries; attempt++) {
        try {
            dns.setDefaultResultOrder('ipv4first')

            if (process.env.DATABASE_URI?.startsWith('mongodb+srv://')) {
                dns.setServers(['8.8.8.8', '8.8.4.4']) // Google Public DNS
            }

            await mongoose.connect(process.env.DATABASE_URI!, {
                dbName: 'Js',
                connectTimeoutMS: 30000,
                socketTimeoutMS: 45000,
                serverSelectionTimeoutMS: 30000,
                heartbeatFrequencyMS: 10000,
                maxPoolSize: 10,
                retryWrites: true,
                retryReads: true
            })

            Logger.info(`成功連結到 MongoDB ${mongoose.connection.db!.databaseName}!`)
            return
        } catch (error) {
            Logger.error(`MongoDB 連線失敗 (嘗試 ${attempt + 1}/${maxRetries}):`, error)

            if (error instanceof Error) {
                Logger.error(`錯誤訊息: ${error.message}`)
                Logger.error(`錯誤堆疊: ${error.stack}`)
            }

            if (attempt < maxRetries) {
                Logger.info(`🔄 ${RETRY_DELAY_MS}ms 後重試連線...`)
                await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
            } else {
                Logger.error(`已達最大重試次數 (${maxRetries})，無法連接到 MongoDB`)
            }
        }
    }
}

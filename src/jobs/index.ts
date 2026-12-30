import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import { schedule as registerTask, type ScheduledTask } from 'node-cron'
import { checkMeetingTimers } from './meetingTimers.js'
import { checkExpiringPolls } from './pollClosing.js'
import { recordBotStatus } from './botStatusHistory.js'
import { aggregateWeeklyStats } from './weeklyAggregation.js'

interface JobRun {
    client: PaperClient
    tasks: ScheduledTask[]
    shutdown: () => void
}

export class CronJob {
    private active?: JobRun

    constructor(private readonly register = registerTask) {}

    startJobs(client: PaperClient): void {
        if (this.active) return

        const run: JobRun = {
            client,
            tasks: [],
            shutdown: () => {
                if (this.active === run) this.stopJobs()
            }
        }

        const schedule = (expression: string, failure: string, job: () => Promise<unknown>) => {
            const task = this.register(
                expression,
                async () => {
                    // A tick queued before shutdown may run after a restart.
                    if (this.active !== run) return
                    try {
                        await job()
                    } catch (error) {
                        console.error(failure, error)
                    }
                },
                { timezone: 'Asia/Taipei' }
            )
            run.tasks.push(task)
        }

        this.active = run
        try {
            schedule('0 0 * * 1', '每週統計失敗', async () => {
                console.log('開始每週統計...')
                await aggregateWeeklyStats()
                console.log('每週統計完成')
            })
            schedule('* * * * *', '會議計時器檢查失敗', () => checkMeetingTimers(client))
            schedule('* * * * *', '投票到期檢查失敗', () => checkExpiringPolls(client))
            schedule('*/5 * * * *', '記錄機器人狀態失敗', () => recordBotStatus(client))
            client.once('shutdown', run.shutdown)
        } catch (error) {
            this.stopJobs()
            throw error
        }
    }

    stopJobs(): void {
        const run = this.active
        if (!run) return
        this.active = undefined
        run.client.off('shutdown', run.shutdown)
        for (const task of run.tasks) {
            void this.destroyTask(task)
        }
    }

    private async destroyTask(task: ScheduledTask): Promise<void> {
        try {
            // Destroy also removes the task from node-cron's registry.
            await task.destroy()
        } catch (error) {
            console.error('無法清除排程', error)
        }
    }
}

export const cronJob = new CronJob()

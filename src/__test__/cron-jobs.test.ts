import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock } from 'node:test'
import { getTasks, schedule as registerTask } from 'node-cron'
import type { PaperClient } from '../Structures/classes/PaperClient.js'
import { CronJob } from '../jobs/index.js'

function createClient() {
    return new EventEmitter() as unknown as PaperClient
}

describe('Cron job lifecycle', () => {
    const schedule = mock.fn(registerTask)
    const cronJob = new CronJob(schedule)

    afterEach(() => {
        cronJob.stopJobs()
        schedule.mock.resetCalls()
        mock.restoreAll()
    })

    it('registers each Taipei schedule once and releases the registry on shutdown', () => {
        const client = createClient()
        const before = getTasks().size
        cronJob.startJobs(client)
        cronJob.startJobs(client)
        assert.equal(client.listenerCount('shutdown'), 1)
        assert.equal(getTasks().size, before + 4)
        assert.deepEqual(
            schedule.mock.calls.map(({ arguments: [expression, , options] }) => [
                expression,
                options?.timezone
            ]),
            [
                ['0 0 * * 1', 'Asia/Taipei'],
                ['* * * * *', 'Asia/Taipei'],
                ['* * * * *', 'Asia/Taipei'],
                ['*/5 * * * *', 'Asia/Taipei']
            ]
        )

        client.emit('shutdown')
        cronJob.stopJobs()
        assert.equal(client.listenerCount('shutdown'), 0)
        assert.equal(getTasks().size, before)
        cronJob.startJobs(client)
        assert.equal(getTasks().size, before + 4)
        assert.equal(client.listenerCount('shutdown'), 1)
        cronJob.stopJobs()
        assert.equal(client.listenerCount('shutdown'), 0)
        assert.equal(getTasks().size, before)
    })

    it('rolls back a partial registration and allows another start', () => {
        const client = createClient()
        const before = getTasks().size
        schedule.mock.mockImplementationOnce(() => {
            throw new Error('registration failed')
        }, 2)
        assert.throws(() => cronJob.startJobs(client), /registration failed/)
        assert.equal(getTasks().size, before)
        assert.equal(client.listenerCount('shutdown'), 0)
        cronJob.startJobs(client)
        assert.equal(getTasks().size, before + 4)
    })

    it('rolls back all tasks if shutdown listener setup fails', () => {
        const client = createClient()
        const before = getTasks().size
        mock.method(client, 'once', () => {
            throw new Error('listener failed')
        })
        assert.throws(() => cronJob.startJobs(client), /listener failed/)
        assert.equal(getTasks().size, before)
    })

    it('ignores old ticks after restart and handles rejected jobs on the injected client', async () => {
        const log = mock.method(console, 'error', () => {})
        const failure = new Error('readiness failed')
        const client = Object.assign(createClient(), {
            isReady: () => {
                throw failure
            }
        })
        cronJob.startJobs(client)
        const oldTick = schedule.mock.calls[3]?.arguments[1] as () => Promise<void>
        cronJob.stopJobs()
        cronJob.startJobs(client)
        await oldTick()
        assert.equal(log.mock.callCount(), 0)
        const tick = schedule.mock.calls[7]?.arguments[1] as () => Promise<void>
        await tick()
        assert.deepEqual(log.mock.calls[0]?.arguments, ['記錄機器人狀態失敗', failure])
    })
})

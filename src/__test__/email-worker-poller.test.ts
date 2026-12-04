import { Logger } from '@/libs/utils/logger.js'
import { EmailWorkerPoller } from '@/Systems/EmailWorkerPoller.js'
import type { WorkerResult } from '@/Systems/EmailWorker.js'
import mongoose, { type Connection } from 'mongoose'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mock } from 'node:test'

const POLL_INTERVAL_MS = 5_000

function setup(processNext: () => Promise<WorkerResult>) {
    const command = mock.fn(async () => ({ setName: 'test' }))
    const connection = Object.assign(new EventEmitter(), {
        readyState: mongoose.STATES.disconnected,
        db: { admin: () => ({ command }) }
    })
    const worker = { processNext: mock.fn(processNext) }
    const poller = new EmailWorkerPoller(
        connection as unknown as Connection,
        worker,
        POLL_INTERVAL_MS
    )
    function connect() {
        connection.readyState = mongoose.STATES.connected
        connection.emit('connected')
    }
    return { poller, worker, connection, connect, command }
}

async function tick(ms: number) {
    mock.timers.tick(ms)
    await Promise.resolve()
}

function pendingResult() {
    let resolve!: (result: WorkerResult) => void
    const promise = new Promise<WorkerResult>((finish) => {
        resolve = finish
    })
    return { promise, resolve }
}

describe('EmailWorkerPoller', () => {
    beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
    afterEach(() => {
        mock.timers.reset()
        mock.restoreAll()
    })

    it('waits for MongoDB, drains serially, and pauses across a disconnect', async () => {
        const first = pendingResult()
        let calls = 0
        const { poller, worker, connection, connect } = setup(async () => {
            calls++
            return calls === 1 ? first.promise : 'idle'
        })

        poller.start()
        poller.start()
        await tick(POLL_INTERVAL_MS)
        assert.equal(connection.listenerCount('connected'), 1)
        assert.equal(worker.processNext.mock.callCount(), 0)

        connect()
        connect()
        await tick(0)
        assert.equal(worker.processNext.mock.callCount(), 1)
        await tick(POLL_INTERVAL_MS * 2)
        assert.equal(worker.processNext.mock.callCount(), 1)

        first.resolve('processed')
        await first.promise
        await tick(0)
        await tick(0)
        assert.equal(worker.processNext.mock.callCount(), 2)

        connection.readyState = mongoose.STATES.disconnected
        await tick(POLL_INTERVAL_MS)
        assert.equal(worker.processNext.mock.callCount(), 2)
        connect()
        await tick(POLL_INTERVAL_MS)
        assert.equal(worker.processNext.mock.callCount(), 3)
        await poller.stop()
    })

    it('waits for the active operation and cancels all subsequent polls', async () => {
        const active = pendingResult()
        const { poller, worker, connect } = setup(() => active.promise)
        connect()
        poller.start()
        await tick(0)
        assert.equal(worker.processNext.mock.callCount(), 1)

        const stopped = poller.stop()
        assert.equal(poller.stop(), stopped)
        let drained = false
        void stopped.then(() => (drained = true))
        await tick(POLL_INTERVAL_MS)
        assert.equal(drained, false)

        active.resolve('processed')
        await stopped
        assert.equal(drained, true)
        connect()
        poller.start()
        await tick(POLL_INTERVAL_MS)
        assert.equal(worker.processNext.mock.callCount(), 1)
    })

    it('removes the connection listener if shutdown starts before MongoDB is ready', async () => {
        const { poller, worker, connection, connect } = setup(async () => 'idle')
        poller.start()
        await poller.stop()
        assert.equal(connection.listenerCount('connected'), 0)
        connect()
        await tick(POLL_INTERVAL_MS)
        assert.equal(worker.processNext.mock.callCount(), 0)
    })

    it('checks transaction support before claiming any email', async () => {
        const warn = mock.method(Logger, 'warn', () => {})
        const { poller, worker, command, connect } = setup(async () => 'idle')
        command.mock.mockImplementation(async () => ({ setName: '' }))
        connect()
        poller.start()
        await tick(0)
        assert.equal(worker.processNext.mock.callCount(), 0)
        assert.equal(warn.mock.callCount(), 1)

        command.mock.restore()
        await tick(POLL_INTERVAL_MS)
        assert.equal(worker.processNext.mock.callCount(), 1)
        await poller.stop()
    })

    it('retries failures without logging raw errors or retrying in a tight loop', async () => {
        const warn = mock.method(Logger, 'warn', () => {})
        const { poller, worker, connect } = setup(async () => 'idle')
        worker.processNext.mock.mockImplementationOnce(async () => {
            throw new Error('private email contents')
        })
        connect()
        poller.start()
        await tick(0)
        await tick(POLL_INTERVAL_MS - 1)
        assert.equal(worker.processNext.mock.callCount(), 1)
        assert.deepEqual(
            warn.mock.calls.map((call) => call.arguments),
            [['Email Worker polling failed. Retrying on the next poll.']]
        )
        await tick(1)
        assert.equal(worker.processNext.mock.callCount(), 2)
        await poller.stop()
    })
})

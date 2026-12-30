export class MusicMetrics {
    requests = 0
    failures = 0
    timeouts = 0
    elapsed = 0
    node = 0
    queue = 0
    snapshots = 0
    errors = 0
    resumed = 0
    rebuilt = 0
    skipped = 0
    disconnects = 0

    record(status: number, elapsed: number, node: number, queue: number) {
        this.requests++
        if (status >= 500) this.failures++
        if (status === 504) this.timeouts++
        this.elapsed += elapsed
        this.node += node
        this.queue += queue
    }

    report() {
        const avg = (ms: number) => Math.round(ms / Math.max(this.requests, 1))
        return [
            `音樂 API: ${this.requests} 次, 5xx ${this.failures}, 504 ${this.timeouts}`,
            `平均耗時: API ${avg(this.elapsed)}ms, 節點 ${avg(this.node)}ms, 排隊 ${avg(this.queue)}ms`,
            `節點斷線 ${this.disconnects}, 快照 ${this.snapshots}, 續播 ${this.resumed}, 重建 ${this.rebuilt}, 略過 ${this.skipped}, 快照或恢復錯誤 ${this.errors}`
        ]
    }
}
export const musicMetrics = new MusicMetrics()

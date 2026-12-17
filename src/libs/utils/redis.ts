import IORedis from 'ioredis'
import { Logger } from '@/libs/utils/logger.js'

export interface CacheClient {
    get(key: string): Promise<string | null>
    setex(key: string, ttlSeconds: number, value: string): Promise<unknown>
    del(key: string): Promise<unknown>
}

class InMemoryCache implements CacheClient {
    private store = new Map<string, { value: string; expireAt: number }>()
    private cleanupInterval: NodeJS.Timeout

    constructor() {
        // 定期清理過期項目
        this.cleanupInterval = setInterval(() => {
            this.cleanup()
        }, 60000) // 每分鐘清理一次
    }

    private cleanup(): void {
        const now = Date.now()
        for (const [key, record] of this.store.entries()) {
            if (now > record.expireAt) {
                this.store.delete(key)
            }
        }
    }

    async get(key: string): Promise<string | null> {
        const record = this.store.get(key)
        if (!record) return null

        if (Date.now() > record.expireAt) {
            this.store.delete(key)
            return null
        }

        return record.value
    }

    async setex(key: string, ttlSeconds: number, value: string): Promise<void> {
        this.store.set(key, {
            value,
            expireAt: Date.now() + ttlSeconds * 1000
        })
    }

    async del(key: string): Promise<void> {
        this.store.delete(key)
    }

    // 清理資源
    destroy(): void {
        if (this.cleanupInterval) {
            clearInterval(this.cleanupInterval)
        }
        this.store.clear()
    }
}

// 改用 factory pattern 避免全域狀態
class CacheManager {
    private client: CacheClient | null = null
    private createRedisClient(url: string): IORedis {
        const redis = new IORedis(url, {
            connectTimeout: 2000,
            maxRetriesPerRequest: 0,
            retryStrategy: () => null
        })
        redis.on('error', (error: unknown) => Logger.error('Redis 連線錯誤:', error))
        return redis
    }

    private getClient(): CacheClient {
        if (!this.client) {
            const url = process.env.REDIS_URL
            this.client = url ? this.createRedisClient(url) : new InMemoryCache()
        }
        return this.client
    }

    async execute<T>(operation: (client: CacheClient) => Promise<T>): Promise<T> {
        const client = this.getClient()
        try {
            return await operation(client)
        } catch (error) {
            // Do not hide Redis command errors on a healthy connection.
            if (!(client instanceof IORedis) || client.status === 'ready') throw error
            if (this.client === client) {
                client.disconnect()
                this.client = new InMemoryCache()
                Logger.info('Redis 不可用，切換到記憶體快取')
            }
            return operation(this.getClient())
        }
    }

    async disconnect(): Promise<void> {
        const client = this.client
        this.client = null
        if (client instanceof InMemoryCache) {
            client.destroy()
        } else if (client instanceof IORedis) {
            client.disconnect()
        }
    }
}

// 單例實例
const cacheManager = new CacheManager()

export async function cacheSetJsonWithTTL(
    key: string,
    value: unknown,
    ttlSeconds: number
): Promise<void> {
    try {
        const payload = JSON.stringify(value)
        await cacheManager.execute((client) => client.setex(key, ttlSeconds, payload))
    } catch (error) {
        Logger.error('快取寫入失敗:', error)
        throw error
    }
}

export async function cacheSetRawWithTTL(
    key: string,
    rawValue: string,
    ttlSeconds: number
): Promise<void> {
    try {
        await cacheManager.execute((client) => client.setex(key, ttlSeconds, rawValue))
    } catch (error) {
        Logger.error('快取寫入失敗:', error)
        throw error
    }
}

export async function cacheGetJson<T = unknown>(key: string): Promise<T | null> {
    try {
        const raw = await cacheManager.execute((client) => client.get(key))
        if (!raw) return null

        return JSON.parse(raw) as T
    } catch (error) {
        Logger.error('快取讀取失敗:', error)
        return null
    }
}

export async function cacheDel(key: string): Promise<void> {
    try {
        await cacheManager.execute((client) => client.del(key))
    } catch (error) {
        Logger.error('快取刪除失敗:', error)
        throw error
    }
}

export async function cacheDisconnect(): Promise<void> {
    await cacheManager.disconnect()
}

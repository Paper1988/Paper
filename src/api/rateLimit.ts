import type { FastifyReply, FastifyRequest } from 'fastify'

type RateLimitBucket = { count: number; resetAt: number }
export type RateLimit = (
    max: number,
    windowMs: number
) => (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>

/** Bound per-route request counts for the bot process. */
export function createRateLimiter(): RateLimit {
    const buckets = new Map<string, RateLimitBucket>()
    let checks = 0
    return (max, windowMs) => {
        return async (request: FastifyRequest, reply: FastifyReply) => {
            const now = Date.now()
            const userId = request.headers['x-discord-id']
            const identity =
                typeof userId === 'string' && /^\d{17,20}$/.test(userId) ? userId : request.ip
            const route = request.routeOptions.url ?? request.url.split('?')[0] ?? 'unknown'
            const key = `${route}:${identity}`

            checks += 1
            if (checks % 128 === 0 || buckets.size >= 10_000) {
                for (const [bucketKey, bucket] of buckets) {
                    if (bucket.resetAt <= now) buckets.delete(bucketKey)
                }
            }

            const current = buckets.get(key)
            if (!current || current.resetAt <= now) {
                if (buckets.size >= 10_000) {
                    return reply.code(503).send({ message: 'API 暫時繁忙，請稍後再試' })
                }
                buckets.set(key, { count: 1, resetAt: now + windowMs })
                return
            }

            if (current.count >= max) {
                const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000))
                reply.header('Retry-After', String(retryAfter))
                return reply.code(429).send({ message: '請求過於頻繁，請稍後再試' })
            }

            current.count += 1
        }
    }
}

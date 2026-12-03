import { existsSync } from 'node:fs'
import dotenv from 'dotenv'
import mongoose from 'mongoose'
import { EmailWorker } from '../Systems/EmailWorker.js'

async function main() {
    const limit = Number.parseInt(process.argv[2] ?? '100', 10)
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
        throw new Error('Usage: pnpm email:worker [1-1000]')
    const envPath = existsSync('.env.local') ? '.env.local' : '.env'
    if (existsSync(envPath)) dotenv.config({ path: envPath, quiet: true })
    if (!process.env.DATABASE_URI?.trim()) throw new Error('DATABASE_URI is missing')
    await mongoose.connect(process.env.DATABASE_URI)
    try {
        const results = await new EmailWorker().runUntilIdle(limit)
        // Counts only: never print provider identifiers, addresses, subjects, or bodies.
        console.log(JSON.stringify(results))
    } finally {
        await mongoose.disconnect()
    }
}

main().catch(() => {
    console.error('Email worker failed. No email content or credentials logged.')
    process.exitCode = 1
})

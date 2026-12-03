import { existsSync } from 'node:fs'
import dotenv from 'dotenv'
import mongoose from 'mongoose'
import { EmailWorker } from '../Systems/EmailWorker.js'

async function main() {
    const limit = Number(process.argv[2] ?? '100')
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || process.argv.length > 3) {
        console.error('Usage: pnpm email:worker [1-1000]')
        process.exitCode = 1
        return
    }

    // Require an explicitly selected development database rather than loading the bot's URI.
    const uri = process.env.DATABASE_URI?.trim()
    if (!uri) {
        console.error('Set DATABASE_URI to your development MongoDB replica set.')
        process.exitCode = 1
        return
    }
    const envPath = existsSync('.env.local') ? '.env.local' : '.env'
    if (existsSync(envPath)) dotenv.config({ path: envPath, quiet: true })
    if (!process.env.RESEND_RECEIVING_API_KEY?.trim()) {
        console.error('RESEND_RECEIVING_API_KEY is missing or empty.')
        process.exitCode = 1
        return
    }

    try {
        await mongoose.connect(uri, { autoIndex: false, autoCreate: false })
        const topology = await mongoose.connection.db!.admin().command({ hello: 1 })
        if (!topology.setName && topology.msg !== 'isdbgrid') {
            console.error('Email worker requires a MongoDB replica set or sharded cluster.')
            process.exitCode = 1
            return
        }
        const results = await new EmailWorker().runUntilIdle(limit)
        console.log(JSON.stringify(results))
    } finally {
        await mongoose.disconnect()
    }
}

main().catch(() => {
    console.error('Email worker could not finish.')
    process.exitCode = 1
})

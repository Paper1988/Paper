import { existsSync } from 'node:fs'
import dotenv from 'dotenv'
import mongoose from 'mongoose'
import { EmailWorker } from '../Systems/EmailWorker.js'

type Stage = 'connect' | 'check topology' | 'process events' | 'disconnect'

function reportFailure(stage: Stage, error: unknown) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    const name = error instanceof Error ? error.name : undefined
    let hint = 'Check the development MongoDB connection, database, and database user permissions.'

    if (code === 18 || (code === 8000 && stage === 'connect')) {
        hint =
            'MongoDB rejected the connection. Check the development database credentials and Atlas access settings.'
    } else if (code === 13 || code === 8000) {
        hint =
            'MongoDB denied the operation. Check the database user permissions and Atlas access settings.'
    } else if (code === 85 || code === 86 || code === 11000) {
        hint =
            'MongoDB reported an index conflict or duplicate key. Review indexes in the development database.'
    } else if (name === 'MongoParseError' || name === 'MongoInvalidArgumentError') {
        hint = 'MongoDB could not read the connection string. Copy the development URI from Atlas.'
    } else if (code === 'EBADRESP' || code === 'ENOTFOUND' || code === 'ESERVFAIL') {
        hint =
            'MongoDB DNS lookup failed. Check that the Atlas cluster is active and its hostname is correct.'
    } else if (name === 'MongooseServerSelectionError' || name === 'MongoServerSelectionError') {
        hint =
            'MongoDB could not be reached. Check that the cluster is active and your IP is allowed in Atlas.'
    }

    // The driver's raw error can contain credentials, hostnames, or indexed values.
    console.error('Email worker could not ' + stage + '. ' + hint)
    process.exitCode = 1
}

async function main() {
    const [mode = '100', emailId, ...extraArgs] = process.argv.slice(2)
    const checkOnly = mode === '--check'
    const targeted = mode === '--email-id'
    const limit = targeted ? 1 : Number(mode)
    const invalid = targeted
        ? !emailId || !/^[a-zA-Z0-9_-]{1,128}$/.test(emailId) || extraArgs.length > 0
        : emailId !== undefined ||
          (!checkOnly && (!Number.isInteger(limit) || limit < 1 || limit > 1000))
    if (invalid) {
        console.error('Usage: pnpm email:worker [1-1000 | --check | --email-id <Resend email ID>]')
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
    if (!checkOnly) {
        const envPath = existsSync('.env.local') ? '.env.local' : '.env'
        if (existsSync(envPath)) {
            const result = dotenv.config({ path: envPath, quiet: true })
            if (result.error) {
                console.error('Email worker could not read ' + envPath + '.')
                process.exitCode = 1
                return
            }
        }
        if (!process.env.RESEND_RECEIVING_API_KEY?.trim()) {
            console.error('RESEND_RECEIVING_API_KEY is missing or empty.')
            process.exitCode = 1
            return
        }
    }

    let stage: Stage = 'connect'
    try {
        await mongoose.connect(uri, {
            autoIndex: false,
            autoCreate: false,
            serverSelectionTimeoutMS: 15_000
        })
        stage = 'check topology'
        const topology = await mongoose.connection.db!.admin().command({ hello: 1 })
        if (!topology.setName && topology.msg !== 'isdbgrid') {
            console.error('Email worker requires a MongoDB replica set or sharded cluster.')
            process.exitCode = 1
            return
        }

        if (checkOnly) {
            console.log('MongoDB connection and topology check passed.')
            return
        }

        stage = 'process events'
        const results = await new EmailWorker().runUntilIdle(limit, targeted ? emailId : undefined)
        console.log(JSON.stringify(results))
    } catch (error) {
        reportFailure(stage, error)
    } finally {
        await mongoose.disconnect().catch((error: unknown) => reportFailure('disconnect', error))
    }
}

main().catch(() => {
    console.error('Email worker could not finish.')
    process.exitCode = 1
})

import { existsSync } from 'node:fs'
import dotenv from 'dotenv'
import { EmailService, EmailServiceError } from '../Systems/EmailService.js'

// Run locally with an ID from a synthetic test email in Resend Receiving.
// Never print addresses, subject, body, header values, attachment names or credentials.
async function main() {
    const emailId = process.argv[2]
    if (!emailId) {
        console.error('Usage: pnpm email:check <email-id>')
        process.exitCode = 1
        return
    }
    // Match Paper's startup convention; existing environment variables take precedence.
    const envPath = existsSync('.env.local') ? '.env.local' : '.env'
    if (existsSync(envPath)) {
        const result = dotenv.config({ path: envPath, quiet: true })
        if (result.error) {
            console.error('Unable to read ' + envPath)
            process.exitCode = 1
            return
        }
    }
    if (!process.env.RESEND_RECEIVING_API_KEY?.trim()) {
        console.error('RESEND_RECEIVING_API_KEY is missing or empty (checked ' + envPath + ' and process environment).')
        process.exitCode = 1
        return
    }
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(emailId)) {
        console.error('Invalid email ID format.')
        process.exitCode = 1
        return
    }
    const email = await new EmailService().getReceivedEmail(emailId)
    const headers = email.headers
    const headerNames =
        headers && typeof headers === 'object' && !Array.isArray(headers)
            ? Object.keys(headers).map((name) => name.toLowerCase())
            : []
    console.log(JSON.stringify({
        fetched: true,
        fields: Object.keys(email).sort(),
        senderPresent: typeof email.from === 'string' && email.from.length > 0,
        recipientCount: email.to.length,
        subjectPresent: typeof email.subject === 'string',
        textLength: typeof email.text === 'string' ? email.text.length : null,
        htmlLength: typeof email.html === 'string' ? email.html.length : null,
        messageIdPresent: typeof email.message_id === 'string' && email.message_id.length > 0,
        headersShape: headers === null ? 'null' : Array.isArray(headers) ? 'array' : typeof headers,
        headerCount: headerNames.length,
        threadingHeaders: {
            messageId: headerNames.includes('message-id'),
            inReplyTo: headerNames.includes('in-reply-to'),
            references: headerNames.includes('references')
        },
        replyToShape: Array.isArray(email.reply_to) ? 'array' : typeof email.reply_to,
        attachmentCount: Array.isArray(email.attachments) ? email.attachments.length : null
    }, null, 2))
}

main().catch((error: unknown) => {
    if (error instanceof EmailServiceError) {
        console.error('Email API verification failed:', { status: error.status, retryable: error.retryable })
    } else {
        console.error('Unexpected verification failure. No email content or credentials logged.')
    }
    process.exitCode = 1
})

export interface ReceivedEmail {
    id: string
    from: string
    to: string[]
    subject: string
    created_at: string
    text: string | null
    html: string | null
    headers: Record<string, string> | null
    message_id: string
    reply_to: string[]
    received_for?: string[]
    authentication?: { spf: string; dkim: string; dmarc: string } | null
    attachments: {
        id: string
        filename: string | null
        content_type: string
        size: number
        content_id?: string | null
    }[]
}

export type SendEmailOptions = {
    to: string | string[]
    subject: string
    replyTo?: string
    headers?: Record<string, string>
    idempotencyKey: string
} & ({ text: string; html?: string } | { text?: string; html: string })

export class EmailServiceError extends Error {
    constructor(
        public readonly status: number | null,
        public readonly retryable: boolean
    ) {
        super(status === null ? 'Email provider request failed' : 'Email provider HTTP ' + status)
        this.name = 'EmailServiceError'
    }
}

export class EmailService {
    constructor(private readonly transport: typeof fetch = fetch) {}

    private async request(path: string, key: string | undefined, options: RequestInit = {}) {
        if (!key?.trim()) throw new Error('Email provider API key is not configured')
        let response: Response
        try {
            response = await this.transport('https://api.resend.com' + path, {
                ...options,
                headers: {
                    ...options.headers,
                    Authorization: 'Bearer ' + key,
                    Accept: 'application/json'
                },
                redirect: 'error',
                signal: AbortSignal.timeout(15000)
            })
        } catch {
            throw new EmailServiceError(null, true)
        }
        if (!response.ok) {
            // Do not expose provider response bodies, credentials or email content in errors.
            const status = response.status
            throw new EmailServiceError(status, status === 408 || status === 429 || status >= 500)
        }
        try {
            return await response.json() as unknown
        } catch {
            throw new EmailServiceError(response.status, false)
        }
    }

    async getReceivedEmail(emailId: string): Promise<ReceivedEmail> {
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(emailId)) throw new Error('Invalid email ID')
        const result = await this.request(
            '/emails/receiving/' + encodeURIComponent(emailId) + '?html_format=cid',
            process.env.RESEND_RECEIVING_API_KEY
        ) as Partial<ReceivedEmail> | null
        if (!result || result.id !== emailId || typeof result.from !== 'string' ||
            !Array.isArray(result.to) || !result.to.every((item) => typeof item === 'string') ||
            typeof result.subject !== 'string' || typeof result.created_at !== 'string') {
            throw new EmailServiceError(200, false)
        }
        // HTML, headers and sender metadata remain untrusted input.
        return result as ReceivedEmail
    }

    async sendEmail(options: SendEmailOptions): Promise<{ id: string }> {
        const from = process.env.RESEND_FROM_ADDRESS
        if (!from?.trim()) throw new Error('Email sender is not configured')
        if (!options.idempotencyKey.trim() || options.idempotencyKey.length > 256) {
            throw new Error('Invalid idempotency key')
        }
        if (!options.text && !options.html) throw new Error('Email content is required')
        const result = await this.request('/emails', process.env.RESEND_SENDING_API_KEY, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Idempotency-Key': options.idempotencyKey
            },
            body: JSON.stringify({
                from,
                to: options.to,
                subject: options.subject,
                text: options.text,
                html: options.html,
                reply_to: options.replyTo,
                headers: options.headers
            })
        }) as { id?: unknown } | null
        if (!result || typeof result.id !== 'string' || !result.id) {
            throw new EmailServiceError(200, false)
        }
        return { id: result.id }
    }
}

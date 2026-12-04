import type { ClientSession, Types } from 'mongoose'
import EmailConversation from '../Structures/Schemas/EmailConversation.js'
import EmailMessage from '../Structures/Schemas/EmailMessage.js'
import type { ReceivedEmail } from './EmailService.js'

const EMAIL_ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const MESSAGE_ID = /<[^<>\s@]+@[^<>\s@]+>/g

export type InboundEmailData = {
    mailbox: string
    participantEmail: string
    authenticatedSender: boolean
    from: string
    to: string[]
    cc: string[]
    replyTo: string[]
    subject: string
    messageId?: string
    inReplyTo?: string
    references: string[]
    text: string | null
    html: string | null
    occurredAt: Date
    attachments: ReceivedEmail['attachments']
}

function addressFrom(value: string): string | undefined {
    const bracketed = value.match(/^[^<>\r\n]*<([^<>]+)>\s*$/)
    const address = (bracketed?.[1] ?? value).trim().toLowerCase()
    return EMAIL_ADDRESS.test(address) ? address : undefined
}

function addresses(values: unknown): string[] {
    if (!Array.isArray(values)) return []
    return values.flatMap((value: unknown) => {
        const address = typeof value === 'string' ? addressFrom(value) : undefined
        return address ? [address] : []
    })
}

function header(headers: ReceivedEmail['headers'], name: string): string | undefined {
    if (!headers) return undefined
    const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name)
    return typeof entry?.[1] === 'string' ? entry[1] : undefined
}

function messageIds(value: string | undefined): string[] {
    return (value?.match(MESSAGE_ID) ?? []).filter((id) => id.length <= 998)
}

/** Converts provider data into the small, validated subset the inbox persists. */
export function validateInboundEmail(email: ReceivedEmail, mailbox: string): InboundEmailData {
    const normalizedMailbox = addressFrom(mailbox)
    const participantEmail = addressFrom(email.from)
    const recipients = addresses(email.to)
    const deliveredTo = [...recipients, ...addresses(email.received_for)]
    if (!normalizedMailbox || !participantEmail || !deliveredTo.includes(normalizedMailbox)) {
        throw new Error('Inbound email mailbox or participant validation failed')
    }
    const occurredAt = new Date(email.created_at)
    if (Number.isNaN(occurredAt.getTime())) throw new Error('Inbound email timestamp is invalid')

    const providerMessageId = (
        typeof email.message_id === 'string'
            ? email.message_id
            : header(email.headers, 'message-id')
    )?.trim()
    const messageId =
        providerMessageId && messageIds(providerMessageId)[0] === providerMessageId
            ? providerMessageId
            : undefined
    const inReplyTo = header(email.headers, 'in-reply-to')?.trim()
    const usableReplyHeader = inReplyTo && inReplyTo.length <= 998 ? inReplyTo : undefined
    const references = messageIds(header(email.headers, 'references'))
    return {
        mailbox: normalizedMailbox,
        participantEmail,
        authenticatedSender: email.authentication?.dmarc === 'pass',
        from: email.from.trim(),
        to: recipients,
        cc: addresses((header(email.headers, 'cc') ?? '').split(',')),
        replyTo: addresses(email.reply_to),
        subject: email.subject.slice(0, 998),
        messageId,
        inReplyTo: usableReplyHeader,
        references,
        text: email.text,
        html: email.html,
        occurredAt,
        attachments: email.attachments ?? []
    }
}

export class EmailConversationService {
    /**
     * Only follows explicit RFC message identifiers and then verifies the stored
     * conversation's mailbox and participant before reusing it. Subject alone is
     * intentionally never used for threading.
     */
    async findOrCreate(email: InboundEmailData, session: ClientSession): Promise<Types.ObjectId> {
        const parentIds = email.inReplyTo ? messageIds(email.inReplyTo) : email.references
        if (email.authenticatedSender && parentIds.length) {
            const parents = await EmailMessage.aggregate<{ _id: Types.ObjectId }>([
                {
                    $match: {
                        mailbox: email.mailbox,
                        direction: 'inbound',
                        messageId: { $in: parentIds }
                    }
                },
                { $group: { _id: '$conversationId' } }
            ]).session(session)
            const matches = await EmailConversation.find({
                _id: { $in: parents.map((parent) => parent._id) },
                mailbox: email.mailbox,
                participantEmail: email.participantEmail
            })
                .session(session)
                .select('_id')
                .limit(2)
                .lean()
            if (matches.length === 1 && matches[0]) return matches[0]._id
        }

        const [conversation] = await EmailConversation.create(
            [
                {
                    mailbox: email.mailbox,
                    subject: email.subject,
                    participantEmail: email.participantEmail,
                    status: 'unread',
                    lastMessageAt: email.occurredAt
                }
            ],
            { session }
        )
        return conversation!._id
    }
}

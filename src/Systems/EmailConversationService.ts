import type { ClientSession, Types } from 'mongoose'
import EmailConversation from '../Structures/Schemas/EmailConversation.js'
import EmailMessage from '../Structures/Schemas/EmailMessage.js'
import type { ReceivedEmail } from './EmailService.js'

const EMAIL_ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const MESSAGE_ID = /<[^<>\s]{1,998}>/g

export type InboundEmailData = {
    mailbox: string
    participantEmail: string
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
    const bracketed = value.match(/<([^<>]+)>/)
    const address = (bracketed?.[1] ?? value).trim().toLowerCase()
    return EMAIL_ADDRESS.test(address) ? address : undefined
}

function addresses(values: string[]): string[] {
    return values.map(addressFrom).filter((value): value is string => Boolean(value))
}

function header(headers: ReceivedEmail['headers'], name: string): string | undefined {
    if (!headers) return undefined
    const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name)
    return typeof entry?.[1] === 'string' ? entry[1] : undefined
}

function messageIds(value: string | undefined): string[] {
    return value?.match(MESSAGE_ID) ?? []
}

/** Converts provider data into the small, validated subset the inbox persists. */
export function validateInboundEmail(email: ReceivedEmail, mailbox: string): InboundEmailData {
    const normalizedMailbox = addressFrom(mailbox)
    const participantEmail = addressFrom(email.from)
    const recipients = addresses(email.to)
    const receivedFor = addresses(email.received_for ?? [])
    if (
        !normalizedMailbox ||
        !participantEmail ||
        (!recipients.includes(normalizedMailbox) && !receivedFor.includes(normalizedMailbox))
    ) {
        throw new Error('Inbound email mailbox or participant validation failed')
    }
    const occurredAt = new Date(email.created_at)
    if (Number.isNaN(occurredAt.getTime())) throw new Error('Inbound email timestamp is invalid')

    const messageId =
        typeof email.message_id === 'string' && messageIds(email.message_id).length === 1
            ? email.message_id.trim()
            : undefined
    const inReplyTo = header(email.headers, 'in-reply-to')
    const references = messageIds(header(email.headers, 'references'))
    return {
        mailbox: normalizedMailbox,
        participantEmail,
        from: email.from.trim(),
        to: recipients,
        cc: addresses((header(email.headers, 'cc') ?? '').split(',')),
        replyTo: addresses(email.reply_to),
        subject: email.subject.slice(0, 998),
        messageId,
        inReplyTo: inReplyTo?.slice(0, 998),
        references,
        text: email.text,
        html: email.html,
        occurredAt,
        attachments: email.attachments
    }
}

export class EmailConversationService {
    /**
     * Only follows explicit RFC message identifiers and then verifies the stored
     * conversation's mailbox and participant before reusing it. Subject alone is
     * intentionally never used for threading.
     */
    async findOrCreate(email: InboundEmailData, session: ClientSession): Promise<Types.ObjectId> {
        const parentIds = [...messageIds(email.inReplyTo), ...email.references]
        if (parentIds.length) {
            const parent = await EmailMessage.findOne({
                mailbox: email.mailbox,
                direction: 'inbound',
                messageId: { $in: parentIds }
            })
                .session(session)
                .select('conversationId')
                .lean()
            if (parent) {
                const conversation = await EmailConversation.findOne({
                    _id: parent.conversationId,
                    mailbox: email.mailbox,
                    participantEmail: email.participantEmail
                })
                    .session(session)
                    .select('_id')
                    .lean()
                if (conversation) return conversation._id
            }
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

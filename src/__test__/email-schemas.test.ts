import assert from 'node:assert/strict'
import { Types } from 'mongoose'
import EmailConversation from '../Structures/Schemas/EmailConversation.js'
import EmailMessage from '../Structures/Schemas/EmailMessage.js'
import EmailEvent from '../Structures/Schemas/EmailEvent.js'

describe('Official email schemas', () => {
    const mailbox = 'support@example.test'
    const now = new Date()

    it('defaults conversations to unread and rejects ticket states', () => {
        const conversation = new EmailConversation({
            mailbox, participantEmail: 'sender@example.test', lastMessageAt: now
        })
        assert.equal(conversation.status, 'unread')
        assert.equal(conversation.validateSync(), undefined)
        conversation.set('status', 'claimed')
        assert.ok(conversation.validateSync()?.errors.status)
    })

    it('validates messages and keeps body fields excluded by default', () => {
        const message = new EmailMessage({
            conversationId: new Types.ObjectId(), mailbox, direction: 'inbound',
            from: 'sender@example.test', to: [mailbox], deliveryStatus: 'received',
            providerEmailId: 'email-1', occurredAt: now
        })
        assert.equal(message.validateSync(), undefined)
        assert.equal(EmailMessage.schema.path('text').options.select, false)
        assert.equal(EmailMessage.schema.path('html').options.select, false)
        message.set('direction', 'invalid')
        assert.ok(message.validateSync()?.errors.direction)
    })

    it('defaults events to pending and rejects invalid attempts', () => {
        const event = new EmailEvent({
            eventId: 'event-1', providerEmailId: 'email-1', eventType: 'email.received', mailbox
        })
        assert.equal(event.status, 'pending')
        assert.equal(event.attempts, 0)
        assert.equal(event.validateSync(), undefined)
        event.attempts = -1
        assert.ok(event.validateSync()?.errors.attempts)
    })

    it('declares unique provider and outbound idempotency indexes', () => {
        assert.ok(EmailMessage.schema.indexes().some(([keys, options]) =>
            keys.providerEmailId === 1 && keys.direction === 1 && options.unique))
        assert.ok(EmailMessage.schema.indexes().some(([keys, options]) =>
            keys.idempotencyKey === 1 && options.unique))
        assert.ok(EmailEvent.schema.indexes().some(([keys, options]) =>
            keys.eventType === 1 && keys.providerEmailId === 1 && options.unique))
    })
})

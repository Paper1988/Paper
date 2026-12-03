import assert from 'node:assert/strict'
import { validateInboundEmail } from '../Systems/EmailConversationService.js'
import { retryDelayForAttempt } from '../Systems/EmailWorker.js'
import type { ReceivedEmail } from '../Systems/EmailService.js'

const base: ReceivedEmail = {
    id: 'mail-1',
    from: 'Sender <sender@example.test>',
    to: ['Support <support@example.test>'],
    subject: 'Question',
    created_at: '2026-01-01T00:00:00Z',
    text: 'private',
    html: null,
    headers: {
        'In-Reply-To': '<parent@example.test>',
        References: '<root@example.test> <parent@example.test>'
    },
    message_id: '<child@example.test>',
    reply_to: [],
    attachments: []
}

describe('EmailConversationService input validation', () => {
    it('accepts a mailbox-delivered email and extracts explicit threading identifiers', () => {
        const result = validateInboundEmail(base, 'support@example.test')
        assert.equal(result.mailbox, 'support@example.test')
        assert.equal(result.participantEmail, 'sender@example.test')
        assert.equal(result.inReplyTo, '<parent@example.test>')
        assert.deepEqual(result.references, ['<root@example.test>', '<parent@example.test>'])
    })

    it('rejects a provider result not delivered to the claimed mailbox', () => {
        assert.throws(
            () =>
                validateInboundEmail(
                    { ...base, to: ['other@example.test'] },
                    'support@example.test'
                ),
            /validation failed/
        )
    })

    it('uses provider DMARC metadata for sender authentication', () => {
        assert.equal(validateInboundEmail(base, 'support@example.test').authenticatedSender, false)
        const verified = {
            ...base,
            authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' }
        }
        assert.equal(
            validateInboundEmail(verified, 'support@example.test').authenticatedSender,
            true
        )
    })

    it('ignores malformed message identifiers', () => {
        const result = validateInboundEmail(
            {
                ...base,
                message_id: 'prefix <child@example.test>',
                headers: { References: '<bad-id> <parent@example.test>' }
            },
            'support@example.test'
        )
        assert.equal(result.messageId, undefined)
        assert.deepEqual(result.references, ['<parent@example.test>'])
    })

    it('rejects an invalid sender rather than using a display name as a participant', () => {
        assert.throws(
            () => validateInboundEmail({ ...base, from: 'not an address' }, 'support@example.test'),
            /validation failed/
        )
    })
})

describe('EmailWorker retry policy', () => {
    it('uses bounded exponential retry delays before its fifth attempt', () => {
        assert.deepEqual([1, 2, 3, 4].map(retryDelayForAttempt), [5000, 10000, 20000, 40000])
    })
})

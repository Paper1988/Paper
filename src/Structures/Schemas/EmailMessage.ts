import { Schema, model, type Types } from 'mongoose'

export interface IEmailAttachment {
    providerAttachmentId: string
    filename?: string
    contentType: string
    size: number
    contentId?: string
}

export interface IEmailMessage {
    conversationId: Types.ObjectId
    mailbox: string
    direction: 'inbound' | 'outbound'
    providerEmailId?: string
    idempotencyKey?: string
    messageId?: string
    inReplyTo?: string
    references: string[]
    from: string
    to: string[]
    cc: string[]
    replyTo: string[]
    subject: string
    text?: string | null
    html?: string | null
    attachments: IEmailAttachment[]
    deliveryStatus: 'received' | 'pending' | 'sent' | 'delivered' | 'failed'
    occurredAt: Date
    createdAt: Date
    updatedAt: Date
}

const attachmentSchema = new Schema<IEmailAttachment>({
    providerAttachmentId: { type: String, required: true },
    filename: String,
    contentType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 },
    contentId: String
}, { _id: false })

const schema = new Schema<IEmailMessage>({
    conversationId: { type: Schema.Types.ObjectId, ref: 'EmailConversation', required: true },
    mailbox: { type: String, required: true, lowercase: true, trim: true },
    direction: { type: String, enum: ['inbound', 'outbound'], required: true },
    providerEmailId: { type: String },
    idempotencyKey: { type: String },
    messageId: String,
    inReplyTo: String,
    references: { type: [String], default: [] },
    from: { type: String, required: true },
    to: { type: [String], default: [] },
    cc: { type: [String], default: [] },
    replyTo: { type: [String], default: [] },
    subject: { type: String, default: '', maxlength: 998 },
    text: { type: String, default: null, select: false },
    html: { type: String, default: null, select: false },
    attachments: { type: [attachmentSchema], default: [] },
    deliveryStatus: { type: String, required: true, enum: ['received', 'pending', 'sent', 'delivered', 'failed'] },
    occurredAt: { type: Date, required: true }
}, { timestamps: true, collection: 'emailMessages' })

schema.index({ direction: 1, providerEmailId: 1 }, {
    unique: true, partialFilterExpression: { providerEmailId: { $type: 'string' } }
})
schema.index({ idempotencyKey: 1 }, {
    unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } }
})
schema.index({ conversationId: 1, occurredAt: 1, _id: 1 })
schema.index({ mailbox: 1, messageId: 1 })

export default model<IEmailMessage>('EmailMessage', schema)

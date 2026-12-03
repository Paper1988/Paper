import { Schema, model } from 'mongoose'

export interface IEmailEvent {
    eventId: string
    providerEmailId: string
    eventType: 'email.received'
    mailbox: string
    status: 'pending' | 'processing' | 'processed' | 'failed'
    attempts: number
    nextRetryAt: Date
    leaseUntil?: Date
    leaseToken?: string
    processedAt?: Date
    lastErrorCode?: string
    createdAt: Date
    updatedAt: Date
}

const schema = new Schema<IEmailEvent>({
    eventId: { type: String, required: true, unique: true },
    providerEmailId: { type: String, required: true },
    eventType: { type: String, enum: ['email.received'], required: true },
    mailbox: { type: String, required: true, lowercase: true, trim: true },
    status: { type: String, enum: ['pending', 'processing', 'processed', 'failed'], default: 'pending', required: true },
    attempts: { type: Number, min: 0, default: 0, required: true, validate: Number.isInteger },
    nextRetryAt: { type: Date, default: Date.now, required: true },
    leaseUntil: Date,
    leaseToken: String,
    processedAt: Date,
    lastErrorCode: { type: String, maxlength: 100 }
}, { timestamps: true, collection: 'emailEvents' })

schema.index({ eventType: 1, providerEmailId: 1 }, { unique: true })
schema.index({ status: 1, nextRetryAt: 1 })
schema.index({ status: 1, leaseUntil: 1 })

export default model<IEmailEvent>('EmailEvent', schema)

import { Schema, model, type Types } from 'mongoose'

export interface IEmailConversation {
    _id: Types.ObjectId
    mailbox: string
    subject: string
    participantEmail: string
    status: 'unread' | 'read' | 'archived'
    lastMessageAt: Date
    createdAt: Date
    updatedAt: Date
}

const schema = new Schema<IEmailConversation>({
    mailbox: { type: String, required: true, lowercase: true, trim: true },
    subject: { type: String, default: '', maxlength: 998 },
    participantEmail: { type: String, required: true, trim: true },
    status: { type: String, enum: ['unread', 'read', 'archived'], default: 'unread', required: true },
    lastMessageAt: { type: Date, required: true }
}, { timestamps: true, collection: 'emailConversations' })

schema.index({ mailbox: 1, status: 1, lastMessageAt: -1 })
schema.index({ mailbox: 1, lastMessageAt: -1 })

export default model<IEmailConversation>('EmailConversation', schema)

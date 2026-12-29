import mongoose from 'mongoose'
import type { Input } from '@/Systems/GiveawayPublish.js'

export type PlanState = 'DRAFT' | 'TEMPLATE' | 'SCHEDULED' | 'PUBLISHING' | 'FAILED'
export interface Plan {
    guildId: string
    hostedBy: string
    channelId: string
    input: Input
    state: PlanState
    publishAt: Date | null
    revision: number
    updatedAt: Date
    sentId?: string
    sentAt?: Date
    failure?: string
}
const schema = new mongoose.Schema<Plan>(
    {
        guildId: { type: String, required: true },
        hostedBy: { type: String, required: true },
        channelId: { type: String, default: '' },
        input: { type: mongoose.Schema.Types.Mixed, required: true },
        state: {
            type: String,
            enum: ['DRAFT', 'TEMPLATE', 'SCHEDULED', 'PUBLISHING', 'FAILED'],
            required: true
        },
        publishAt: Date,
        revision: { type: Number, default: 1 },
        sentId: String,
        sentAt: Date,
        failure: String
    },
    { timestamps: true }
)
schema.index({ guildId: 1, hostedBy: 1, updatedAt: -1 })
schema.index({ state: 1, publishAt: 1 })
schema.index({ state: 1, updatedAt: 1 })
export default mongoose.model<Plan>('GiveawayPlan', schema)

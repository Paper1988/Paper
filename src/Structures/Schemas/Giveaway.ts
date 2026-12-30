import mongoose from 'mongoose'
import type { IGiveaway } from '../../../types/giveaway'

const giveawaySchema = new mongoose.Schema<IGiveaway>(
    {
        messageId: { type: String, required: true },
        channelId: { type: String, required: true },
        guildId: { type: String, required: true },
        startAt: { type: Date, required: true },
        endAt: { type: Date, required: true },
        state: {
            type: String,
            enum: [
                'DRAFT',
                'SCHEDULED',
                'ACTIVE',
                'PAUSED',
                'DRAWING',
                'ENDED',
                'CANCELLED',
                'FAILED'
            ]
        },
        remainingMs: Number,
        endedAt: Date,
        drawId: String,
        leaseUntil: Date,
        drawActor: String,
        rerolling: Boolean,
        attempts: Number,
        archived: Boolean,
        archiveEntries: Number,
        archiveWins: Number,
        archiveRerolls: Number,
        timeline: [{ _id: false, kind: String, actor: String, at: Date, detail: String }],
        rounds: [
            {
                _id: false,
                id: String,
                at: Date,
                actor: String,
                previous: [String],
                winners: [String]
            }
        ],
        ended: { type: Boolean, default: false },
        winnerCount: { type: Number, required: true },
        prize: { type: String, required: true },
        hostedBy: { type: String, required: true },
        participants: { type: [String], default: [] },
        winners: { type: [String], default: [] },
        description: String,
        requiredRoles: [String],
        blacklistedRoles: [String],
        minAccountAge: { type: Number, default: 0 },
        minServerTime: { type: Number, default: 0 },
        startPending: Boolean,
        resultPending: Boolean,
        eligibilityVersion: { type: Number, default: 0 },
        failureReason: String,
        failedAt: Date,
        replacementId: String,
        planId: String,
        reminded: { type: Boolean, default: false },
        hasError: { type: Boolean, default: false }
    },
    { timestamps: true }
)

giveawaySchema.index({ guildId: 1, channelId: 1, archived: 1, createdAt: -1 })
giveawaySchema.index({ resultPending: 1 }, { sparse: true })
giveawaySchema.index({ startPending: 1 }, { sparse: true })
giveawaySchema.index({ guildId: 1, endAt: 1 })

giveawaySchema.index({ planId: 1 }, { unique: true, sparse: true })
giveawaySchema.index({ messageId: 1 })
giveawaySchema.index({ ended: 1, state: 1, endAt: 1 })
giveawaySchema.index({ state: 1, leaseUntil: 1 })
export default mongoose.model<IGiveaway>('Giveaway', giveawaySchema)

import { Document } from 'mongoose'

export interface IGiveaway extends Document {
    messageId: string
    channelId: string
    guildId: string
    startAt: Date
    endAt: Date
    state?:
        'DRAFT' | 'SCHEDULED' | 'ACTIVE' | 'PAUSED' | 'DRAWING' | 'ENDED' | 'CANCELLED' | 'FAILED'
    remainingMs?: number
    endedAt?: Date
    drawId?: string
    leaseUntil?: Date
    drawActor?: string
    rerolling?: boolean
    attempts?: number
    archiveEntries?: number
    archiveWins?: number
    archiveRerolls?: number
    archived?: boolean
    timeline?: { kind: string; actor: string; at: Date; detail?: string }[]
    rounds?: { id: string; at: Date; actor: string; previous: string[]; winners: string[] }[]
    ended: boolean
    winnerCount: number
    prize: string
    hostedBy: string
    participants: string[]
    winners: string[]
    description?: string
    requiredRoles?: string[]
    blacklistedRoles?: string[]
    minAccountAge: number
    minServerTime: number
    startPending?: boolean
    resultPending?: boolean
    eligibilityVersion?: number
    failureReason?: string
    failedAt?: Date
    replacementId?: string
    planId?: string
    reminded: boolean
    hasError?: boolean
    createdAt: Date
    updatedAt: Date
}

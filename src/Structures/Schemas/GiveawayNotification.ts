import mongoose from 'mongoose'

const giveawayNotificationSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    notifyStart: { type: Boolean, default: false },
    startOptIn: { type: Boolean, default: false },
    notifyEnd: { type: Boolean, default: true },
    notifyWin: { type: Boolean, default: true },
    notifyReminder: { type: Boolean, default: true }
})

giveawayNotificationSchema.index({ guildId: 1, startOptIn: 1, userId: 1 })
giveawayNotificationSchema.index({ guildId: 1, userId: 1 })
export default mongoose.model('GiveawayNotification', giveawayNotificationSchema)

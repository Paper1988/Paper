import mongoose from 'mongoose'
const schema = new mongoose.Schema({
    _id: { type: String, required: true },
    guildId: { type: String, required: true },
    messageId: { type: String, required: true },
    userId: { type: String, required: true },
    kind: { type: String, enum: ['start', 'reminder', 'win', 'end'], required: true },
    event: { type: String, required: true },
    due: Date,
    lease: String,
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true }
})
schema.index({ due: 1, guildId: 1 })
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
export default mongoose.model('GiveawayDelivery', schema)

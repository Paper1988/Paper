import { model, Schema } from 'mongoose'

const musicSchema = new Schema({
    GuildID: String,
    DJRoleID: { type: String, default: null },
    DJModeEnabled: { type: Boolean, default: true },
    DJPermissionMode: {
        type: String,
        enum: ['strict', 'requester', 'everyone'],
        default: 'requester'
    },
    volume: { type: Number, default: 50 },
    stayConnected: { type: Boolean, default: false },
    autoplay: { type: Boolean, default: false },
    repeatMode: { type: Number, default: 0 }
})

musicSchema.index({ GuildID: 1 })

export default model('Music', musicSchema)

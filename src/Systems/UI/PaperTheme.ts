import emojis from '@/libs/emoji/emoji.js'
export const paperColors = {
    success: 0x57f287,
    error: 0xed4245,
    warning: 0xfee75c,
    info: 0x5865f2,
    loading: 0xa3a3a3,
    confirmation: 0xfaa61a,
    neutral: null
} as const
export type Tone = keyof typeof paperColors
export const icons: Record<Tone, string> = {
    success: emojis.correct,
    error: emojis.xmark,
    warning: emojis.warning,
    info: emojis.spark,
    loading: emojis.discord_loading,
    confirmation: emojis.clock,
    neutral: ''
}

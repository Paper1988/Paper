import type { Action } from './MusicActions.js'
import emojis from '@/libs/emoji/emoji.js'

export const musicColors = {
    success: 0x36af78,
    info: 0x4389df,
    loading: 0x80848e,
    warning: 0xfaa61a,
    error: 0xe05c60,
    panel: 0x6865d8,
    playing: 0x57f287,
    completed: 0xa3a3a3
} as const

export function volumeIcon(volume: number) {
    return volume === 0 ? emojis.speaker_mute : volume < 50 ? emojis.speaker_low : emojis.speaker
}

export function actionNotice(action: Action, enabled: boolean) {
    return {
        pause: '已暫停播放。',
        resume: '已繼續播放。',
        skip: '已跳至下一首。',
        shuffle: '已隨機排序。',
        stop: '已停止播放。',
        disconnect: '已中斷連線。',
        clear: '已清空佇列。',
        loop: '已套用循環模式。',
        stayConnected: enabled
            ? '已開啟 24/7，播完後會留在語音頻道。'
            : '已關閉 24/7，播完後會在 30 秒後離開。',
        autoplay: '已更新自動播放。',
        previous: '已返回上一首。'
    }[action]
}

/** @deprecated Use the individual music modules or MusicManager instead. */
import { MusicController } from './MusicController.js'
import { MusicRenderer } from './MusicRenderer.js'
import { MusicRepository } from './MusicRepository.js'
import { MusicUtils } from './MusicUtils.js'

export class MusicService {
    static millisToDuration = MusicUtils.millisToDuration
    static secondsToDuration = MusicUtils.secondsToDuration
    static generateMusicStatusButtons = MusicRenderer.buildButtons
    static generateProgressBar = MusicUtils.generateProgressBar
    static generateMusicPlayerStatus = MusicRenderer.buildPlayerStatus
    static clearPlayer = MusicController.clearPlayer
    static resetPlayer = MusicController.resetPlayer
    static startProgressUpdater = MusicController.startProgressUpdater
    static stopProgressUpdater = MusicController.stopProgressUpdater
    static updateMusicPlayerStatus = MusicController.updatePlayerStatus
    static fetchGuildSettings = MusicRepository.fetchGuildSettings
    static validateVoiceChannel = MusicController.validateVoiceChannel
}

export default MusicService

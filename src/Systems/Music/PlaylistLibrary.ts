import Playlist from '@/Structures/Schemas/Playlist.js'
import { MusicFailure } from './MusicOperation.js'

export type LibraryChange = {
    action: 'create' | 'update' | 'delete'
    id?: string
    revision?: number
    name?: string
    isPrivate?: boolean
    description?: string
}
export const revisionOf = (list: { updatedAt?: Date }) => list.updatedAt?.getTime() ?? 0
export const isListId = (id: unknown): id is string =>
    typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)
export function listName(value: unknown) {
    const name = typeof value === 'string' ? value.trim() : ''
    if (!name || name.length > 32 || /[\r\n]/.test(name)) {
        throw new MusicFailure('INVALID_NAME', 400, '名稱必須為 1 至 32 個字元。')
    }
    return name
}
export async function changeLibrary(userId: string, change: LibraryChange) {
    const { action, id, revision, name, isPrivate, description } = change ?? {}
    if (
        !['create', 'update', 'delete'].includes(action) ||
        (action !== 'create' && (!isListId(id) || !Number.isSafeInteger(revision))) ||
        (isPrivate !== undefined && typeof isPrivate !== 'boolean') ||
        (description !== undefined && (typeof description !== 'string' || description.length > 100))
    ) {
        throw new MusicFailure('INVALID_PLAYLIST', 400, '播放清單參數無效。')
    }
    const conflict = () =>
        new MusicFailure('PLAYLIST_CHANGED', 409, '清單已變更或不存在，請重新載入。')
    const filter = {
        _id: id,
        userId,
        updatedAt: revision ? new Date(revision) : { $exists: false }
    }
    try {
        if (action === 'delete') {
            const removed = await Playlist.findOneAndDelete(filter)
            if (!removed) throw conflict()
            return removed
        }
        const data = {
            name: listName(name),
            isPrivate: isPrivate ?? true,
            ...(description !== undefined ? { description: description.trim() } : {})
        }
        if (action === 'create') return await Playlist.create({ userId, ...data })
        if (isPrivate === undefined) {
            throw new MusicFailure('INVALID_PRIVACY', 400, '請指定清單公開設定。')
        }
        const updated = await Playlist.findOneAndUpdate(
            filter,
            { $set: data },
            { returnDocument: 'after' }
        )
        if (!updated) throw conflict()
        return updated
    } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
            throw new MusicFailure('DUPLICATE_PLAYLIST', 409, '你已經有同名的播放清單。')
        }
        throw error
    }
}

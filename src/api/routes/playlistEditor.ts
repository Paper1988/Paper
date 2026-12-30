import { changeLibrary, revisionOf, type LibraryChange } from '@/Systems/Music/PlaylistLibrary.js'
import { MusicFailure } from '@/Systems/Music/MusicOperation.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
import type { PaperClient } from '@/Structures/classes/PaperClient.js'
import type { FastifyInstance } from 'fastify'
import { getGuildMember } from '../authorization.js'
import type { RateLimit } from '../rateLimit.js'

type Params = { guildId: string }
type Edit = { id: string; original: string[]; order: string[] }
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)
const path = '/api/guilds/:guildId/music/playlist'

export function registerPlaylistEditor(
    app: FastifyInstance,
    client: PaperClient,
    limit: RateLimit
) {
    app.post<{ Params: Params; Body: LibraryChange }>(
        path,
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: limit(30, 60000) },
        async (request, reply) => {
            const member = await getGuildMember(client, request, reply, request.params.guildId)
            if (!member) return
            try {
                const list = await changeLibrary(member.id, request.body)
                return {
                    id: String(list._id),
                    name: list.name,
                    isPrivate: list.isPrivate,
                    revision: revisionOf(list),
                    count: list.songs.length,
                    thumbnail: list.songs[0]?.thumbnail
                }
            } catch (error) {
                if (error instanceof MusicFailure) {
                    return reply
                        .code(error.status)
                        .send({ code: error.code, message: error.message })
                }
                throw error
            }
        }
    )
    app.get<{ Params: Params; Querystring: { id?: string } }>(
        path,
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: limit(30, 60000) },
        async (request, reply) => {
            const member = await getGuildMember(client, request, reply, request.params.guildId)
            if (!member) return
            const { id } = request.query
            if (!validId(id)) return reply.code(400).send({ message: '播放清單 ID 無效。' })
            const list = await Playlist.findOne({ _id: id, userId: member.id })
                .select('name songs')
                .lean()
            if (!list) return reply.code(404).send({ message: '找不到你的播放清單。' })
            return {
                name: list.name,
                songs: list.songs.map((song) => ({
                    id: String(song._id),
                    title: song.title,
                    author: song.author?.name,
                    url: song.url,
                    duration: song.duration,
                    thumbnail: song.thumbnail
                }))
            }
        }
    )
    app.put<{ Params: Params; Body: Edit }>(
        path,
        { config: { rateLimit: { max: 30, timeWindow: 60_000 } }, preHandler: limit(30, 60000) },
        async (request, reply) => {
            const member = await getGuildMember(client, request, reply, request.params.guildId)
            if (!member) return
            const { id, original, order } = request.body ?? {}
            if (
                !validId(id) ||
                !Array.isArray(original) ||
                !Array.isArray(order) ||
                !original.every(validId) ||
                !order.every(validId) ||
                new Set(order).size !== order.length
            ) {
                return reply.code(400).send({ message: '歌曲順序無效。' })
            }
            const owner = { _id: id, userId: member.id }
            const list = await Playlist.findOne(owner).select('songs updatedAt').lean()
            if (!list) return reply.code(404).send({ message: '找不到你的播放清單。' })
            const conflict = () =>
                reply.code(409).send({ message: '播放清單已變更，請重新載入後再編輯。' })
            if (
                original.length !== list.songs.length ||
                list.songs.some((song, i) => String(song._id) !== original[i])
            ) {
                return conflict()
            }
            const songs = new Map(list.songs.map((song) => [String(song._id), song]))
            if (order.some((key) => !songs.has(key))) {
                return reply.code(400).send({ message: '歌曲不在此播放清單中。' })
            }
            // Never accept client-supplied song metadata. Compare the exact stored order at write time.
            // Keep the array on the left. Mongoose casts the RHS to a single ObjectId
            // when the first operand is the subdocument path.
            const result = await Playlist.updateOne(
                {
                    ...owner,
                    updatedAt: list.updatedAt,
                    $expr: { $eq: [list.songs.map((song) => song._id), '$songs._id'] }
                },
                { $set: { songs: order.map((key) => songs.get(key)!) }, $inc: { __v: 1 } }
            )
            if (!result.matchedCount) return conflict()
            return { ok: true }
        }
    )
}

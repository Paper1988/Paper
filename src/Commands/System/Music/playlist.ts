import { SlashCommandBuilder, type AutocompleteInteraction } from 'discord.js'
import Playlist from '@/Structures/Schemas/Playlist.js'
export default {
    async autocomplete(i: AutocompleteInteraction) {
        const userId = i.user.id
        const search = i.options
            .getFocused()
            .trim()
            .slice(0, 32)
            .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const name = new RegExp(search, 'i')
        const own = await Playlist.find({ userId, name })
            .select('name userId')
            .sort({ updatedAt: -1 })
            .limit(25)
            .lean()
        if (own.length < 25 && ['list', 'play'].includes(i.options.getSubcommand())) {
            own.push(
                ...(await Playlist.find({ userId: { $ne: userId }, isPrivate: false, name })
                    .select('name userId')
                    .limit(25 - own.length)
                    .lean())
            )
        }
        await i.respond(
            own.map((p) => ({
                name: (p.name + (p.userId === userId ? '' : ' · ' + p.userId)).slice(0, 100),
                value: String(p._id)
            }))
        )
    },
    data: new SlashCommandBuilder()
        .setName('playlist')
        .setNameLocalization('zh-TW', '播放清單')
        .setNameLocalization('ja', 'プレイリスト')
        .setDescription('Manage and play playlists')
        .setDescriptionLocalization('zh-TW', '管理與播放清單')
        .addSubcommand((sub) =>
            sub
                .setName('list')
                .setNameLocalization('zh-TW', '列表')
                .setNameLocalization('ja', 'プレイリスト一覧')
                .setDescription('Show your playlists or view a specific playlist')
                .setDescriptionLocalization('zh-TW', '顯示你的播放清單或查看特定播放清單')
                .setDescriptionLocalization(
                    'ja',
                    'プレイリストを表示するか、特定のプレイリストを確認します'
                )
                .addStringOption((opt) =>
                    opt
                        .setName('playlist')
                        .setNameLocalization('zh-TW', '播放清單')
                        .setNameLocalization('ja', 'プレイリスト')
                        .setDescription('Choose a playlist to view details')
                        .setDescriptionLocalization('zh-TW', '選擇要查看的播放清單')
                        .setDescriptionLocalization('ja', '詳細を確認するプレイリストを選択')
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('play')
                .setNameLocalization('zh-TW', '播放')
                .setDescription('Play a playlist')
                .setDescriptionLocalization('zh-TW', '播放清單內的歌曲')
                .addStringOption((o) =>
                    o
                        .setName('playlist')
                        .setNameLocalization('zh-TW', '播放清單')
                        .setDescription('Playlist')
                        .setAutocomplete(true)
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('create')
                .setNameLocalization('zh-TW', '建立')
                .setNameLocalization('ja', 'プレイリストを作成')
                .setDescription('Create a new playlist')
                .setDescriptionLocalization('zh-TW', '建立新的播放清單')
                .setDescriptionLocalization('ja', '新しいプレイリストを作成します')
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setNameLocalization('zh-TW', '名稱')
                        .setNameLocalization('ja', '名前')
                        .setDescription('Playlist name')
                        .setDescriptionLocalization('zh-TW', '播放清單名稱')
                        .setDescriptionLocalization('ja', 'プレイリストの名前')
                        .setRequired(true)
                        .setMaxLength(32)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('description')
                        .setNameLocalization('zh-TW', '描述')
                        .setNameLocalization('ja', '説明')
                        .setDescription('Playlist description')
                        .setDescriptionLocalization('zh-TW', '播放清單描述')
                        .setDescriptionLocalization('ja', 'プレイリストの説明')
                        .setMaxLength(100)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('private')
                        .setNameLocalization('zh-TW', '私人')
                        .setNameLocalization('ja', '非公開')
                        .setDescription('Set as private playlist')
                        .setDescriptionLocalization('zh-TW', '設為私人播放清單')
                        .setDescriptionLocalization('ja', '非公開のプレイリストに設定する')
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('edit')
                .setNameLocalization('zh-TW', '編輯')
                .setNameLocalization('ja', 'プレイリストを編集')
                .setDescription('Edit playlist information')
                .setDescriptionLocalization('zh-TW', '編輯播放清單資訊')
                .setDescriptionLocalization('ja', 'プレイリストの情報を編集します')
                .addStringOption((opt) =>
                    opt
                        .setName('playlist')
                        .setNameLocalization('zh-TW', '播放清單')
                        .setNameLocalization('ja', 'プレイリスト')
                        .setDescription('Choose a playlist to edit')
                        .setDescriptionLocalization('zh-TW', '選擇要編輯的播放清單')
                        .setDescriptionLocalization('ja', '編集するプレイリストを選択してください')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setNameLocalization('zh-TW', '新名稱')
                        .setNameLocalization('ja', '新しい名前')
                        .setDescription('New name for the playlist')
                        .setDescriptionLocalization('zh-TW', '播放清單的新名稱')
                        .setDescriptionLocalization('ja', 'プレイリストの新しい名前')
                        .setMaxLength(32)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('description')
                        .setNameLocalization('zh-TW', '描述')
                        .setNameLocalization('ja', '説明')
                        .setDescription('New description for the playlist')
                        .setDescriptionLocalization('zh-TW', '播放清單的新描述')
                        .setDescriptionLocalization('ja', 'プレイリストの新しい説明')
                        .setMaxLength(100)
                )
                .addBooleanOption((opt) =>
                    opt
                        .setName('private')
                        .setNameLocalization('zh-TW', '私人')
                        .setNameLocalization('ja', '非公開')
                        .setDescription('Set playlist privacy')
                        .setDescriptionLocalization('zh-TW', '設定播放清單隱私')
                        .setDescriptionLocalization('ja', 'プレイリストの公開設定を変更します')
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('add')
                .setNameLocalization('zh-TW', '加入')
                .setNameLocalization('ja', 'プレイリストに追加')
                .setDescription('Add a song to a playlist by searching')
                .setDescriptionLocalization('zh-TW', '透過搜尋將歌曲加入播放清單')
                .setDescriptionLocalization('ja', '検索してプレイリストに曲を追加します')
                .addStringOption((opt) =>
                    opt
                        .setName('playlist')
                        .setNameLocalization('zh-TW', '播放清單')
                        .setNameLocalization('ja', 'プレイリスト')
                        .setDescription('Choose a playlist')
                        .setDescriptionLocalization('zh-TW', '選擇播放清單')
                        .setDescriptionLocalization('ja', 'プレイリストを選択してください')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('search')
                        .setNameLocalization('zh-TW', '搜尋')
                        .setNameLocalization('ja', '検索')
                        .setDescription('Search for a song to add')
                        .setDescriptionLocalization('zh-TW', '搜尋要加入的歌曲')
                        .setDescriptionLocalization('ja', '追加する曲を検索してください')
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('remove')
                .setNameLocalization('zh-TW', '移除歌曲')
                .setNameLocalization('ja', '曲を削除')
                .setDescription('Remove a song from playlist')
                .setDescriptionLocalization('zh-TW', '從播放清單中移除歌曲')
                .setDescriptionLocalization('ja', 'プレイリストから曲を削除する')
                .addStringOption((opt) =>
                    opt
                        .setName('playlist')
                        .setNameLocalization('zh-TW', '播放清單')
                        .setNameLocalization('ja', 'プレイリスト')
                        .setDescription('Choose a playlist')
                        .setDescriptionLocalization('zh-TW', '選擇播放清單')
                        .setDescriptionLocalization('ja', 'プレイリストを選択')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('position')
                        .setNameLocalization('zh-TW', '位置')
                        .setNameLocalization('ja', '位置')
                        .setDescription('Song position in playlist (1-based)')
                        .setDescriptionLocalization('zh-TW', '歌曲在播放清單中的位置 (從1開始)')
                        .setDescriptionLocalization('ja', 'プレイリスト内の曲の位置（1から始まる）')
                        .setRequired(true)
                        .setMinValue(1)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('share')
                .setNameLocalization('zh-TW', '分享')
                .setNameLocalization('ja', 'プレイリスト共有')
                .setDescription('Share your playlist')
                .setDescriptionLocalization('zh-TW', '分享你的播放清單')
                .setDescriptionLocalization('ja', 'プレイリストを共有する')
                .addStringOption((opt) =>
                    opt
                        .setName('playlist')
                        .setNameLocalization('zh-TW', '播放清單')
                        .setNameLocalization('ja', 'プレイリスト')
                        .setDescription('Choose a playlist to share')
                        .setDescriptionLocalization('zh-TW', '選擇要分享的播放清單')
                        .setDescriptionLocalization('ja', '共有するプレイリストを選択')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('import')
                .setNameLocalization('zh-TW', '匯入')
                .setNameLocalization('ja', 'プレイリストをインポート')
                .setDescription('Import a playlist from file')
                .setDescriptionLocalization('zh-TW', '從檔案匯入播放清單')
                .setDescriptionLocalization('ja', 'ファイルからプレイリストをインポートします')
                .addAttachmentOption((opt) =>
                    opt
                        .setName('file')
                        .setNameLocalization('zh-TW', '檔案')
                        .setNameLocalization('ja', 'ファイル')
                        .setDescription('The playlist file to import (JSON)')
                        .setDescriptionLocalization('zh-TW', '要匯入的播放清單檔案 (JSON)')
                        .setDescriptionLocalization(
                            'ja',
                            'インポートするプレイリストのファイル (JSON)'
                        )
                        .setRequired(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setNameLocalization('zh-TW', '名稱')
                        .setNameLocalization('ja', '名前')
                        .setDescription('New name for the playlist (optional)')
                        .setDescriptionLocalization('zh-TW', '播放清單的新名稱 (選填)')
                        .setDescriptionLocalization('ja', 'プレイリストの新しい名前 (任意)')
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('export')
                .setNameLocalization('zh-TW', '匯出')
                .setNameLocalization('ja', 'プレイリストをエクスポート')
                .setDescription('Export your playlist')
                .setDescriptionLocalization('zh-TW', '匯出你的播放清單')
                .setDescriptionLocalization('ja', 'プレイリストをエクスポートします')
                .addStringOption((opt) =>
                    opt
                        .setName('playlist')
                        .setNameLocalization('zh-TW', '播放清單')
                        .setNameLocalization('ja', 'プレイリスト')
                        .setDescription('Choose a playlist to export')
                        .setDescriptionLocalization('zh-TW', '選擇要匯出的播放清單')
                        .setDescriptionLocalization(
                            'ja',
                            'エクスポートするプレイリストを選択してください'
                        )
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('delete')
                .setNameLocalization('zh-TW', '刪除')
                .setNameLocalization('ja', 'プレイリストを削除')
                .setDescription('Delete a playlist')
                .setDescriptionLocalization('zh-TW', '刪除指定的播放清單')
                .setDescriptionLocalization('ja', '指定したプレイリストを削除します')
                .addStringOption((opt) =>
                    opt
                        .setName('playlist')
                        .setNameLocalization('zh-TW', '播放清單')
                        .setNameLocalization('ja', 'プレイリスト')
                        .setDescription('Choose a playlist to delete')
                        .setDescriptionLocalization('zh-TW', '選擇要刪除的播放清單')
                        .setDescriptionLocalization('ja', '削除するプレイリストを選択してください')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
}

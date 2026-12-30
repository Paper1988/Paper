# Paper

在 Discord 點歌、管理抽獎、發送公告。成員可以直接用頻道裡的播放面板操作，管理員則可以在 [Paper Dashboard](https://github.com/Paper1988/paper-dashboard) 編輯公告、調整指令權限與追蹤活動。

**Paper 3.0.0-rc.2** · [更新紀錄](CHANGELOG.md) · [訊息設計規格](docs/message-system-v3.md) · [安全性回報](SECURITY.md)

![Dashboard 完整播放器示範，顯示目前曲目、播放進度、音量與歌詞入口](docs/images/player.png)

## 在 Discord 使用 Paper

| 情境 | 可以怎麼做 |
| --- | --- |
| 一起聽歌 | 加入語音頻道後用 `/music` 開始播放。用面板調整音量、循環、自動播放與 24/7 模式，也可以從面板前往 Dashboard。播放結束時，原面板會更新狀態。 |
| 舉辦抽獎 | 在 Discord 開放參加，從 Dashboard 查看進度、結束活動或重新抽選。兩端共用同一份活動資料。 |
| 管理社群 | 用管理指令處理日常事務。需要排版的公告可先在網頁預覽 Embed，再選擇發送頻道。 |

### RC2 的訊息介面

Paper Message System V3 讓指令、按鈕、選單與表單共用 Discord Components V2 的載入、確認、分頁和錯誤樣式。操作失敗時，發起人會收到私人提示。自訂 Emoji 沿用原本的設計。

## 啟動測試 Bot

搭配 **Paper-NodeLink 3.10.0-paper.1** 與 **Dashboard 1.0.0-rc.1**。RC2 沿用 RC1 的介面。以下指令從這份 README 所在的版本開始，使用與 CI 一致的 Node.js 26 和 pnpm 12.11.2。

1. 在 [Discord Developer Portal](https://discord.com/developers/applications) 建立測試應用程式，在 Bot 頁啟用 **Server Members Intent**。用 `bot` 和 `applications.commands` 將它安裝到測試伺服器。確認 Bot 能在測試文字頻道傳送訊息，並在語音頻道連線和說話。
2. 準備獨立的 MongoDB 資料庫，啟動 NodeLink，記下主機、連接埠及密碼。
3. 在專案根目錄安裝依賴。已有 `.env.local` 時，直接編輯原檔。

```sh
pnpm install --frozen-lockfile
cp -n .env.example .env.local
```

Paper 優先讀取 `.env.local`，找不到才讀取 `.env`。在同一份檔案填入下列設定，並自行補上範本未列出的 `TEST_TOKEN`。

| 變數 | 本機設定 |
| --- | --- |
| `NODE_ENV`、`TEST_TOKEN` | 設為 `development` 並填入測試 Bot 的 token。只有 `production` 使用 `DISCORD_TOKEN`。 |
| `DATABASE_URI` | MongoDB 連線字串，包含測試資料庫名稱。 |
| `NODELINK_HOST`、`NODELINK_PORT`、`NODELINK_PASSWORD` | 對應 NodeLink 服務的主機、數字連接埠與密碼。 |
| `PORT` | Bot API 預設為 `3001`。 |
| `PAPER_DASHBOARD_URL` | 面板連回網頁的網址。本機可用 `http://localhost:3000`。 |
| `PAPER_API_SECRET` | 用 `openssl rand -hex 32` 產生一次，將同一份值設在 Dashboard 伺服器。 |
| `REDIS_URL` | 選填。設定後可在短暫重啟時嘗試還原播放。只有記憶體快照時，重啟會失去快照。 |

執行 `pnpm dev`，確認測試 Bot 上線且指令可用。播放一首歌，切換暫停與繼續，再停止播放，檢查原面板是否顯示已結束。若登入失敗，先確認目前模式選用的 token。

## 系統架構

```text
Discord 互動 ──▶ Paper ──▶ NodeLink ──▶ Discord 語音
                  │
Dashboard ──▶ Bot API ──▶ Paper 的音樂與抽獎服務
                           ├── MongoDB  持久資料
                           └── Redis    播放快照（選用）
```

- [指令](src/Commands)、[按鈕](src/Buttons)、[選單](src/Menus) 和 [表單](src/Modals) 處理互動。[事件](src/Events) 接收 Discord 狀態變化。
- [系統服務](src/Systems) 管理業務狀態。修改音樂流程前可先看[播放恢復策略](docs/music-recovery.md)與[遷移說明](docs/music-system-v3-migration.md)。
- [Bot API](src/api) 接收 Dashboard 伺服器的 Bearer 驗證請求。抽獎端點與事件格式見 [Giveaway V2 API](docs/giveaway-v2-api.md)。

## 驗證與部署

```sh
pnpm lint
pnpm check:messages
pnpm test
```

`pnpm test` 會先編譯再執行 Mocha。需要單獨檢查 Redis 時執行 `pnpm test:redis`。測試請使用隔離的服務與憑證。

依序更新 NodeLink、Paper、Dashboard。Paper 在部署環境設定 `NODE_ENV=production` 與 `DISCORD_TOKEN`，執行 `pnpm build` 和 `pnpm start`，確認 Discord 指令已重新註冊。將面板連結改為使用者可開啟的 HTTPS 網址，並驗證語音、抽獎結算、公告及權限限制。請勿提交 token、密碼或 webhook 網址。

[MIT 授權](LICENSE)

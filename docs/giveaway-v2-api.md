# Giveaway V2 管理 API

Dashboard 使用登入工作階段，Bot 端沿用 API 認證及伺服器成員檢查。以下路徑皆相對於 `/api/guilds/{guildId}/giveaways`。具備管理伺服器權限者可建立活動。查詢限可見頻道，一般成員只看自己主持的活動。

| 方法 | 相對路徑 | 用途 |
| --- | --- | --- |
| GET | 根路徑 | 依建立時間倒序。可傳 page、q、state，每頁 25 筆 |
| GET | /options | 可發布的文字頻道與身分組 |
| GET | /stats | 目前保留活動的總數、進行中數、參加人次、目前得獎人次 |
| POST | 根路徑 | 發布至 Discord，成功回傳 201、messageId 和 url |
| GET | /{messageId} | 詳情與 revision |
| GET | /{messageId}/participants | 參加者 ID，page 從 1 開始，每頁 25 筆 |
| GET | /{messageId}/history | 歷次開獎、重抽與目前得獎者 |
| PATCH | /{messageId} | revision 加上要修改的欄位 |
| POST | /{messageId}/pause、resume、cancel | 傳入 revision，暫停時保留剩餘毫秒 |
| POST | /{messageId}/extend | 傳入 revision 與正整數 minutes |
| POST | /{messageId}/sync | 使用最新資料重送面板，不變更活動 |
| POST | /{messageId}/end、reroll | 沿用原有開獎與重抽流程，無需 body |

建立範例

```json
{"channelId":"123456789012345678","prize":"耳機","winnerCount":1,"durationMinutes":1440,"description":"","requiredRoles":[],"blacklistedRoles":[],"minAccountAge":7,"minServerTime":0}
```

必填前四欄。名額 1 至 100，活動 1 至 525600 分鐘。身分組每類最多 10 個，不能重複或重疊。兩項年齡限制以天為單位。編輯不得更換頻道或直接修改時間。已有參加者時僅接受獎品和說明。狀態篩選可用 ACTIVE、PAUSED、DRAWING、ENDED、CANCELLED、FAILED。

收到 409 時重新取得詳情再確認操作。收到 202 且 synced 為 false 時資料已寫入，僅重試 sync。建立或重抽遇到連線逾時，請先查活動列表或開獎紀錄再決定是否重送。

## 即時更新

GET /api/guilds/:guildId/giveaways/events 使用 SSE，驗證方式與列表相同。ready 表示已訂閱，change 表示可見的活動有變動，ping 每 15 秒送出。三種事件的 data 均為空物件。收到 ready 或 change 後，透過原有的查詢 API 重新載入可見資料。連線四分鐘後更新身分，不提供歷史事件重播。

事件在 Bot 程序內傳遞。多程序部署若寫入和訂閱分屬不同程序，Dashboard 每 90 秒重新讀取資料補齊變更。串流中斷時每 15 秒查詢並嘗試重連。隱藏分頁會停止訂閱，返回時重新讀取。

## 未發布項目

管理伺服器者可在 /plans 使用 GET（page 從 1 起，每頁 25 筆）和 POST。資料獨立存於 GiveawayPlan，依 guildId 與登入者篩選，未發布前不計入抽獎統計。串流只通知該建立者。

POST 沿用建立活動欄位，另指定 mode 為 DRAFT、TEMPLATE 或 SCHEDULED。草稿及範本可省略頻道。排程須指定頻道與未來的 publishAt（ISO UTC）。編輯附上 id 與 revision，轉為 DRAFT 可取消排程，NOW 排入下一次發布，DELETE 刪除項目。複製或套用範本時省略 id 與 revision。版本過舊或發布中回傳 409。

Bot 啟動時及每 10 秒檢查一次，每輪最多處理 10 筆，從實際發布時計算活動時長。發布時再次檢查建立者、身分組和頻道權限。成功後移除原排程。失敗需人工檢查，ACCESS 表示權限或資格檢查失敗，UNCERTAIN 表示發布結果不明，包含停留在 PUBLISHING 超過五分鐘的項目。重試前請先核對 Discord 頻道和活動列表。

## 權限、通知與復原

活動列表、統計及手動開獎限定可查看的頻道。非管理員只可管理自己主持的活動。Dashboard 的 end 與 reroll 會附上 revision。按鈕報名以 eligibilityVersion 驗證讀取資格後是否發生變更，退出不受此限制。

重新註冊 Discord 指令後，一般成員可使用 /giveaway notification。舊版自動建立的 notifyStart 不視為同意，需明確啟用 startOptIn。新活動只通知訂閱且符合資格者。提醒只發給參加者，時間為剩餘四分之一活動時間，最多提前十分鐘。暫停時不排入提醒，延長後按新期限重新計算。通知由 GiveawayDelivery 依事件與收件者去重，四路處理，暫時性失敗最多嘗試三次，記錄保留一天。確認環境已建立模型宣告的索引，包含 planId 稀疏唯一索引與 expiresAt TTL。

POST /{messageId}/recover 和 /republish 須附 revision，限 FAILED 且存在本輪得獎紀錄。recover 重試原面板，republish 僅供管理員在原訊息確認不存在時使用。保留活動 ID，Discord 連結改指向 replacementId。無法驗證原始結果時不自動重抽。

排程發文後先記錄 sentId 與 sentAt，再以 planId 建立活動。已寫入活動的排程直接結案，已知訊息的中斷排程從原訊息恢復，無收據時標為 UNCERTAIN，須人工核對。有 sentId 的失敗項目可 POST /plans 傳入 mode=RECONCILE、id、revision 只重試對帳。

## 統計、時間軸和匯出

Discord 與 Dashboard 的統計都依照目前可見的頻道及主持人範圍計算。GET /stats 回傳兩組指標。

- total、active、paused、participants、winners 計入保留明細的活動。參加人次為目前名單長度總和，得獎人次僅計成功結束活動的最後一輪。
- completed、allEntries、allWins、rerolls 為成功完成的活動累計，每場只計一次，重抽次數單獨計算。清理工作在活動結束 30 天後將已完成紀錄轉成僅含伺服器、頻道、主持人、狀態和計數的摘要，取消的活動則移除。舊版已清除且缺少頻道資訊的歷史資料不補算。舊統計與歷史集合不再更新，未移除既有舊資料。

GET /{messageId}/history 的 timeline 合併建立、各輪開獎與最近 200 筆管理及同步事件，由新至舊排列。變更前沒有記錄的操作不會推測補上。profiles 只包含相關成員，若無名稱或頭像則保留 ID。名單與詳情會嘗試批次查詢尚未快取的成員，歷史與匯出使用既有快取。

GET /{messageId}/export?kind=participants&page=1 或 kind=winners 每頁最多 1000 筆，由 Dashboard 檢查版本一致後產生 UTF-8 CSV。試算表匯入時請指定 discord_id 為文字，避免長整數失真。

GET /plans 加上 from、to（UTC 毫秒，含起點不含終點）限定建立者在這段時間的排程，最長 32 天。加 calendar=1 僅列出時間，讓月曆不受分頁限制。

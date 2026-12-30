# Paper 3.0.0-rc.2

- 導入 [Paper Message System V3](docs/message-system-v3.md)，將指令、按鈕、選單與表單的操作回饋統一成 Discord Components V2，保留既有自訂 Emoji。
- 統一私人錯誤回覆、確認按鈕、分頁與載入狀態，修正翻譯失敗仍顯示載入、音樂播放錯誤重複通知及關機確認逾時覆寫。
- 加入訊息規格檢查及回歸測試。沿用 RC1 的 Dashboard 與 NodeLink 介面。

# Paper 3.0.0-rc.1

搭配 Dashboard 1.0.0-rc.1 與 Paper-NodeLink 3.10.0-paper.1。

- 音樂面板同步播放狀態，播放結束時更新面板。統一指令、選單與互動錯誤回饋，支援播放清單與 24/7 模式。
- 抽獎 V2 整合管理操作、通知與即時同步。
- 提供 Dashboard 的伺服器公告與指令管理 API。

## 上線順序

先更新 NodeLink，再更新 Paper 並重新註冊 Discord 指令，最後更新 Dashboard。確認兩端的 PAPER_API_SECRET 一致，並檢查 PAPER_DASHBOARD_URL。實機驗收需涵蓋語音播放、抽獎結算、公告發送與權限限制。

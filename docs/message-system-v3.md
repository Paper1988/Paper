# Paper Message System V3

## 選擇回覆方式

- 一般提示使用 PaperFeedback。成功、錯誤、警告、資訊、載入、確認與中性配色由 PaperTheme 管理。優先沿用 libs/emoji 的自訂 Emoji。
- 已有專用面板時沿用其 renderer 與 custom ID。共用確認列使用 confirmationRow，分頁使用 pagination。權限、擁有者與版本仍由各操作驗證。
- 私人回饋使用 sendPrivate。未回覆時送出僅自己可見的訊息。已延遲的私人回覆可編輯，公開控制面板或已完成的回覆使用私人 followUp。全域錯誤不在文字頻道公開例外。自動完成只回空清單。
- 新訊息可用 paperCard。舊的標題、描述、欄位、圖片及按鈕可經 paperMessage 轉成 V2。更新舊面板使用 paperEdit 清除舊 content 和 embeds。V2 不能切回傳統訊息。每張共用卡的顯示文字超過 3950 個 UTF-16 單位時會縮短，加上省略號。長內容應主動分頁。
- 預設不解析標註。抽獎結果只允許指定的得獎人。公告正文、使用者的 /say 內容、內部回報單、管理稽核與除錯 Webhook 保留專用格式。外部遊戲套件自行產生的介面沿用套件格式。

## 回歸檢查

執行 pnpm check:messages 檢查直接使用字串、content 或 embeds 的 Discord 呼叫，以及缺少 V2 旗標的直接元件回覆。間接傳入的變數與第三方套件須另做行為測試。例外限定到檔案、接收者和方法。勿以忽略整個模組的方式放寬規則。

執行 pnpm build 後用 pnpm exec mocha "dist/__test__/**/*.test.js" --timeout 10000 --exit 執行全部測試。實機驗收應使用專用測試 Bot 和獲准的文字頻道，停用操作按鈕、禁止標註，並在測試後刪除訊息。

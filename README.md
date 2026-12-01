# 語音轉文字（瀏覽器 Whisper）v2

辨識在使用者自己的電腦裡執行，錄音、音檔、轉出來的文字都不會上傳。純靜態網頁，放 GitHub Pages 即可。

## 檔案
| 檔案 | 用途 |
|---|---|
| `index.html` | 主畫面 |
| `config.js` | **唯一需要改的設定**：Firebase、免費版限制、付款連結 |
| `auth.js` | 註冊／Email 登入／Google 登入、查詢付費方案 |
| `store.js` | 本機資料庫（轉錄紀錄、詞庫、未完成進度） |
| `vocab.js` | 自訂詞庫校正（同音字比對） |
| `worker.js` | 背景下載模型與辨識 |
| `firestore.rules` | Firestore 安全規則 |

## 部署
1. 把整個資料夾的檔案（含 `.nojekyll`）上傳到 GitHub repository。
2. Settings → Pages → Deploy from a branch → `main` / `(root)`。

## 登入與付費版（接 wingfeeling 數位商店）
- 登入用的 Firebase 專案跟總店、PDF 編輯器共用：`pdf-editor-54ab7`（已經填在 `config.js`）。同一個帳號在三個地方是同一個人。
- Firebase 主控台 → `pdf-editor-54ab7` → Authentication：
  - 設定 → 授權網域：要有 `wingfeeling.github.io`
  - 登入方式：Google 已啟用；要讓人用 Email／密碼註冊，也要啟用「電子郵件/密碼」
- 「升級付費版」→ 到總店結帳（`config.js` 的 `SHOP_URL`、`SHOP_SERVICE = 'whisper'`）→ 綠界付款 → 回到這裡自動變成付費版。
- 付費版記在總店（出貨方式「總店記錄權限」），網站登入後呼叫總店的 `/api/me/entitlements` 查。這個網站不用後端，也不用 Firestore。
- 手動開通、延長、收回：總店管理後台 →「付費權限」。
- `firestore.rules` 已經用不到（以前把 `plan` 寫在 Firestore 的做法停用了）。

## 免費版限制（可在 config.js 調整）
- 單一檔案最多 60 分鐘（超過可選「先轉前 60 分鐘」）
- 每個詞庫最多 10 個詞
- 只保留最近 3 筆紀錄，第 4 筆存入時自動刪除最舊的

## 注意
- 紀錄存在「這台電腦的這個瀏覽器」。換電腦、換瀏覽器或清除網站資料就看不到，請用「備份全部到檔案」。
- 長檔案每 10 分鐘存一次進度，當掉或關掉後選同一個檔案可以接著轉。

## 版權
© 2026 wingfeeling. All rights reserved.

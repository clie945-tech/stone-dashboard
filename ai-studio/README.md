# 東部 AI 共創平台

給花蓮、台東、宜蘭工藝與農食業者的 AI 產品開發工具。選任務、填需求，就能拿到市場報告、產品設計、包裝設計、行銷文案和電商上架素材。

| 工藝品 | 農食 |
|---|---|
| 市場調查、產品設計、行銷文案、電商上架包 | 市場調查、產品開發、包裝設計、行銷文案 |

每件作品都能追問修改、比較版本、直接編輯、接續下一個任務、下載或列印成 PDF。管理後台可以管理會員、點數、方案、公告和後台人員。

## 在自己的電腦執行

需要 Node.js 22.13 以上。

```bash
npm install
cp .env.example .env        # 填入 ANTHROPIC_API_KEY
node --env-file=.env --disable-warning=ExperimentalWarning server.mjs
```

打開 http://localhost:8080。第一次啟動會建立管理者帳號，沒有設定密碼時，密碼會印在終端機。

執行測試（使用模擬的 AI，不會產生費用）：

```bash
npm test
```

## 部署到 Zeabur

1. 新增服務，選擇這個儲存庫，根目錄設為 `ai-studio`，會使用裡面的 `Dockerfile`。
2. **掛載硬碟到 `/data`。** 會員、作品和圖片都存在這裡，沒有掛載的話，每次重新部署資料都會消失。
3. 設定環境變數：`ANTHROPIC_API_KEY`、`ADMIN_EMAIL`、`ADMIN_PASSWORD`、`PUBLIC_URL`。其他選項見 `.env.example`。
4. 綁定網域。登入後先更改管理者密碼。

只能執行一個實例，因為資料庫是單一檔案（SQLite）。其他支援 Docker 的主機做法相同。

## 金鑰與費用

- `ANTHROPIC_API_KEY`：必填。預設模型 `claude-opus-5-6`，這個模型需要組織允許 30 天資料保留。可以用 `CLAUDE_MODEL` 更換。
- 使用者的需求被模型的安全機制擋下時，會自動改由備援模型處理（API 的 `fallbacks: "default"`）。
- `IMAGE_API_KEY`：選填。沒有設定時，概念圖是 Claude 畫的向量插畫，不是照片質感。
- 點數是平台內部的額度，不等於實際費用。請在 Anthropic Console 設定每月花費上限。

## 會員與寄信

- 有設定 `RESEND_API_KEY`、`MAIL_FROM`、`PUBLIC_URL`：新會員收信驗證後開通，可以自行重設密碼。
- 沒有設定：新會員由管理員在後台開通，忘記密碼時由管理員產生一次性的重設連結。

## 備份

停止服務後，複製整個資料目錄（`/data`，本機是 `./data`）。

## 修改內容

任務、欄位選項、點數和提示詞都在 `public/js/catalog.js`，新增任務只要改這個檔案。

| 位置 | 內容 |
|---|---|
| `server.mjs` | 網址路由與安全檢查 |
| `lib/` | 資料庫、登入、任務佇列、呼叫 AI |
| `public/` | 畫面 |
| `preview/` | claude.ai 線上試用版，與正式平台共用畫面和任務目錄 |
| `test/` | 自動測試 |

廣告用語檢查只是關鍵字比對，用來提醒，不代表法律意見。

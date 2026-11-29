# 酒館街＝一個工作區（2.26.0）

> 狀態：**已實作（2.26.0）**。這一頁回答三件事：
> 1. 為什麼每一間酒館都變成一個 DSH 工作區、要怎麼收成一個；
> 2. 收成一個之後檔案長什麼樣、session 怎麼找到自己的酒館；
> 3. 既有酒館要怎麼搬、搬的時候會失去什麼。

相關：[`plan.md`](plan.md)（交接）、[`street-storage-plan.md`](street-storage-plan.md)（酒館街
的由來與 `rooms/` 佈局）、[`storage-layout.md`](storage-layout.md)（檔案規則）。

## 0. 一句話

> **酒館街是一個資料夾，也是一個 DSH 工作區；所有酒館是它底下的子資料夾，
> 所有酒館的 session 都用「街」當 `cwd`，靠一份街層綁定找回自己的酒館。**

## 1. 問題

DSH 的分組單位是**工作區**，而工作區的判定是**嚴格相等**：

- `Workspace.attachSession(sessionId)` 要求 session 的 `cwd` 與工作區路徑一字不差
  （`dsh-workspace`：`if (cwd !== this.record.path) throw`）；
- 沒有歸屬的 session 在啟動時會**按 `cwd` 自動長出一個工作區**
  （`bootstrap()`：`groupsByPath` → 建 record）。

2.14.0 的作法是「酒館資料夾＝工作區」，於是：

- 一間酒館＝一個工作區；開 6 間，側邊欄就有 6 個分組；
- 想把酒館資料夾集中到一個地方，工作區還是會跟著各自的資料夾散開；
- 「酒館街」在 UI 上是一條街，在 DSH 的分組上卻不是一個地方。

## 2. 決定

1. **街＝一個資料夾，也是一個工作區。** 第一次使用時使用者用資料夾選擇器選一個
   資料夾（或空資料夾），它成為「酒館街」：DSH 唯一為酒館登記的工作區。
2. **酒館住街裡**：`<街>/taverns/<slug>/`，結構與現在完全相同
   （`tavern.json`／`characters/`／`worldbooks/`／`rooms/`／`art/`）。
   一間酒館仍然是一個資料夾，可以單獨複製走。
3. **所有酒館 session 的 `cwd` ＝ 街。** 新開的對話一律 `session.create({ cwd: <街> })`，
   所以它們全部落在同一個工作區。
4. **session 靠街層綁定找回自己的酒館。** `<街>/.sessions/<sessionId>.json` 記
   `{ tavern: '<slug>', ... }`；Agent 面先讀它，再讀
   `<街>/taverns/<slug>/.sessions/<sessionId>.json`（酒館自己那一份仍是真相）。
5. **沒有設定街的舊安裝照舊運作**（`cwd` ＝酒館資料夾、工作區＝酒館資料夾），
   所以升級不會強迫任何人搬資料。
6. **既有酒館一次搬進街**（使用者選的）：搬完舊 session 封存、房間改用新 session。
   這是 `cwd` 不可變的必然結果——見 §5。

## 3. 佈局

```
<街>/                                ← 使用者選的資料夾；DSH 唯一的工作區
├── street.json                      ← { version: 1, layout: 1, name, createdAt }
├── taverns/
│   ├── 酒館/                        ← 一間酒館（結構不變，可單獨帶走）
│   │   ├── tavern.json
│   │   ├── characters/  worldbooks/  rooms/  art/
│   │   ├── .sessions/<sessionId>.json   ← 這一間酒館的綁定（真相）
│   │   └── …
│   └── t0/
└── .sessions/<sessionId>.json       ← 街層綁定（指標）：{ tavern: 't0', … }
```

- `street.json` 只記「這是街」與顯示名稱；街的內容就是 `taverns/` 底下有什麼。
  名冊掉了也可以從資料夾重建（`street.setup` 會收養 `taverns/*/tavern.json`）。
- 街層綁定是**指標**，不是第二份真相：它多帶一份 `tavern`／`tavernPath`
  讓 Agent 面一次就知道「去哪一間酒館找角色」。酒館那一份才是完整綁定。
- 街外的酒館（使用者用「匯入資料夾」登記的）仍然支援：街層綁定改記
  `tavernPath`（絕對路徑），檔案不必搬進來。

## 4. 身分與解析

| 東西 | 身分 | 說明 |
|---|---|---|
| 街 | `street.json` 所在的資料夾 | 名冊 `~/.dsh/taverns.json` 的 `street.path` 是顯示用的複本 |
| 酒館 | `id`（UUID）＋ `slug`（資料夾名） | slug 由名稱推導、撞名補 `-2`；改名不動資料夾 |
| 房間 | `roomId` | 不變 |

Agent 面（`lib/agent.js` 的 `resolveBinding`）：

1. `cwd` ＝ `<街>` → 讀 `<街>/.sessions/<id>.json`
   - 有 `tavern` → `root = <街>/taverns/<slug>`，再讀 `root/.sessions/<id>.json`
   - 有 `tavernPath` → `root = <absolute>`
   - 兩個都沒有 → 當成舊格式（`root = cwd`）
2. `cwd` ＝酒館資料夾（舊安裝）→ 直接讀 `<cwd>/.sessions/<id>.json`

## 4b. 第一次設定與換位置（2.26.1，形狀照念頭）

- **位置列，不是另一張畫面**：標題下面固定一列「街的位置」——顯示時是
  `<路徑>［改］`，未設定／按「改」時同一列變成「輸入框（預填建議位置）＋
  瀏覽…＋開始」。設定前後版面一樣，不會換一個 App（這是 2.26.1 修掉的
  「設定 UI 與街景不連貫」）。
- **未設定＝被迫先做**：第一次載入直接開那一列、預填、沒有取消；街頁不給
  「新增酒館」。按「開始」之前不會建立任何資料夾。
- **「改」＝換位置**：同一列、預填目前路徑、有取消（跟 `dsh-whim` 的閘門同一個理由）。
- **換位置 = 走同一條 `street.setup`**：街裡的酒館搬到新位置、舊 session 封存
  （文字仍在），**舊資料夾不刪**；舊街如果已經空了，它那個 DSH 工作區登記
  會被收掉（不然側邊欄留一個空分組）。
- `streetDefault` 只是預填值，不是硬性預設；`build` 版本是 2.26.1。

## 5. 搬遷（一次性、可回報、不靜默）

`street.setup` 會把名冊上還在街外的酒館依序搬進來。每一間：

1. 讀舊 `.sessions/` 的 session id；**先封存**（`workspaceController.archiveSession`）。
   有對話正在跑就跳過這一間（不搬），回報原因。
2. 刪掉舊路徑的 DSH 工作區登記（`workspaceRegistry` 找到同路徑那筆；
   session 已封存，所以不會變成「未分組」）。
3. `rename()` 進 `<街>/taverns/<slug>`；跨磁碟區（`EXDEV`）改成複製＋驗證，
   **原資料夾保留**並回報（不刪使用者的東西）。
4. 清掉這一間酒館的舊綁定：`.sessions/*`、每個 `room.json.sessions`、
   `chat.jsonl` 標頭的 `dsh_session_id`——不清的話下次開房間會把舊 session
   （`cwd`＝已消失的舊路徑）復活，DSH 會把舊資料夾重新 `mkdir` 出來。
5. 更新名冊（`path`／`slug`），最後確保街是 DSH 工作區。

**會失去什麼（要跟使用者講清楚）**：舊 session 的模型上下文不能跟著搬家
（`cwd` 不可變、`fork` 也只複製既有 `cwd`）。對話文字仍在 `chat.jsonl`，
但房間下一次聊天是新的 session——模型不會記得搬遷前的對話。
`room.json.sessions` 清空後，房間會顯示「這個房間還沒有 session」並在送訊息時
自動開一個新的（2.8 的既有行為）。

## 6. 相容

- 名冊 v1（沒有 `street`）→ `street: null`，一切照舊。設定街之後才使用新路徑。
- 街層綁定不存在時，Agent 面完全走舊邏輯。
- `tavern.add({ path })` 仍然收（匯入既有資料夾），只是不再把資料夾登記成工作區；
  街裡的新酒館走 `tavern.create({ name })`。
- `tavern.workspace`／`session.bind` 改為確保**街**的工作區（沒有街時＝舊行為）。

## 7. 要改的檔案

| 檔案 | 動什麼 |
|---|---|
| `lib/street.js`（新） | `street.json`、`taverns/`、slug、搬入、街層綁定 |
| `lib/registry.js` | 名冊 v2、`street`、`setupStreet`／`create`／`move`、卡片帶 `street`／`inStreet` |
| `lib/workspace.js` | `streetRootOf()`、`bindSession` 寫街層綁定、`resetSessions()` |
| `lib/index.js` | `street.setup`／`tavern.create`／`tavern.move`、工作區改指街、封存與清舊工作區 |
| `lib/agent.js` | `resolveBinding` 認得街層綁定 |
| `lib/client.js` | 街的第一次設定畫面、新增酒館輸入名稱、`session` 的 `cwd` 改街 |
| `test-*.mjs`／`smoke.mjs` | 街的測試；既有流程照舊（沒有街時） |
| `docs/` | 這一頁、`plan.md`、`storage-layout.md`、`CHANGELOG.md`、`README.md` |

## 8. 不做

- **不**把舊 session 的內容餵進新 session 假裝續聊（多花錢、改變模型行為）。
- **不**刪使用者的資料夾（跨磁碟區只複製）。
- **不**強制既有安裝搬家：沒有設定街就照舊。

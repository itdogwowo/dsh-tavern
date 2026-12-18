# 機制插件：酒館資料夾裡的一個 `.mjs`

> **這份文件是契約。** 它定義 `<酒館>/plugins/` 的檔案約定、模組介面、
> `ctx` 的欄位與唯讀邊界、回傳值的清洗與套用順序、工作流的 `plugin` 節點，
> 以及**安全性界線**（插件以使用者的權限執行、沒有沙箱）。
>
> 動這一塊之前先讀 `docs/workflow-plan.md`（圖的執行合約）與
> `docs/game-plan.md`（`game.json` 的動作表）。
>
> 實作：`lib/plugin.js`（純函式：id／`notes.json`／回傳值清洗）、
> `lib/index.js` 的 `plugin.list`／`plugin.run`、`lib/client.js` 的 `plugin`
> 節點與設定面板。測試要釘住的事在 §9。
>
> 撰寫時間：2026-12-08（2.30.0）。
> ⚠️ 行號只是導覽；程式碼改了以後以**函式名**為準。

---

## 0. 使用者的原話

> 目標是模擬角色扮演遊戲，可能會寫劇本可能會寫機制…框架好像七七八八了，
> 但總覺得中間的機制沒有連接得很好，工作流就是這裏欠缺的地方。
> 需要一些東西：能夠動態轉用模型的能力、寫插件的能力等等。

拆成五件事，這一頁只解第 3 件：

| # | 使用者要的 | 這份文件的答案 | 不在這裡 |
|---|---|---|---|
| 1 | 寫**劇本** | — | 劇本／場景／章節是 P4，見 `docs/rpg-simulator-plan.md` |
| 2 | 寫**機制** | `<酒館>/plugins/<id>.mjs` 一個檔案一種機制 | — |
| 3 | **中間沒連接好** | `plugin` 節點站在「裁定之後、輸出之前」，把文字變成可執行的變更 | 圖上的**條件分支**是 P2，不是插件自己長出來的 |
| 4 | **動態轉用模型** | — | 每節點 `config.model`，見 `docs/rpg-simulator-plan.md` §4 |
| 5 | **寫插件的能力** | 本文件全部 | — |

**一句話**：插件＝「這一輪發生的事」的**可執行版本**。模型負責說「發生了什麼」，
插件負責把「發生了什麼」變成 `state.json`／`game.json` 裡的事實；`output` 仍只
負責寫對話。三者分開，是因為它們的失敗方式不同（模型失敗＝沒有敘事；插件失敗
＝數值沒變；寫檔失敗＝旁支壞掉），混在一起就查不出是哪一層壞。

---

## 1. 為什麼是「酒館資料夾裡的一個 `.mjs`」而不是 DSH bundle

「這個程式碼庫有插件系統」這件事很容易變成錯誤的類比。DSH 的 bundle 與這裡的
插件**不是同一種東西**，差別不在「大與小」，在**生命週期與風險面**：

| 維度 | DSH bundle | 酒館機制插件（本文件） |
|---|---|---|
| 安裝層級 | **profile**（這台 DSH 的所有 session） | **一間酒館** |
| 生效方式 | 安裝／重啟 `dsh web`（宿主半新增 export 不是熱的，`docs/implementation-spec.md` R9） | 把檔案放進 `plugins/`，**下一輪就生效**（mtime 熱重載，§3） |
| 影響範圍 | 所有 session，不只酒館 | 只有這一間酒館的圖會用到它 |
| 壞掉時 | 整個 `dsh web` 起不來（宿主半載入失敗） | 那一顆節點失敗，**整輪照跑** |
| 誰維護 | 套件作者／安裝者 | 使用者自己（或使用者授權的主 agent） |
| 停用 | 移除套件＋重啟 | 刪檔，或把節點從圖上拿掉 |
| 安裝審批 | 是一個看得見的 profile 操作 | **沒有審批**（使用者按下送訊息、圖跑到那顆節點時才執行，§6） |

三條判斷，每一條都是刻意選的：

1. **「機制」是一間酒館／一條 campaign 的資產，不是這台機器的能力。**
   同一套 DSH 上可能有兩間酒館：一間跑中世紀奇幻、一間跑賽博龐克。它們的
   骰池、經濟、關係規則應該**各自帶走**；裝在 profile 的 bundle 會讓兩間酒館
   共用同一份機制，換酒館時互相污染。`game.json`／`worldbooks/` 都住在酒館裡，
   插件跟它們同層，理由一致。
2. **我們要的是「丟一個檔案進去，工作流就多一種動作」。**
   bundle 要宣告 exports、要進 `files` 清單、要重啟；檔案級插件只需要一次
   `import()`。這不是偷懶——**寫機制的人（使用者）與啟動 DSH 的人可能不是
   同一個人**，要求後者重啟才能讓前者加一條規則，流程就斷了。
3. **風險要關在酒館裡。**
   插件是使用者自己寫的程式（§6），它壞掉的代價應該是「這一間酒館的某一輪
   少了一個效果」，不是「整個 GUI 開不起來」。bundle 的失敗面在宿主半頂端，
   插件的失敗面在一顆節點。

⚠️ **這不是說 bundle 沒用。** 跟整個 DSH 互動（工具、路由、UI 座位）的東西
仍然是 bundle；酒館機制**只碰酒館自己的檔案**（`state.json`／`game.json`），
所以它不需要、也不該取得宿主半的更大能力。

---

## 2. 檔案

### 2.1 位置

```text
<酒館>/
  characters/           角色卡
  worldbooks/           世界書
  rooms/                房間（對話、狀態、數值、run log、記憶）
  workflows/            工作流的圖
  plugins/              ← 這個資料夾不存在＝這間酒館沒有插件
    骰池.mjs
    信任觸發.mjs
    notes.json          ← 可選，只給人看
  tavern.json
```

- 跟 `characters/`／`worldbooks/`／`workflows/` **同一層**（`lib/workspace.js:87`
  的 `SUBDIRS`）。⚠️ `plugins` **不在 `SUBDIRS` 裡**：建立酒館時**不會**自動建
  這個資料夾——沒寫插件的人不該多一個空資料夾。要放插件的人自己建（或由
  使用者授權的主 agent 建）。
- **一檔一插件**。節點只認 id，不認路徑；複雜流程＝多個檔案＋多顆節點，不是
  一個檔案裡塞很多入口。

### 2.2 id

id ＝ **檔名去掉 `.mjs`**（`lib/plugin.js:105` 的 `pluginIdOf()`；節點上填
`骰池` 或 `骰池.mjs` 都會被收斂成 `骰池`）。

| 規則 | 理由 |
|---|---|
| 1–40 個字 | 跟節點 id 同一個上限；太長的 id 在畫布與 log 都難讀 |
| 字元：`\w`（英數 `_`）、中文、`.`、`-` | 跟 `workflow.js` 的節點 id、`workspace.js` 的 `SAFE_SEGMENT` 同一個字集——三個地方的字集不一致，就是「節點畫得出來、插件找不到」的來源 |
| **不能**以 `.` 開頭或結尾 | 開頭 `.` 變隱藏檔，結尾 `.` 在 Windows 不穩 |
| **不能**以 `.json` 結尾 | `notes.json`（說明檔）與任何 `.json` 都不是插件；不讓它變成一個「找不到檔案」的節點設定。`notes.mjs` 本身仍可以是合法插件（附檔名不同，不會撞名） |
| 只收 `.mjs` | 見 2.3 |

### 2.3 為什麼只收 `.mjs`

酒館資料夾通常**不在任何 `package.json` 的 `type: module` 範圍內**（它在使用者的
資料夾裡，不是這個 repo）。那裡的 `.js` 會被 Node 當成 CommonJS，`export` 直接
語法錯誤——而且錯誤訊息離「你放錯副檔名」很遠。收 `.mjs` 讓**模組格式由副檔名
決定**，不依賴使用者資料夾裡剛好有什麼設定檔。

⚠️ 副檔名不是 `.mjs` 的檔案（`.js`、`.cjs`、`.ts`…）在清單裡**看不到**，節點
指定同 id 也找不到（宿主半只找 `<id>.mjs`）。這不是錯誤，是 v1 不做的格式。

### 2.4 `notes.json`（可選）

```jsonc
{
  "骰池": "2d6＋修正對抗 8，成功加幸運",
  "信任觸發": "信任 ≥ 0.5 時開後門（只觸發一次）"
}
```

- **只給人看**：設定面板的插件下拉選單會把這句話接在 id 後面（§5.5）。
  它**不是** `meta` 的替代品，也不會進模型提示詞。
- 壞掉＝**丟掉並回報，不丟錯**：JSON 壞掉＝整個檔忽略、清單照開
  （`lib/index.js:1869`）；解析成功但形狀／鍵／值壞掉＝`normalizePluginNotes()`
  丟掉並回報（`lib/plugin.js:135`）。理由跟 `room.json` 一樣：**一份說明檔不該
  讓插件清單打不開**。
- `notes.json` 本身不會出現在插件清單（`.json` 不是合法插件 id，§2.2）。

### 2.5 讀取不建立資料夾

`plugin.list` 對不存在的 `plugins/` 回
`{ dir:'plugins', exists:false, plugins:[], notes:{}, dropped:[] }`，**不會**
`mkdir`（`lib/index.js:1848` 的 `plugin.list`）。這跟 `room.json`／`state.json`
是同一條規矩：**列表頁不是寫入點**。使用者第一次要放插件時自己建資料夾，
面板會給出那句提示（§5.5）。

### 2.6 上限（`lib/plugin.js:68` 的 `PLUGIN_LIMITS`）

| 項目 | 上限 | 作用在哪 |
|---|---|---|
| id 長度 | 40 | 檔名／節點設定 |
| `text` | 20000 字 | 超過截斷 |
| `input`／`upstream` | 60000 字 | 超過截斷（不是拒絕） |
| `game` 動作 | 24 個 | 多的丟掉並回報 |
| `log` | 20 行 × 300 字 | 多的丟掉 |
| `state` patch | 32768 bytes | 超過整份丟掉並回報 |
| `run()` 等待 | 5000 ms | 超時＝節點失敗（§3.2） |

⚠️ 這些數字**不是安全邊界**（安全邊界只有「路徑」與「權限」兩件事，§6）——
它們是防手誤：寫錯一個迴圈不要讓提示詞／run log 撐爆。

---

## 3. 模組契約

### 3.1 形狀

```js
// <酒館>/plugins/骰池.mjs
export const meta = { name: '骰池', desc: '一句話說明' } // 可選；v1 不讀（見下）
export async function run(ctx) {
  return {
    text: '…',              // 給下游／對話的文字（可空）
    state: { … },           // 選填：state patch（同 state.apply 的形狀）
    game: [ { action: 'adjust', … } ], // 選填：game 動作（同 game.apply）
    log: ['…'],             // 選填：只進 run log
  }
}
```

- **必要**：`export function run(ctx)` 或 `export async function run(ctx)`
  （同步回傳也可以，宿主半自己 `Promise.resolve()`）。
- **可選**：`export const meta = { name, desc }`。v1 **不讀它**：`plugin.list`
  不載入模組（§3.2），而 `plugin.run` 只在乎 `run`。形狀先定在這裡，是給 v2 的
  面板／編輯器用；現在寫了不會有副作用。
- **只收 ESM**：`import`／`export`；`require` 不在合約裡。
- **可以用** `node:` 內建模組與 `plugins/` 內的相對檔案（`./helper.mjs`）。
  **不要依賴 npm 套件**：酒館資料夾不保證有 `node_modules`，v1 也不替你安裝。
- **頂層程式碼在載入時執行**（`import()` 的語意）。所以：頂層不要做工作、
  不要留計時器；真正的邏輯放進 `run()`。
- **模組實例按「檔案＋mtime」快取**（§3.2）：同一版跨輪共用模組層變數。要在
  每輪重置的狀態，寫在 `run()` 裡面。

### 3.2 `ctx`（宿主半組好交給插件）

| 欄位 | 型別 | 內容 |
|---|---|---|
| `input` | string | 這一輪使用者說的話（截到 60000 字） |
| `upstream` | string | **直接上游**節點的非空文字，用 `\n\n` 接起來；沒有上游時＝`input`（跟其他節點同一條 `workflowUpstreamText()` 規則） |
| `config` | object | 這個節點 `config` 的複本。**含 `plugin` 這個鍵**（插件自己的 id）；其餘鍵是節點上的自訂參數（如 `bonus`）。只有純量：字串／數字／布林／`null`（存圖時 `normalizeConfig()` 已把巢狀丟掉並回報） |
| `state` | object | 這一間房 `state.json` 的**清洗後複本**（`emptyState()` 的形狀：`{scene, characters}`） |
| `game` | object | 這一間房 `game.json` 的**清洗後複本**（`emptyGame()` 的形狀：`{items, characters, log}`） |
| `character` | string | 房主角色卡 id——跟 `state.apply`／`game.apply` 的 `character` 參數同一個（舊路徑 `chats/<角色>/` 的那一層；房間的真實身分是 `room`） |
| `room` | string | 房間 id（已解析成真的資料夾名） |
| `now` | string | 執行開始的 ISO 時間字串 |

**唯讀複本，不是可寫的把手。** `ctx.state`／`ctx.game` 都是 JSON 深拷貝
（`lib/index.js:1885` 的 `plugin.run`）：插件改它**不會有效果**。要改就回傳
`state`／`game`。理由有兩個：

1. 直接把手上的物件交出去，等於繞過 `applyStatePatch()`／`normalizeGame()`
   的清洗——手寫程式寫出壞資料是常態，清洗器是唯一防線。
2. 兩份資料的**寫入時機**由宿主半決定（先 state、再 game，§4），插件不該有能力
   決定「先寫哪個、失敗了要不要寫第二個」。

### 3.3 回傳值

`run()` 可以回傳：

| 形狀 | 意義 |
|---|---|
| 物件 `{ text?, state?, game?, log? }` | 正常情況 |
| 一個字串 | 等同 `{ text: '那個字串' }`（最短路徑） |
| `undefined`／`null` | 什麼都不做（等同空物件） |
| 其他（數字、陣列…） | **這一顆節點失敗**——「它到底想幹什麼」沒有人猜得出來 |

物件裡的鍵一個一個清洗（`lib/plugin.js:196` 的 `normalizePluginReturn()`）：

| 鍵 | 接受 | 上限／清洗 |
|---|---|---|
| `text` | string | ≤20000 字，去頭尾空白 |
| `state` | object 或 `null` | 只認頂層 `scene`／`characters`（同 `state.apply` 的 patch）；值 `null`＝刪欄位；不認得的頂層鍵丟掉並回報；≤32KB，超過整份丟掉 |
| `game` | array | 動作物件陣列，交給 `game.apply`；≤24 個；**一個動作壞掉不影響其他動作**（`applyGameActions()` 逐條回報） |
| `log` | string[] | ≤20 行、每行 300 字；**只進 run log**，不進 `text`、不進對話 |

⚠️ 回傳值的清洗是**寬容**的（壞的部分丟掉並回報，不丟錯），因為插件是使用者
手寫的程式：一個手誤不該讓整輪對話消失。但**看不懂的整個形狀**會讓節點失敗，
因為那時候連「要丟掉哪一部分」都無法判斷。

### 3.4 執行合約（宿主半）

1. **載入在宿主半。** 瀏覽器半是手寫的 `__ModuleLoader__` bundle，不能
   `import()` 使用者的檔案；而且 `state.json`／`game.json` 的套用邏輯也在宿主半。
   所以 `run()` 在 DSH 行程裡執行（§6 的風險從這裡來）。
2. **按需載入＋mtime 熱重載。**
   `loadPluginModule()`（`lib/index.js:816`）先 `stat()` 拿到 `mtimeMs`，再
   `await import(pathToFileURL(file).href + '?v=' + mtimeKey)`。同一個 mtime 只
   載入一次（`Map` 快取）；檔案一改，下一個 mtime 就是新 URL。
   ⇒ **存檔即生效，不必重啟 `dsh web`**（`smoke.mjs` 有一條真的「改檔再跑」的斷言）。
   ⚠️ `mtimeKey` **不四捨五入**：有些檔案系統的 mtime 有小數，快速連存兩次可能落在
   同一毫秒，取整會變成偶發的「改了但沒生效」。
   ⚠️ `Map` 只省下重複 `import()`；每次改檔在 **ESM 的模組快取**裡仍會多一份
   （那是 V8 的行為，不是我們的快取長大）。單檔插件幾 KB，實務上不是問題。
   刪檔則在 `stat()` 那一步就失敗（「找不到插件」），快取不會讓已刪除的插件繼續跑。
3. **只 bust 入口檔。** query string 只加在入口 URL 上；插件自己相對匯入的
   子模組**不會**跟著重載（ESM 快取是照 resolved URL 的）。v1 的已知限制：
   要做熱重載就寫單檔插件，或改子模組後重啟宿主。
4. **載入 ＋ `run()` 合計最多等 5 秒**（`Promise.race`，`PLUGIN_LIMITS.timeoutMs`）。
   ⚠️ **載入也算在裡面**：模組的 top-level `await`（例如頂層去 fetch 一個不回話的
   主機）也是使用者的程式；只包 `run()` 的話，卡在載入時 `plugin.run` 會永遠不
   settle，而客戶端 15 秒後只會看到自己的逾時。
   ⚠️ 逾時**只保證「宿主不再等它」**，不保證它停了：同步的 `while (true)` 卡在
   執行緒上救不回來，逾時之後插件自己開的非同步工作也可能還在跑。合約是：
   插件不該留背景工作、不該用長迴圈；逾時是止血，不是沙箱。
5. **失敗＝那一顆節點失敗，整輪照跑。** 錯誤寫進 run log（節點的 `detail`），
   下游拿到**空字串**（跟 `docs/workflow-plan.md` §6.5 的失敗策略一致）。
   失敗的種類與可見訊息：

   | 情況 | 訊息（run log 看得到） |
   |---|---|
   | id 不合法 | `plugins/ 的插件 id 不合法（只收 <id>.mjs）` |
   | 檔案不存在 | `找不到插件：plugins/<id>.mjs` |
   | 載入失敗（語法錯誤等） | `載入插件失敗：<原始錯誤>` |
   | 沒有 `run` | `插件「<id>」沒有 export function run(ctx)` |
   | `run()` 拋錯／逾時（載入或執行）／回傳看不懂 | `插件「<id>」失敗：<原因>` |

7. **同一間房的寫入會排隊。** `plugin.run` 的「讀 state／game → 跑插件 → 寫回」
   整段在同一個佇列裡跑（`lib/index.js:790` 的 `withRoomWriteLock`，粒度＝酒館
   根目錄＋房間）。
   ⚠️ 沒有它，工作流同一層的兩顆 `plugin` 節點會同時讀到同一份舊快照、各自寫回
   整份檔案——後寫的蓋掉先寫的，而兩顆都回報成功（畫面上完全看不出來）。
   已知限制：`game` 節點／`judge` 的寫入**沒有**排進這把鎖（它們是 2.28／2.27
   的既有路徑）；「同一層混一顆 plugin ＋ 一顆 game」仍然是文件層的約定：
   會一起寫同一份資料的節點，接成上下游而不是並聯。

6. **插件與模型無關。** `ctx` 沒有模型或 session 的介面——插件硬要自己開
   HTTP 或子行程也做得到（它是使用者程式，§6），但**合約上不該**把模型呼叫塞進
   插件：要模型就用工作流節點（成本、模型選擇、串流都在圖上看得見）。插件只做
   **確定性的機制**：擲骰、查表、比較門檻、改數值。

---

## 4. 套用語意（一輪 plugin 節點到底做了什麼）

```text
plugin.run(id, config, input, upstream)
  → 讀 state.json／game.json（清洗後複本）→ 組 ctx
  → 等 run(ctx)（≤5 秒）
  → normalizePluginReturn()        // 壞掉的鍵丟掉並回報
  → applyRoomState(state patch)    // 先 state
  → applyRoomGame(game 動作)       // 再 game
  → 合成 text（空的：先用動作結果、再用「套用了 N 項」補一句）→ 回傳摘要
```

回傳摘要（`lib/index.js:839` 的 `runPluginNode()`）：

| 欄位 | 意思 |
|---|---|
| `plugin` | 收斂後的插件 id |
| `text` | 給下游的文字（已截斷） |
| `stateChanged` | 真的變了幾個 state 欄位（`applyStatePatch()` 的 `changed`；同值不算） |
| `gameChanged` | 成功的**會改檔**動作數（`applyGameActions()`：`read`／`check` 不算，`lib/game.js:640`） |
| `results` | 每個 game 動作的結果：`{ action, card, ok, text, data }`；`check` 的 `data.success` 在這裡。2.30 起**失敗的動作與判定結果會變成 `text`／`dropped`**（見下面第 3 條），所以客戶端的 run log `detail` 看得到；`results` 本身仍然只進當輪 `meta`，run log 的欄位沒有它——P1／P2 要補（見 `docs/rpg-simulator-plan.md` §2.2） |
| `state` | 套用後的 state 快照（沒有 patch 時 `null`）。客戶端拿它更新手上的 `stateRef`，同一輪後面的 `judge`／`system` 提示詞才看得到插件剛寫的值 |
| `log` | 插件自己寫的 log 行 |
| `dropped` | 被丟掉／失敗的部分（state patch 太大、game 不是陣列、動作超過 24、`game` 動作失敗…）的中文句子。**有上限**：不認識的 state 鍵最多報 8 條、壞掉的 game 動作最多報 8 條（回傳值可以是幾萬個鍵，不能讓它把 RPC 回應與畫面撐爆） |
| `ms` | **載入 ＋ `run()`** 的時間（不含套用） |
| `room` | 解析後的房間 id |

三條判斷：

1. **先 state、再 game，而且兩步在同一個保護區。**
   兩步互不讀對方，順序固定只是為了讓「失敗時哪一步算成功」有確定答案，
   run log 才可重現。前一步拋錯＝後一步不套用（錯誤記進 `dropped`）。
2. **寫檔失敗不吞掉文字。** 文字是這一輪的敘事，檔案是旁支——旁支壞掉不該讓
   整段消失（跟 `docs/ensemble-plan.md` §4 的 `state.write` 失敗同一條規矩）。
   ⚠️ 反面代價：套用失敗**不會**讓這顆節點失敗。如果插件又沒回文字，對話裡
   看不到任何訊息，只有 run log 的 `detail` 看得到原因。所以範例都建議把結果
   寫進 `text`；要「失敗一定要有人看見」的場合，插件自己回報（§7）。
3. **`text` 空的時後宿主會補**，順序是：
   1. **動作結果**（`game` 的每個動作都有一行文字；`check` 的「骰出 X：成功」就在
      這裡）——插件只回 `game` 動作、不寫台詞時，使用者還是要看得到結果；
   2. 都沒動作結果、但有變更 → 「（插件「<id>」套用了 N 項變更）」，N＝
      `stateChanged + gameChanged`；
   3. 什麼都沒有 → 這顆節點沒話說（不算失敗，跟 `input` 的語意一致）。
   理由：下游（`judge`／`output`）只看得到文字，不知道背後發生了什麼。

⚠️ **`run()` 自己看不到動作結果。** 回傳的 `game` 由宿主套用，結果不會回頭交給
`run()`；但**宿主會把它變成 `text`／`dropped`**（上表第 3 條），所以下游與 run log
看得到。要讓「判定結果」影響後續流程，仍然是工作流的事：用 `game` 節點接線，
或等 P2 的條件分支（見 `docs/rpg-simulator-plan.md`）。

---

## 5. 工作流 `plugin` 節點

### 5.1 節點形狀

```jsonc
{
  "id": "trust",
  "type": "plugin",
  "at": [720, 240],
  "config": {
    "plugin": "信任觸發",
    "//其他鍵": "原樣進 ctx.config；面板不為它們出表單（v1 手改 JSON）"
  }
}
```

- `config.plugin` 是唯一必要的鍵；空＝`validateWorkflow()` 警告「還沒填插件」
  （`lib/workflow.js:312`）。
- 其他鍵（如 `bonus: 2`）原樣進 `ctx.config`；只接受字串／數字／布林／`null`
  ——巢狀在**存圖時**就被 `normalizeConfig()` 丟掉並回報（`lib/workflow.js:132`）。
- **不呼叫模型**：沒有 session、沒有 `config.model`。在 plugin 節點上填
  `config.model` 會被 `validateWorkflow()` 警告「不會呼叫模型——model 不會生效」
  （`lib/workflow.js:363`），因為最難查的 bug 是「我填了模型，但它沒生效」。

### 5.2 它站在哪裡（這張圖是本文件的主場景）

```text
使用者輸入 ──→ 角色（cast）──→ 裁定（judge）──→ 機制插件（plugin）──→ 輸出（output）
                                              ↑
                                    條件／骰池／經濟／關係
```

- **裁定之後**：插件吃的是「裁定說發生了什麼」（`ctx.upstream`）；它要把後果
  落實成 `state`／`game`，不是重新裁定。
- **輸出之前**：只有 `output` 寫 `chat.jsonl`。插件接去 `output` 時，它的文字
  會以一則「系統」訊息寫進對話；接去 `judge` 時，它會變成裁定的輸入。
- 這兩種接法都合法，只是用途不同：
  ```text
  輸入 ─→ cast ─→ plugin（骰池：先算結果）──→ judge ─→ output     ← 提供判定給裁定
  輸入 ─→ cast ─→ judge ─→ plugin（信任觸發：落實後果）─→ output   ← 本文件主場景
  ```
- **插件不寫小說。** 它的文字應該是一兩句可放進對話的旁白／提示，或純資料變更；
  敘事留給 `judge`／`system`。理由：可重播、成本可見，而且不要讓插件變成
  「第二個模型」。

### 5.3 執行語意

- 上游文字＝`workflowUpstreamText()` 的結果：直接上游的非空文字以 `\n\n` 接；
  **沒有上游時是這一輪使用者的話**（跟其他節點同一條規則）。插件要區分的話
  看 `ctx.upstream !== ctx.input`（沒有上游時兩者相同）。
- 節點失敗策略同其他節點：失敗＝那顆失敗、下游拿空字串、整輪照跑。
  可預期的失敗：id 空、檔案不存在、載入失敗、沒有 `run`、`run` 拋錯／逾時、
  回傳看不懂（§3.4）。
- 不寫 `chat.jsonl`；要影響對話就接去 `output`。
- run log：一行（節點 id／type／`in`＝上游／`out`＝text／`detail`＝套用 N 項變更
  ＋插件 log＋`dropped`）。⚠️ **run log 不寫 `meta`**：`settle()` 的 `flush()`
  欄位只有 `node/type/at/ms/failed/detail/in/out/card`（`lib/client.js:3000`），
  `results` 留在這一輪的記憶體裡，不會落地。
- **一顆節點一個插件**；複雜流程＝串多顆。插件**沒有分支輸出**（v1 沒有
  `edge.port` 的消費端）——「條件 → 不同後果」寫在**一個插件的內部**
  （if/else 改不同的 `state`／`game`／`text`），圖上看起來仍然是一條線。
  真正的圖上分支是 P2（`docs/rpg-simulator-plan.md` §5）。

### 5.4 節點本身沒有「測試模式」

`plugin` 節點在真的送訊息、真的輪到它時才載入模組。預覽、面板、清單**都不會
執行它**（§6.2）。要在不動對話的情況下試插件，做法是「建一個只有 input →
plugin → output 的測試圖，送一句話，看 run log」——比在面板加一顆執行按鈕安全，
因為後者等於在 UI 上開第二個執行入口。

### 5.5 面板（🕸️ 工作流）

- 新增節點：節點列多一顆「🧩 機制插件」。
- 節點卡：標題＝插件 id（沒選＝「（還沒選插件）」），副標＝
  `呼叫 plugins/<id>.mjs（讀 state／game，回傳文字與變更）`。
- 右側設定：一個下拉選單，選項來自 `plugin.list`（打開工作流頁時讀一次；
  手動丟檔案後按「重新讀取」）；選項字＝`<id> — <notes.json 的一句話>`；
  清單裡沒有的 id 仍會顯示成「<id>（不在清單上）」，不會被默默清掉。
- 沒有任何插件時：面板直接給出「建 `plugins/`、放一個 `.mjs`
  （`export function run(ctx)`）」的提示。
- 自訂參數（`bonus` 之類）v1 **沒有表單**，手改 `workflows/<id>.json` 的
  `config`。理由：參數 schema 是 v2 的事（§10），沒有 schema 的表單只是把
  JSON 變成一堆猜。

---

## 6. 安全邊界（這一節要完整讀完）

### 6.1 執行位置：以使用者的權限，沒有沙箱

插件是**使用者自己寫的程式**，在 DSH 行程裡執行：

- 它可以讀寫**這個作業系統使用者能碰到的任何檔案**（不只酒館）。
- 它可以 `node:child_process` 開行程、可以發網路請求、可以讀環境變數。
- **沒有沙箱、不經審批**：你按下送訊息、圖跑到那一顆節點，它就會跑。

這不是「還沒做」，是 v1 的定位：**插件＝你放進自己資料夾的 shell script**，
信任等級跟你的其他程式相同。誰不該放進去：來路不明的 `.mjs`（§6.5）。
為什麼 v1 不做沙箱、v2 才做：見 §8 與 §10。

### 6.2 三條實際防線（是「收斂入口」，不是沙箱）

1. **路徑收斂。** 載入的唯一入口是
   `workspace.resolveWithin('plugins', pluginFileName(id))`（`lib/index.js:1885`）：
   `pluginFileName()` 先驗 id，`resolveWithin()` 再擋 `../` 跳出酒館
   （`lib/workspace.js:767`）。**specifier 是變數的動態 `import()` 只出現在
   `loadPluginModule()` 一支**——`verify.mjs` 的零依賴掃描只認靜態 import 與
   字面量的動態 import，所以 2.30 補了一條**正面檢查**：`lib/` 底下變數
   specifier 的動態 `import(` 必須恰好一次、而且在 `index.js`（掃描前會先去
   註解，不然文件裡解釋它的句子會被自己抓到）。這一條把「例外」釘成
   「只有這一個例外」。
2. **按需載入＋清單不執行。** `plugin.list` **只讀檔名與 `notes.json`**，
   不載入模組（`lib/index.js:1848`）。理由：載入＝執行頂層程式碼＝副作用；
   列表頁、下拉選單、設定面板都不該有副作用。真正的 `run()` 在節點真的輪到
   時才跑。
3. **唯讀複本＋清洗器。** `ctx.state`／`ctx.game` 是深拷貝；效果只能經
   `state`／`game` 回傳值、再由 `applyStatePatch()`／`applyGameActions()` 清洗
   後寫檔（§3.2、§4）。⚠️ 這只保證「回傳 patch 的那條路」乾淨：插件**自己**
   用 `node:fs` 寫檔是攔不住的（回到 6.1）。

### 6.3 誰會寫這個檔案

- **使用者本人**：用任何編輯器寫 `<酒館>/plugins/<id>.mjs`。
- **使用者授權的主 agent**（例如這個 repo 的 coding agent）：替使用者寫檔。
  這是刻意保留的第二條路——使用者說「幫我加一個骰池插件」，agent 可以寫檔，
  因為使用者看得到、改得動、刪得掉，而且工作流只會在**使用者自己按下送訊息**
  時載入它。
- **酒館 persona session 的模型不行**：Agent 面會用 `ctx.tools.restrict()` 把
  酒館 session 的檔案類工具遮罩掉（`lib/agent.js:728`；理由見
  `docs/implementation-spec.md` R12）。所以角色扮演對話裡的模型**不能**在對話
  中自己寫外掛、再讓下一輪載入——那不是「角色能動手」，那是「角色能改自己的
  權限」。
  ⚠️ 這條防線遮的是**工具**，不是 OS 權限；使用者若自己把工具開回去，這條就
  不存在了。

### 6.4 怎麼停用

**刪檔，或把節點從圖上拿掉。** 沒有 `enabled` 旗標、沒有停用清單。

- 刪檔：下一輪節點失敗，run log 說「找不到插件」——**看得見**，不會安靜地
  少一個效果。
- 從圖上拿掉：那一輪不再執行；檔案還在，清單看得到，其他圖還能用。
- 為什麼不做旗標：多一個要同步的狀態（檔案在、旗標開、可是清單顯示停用？），
  而且「停用」的語意跟「刪檔」幾乎一樣。刪檔是最誠實的停用。

### 6.5 已知風險（誠實列出，不粉飾）

| 風險 | 現況 | 什麼時候解 |
|---|---|---|
| 同步無限迴圈（`while (true) {}`）會卡住 DSH 行程 | 5 秒逾時**剪不掉同步程式**；這是 JS 的限制 | v2 沙箱（獨立行程才能真的中斷） |
| 下載別人的插件執行 | 沒有市場、沒有下載入口（§8）；但使用者自己複製貼上檔案擋不住 | 文件警告；不做自動化 |
| 插件直接寫檔破壞 state／game | 清洗器只管回傳 patch 的路，`node:fs` 直寫擋不住 | v2 權限（唯讀掛載／白名單 API） |
| 插件卡住時沒有「取消」 | 使用者取消整輪＝中止模型請求；插件的同步工作仍可能跑完 | v2 沙箱 |
| 模型／成本 | 插件沒有模型介面（硬要自己用 HTTP 接是它的自由，§6.1） | 合約上不做（要模型就用工作流節點） |

---

## 7. 三個範例

三個都可以直接貼進 `<酒館>/plugins/`，放好後在節點下拉選單按「重新讀取」就會
出現。每個都刻意很短——機制應該是一眼看懂的小程式，不是框架。

### 7.1 骰池判定（2d6 ＋ 修正 → 文字 ＋ `game` 動作）

```js
// plugins/骰池.mjs       節點 config：{ "plugin": "骰池", "bonus": 2 }
export const meta = { name: '骰池', desc: '2d6＋修正對抗 8' }

export async function run(ctx) {
  const bonus = Number(ctx.config.bonus ?? 0) || 0
  const a = 1 + Math.floor(Math.random() * 6)
  const b = 1 + Math.floor(Math.random() * 6)
  const total = a + b + bonus
  const ok = total >= 8
  return {
    // 判定結果自己寫進文字：插件看不到自己回傳動作的 results（§4）
    text: `骰池：2d6＝${a}＋${b}，修正 ${bonus}，總計 ${total} → ${ok ? '成功' : '失敗'}`,
    game: [{ action: 'adjust', card: ctx.character, stat: 'luck', delta: ok ? 1 : -1 }],
    log: [`2d6+${bonus}=${total} ${ok ? 'ok' : 'fail'}`],
  }
}
```

**示範什麼**：最簡單的「條件 → 效果」——判定在插件裡算，數值後果交給動作表。
`luck` 沒有上下界問題，所以文字不會跟套用結果打架（`hp`／`gold` 會被夾）。
要指定別的角色就把 `card` 換成 `ctx.config.card`（節點上的自訂鍵，手改
`workflows/<id>.json`）；沒填時用房主 `ctx.character`。

### 7.2 關係／信任觸發（`state` 條件 → 改場景 ＋ 旁白）

```js
// plugins/信任觸發.mjs      節點 config：{ "plugin": "信任觸發" }
export function run(ctx) {
  const boss = (ctx.state.characters ?? {})['老闆娘']
  if (boss === undefined) return { text: '' }                    // 這一場沒有她
  if (Number(boss.trust) < 0.5) return { text: '' }              // 條件未到＝什麼都不做
  if (ctx.state.scene?.flags?.backdoor === true) return { text: '' } // 只觸發一次

  return {
    text: '老闆娘把後門的鑰匙推到你面前：「從這裡走。別讓我後悔。」',
    state: {
      scene: { location: '後門走廊', tension: 0.7, flags: { backdoor: true } },
      characters: { 老闆娘: { mood: '下定決心', flags: { gaveKey: true } } },
    },
    log: ['信任 ≥ 0.5：後門開啟'],
  }
}
```

**示範什麼**：這就是使用者說的「中間沒連接」的補法——**同一個檔案裡有條件與
效果**。`state` 的形狀跟 `judge` 的 `[[state]]` patch 完全一樣，所以「模型裁定」
與「固定規則」可以改同一份資料，`scene.flags` 用來擋重複觸發（純量，一層）。

### 7.3 回合結算（套 `turn` ＋ 回報到期效果）

```js
// plugins/回合結算.mjs      節點 config：{ "plugin": "回合結算" }
export function run(ctx) {
  const rows = []
  let expiring = 0
  for (const [card, one] of Object.entries(ctx.game.characters ?? {})) {
    for (const effect of one.effects ?? []) {
      const left = Number(effect.turns) || 0
      rows.push(`${card}：${effect.desc || effect.id}（剩 ${left} 回合）`)
      if (left <= 1) expiring += 1
    }
  }
  return {
    text: rows.length === 0
      ? '這一回合沒有生效中的效果。'
      : '回合結算：' + rows.length + ' 個效果' + (expiring > 0 ? '，其中 ' + expiring + ' 個本回合到期' : '') + '\n' + rows.join('\n'),
    game: [{ action: 'turn', all: true }],   // 套用 delta、turns −1、到期移除
    log: ['turn：' + String(rows.length) + ' 個效果'],
  }
}
```

**示範什麼**：「回合」不是一個新狀態，而是「`turn` 動作 ＋ 一句回報」——
結算規則（delta、turns、到期移除）已經住在 `lib/game.js`，插件只負責決定
**什麼時候**結算、以及把結果講給下游聽。`turn` 沒填 `card` 時，宿主半用房主
（`applyRoomGame()` 的 `defaultCard`）；`all:true` 對所有角色結算。逐條的 delta 文字在 `results`（那一輪的
記憶體；v1 不落地），插件自己算的 `expiring` 用來寫出人類看得懂的那一句。

---

## 8. 明確不做（避免膨脹）

| 不做 | 為什麼 |
|---|---|
| **沙箱／權限模型** | 沙箱要獨立行程＋可中斷的逾時＋能力白名單，是 v2 的一整個工作包；半套的沙箱比沒有更危險——使用者會以為它安全，然後把別人的 `.mjs` 丟進來（§6） |
| **插件市場／自動下載／自動更新** | 信任模型建立在「你自己寫的」；有了下載入口，就變成「跑陌生人的程式」。這個 repo 不承擔那個審核責任 |
| **AI 自動生成插件後自動執行** | 生成與執行之間要有一個人看過。不然等於給對話模型一條任意執行的通道——跟 R12 遮罩工具是同一個理由 |
| **列表頁載入模組取 `meta`／描述** | 載入＝執行頂層程式碼＝副作用。描述改用 `notes.json`（它是**資料**，不會執行） |
| **工作流以外的呼叫點**（Agent 面、UI 直接呼叫插件） | 插件是「圖上的一個動作」。開放第二個入口＝第二套工具系統，跟 R12「酒館工具要刻意決定」相撞 |
| **插件之間互相呼叫／事件總線** | v1 沒有跨插件契約。要共用就寫進 `state.flags` 或酒館裡的檔案——讓資料層負責，才能被看到、被清洗、被重播 |
| **插件內呼叫模型** | 插件沒有 session；要模型就用工作流節點。成本、模型選擇、串流都該留在圖上（`docs/rpg-simulator-plan.md` §4 的每節點模型） |
| **停用旗標（`enabled:false`）** | 刪檔或拿掉節點就是停用；多一個要同步的狀態更難懂（§6.4） |

---

## 9. 測試要釘住的事

本輪的分工（純函式與宿主半分開，因為後者需要真的檔案與 HTTP）：

| 檔 | 測什麼 |
|---|---|
| `test-plugin.mjs` | `lib/plugin.js` 的純函式：id／`notes`／清單條目／回傳值清洗／檔名／**上限與 getter 防護**。**不碰檔案系統、不載入 `.mjs`** |
| `smoke.mjs` ⑩ | `plugin.list`／`plugin.run` 走真的 HTTP：真的建立 `plugins/`、真的載入 fixture 模組、真的改 state／game、**改檔熱重載**、**動作結果與失敗原因看得到** |
| `test-client.mjs` ⑭ | 工作流的 `plugin` 節點：不呼叫模型、參數傳對、失敗不中斷整輪、run log；**面板清單／選單**、**清單讀失敗的降級** |
| `test-workflow.mjs` | `plugin` 進 `NODE_TYPES`／計畫；id 不合法、沒填插件只警告；**驗證與執行用同一套 id 規則** |

要釘住的事：

1. **id 驗證**：中文／英數／`.`／`-` 合法；空、41 字、空白、`/`、`..`、
   開頭 `.`、結尾 `.`、`.json` 結尾不合法；`骰池` 與 `骰池.mjs` 收斂成
   同一個 id；不是字串回空字串（不丟錯）。
2. **`notes.json`**：非物件、非法鍵、非字串值 → 丟掉並回報，清單照開；
   沒有這個檔不是錯；`notes.json` 本身不出現在清單。
3. **回傳值清洗**（`normalizePluginReturn()`）：字串簡寫、`undefined`、
   `text` 非字串、`state` 非物件、`state` 未知頂層鍵、`game` 非陣列、動作超過
   24 個、`log` 超過 20 行、patch 超過 32KB → 各自丟掉並回報，**不丟錯**；
   回傳數字／陣列 → `ok:false`（節點失敗）。
4. **路徑**：`pluginFileName()` 只由合法 id 組出 `<id>.mjs`；不合法 id 回空字串
   （呼叫端就不會 `resolveWithin`）；`../../逃出去` 到宿主半也必須被 id 驗證
   擋掉（smoke ⑩ 有這一條）。
5. **不存在的資料夾**：`plugins/` 不存在 → 空清單、`exists:false`、**資料夾
   沒有被建立**（讀取不建檔）。
6. **`plugin.list` 不執行模組**：`plugins/` 放一個頂層就 `throw` 的 `.mjs`，
   `plugin.list` 仍要成功，而且壞模組照列（執行時才回報）。**這是這一節最重要
   的一條**——它釘住「列表頁沒有副作用」。（更嚴格的版本：頂層 `writeFileSync`
   一個標記檔，斷言它不存在；現在用 throw 已經足以證明「沒有載入」。）
7. **熱重載**：同一個 `.mjs` 改內容（不同 mtime）→ 下一次 `plugin.run` 是新版。
   招牌行為不可以沒有斷言（`smoke.mjs` ⑩）。
8. **動作結果的能見度**：插件只回 `game` 動作（不寫台詞）時，`text` 要看得到
   判定結果；動作失敗時，失敗原因要在 `text`／`dropped`／`results` 裡
   （`smoke.mjs` ⑩）。
9. **清洗器的上限**：五萬個未知 state 鍵、五萬格稀疏 `game` 陣列 → `dropped`
   最多十幾行且快速回傳；回傳物件的 getter 丟錯 → `ok:false` 並保留原因
   （`test-plugin.mjs`）。
10. **面板降級**：`plugin.list` 失敗（舊宿主 `unknown op`）時，面板要說
    「讀不到（請重啟）」，不是「還沒有插件」（`test-client.mjs` 14q2）。
11. **每節點模型的思考強度**：目錄裡沒有的等級要在送出前失敗，錯誤要說出合法值
    （`test-client.mjs` 9o）。
7. **失敗路徑**：不存在的插件、沒有 `run`、`run` 拋錯 → `ok:false`，訊息要說
   哪個插件／哪種問題；同步 `run()` 回傳字串也可以。
8. **逾時**：非同步永不 resolve 的 fixture → 約 5 秒後失敗。⚠️ **目前還沒有測**
   （測一次要真的等 5 秒）。要釘住的是真上限，所以不要把它改成可注入的假時鐘；
   接受這一條是全套測試裡最慢的一條。
9. **真的套用**：fixture 回傳 `state`（含 `null` 刪欄位）＋ `game` 的 `adjust`；
   事後 `state.read`／`game.read` 真的變、`stateChanged`／`gameChanged` 數對；
   只回 `read`／`check` 時**不寫檔**（mtime 不變）。
10. **`plugin` 節點**：不呼叫模型（沒有開 session）、`input`／`upstream`／
    `config`／`character`／`room` 都傳對（含「沒有上游＝使用者這句話」的
    fallback）、失敗不中斷整輪、下游拿到空字串、run log 的 `detail` 有套用數
    與插件自己的 `log`；沒填 `plugin` 在客戶端就失敗（不要送到宿主半才炸）。
11. **跨半 op 契約**：`plugin.list`／`plugin.run`／`model.select` 在宿主半 routes
    與客戶端都出現；未知 op 仍然失敗；零依賴檢查仍綠（變數 specifier 的動態
    `import()` 只准在 `loadPluginModule()` 一支）。

## 10. 分期

| 期 | 內容 | 判斷 |
|---|---|---|
| **v1（2.30.0，本輪）** | `lib/plugin.js`（純函式）＋`plugin.list`／`plugin.run`＋`plugin` 節點＋設定面板＋`notes.json`＋§9 的測試 | 先把「一個檔案＝一種動作」跑通；不做沙箱，安全靠 §6 的定位與文件 |
| **v2** | 沙箱（獨立行程／worker：逾時可中斷、能力白名單、唯讀的 `state`／`game` 快照） | 唯一能解 §6.5 前三條的東西；值得一個獨立的工作包，不是順手做 |
| **v2** | 插件參數 schema（節點 config 宣告型別／預設值，面板出表單） | v1 手改 JSON 可以活；沒有 schema 的表單只是猜 |
| **v2** | UI 編輯器（在面板裡建立／編輯 `.mjs`，存檔後仍要「下一輪才生效」） | 編輯器必須在沙箱之後：它會讓「什麼都能寫」變成「在 GUI 裡什麼都能寫」 |
| **v2** | `meta` 讀取（清單顯示 `name`／`desc`） | 要能「載入但不信任」，所以排在沙箱後；現在用 `notes.json` 就夠 |
| **v2** | 子模組熱重載（改 `./helper.mjs` 也生效） | v1 的已知限制（§3.4-3）；單檔插件已經覆蓋大部分用法 |

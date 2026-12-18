# RPG 模擬器：缺口檢視與路線圖（2.30.0）

> **2026-12-14（2.31.0）更新**：先做了「文字冒險工作台」的房間 UI 重整
> （遊玩／導演分層、舞台 HUD、劇本層 `story.json`、角色資料與物品目錄編輯、
> run log 檢視 UI、角色單獨交談）。劇本層只做到**手動換幕**——條件進場、
> 自動換幕仍屬 P4。**P1（`judge` ↔ 數值閉環）仍是下一個工作包**，沒有被這一版取代。
> 詳細取捨見 `docs/adventure-console-plan.md`。
>
> **2026-12-14（2.32.0）追加**：「工作樓」統一改回「工作流」；酒館頁的
> 「🎲 建立示範遊戲」會建立村長阿福 NPC＋新手村／第一關兩幕＋物品數值＋工作流
> （`tavern.demo`）。NPC 的場景範圍目前寫在劇本的 `cast`／`notes`，**不是硬性節點鎖**。
>
> **2026-12-14（2.33.0）追加**：`dispatch`（智能分派）節點——用小型路由模型把
> 玩家輸入按時間分成不同角色的 directive，角色依序收到不同提示詞。它是路由，
> **不是條件分支**；P1 仍是下一個工作包。契約見 `docs/dispatch-plan.md`。
>
> **這份文件是檢視，不是感想。** 每一條「缺」都附程式碼位置；行號只是導覽，
> 程式碼改了以後以**函式名**為準。
>
> 用途：回答「使用者要的 RPG 模擬器，離現在的酒館還差什麼、先補哪一塊」。
> 這裡**不重複規格**——格式在各自的契約文件（`docs/workflow-plan.md`、
> `docs/ensemble-plan.md`、`docs/game-plan.md`、`docs/plugin-plan.md`）；
> 這一份負責**排序與理由**。
>
> 撰寫時間：2026-12-08（2.30.0）。這一輪同時做了三份審計（工作流執行器／
> 機制連結／DSH 的模型與插件能力），本文件是它們的合流。

---

## 0. 使用者的原話與拆解

> 目標是模擬角色扮演遊戲，可能會寫劇本可能會寫機制…框架好像七七八八了，
> 但總覺得中間的機制沒有連接得很好，工作流就是這裏欠缺的地方。
> 需要一些東西：能夠動態轉用模型的能力、寫插件的能力等等。

四件事，現在的答案與位置：

| # | 要的東西 | 2.30.0 的答案 | 還缺什麼 |
|---|---|---|---|
| 1 | **寫劇本** | 2.31 起有 `story.json`（章節／目標／節拍）＋ 手動換幕 | 條件進場、自動換幕、分支（見 §5 P4） |
| 2 | **寫機制** | `plugin` 節點 ＋ `<酒館>/plugins/<id>.mjs`（`docs/plugin-plan.md`） | 規則層 `when → then`（P3） |
| 3 | **中間沒連接好** | 插件是「裁定之後、輸出之前」的第一個通用接點 | 三個寫入端仍互不相通（§2）；圖上沒有條件分支（P2） |
| 4 | **動態轉用模型** | `cast`／`discuss`／`judge`／`system` 的 `config.model`＋`config.effort`（§4.2） | 成本／用量顯示不在這條線上 |
| 5 | **寫插件的能力** | 已完成（本輪） | 沙箱、參數 schema、編輯器＝v2（`docs/plugin-plan.md` §10） |

**一句話結論**：資料層、節點、UI 的**位置**都有了；缺的是「什麼東西能改什麼」。
`judge` 只寫 `state`、`game` 只寫 `game`、`output` 只寫對話，三者唯一的交會是
**節點之間的文字**——所以數值與狀態只能被描述，不能被當成因果。遊戲機制要的
是因果（「信任夠了 → 開門」），而現在的圖只能表達「文字流過去」。

---

## 1. 資料層現況（先確認：住處都有了）

```text
<酒館>/
  tavern.json              酒館設定
  rooms/<room>/            一間房＝一個資料夾（2.8 起，身分是 room id）
    room.json              房主／成員／session／這一房用哪張圖
    chat.jsonl             對話（唯一真相，一行一則）
    state.json             這一場的「現在」：scene 六格＋每角色 mood/intent/…
    game.json              裝備／數值／背包／效果（物品目錄也在這裡）
    runs/<runId>.jsonl     這一輪每個節點一行（可丟）
    memory/*.md            房間記憶
    art/                   房間插圖
  workflows/<id>.json      工作流的圖（酒館層）
  worldbooks/              世界書
  plugins/                 機制插件（2.30 新增；`docs/plugin-plan.md`）
```

| 資料 | 形狀 | 誰寫 | 誰讀 |
|---|---|---|---|
| `state.json` | `{scene:{location,time,weather,mood,tension,plot,flags?}, characters:{卡:{mood,intent,plot,trust,goal,secret,status,flags?}}}`；純量、`trust` 是 0–1 單向純量（`lib/state.js:55`／`:58`） | `judge` 節點（`state.apply`，`lib/client.js:3340`）＋工作流右側狀態欄 | Agent 面每請求注入該角色摘要（`lib/agent.js:498`）；`judge` 提示詞；🪞 面板 |
| `game.json` | `{items, characters:{卡:{base, equipment, inventory, effects}}, log}`；派生值不落地（`docs/game-plan.md` §2） | `game` 節點（`game.apply`，`lib/client.js:3406`）＋🎒 裝備欄 | Agent 面每請求注入該角色裝備摘要（`lib/agent.js:504`）；`game.read` 節點；🎒 面板 |
| `chat.jsonl` | SillyTavern 格式，一則一行 | 工作流裡**只有 `output` 節點**會寫（`room.append`，`lib/client.js:3699`；沒有工作流的單人對話也是同一支 op） | Agent 面（session 歷史）、對話頁、匯出 |
| `runs/<runId>.jsonl` | 每節點一行：`{node,type,at,ms,failed,detail,in,out,card}`（沒有 `seq`、沒有 `meta`） | 執行器（`run.append`，`lib/client.js:3001`） | **客戶端沒有讀它**（後端 `run.list`／`run.read` 已有，見 P2） |
| `worldbooks/*.json` | ST 格式條目 | 使用者／世界書面板 | Agent 面（觸發後接進使用者訊息） |
| `memory/*.md` | 房間記憶 | Agent 面／記憶面板 | Agent 面（每請求注入） |
| `plugins/<id>.mjs` | 使用者寫的 ESM 模組 | 使用者（或授權的主 agent） | 宿主半，按需載入（`docs/plugin-plan.md`） |

⚠️ **注意「誰寫」那一欄**：`state.json` 與 `game.json` **沒有任何共同的寫入端**，
`chat.jsonl` 也只有 `output` 會寫。三個寫入端之間沒有箭頭——這就是下一節。

---

## 2. 三個寫入端互不相通（核心缺口）

### 2.1 `judge`：只寫 state，讀不到 game

- 提示詞由 `workflowJudgePrompt()` 組（`lib/client.js:2718`）：使用者這句話、
  上游公開文字、上游**內心**、`workflowStateBrief()` 的狀態、房間圖清單、
  裁定規則、輸出格式。
- 輸出格式那一段（`lib/client.js:2753-2769`）列出的合法欄位**全部是 state**：
  `scene.location／time／weather／mood／tension／plot` ＋ 角色
  `mood／intent／plot／trust／goal／secret／status／flags`。
- 寫回只有 `rpc('state.apply')`（`lib/client.js:3340`）。

⇒ 裁定者**不知道**任何數值：不知道他 hp 剩 2、不知道他裝備了什麼、不知道
判定剛剛成功還是失敗。它只能從文字推測「看起來快撐不住了」。反過來，數值層
也不知道裁定說「他被砍倒」——`game.json` 的 `hp` 還是 18，下一輪 Agent 面照樣
把「生命 18／20」貼給模型看。**兩份真相各自演化**，這是使用者看到「設定了一套
數值，但劇情好像不知道」的直接原因。

### 2.2 `game`：只寫 game；判定結果沒有下游

- `game` 節點把一個動作交給宿主半（`rpc('game.apply')`，`lib/client.js:3406`），
  回傳後放進 `meta = { game, results }`（`lib/client.js:3412-3422`）。
- `results` 裡有結構化結果；判定（`check`）的 `success` 在
  `result.data.success`（`lib/game.js:584-586`）。
- **沒有任何下游消費者**：`judge` 從上游只讀文字、`meta.thoughts`、`meta.pieces`、
  `meta.media`；`metas[...].results` 在 `lib/client.js` 沒有被讀的地方。
  節點的文字（「…成功」）會流去下游，**結構化的 `success` 不會**。
- **而且它沒有落地**：`settle()` 只把 `meta` 放進當輪的記憶體 `metas`
  （`lib/client.js:3034`），`flush()` 寫進 run log 的欄位沒有 `meta`
  （`lib/client.js:3000`）。所以這一輪跑完，`results` 就沒了——比「沒有消費者」
  更糟：連事後要補查都查不到。

⇒ 「判定成功走這條線」做不到——圖上沒有地方可以接 `success`。現在唯一能做的是
把「成功／失敗」寫進文字，讓下游的模型自己遵守（而模型不一定遵守）。

### 2.3 橋做了一半：`gameBrief(..., {all:true})` 從來沒被呼叫

`lib/game.js:395` 的 `gameBrief(game, options)` 有兩條分支：

- `{ card }`：給單一角色看的摘要（「# 你的裝備與數值（只有你看得到）」）；
- `{ all: true }`：給裁定者看**所有人**的數值（「# 這一場的裝備與數值」）。

兩個呼叫端都只給 `{card}`：`lib/agent.js:504`（角色自己的摘要）與
`lib/game.js:500`（`game.read` 動作）。**`all:true` 這條分支一次都沒有被呼叫過**
——它是為「裁定者看得到數值」先寫好的，橋的另一半沒有接。這是 P1 第一個要接的線，
不是新功能。

### 2.4 `output`：只寫 `chat.jsonl`

`output` 節點透過 `room.append` 寫對話（`lib/client.js:3699`），不碰 `state`／`game`
（`docs/workflow-plan.md` §6.4 的合約）。這條本身是對的——不然模型會把「內心」
唸出來——但它的代價是：**對話是唯一所有人都看得到的東西**，其他兩份資料都靠
「有人記得去讀」才會被看見。

### 2.5 症狀對照表

| 使用者會看到的症狀 | 根因 | 現在只能怎麼繞 |
|---|---|---|
| 裁定說「一刀砍倒」，下一輪生命力還是 18 | `judge` 寫不到 `game` | 圖上多一顆 `game(adjust)` 節點，自己算要扣多少 |
| 「判定成功／失敗」只能靠文字，圖不能分岔 | `success` 沒有結構化消費端 | 把結果寫進 `text`，讓下游模型自己遵守（不保證） |
| 裝備了鐵劍，劇情完全沒反應 | `game` 的改變沒有「事件」層 | 本輪：用 `plugin` 節點讀 `ctx.game` 回一段文字 |
| 規則要靠模型記得 | 沒有 `when → then` | 本輪：寫成插件（每一輪開跑都評估） |
| 回合／時間推不動 | 沒有回合計數器；`scene.time` 是自由字串（`lib/state.js:55`，只截到 600 字） | 手動放一顆 `game(turn)` |
| 同一張卡有兩個「她」（對話說的 vs 數值說的） | state／game 各寫各的，沒有交叉檢查 | 自己看 🪞／🎒 面板對照 |

### 2.6 為什麼不能「把數值寫進提示詞，叫模型自己算」

看起來最省事的解法是：把 `game.json` 貼進 `judge` 的提示詞，叫它自己扣血、
自己記背包。這條路**已經被 `docs/game-plan.md` 否決過一次**，理由不變：

- **提示詞是建議，數值是事實。** 模型可能算錯、可能忘記、可能為了劇情方便
  忽略數字；而「物品不能無中生有」「脫裝備要還原」是**守恆規則**，不能靠機率。
- **成本**：每一輪把完整數值貼進去，等於多一份上下文；`game-plan.md` §0 的
  目標正是「模型每一輪只讀摘要，不是靠它記得三小時前撿到什麼」。
- **可驗證性**：檔案寫入有 `changed` 數字、有 run log；模型算的數字沒有。

所以「機制」要落在**工具／插件**：模型只負責裁定「發生了什麼」，數字由
`state.apply`／`game.apply` 的確定性規則算。本輪的插件節點就是這個方向的
第一個通用接點（§4.1）。

---

## 3. 缺口矩陣（哪一層、缺什麼、影響哪個症狀）

| 層 | 已經有 | 缺 | 影響 | 期 |
|---|---|---|---|---|
| **資料層** | `room.json`／`chat.jsonl`／`state.json`／`game.json`／`runs/`／`worldbooks/`／`memory/`／`plugins/`；每一種都有清洗器與「讀取不建檔」規矩 | `rules.json`（規則）、`scenes.json`（劇本／場景）、關係矩陣、回合計數 | 狀態只能被描述，不能被規則驅動 | P3／P4 |
| **提示詞層** | Agent 面每請求注入狀態摘要＋裝備摘要（`lib/agent.js:498`／`:504`）；`judge` 注入全部狀態＋內心＋房間圖 | `judge` 讀不到 `game`；`gameBrief(all)` 沒人呼叫；模型的結構化輸出只有 `[[state]]` | 裁定與數值分歧（§2.1） | **P1** |
| **工作流層** | DAG 執行（`lib/workflow.js:408` 的 `topoOrder()`）、同層並聯、失敗不中斷整輪、run log；`plugin` 節點（本輪） | 條件分支（`edge.port` 沒有消費端，`lib/workflow.js:224-233` 只保留）、`tool`／`history`／`merge`／`director` 型別、`onError: stop` | 「成功走這條線」做不到 | **P2** |
| **遊戲層** | 裝備／背包／派生值／`adjust`／`add`／`use`／`equip`／`unequip`／`turn`／`check`（`docs/game-plan.md` §3）；`check` 是確定性的 | 等級／經驗／技能；關係矩陣（現在只有單向 `trust` 純量）；一致性檢查；回合計數 | RPG 的「成長」與「關係」只有一維 | P4／P5 |
| **模型層** | 房間層模型 chip（session 級 `selectModel`，`lib/client.js:19380`）；本輪每節點 `config.model`＋`config.effort` | 成本／用量按節點呈現；模型失敗的降級策略 | 貴的模型只能自己克制 | 不在 P1–P5（先看用量再說） |
| **UI 層** | 畫布、拉線、加刪節點、狀態欄、裝備欄、插件面板（本輪） | **run log 檢視**（後端已有 `run.list`／`run.read`，`lib/index.js:1834-1838`；客戶端 0 次呼叫）、**執行高亮**（`onNode` 只 `render()`，`lib/client.js:20552`）、**重播**、**畫布縮放**、**圖庫管理**（`workflow.list`／`workflow.delete` 宿主半有，客戶端沒用） | 使用者看不到「這一輪為什麼慢／哪一顆壞了」 | P2／P5 |

⚠️ 一句話：**缺口不在「資料住哪」，在「誰能改誰」與「改完誰看得到」**。

---

## 4. 本輪 2.30.0 補了什麼（照實寫，不誇大）

### 4.1 機制插件（第一個通用接點）

- `plugin` 節點＋`<酒館>/plugins/<id>.mjs`：使用者自己寫一個 ESM 模組，工作流就多
  一種動作。它**不呼叫模型**，讀這一間房的 `state`／`game`（唯讀複本），回傳
  文字與變更（`state` patch／`game` 動作）。完整契約見 `docs/plugin-plan.md`。
- 站點：**裁定之後、輸出之前**。裁定說「發生了什麼」，插件把後果落實成
  `state`／`game`，或回一段旁白；`output` 仍然只寫對話。
- 為什麼說它是「中間的機制」第一個接點（三個理由）：
  1. **不改既有資料格式**：插件用的是 `state.apply`／`game.apply` 既有的清洗器
     與動作表，沒有新增第五種資料檔。
  2. **失敗面小**：一顆節點失敗＝那一顆失敗，整輪照跑；不會像改執行器那樣
     動到所有房間。
  3. **使用者自己就能加**：不用改 repo、不用重啟、不用 DSH bundle——這是
     「寫機制」這件事第一次不需要動程式碼庫。
- **它不是什麼**（避免誤讀）：
  - 不是圖上的條件分支——插件內部可以 `if/else`，但**圖上仍然是一條線**
    （沒有 `edge.port` 消費端，P2 才做）。
  - 不是模型——沒有 session、不能呼叫 LLM；它只做確定性機制。
  - 不是自動化——每一輪要圖真的跑到那顆節點才會執行，跟其他節點一樣。
- **2.30 審查後補的三件事**（都是「安靜失敗」的形狀）：
  - 插件回傳的 `game` 動作結果與失敗原因會變成節點的 `text`／`dropped`
    （否則「骰幾點、成功沒有」在畫面上完全消失）；
  - 插件套用後的 `state` 快照會回給客戶端，同一輪後面的 `judge`／`system`
    提示詞看得到新值；
  - 同一間房的 plugin 寫入排隊（`withRoomWriteLock`），
    同層兩顆插件不會互相覆蓋。`game` 節點／`judge` 的寫入仍未進鎖（既有路徑），
    會一起寫資料的節點請接成上下游而不是並聯。

### 4.2 每節點模型

- `cast`／`discuss`／`judge`／`system` 多了 `config.model`（`provider/model`）與
  `config.effort`。送 prompt 之前，透過宿主半的 `model.select` op
  （`lib/index.js:1906`）切換**那一顆 session** 的模型（`lib/client.js:2911` 的
  `applyWorkflowNodeModel()`）。
- **不動使用者 profile 的預設模型**：`model.select` 先記住 `agentDefaultModel`
  的目前選擇，選完再放回去（`lib/index.js:1906`）。理由：DSH 的模型 chip
  會把選到的模型存成**使用者預設**；工作流裡「裁定用強的、角色用便宜的」如果
  一路把預設帶走，是很糟的副作用。
  ⚠️ **誠實的邊界**：`agentDefaultModel.saveSelection()` 寫的是 profile 的
  **顯式覆寫**。如果使用者原本是「繼承部署預設」（沒有覆寫），我們還原時會寫下
  一份等於當下值的覆寫——之後部署改預設，這一台不會跟。v1 接受（工作流換模型
  本來就是使用者主動在用的功能）；真要完全無痕，得 DSH 提供「不寫預設」的
  select 入口（目前沒有）。
- 模型目錄解析：寫 `provider/model` 直接指定；只寫模型 id 會自動找 provider，
  **同名模型多於一個就讓那顆節點失敗**（不猜）。目錄讀不到＝那顆節點失敗，
  整輪照跑。**思考強度也會先對目錄驗**（`models[].reasoning.efforts`）：
  打錯字在送出前就回一行「合法值：low、medium」，不用等 DSH 的
  `UNSUPPORTED_REASONING_EFFORT`。
- `validateWorkflow()` 先警告「填了但不會生效」的形狀：非模型節點填 model
  （`lib/workflow.js:363`）、只寫模型 id、effort 沒 model、同一張卡被兩顆節點
  指定不同模型（`:375-390`，同一輪會互相蓋掉）。
- **誠實的邊界**：模型是 **session 級**的。節點切換之後會留在那顆 session
  （同一組合 10 分鐘內不重打）；沒填模型的節點**完全不碰**（零回歸）。但如果
  同一顆 session 先被有填的節點用過，之後沒填的節點會沿用——要「節點跑完切回
  房間模型」得每個節點多一次 op，v1 不做（見 §5 最後的三題）。

### 4.3 這一輪**沒有**補的（避免把路線圖誤讀成已完成）

- `judge` 仍然讀不到 `game`（P1）。
- 圖上仍然沒有條件分支／`onError: stop`（P2）。
- run log 仍然只有後端 op，沒有檢視 UI（P2）。
- 沒有 `rules.json`（P3）、沒有劇本／關係矩陣（P4）、沒有一致性檢查（P5）。

---

## 5. 路線圖 P1–P5（排序與理由）

**排序原則**（三條，之後每一期的位置都是照這三條排的）：

1. **先閉環，再擴張**：能讓「敘事 ↔ 數值」互相影響的優先。現在的圖可以表達
   文字流，不能表達因果；閉環是所有 RPG 機制的地基。
2. **先接線，再做規則**：規則層（`when → then`）的價值建築在「改得到資料」上；
   沒有 P1 的寫入橋，規則只能產生文字，等於多一層提示詞。
3. **便宜的 UI 先做**：後端已經有、只缺消費者的（run log、執行高亮）先做，
   因為它們讓前面幾期的效果**看得見**，除錯成本最低。

### P1（下一個工作包）——裁定 ↔ 數值閉環

**目標**：`judge` 看得到數值、寫得動數值。

- `judge` 提示詞多一段 `gameBrief(roomGame, { all:true })`——那個分支本來就是
  為這件事寫的（`lib/game.js:395-398`），只是沒有呼叫端（§2.3）。提示詞的位置
  接在狀態摘要後面（「這一場的裝備與數值」）。
- `judge` 輸出多一個 `[[game]]` 區塊（跟 `[[state]]` 同一套「從正文移除、壞行
  丟掉、回報在 run log」的規格）：
  ```
  [[game]]
  adjust 老闆娘 hp -3
  add 老闆娘 治療藥水 1
  use 老闆娘 治療藥水
  [[/game]]
  ```
  - **白名單：`adjust`／`add`／`use`**。不含 `equip`／`unequip`：物品守恆要回答
    「誰撿到、從哪撿到」，那是玩家／使用者的決定，不是裁定的權限。先讓裁定能
    扣血、給物品、用消耗品，已經覆蓋大部分戰鬥與交易敘事。
  - 上限（例如一輪 8 條）、壞行丟掉回報、不讓一顆壞動作讓整輪失敗。
- 套用順序：先 `state.apply`、再 `game.apply`（跟 `plugin` 節點同一條規則，
  `docs/plugin-plan.md` §4）。**這一輪要把 `results` 寫進 run log**——現在
  `flush()` 不寫 `meta`（`lib/client.js:3000`），結果一輪跑完就沒了；先讓它
  「留得下來」，P2 的條件分支才有東西可以吃。
- **驗收**：一輪裡「裁定砍中」→ `game.json` 的 `hp` 真的 -3；下一輪 Agent 摘要
  與 `judge` 都看到新的 hp；壞動作（物品不存在、動作打錯）只丟那一行、不失敗
  整輪；純函式 parser 測試＋client 整合測試。

**為什麼是 P1**：最像使用者說的「中間沒連接」，而且成本最低（只動提示詞＋
一個 parser＋一條套用路徑，全部沿用既有清洗器）。玩家感知也最強：裁定說砍中，
數字就真的掉。反而 P2 的分支在沒有 P1 時**沒有值得分支的東西**（判定結果沒有
下游、數值也接不進敘事）。

### P2——條件分支 ＋ `onError: stop` ＋ run log 檢視 UI ＋ 執行高亮

- **條件分支**：`edge.port` 在 `normalizeWorkflow()` 已經**保留**（不清洗，
  `lib/workflow.js:224-233` 的註解直接寫「工具節點會用到它」）。缺三件事：
  1. 一個會產生 `ok`／`fail` 的節點型別（`tool`，或先沿用 `game.check` 的
     `data.success`）；
  2. 執行器「依 port 決定下游吃不吃這條線」；
  3. UI 的兩種輸出埠與拉線限制。
- **`onError: 'skip' | 'stop'`**：`docs/workflow-plan.md` §6.5 寫「可設定」，但執行器
  只有 skip（`broke()` 把節點標失敗、下游拿空字串；`grep onError lib/` 沒有命中）。
  條件分支的配套——一條線的來源失敗時，不能安靜地掉到另一條。
- **run log 檢視 UI**：後端 `run.list`／`run.read` 已經存在（`lib/index.js:1834-1838`），
  客戶端**一次都沒呼叫**（`grep 'run.list' lib/client.js` 沒有命中）。先做「看得到」：
  列出最近幾輪、點一輪看每節點的 `in`／`out`／`ms`／`detail`。重播留 P5。
- **執行高亮**：執行器每個節點完成都呼叫 `onNode({...})`（`lib/client.js:3035`），
  但送訊息那一條只傳 `onNode: function(){ render() }`（`lib/client.js:20552`）——
  沒有存任何 per-node 狀態。UI 只缺消費。

**為什麼 P2 在這個位置**：它是「把 P1 的結果接進圖的因果」——沒有分支，P1 的
`success` 與 `[[game]]` 只能靠文字間接影響，閉環只做了一半。兩件 UI 是順手
（後端已經有了），而且它們讓 P1／P2 的效果看得見。

### P3——`rules.json` 規則層（when → then）

- 形狀草案（動工時再定案；先定「資料、不是程式」這件事）：
  ```jsonc
  {
    "version": 1,
    "rules": [
      {
        "id": "信任過半開後門",
        "when": { "all": [ { "path": "characters.老闆娘.trust", "gte": 0.5 },
                           { "path": "scene.flags.backdoor", "neq": true } ] },
        "then": {
          "state": { "scene": { "location": "後門走廊", "flags": { "backdoor": true } } },
          "text": "老闆娘把後門的鑰匙推到你面前。"
        },
        "once": true,
        "at": "turn-start"
      }
    ]
  }
  ```
- 條件語言**是白名單比較**（`eq`／`neq`／`gt`／`gte`／`lt`／`lte`／`exists`），
  不是 `eval`；壞規則丟掉並回報（跟 `game.json`／`state.json` 同一條容錯規矩）。
- 評估時機先只做**每輪開跑前一次**；「節點之間」的時機等有需求再說（多一個
  時機＝多一倍的「這條規則為什麼現在跑」問題）。
- `once` 用 `state.flags` 記「跑過了」，不新增檔案狀態；永久規則就不標。
- **為什麼在 P1 之後**：沒有寫入橋，規則只能產生文字，等於多一層提示詞；
  有了 `[[game]]`／插件節點，規則才真的能改數值。
- **為什麼不是「插件就好」**：插件是程式（要寫 JS、要懂契約），規則是資料
  （使用者可以在面板／JSON 加一條）。兩者互補，不是替代。

### P4——劇本層 ＋ 回合／章節 ＋ 關係矩陣

- **劇本層**：`scenes.json`（場景 id／進場條件／進場 patch）。`state.scene` 仍是
  「現在在哪」，`scenes.json` 是「可能去哪、進去時改什麼」。進場條件就是 P3 的
  規則（所以 P4 依賴 P3）。
- **回合／章節推進**：現在只有 `game` 的 `turn` 動作（`lib/game.js:587-613`）會
  結算效果，**沒有回合計數器**；`scene.time` 是自由字串（`lib/state.js:55`）。
  先定「一輪＝什麼」（使用者的送訊息？`discuss` 的輪？`turn` 動作？）——這題
  不定，回合制就只是形容詞。
- **關係矩陣**：現在 `characters.<A>.trust` 是**單向純量**（A 對「這一場」的信任，
  不是 A 對 B）。RPG 的關係需要 `A → B` 的邊，形狀例如
  `state.characters.A.relations.B = { trust, fear, debt }`。這是資料格式變更，
  所以要等前三期穩定。
- **記憶的角色綁定**：`memory/*.md` 現在是房間層（`lib/workspace.js:205`），
  任何角色都讀得到；要能標「這是誰的記憶」，注入時只給那個角色。等關係矩陣
  有位置再說。
- **為什麼在 P4**：它依賴 P1（寫入）與 P3（條件）；而且它是「內容層」——沒有
  前三期，劇本層只是另一疊提示詞。

### P5——一致性檢查、重播、畫布縮放、`history`／`merge`／`director` 節點

- **一致性檢查**（先警告，不自動改）：例：
  - `hp <= 0` 但角色的 `status` 沒有倒地／死亡；
  - `game` 說裝備著鐵劍，但 `items` 目錄裡沒有它；
  - `state.scene.location` 說在酒館，對話說已經走了；
  - 模型說「他死了」，`hp` 還是 18。
  放在「一輪跑完後」檢查，結果寫進 run log 與一則系統提示。**不自動改**是
  刻意的：自動改會讓敘事被數值綁死（「重傷」不該被 hp 數字自動否決）。
- **重播**：run log 檢視 UI（P2）＋把某一輪的輸入重餵一次（不寫回對話）。
  為什麼最後：要有 P1–P3 的完整狀態，重播才有意義。
- **畫布縮放**：`docs/workflow-plan.md` §10 本來寫「v1 不做」——P5 才做，因為
  它是 UX，不是機制。
- **`history`／`merge`／`director` 節點**：`docs/workflow-plan.md` §5 的節點表一直
  有它們，但 `NODE_TYPES`（`lib/workflow.js:67`）從來沒有——補齊是「圖的表達力」，
  不是機制閉環 → 最後。
- **動態模型路由**（2.30 每節點模型的後續）：現在節點模型是**圖上的靜態設定**。
  「這一場很關鍵 → 這一輪才換強模型」需要多一種輸入：讓前面的節點（或插件）
  回傳一個模型名，執行器在送 prompt 前用它覆蓋。⚠️ 這等於把「成本」交給會變的
  東西決定，而且要先有**用量顯示**（哪一輪花了多少 token／錢）才好用——
  所以放在最後。
- **為什麼在 P5**：這些都是「有東西可以檢查／重播／整理」之後才有價值的功能。

### 這一輪還不能自己決定的三題（要使用者拍板）

1. **P1 的 `[[game]]` 白名單到哪裡？** 建議只開 `adjust`／`add`／`use`（理由見
   P1）。代價：戰鬥「掉落裝備」寫不進去，得靠 `game` 節點或插件。要不要為
   「掉落」放寬到 `add` 之外的動作，是產品決定，不是技術決定。
2. **每節點模型要「跑完切回房間模型」嗎？** 現在 = 切了留在那顆 session（快、
   少一次 op）。另一種 = 每個節點切換前記住、跑完切回（多一次 op／節點，但
   「沒填模型＝房間模型」變成真保證）。這題影響「同一張卡被兩顆節點指定不同
   模型」的處理方式（現在是警告＋後者蓋前者）。
3. **條件分支要做在哪？** 通用 `edge.port`（兩條線）還是 `tool` 節點專屬？
   `plugin` 要不要也帶分支輸出？建議通用 port：`normalizeWorkflow()` 已經保留
   欄位，而且「插件只回傳純量 flag、不自己長分支」才不會讓插件變成第二套
   流程控制。

---

## 6. 明確不做（避免膨脹成另一個遊戲）

| 不做 | 為什麼 |
|---|---|
| **地圖／戰鬥格子** | 那是另一個產品（戰棋）。「在哪裡」已經有 `scene.location` 純量（`lib/state.js:55`）；格子會把資料層從純量變成座標系統，所有清洗器都要改 |
| **自動戰鬥** | 工作流已經可以畫（`turn` → `check` → `judge`）；「自動」＝把「誰贏」交給模型自己跑，跟 `game.check` 的確定性相反，也失去可解釋的 run log |
| **技能樹** | 那是另一套規則引擎（等級／經驗／技能點／前置條件）。先把 P3 的規則層活下來，技能才有東西可以掛 |
| **資料庫（SQLite／向量）** | `docs/storage-benchmark.md` 的 12 萬則實測已經回答過：檔案＋掃描夠用。資料庫會把「手改檔案、`runs/` 可丟、複製酒館＝備份」這些核心優點拿掉 |
| **把 `state` 塞進 `game`（或反過來）** | 生命週期不同：狀態每輪被裁定改，裝備是使用者／工具改（`docs/game-plan.md` §6 已定案）。合併會讓清洗器與權限邊界變成一團 |
| **把機制寫進提示詞** | §2.6：提示詞是建議，數值是事實；機制要能驗證、能重播、能確定性執行 |

---

## 7. 驗收方式

1. **`npm test` 全綠**——包含 `verify.mjs` 的**個資掃描**與**零依賴檢查**
   （`lib/*.js` 只准 import `node:` 與自己的相對檔案；**specifier 是變數**的動態
   `import()` 只准在插件的載入器一支——字面量的 `import('node:…')` 不在此限）。
   這一輪的新測試：`test-plugin.mjs`（純函式）、
   `test-workflow`（節點清單／驗證警告）、`test-client`（插件節點／每節點模型／
   面板）、`smoke`（真的 HTTP 走一圈 `plugin.list`／`plugin.run`／`model.select`）。
2. **真的 GUI 走一遍**（不能只靠單元測試）：
   - 開一間房，畫一張 `input → cast → judge → plugin → output` 的圖；
   - `plugins/` 放範例（`docs/plugin-plan.md` §7 的「骰池」或「信任觸發」）；
   - 送一句話 → 圖照跑 → 插件節點套用變更（🪞 狀態分頁／🎒 裝備分頁真的變）；
   - run log 看得到那一行：節點 id、`in`、`out`、`detail`（套用 N 項變更＋插件 log）；
   - 再送一次，確認「條件型插件」不會重複觸發（`flags` 擋住）。
3. **回歸**：沒有 `plugin` 節點的房間**一字不差**（預設圖、房間層模型、既有
   `state.json`／`game.json` 不被動到）；沒填 `config.model` 的節點不發任何
   `model.select`（`test-client` 9o 有這一條）。
4. **文件一致**：本文件與 `docs/plugin-plan.md`／`docs/workflow-plan.md` 的
   差異要有交代。這一輪 `docs/workflow-plan.md` §5／§10 已同步（`plugin` 節點、
   每節點模型打勾）；之後每一期落地時，同一輪要更新對應的契約文件，不能只寫
   CHANGELOG。

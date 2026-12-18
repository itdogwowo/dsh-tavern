# 變更記錄

版本號照 [Semantic Versioning](https://semver.org/lang/zh-TW/)。

## 2.33.0 — 智能分派：用小模型把玩家輸入按時間分給不同角色

使用者的要求：

> 我大概期待的一個小工具，就是把用家輸入的操作智能分配到不同角色當中，
> 我們可以用一個小型的模型來處理，這樣就能夠處理多角色，讓他們能夠按照
> 時間流程，同角色能夠接收到不同的提示詞。

### 這一輪做什麼

- **新工作流節點 `dispatch`（🧭 智能分派）**：
  - 用一個小模型（路由器）讀玩家輸入，輸出 `order` 分派清單；
  - 之後依 `order` 序列呼叫各角色自己的 session；
  - **每個角色只收到自己的 directive**＋之前角色公開的回應；
  - 不把別人的 directive 塞給角色，也不把玩家原句整段複製給所有人；
  - 只有一個角色時跳過路由器，直接把輸入交給該角色。
- **小型模型只用在路由器**：`config.model`／`config.effort` 套在合成 session
  `__dispatch-<node id>`；角色回覆仍然用各自 session 的模型。設定面板的欄位
  叫「分派模型」，提示建議揀便宜／細的模型。
- **設定**：`cast`（空＝房員）、`maxSteps`（1–8；預設 4）、`model`／`effort`、
  額外路由規則 `prompt`。節點卡顯示所選角色與 `≤N 步`。
- **輸出**：`meta.pieces` 依時間順序（輸出可選一人一則或一張卡）；`text` 是
  給下游（例如 judge）的公開轉錄。執行紀錄有 `<node>:router`、
  `<node>:<角色>`、節點摘要三層，看得到 router 的原始 JSON 和每一步的 prompt。
- **容錯**：
  - 路由器回覆可包 markdown／前後有字；解析器找 `{…}`（也接受純陣列）；
  - 接受 `assignments`／`steps`／`tasks`，`directive`／`prompt`／`action`／`text`；
  - 不認得的角色、空 directive、超出 `maxSteps` 的步驟都丟掉並寫進紀錄；
  - 解析失敗或路由器失敗 → 把完整玩家輸入交給第一位角色，整輪照跑，
    路由器那一行記 failed。
  - 一位角色的回覆失敗不中斷其他步驟；全部失敗才讓節點失敗。
- **工作面**：`NODE_TYPES`／`MODEL_NODE_TYPES` 加入 `dispatch`、驗證器檢查
  `maxSteps`、摘要清單計入分派角色、畫布「＋ 分派」與設定面板。
- **邊界**：附件不會經分派轉送（要用普通 `cast`）；依 `order` 序列而非並聯；
  沒有「只給某角色看」的私密可見性；不是條件分支。詳見 `docs/dispatch-plan.md`。

### 測試

- `test-workflow` **6j**：`dispatch` 圖層、模型欄位合法、`maxSteps` 警告、
  摘要角色；`NODE_TYPES` 契約更新。
- `test-client` **9h2**：
  - 路由器一次、兩個角色依 order 收到不同 directive；
  - 後面的角色看得到前面的公開回覆、看不到別人的 directive；
  - 輸出依序多則訊息、run log 三層、合成 session；
  - 路由器回不是 JSON 時退回第一位角色、整輪不失敗；
  - `parseDispatch()` 排序與失敗形狀。
- `test-client` **14q**：畫布有「＋ 分派」與設定欄位（角色／最多步數／分派模型）。
- `npm test` 十八套全綠。

⚠️ 前端（`lib/client.js`）、宿主半（`lib/index.js` 只動版本）都改了：
**重啟 `dsh web`，再 F5**（版本三面 2.33.0）。

---

## 2.32.0 — 名稱修正 ＋ 新手村試玩示範

使用者的要求：

> 工作樓，幫我改回正確的名稱流動的流，然後你嘗試建立一個簡易的遊戲，
> 例如在新手村和一個關卡、一個 NPC，建立一個範圍。

### 名稱：工作樓 → 工作流

- 界面上所有分頁／按鈕／提示／錯誤訊息、程式註解、文件與測試裡的
  「工作樓」統一改成 **工作流**（流動的流）。
- 內部識別字 `workflow`、檔名 `lib/workflow.js`、`WORKFLOW_DIR` 等不變；
  這只是把顯示名稱改回正確的中文。

### 🎲 新手村試玩（一鍵示範遊戲）

酒館頁 → 💬 包廂 → **🎲 建立示範遊戲**（新增 `tavern.demo` op）。

- **NPC**：`村長阿福`（普通 SillyTavern JSON 卡）；沒有就建，已有同名卡
  **沿用不覆蓋**。
- **房間**：`新手村試玩`，建立完直接進去。
- **兩幕劇本**（`story.json`）：`新手村` → `第一關：迷霧林道`；
  第一幕是 active，`cast` 有村長，`notes` 寫明「活動範圍：新手村」；
  第二幕 `cast` 是空的，村長不在第一關。
  ⚠️ 這是**敘事／提示詞層面的範圍**，還不是硬性節點鎖（見 §邊界）。
- **數值**（`game.json`）：木劍（atk +2）、粗布衣（def +1）、新手藥水（hp +4）；
  村長 base／裝備／背包。第一幕的場景欄位已套進 `state.json`。
- **工作流**：input → cast 村長 → output，名稱「新手村試玩」；
  id 帶房間後綴（`新手村試玩-<room>`），不會蓋掉使用者自己叫這個名字的圖。
- **開場白**：一則村長的歡迎台詞。
- 重複按會多開一間示範房；房間顯示同名是允許的（身分是 room id）。

### 邊界

- 全部都是普通檔案，使用者在房內照樣可以改劇本、換卡、改數值或刪房；
  不是另一套引擎。
- 「範圍」目前只寫進劇本的 `cast`／`notes` 與 `storyBrief`，**沒有**在
  `validateWorkflow()`／執行器裡強制 NPC 只能出現在某一幕。要硬性限制，
  下一步是把 `scene.cast` 接進節點的可用角色範圍。
- 安裝中途失敗不會自動回滾已寫的檔案（沿用既有的「檔案已寫入」語意）。

### 測試

- `test-workflow`：**6f3** 示範安裝、兩幕、NPC 活動範圍、數值、工作流、
  開場白、同名 NPC 卡不覆蓋、每次新房／新工作流。
- `smoke`：**⑪** `tavern.demo` 走真 HTTP、建立檔案與 `story.read` 驗證。
- `test-client`：**11b** 包廂的「建立示範遊戲」按鈕、參數、建完直接進房；
  4d 的通知次數更新為 3。
- `npm test` 十八套全綠。

⚠️ 前端（`lib/client.js`）、宿主半（`lib/index.js`、`lib/workspace.js`）都改了：
**重啟 `dsh web`，再 F5**（版本三面 2.32.0）。

---

## 2.31.0 — 文字冒險工作台：遊玩／導演、舞台、劇本、角色資料庫

使用者的要求：

> 把它當作酒館寫，但仍然未能做到想要的東西——UI 排版、工作流那裏設計得不夠完善，
> 令使用者體驗不完整。最終要像文字冒險遊戲：可以寫劇本、各角色有自己的小數據庫
> 記錄裝備數據，也能有獨立的交互體驗。

先做了房間 UI／工作流／資料層的聯合審查，寫成 **`docs/adventure-console-plan.md`**：
缺少的零件其實不多——問題是分頁沒有層級、工作流把所有東西疊在右側、
劇本層不存在、`game.json` 只有消費沒有生產界面、後端已有的 run log 沒有畫面、
角色各自有 session 但沒有各自的出入口。

### 這一輪做什麼

- **房間分成兩層**：**🎭 遊玩**（💬 對話／🖼️ 插圖）與
  **🎬 導演**（📜 劇本／🕸️ 工作流／⚙️ 房間／📖 藏書／🧠 記憶／🔎 向量／
  🔍 搜尋／📄 檔案）。模式列在分頁列上面；所有切換走 `selectRoomTab`／
  `selectRoomMode`，內容與分頁不會錯位。
- **舞台 HUD**（遊玩頁）：劇本章節／目標、現場欄位、每個角色的心情／HP／裝備。
  資料來自 `story.read`＋`state.read`＋`game.read`，每份獨立容錯；沒有資料就不畫。
  點角色 chip 直接跳到「導演 → 工作流 → 角色資料」並選中該角色。
  舞台**不顯示劇情節拍／導演備註**（角色版也不含）。
- **劇本層**：`rooms/<room>/story.json`（新 `lib/story.js`）。
  - 一幕一幕的章節：標題、梗概、目標、地點／時間／天氣／氣氛／張力、入場旁白、
    節拍、登場角色、導演備註。
  - 新 op：`story.read`（讀不建檔）／`story.write`（整份清洗）／
    `story.activate`（設為目前場景，同時把場景欄位 patch 進 `state.json`）。
  - 換幕只動 `state.scene`；角色的心情／裝備／秘密不會被洗掉。`goal` → `scene.plot`。
  - 提示詞分兩版（`storyBrief`）：角色只看到章節與目標；系統／裁定看導演版。
    Agent 面 `pre-step` 會注入；工作流的 `judge`／`system` 另外拿導演版
    （所以「用人物卡當裁定」也看得到梗概與節拍）。
  - `README`／`docs/adventure-console-plan.md` 有格式。
- **📜 劇本分頁**（導演層）：章節清單＋表單；存檔走 `story.write`；
  「設為目前場景」先存再 `story.activate`；`dropped` 會列出來。
- **工作流三個子視圖**：
  - **流程**：原本的畫布與節點設定；加節點收進「＋ 加節點」面板
    （演出／機制分組）。既有按鈕仍在樹裡，只是視覺隱藏。
  - **角色資料**：成員、狀態（`state.json`）、裝備（`game.json`）、
    基礎數值、物品目錄。
  - **執行紀錄**：`run.list` 的最新幾輪＋點開 `run.read` 的逐節點
    in／out／ms／failed；原始檔位置寫在畫面。
- **角色資料庫真的可以編輯**：
  - 基礎數值（生命上限／生命／攻擊／防禦／敏捷／幸運／金幣）走 `game.write`；
    其他自訂 base 鍵保留原值。
  - 物品目錄新增／修改（名稱、槽位、裝備加成、使用效果、說明）也走 `game.write`。
  - 「發放物品」從目錄選一件 ×數量放進目前角色背包，走 `game.apply` 的 `add`。
  - ⚠️ 只露出七個常見數值欄位；自訂鍵仍在檔案裡，但 UI 還不能編輯。
- **角色單獨交談**：多人房（成員 > 1）的輸入框上方多一列「對話對象」：
  `🎭 劇情` 或某一位角色。選角色後這一輪**不讀工作流、不跑裁定**，直接送出到
  該角色自己的 session；回覆仍寫進同一份 `chat.jsonl`，但訊息帶
  `extra.channel`（SillyTavern 的 `extra` 自由欄位）；氣泡上標「· 單獨」。
  ⚠️ 不是密文：其他角色的 session 不會收到，不過檔案裡你自己看得到。
  `chat.sessionId`（房主的）不被覆蓋；停止鍵用 `cancelSessionId`。

### 審查時一起修掉／釐清的

- **「總控台」不是拿掉，而是分區**：2.29 的狀態／裝備工作流位置保留在
  「角色資料」視圖，不再和節點設定一起擠在 300px 右側欄。
- **物品目錄 UI 的欄位閉包陷阱**：清單按鈕用 `var id` 在迴圈裡閉包會全部
  指向最後一件；改成 `ids.map()` 每個按鈕各自捕捉自己的 id。
- **單獨對話不要蓋掉房主 session**：`chat.sessionId` 仍是這一間房綁定的那個；
  solo 的那一輪用 `chat.cancelSessionId` 記住停止目標。
- **單獨對話仍要進 `chat.jsonl` 才活得過重新整理**：訊息多一個
  `channel` 欄位；`readRoomMessages()` 讀回、`appendRoomMessages()` 寫進
  `extra.channel`。舊訊息沒有這個欄位＝一般劇情訊息。
- **舞台／劇本讀取失敗都不可以弄倒房間**：每一份 RPC 各自容錯；舊宿主
  沒有 `story.*` 時只少舞台與劇本，對話與工作流照常。

### 測試

- 新增 **`test-story.mjs`**：清洗、上限、去重、`sceneStatePatch`、
  `storyBrief` 的角色／導演兩版。
- `test-workflow`：**6f2** 劇本檔／換幕只動 `scene`／壞檔不炸。
- `test-agent`：角色只看到目標、系統角色看到導演版；節拍不提前外洩。
- `smoke`：`story.read`／`story.write`／`story.activate` 走真 HTTP；
  不存在的場景要失敗。
- `test-workspace`：`extra.channel` 往返；舊訊息 `channel: ''`。
- `test-client`：
  - 14c 房間兩層分頁；14u 工作流子視圖（原總控台測試改走角色資料）；
  - 14v 劇本分頁；14v2 裁定／系統提示詞吃導演版；
  - 14w 工作流子視圖與執行紀錄；14y 基礎值／物品目錄／發放；
  - 14x 遊玩舞台；14z 角色單獨交談。
- `npm test` 十八套全綠。

⚠️ 前端（`lib/client.js`）、宿主半（`lib/index.js`、`lib/workspace.js`）、
Agent 面（`lib/agent.js`）都改了：
**重啟 `dsh web`，再 F5**（版本三面 2.31.0）。

---

## 2.30.0 — 機制插件 ＋ 每節點模型：把「中間的機制」接起來

使用者的要求：

> 目標是模擬角色扮演遊戲，可能會寫劇本可能會寫機制…框架好像七七八八了，
> 但總覺得中間的機制沒有連接得很好，工作流就是這裏欠缺的地方。
> 需要一些東西：能夠動態轉用模型的能力、寫插件的能力等等。

先做了三份審計（工作流執行器／機制連結／DSH 的模型與插件能力），結論寫成
**`docs/rpg-simulator-plan.md`**：資料層、節點、UI 都不缺，缺的是「什麼東西能改什麼」
——`judge` 只寫 state、`game` 只寫 game、`output` 只寫對話，三者唯一的交會是
「節點之間的文字」，所以數值與狀態只能被描述，不能被當成因果。

### 這一輪做什麼

- **🧩 機制插件節點（`plugin`）＋ `<酒館>/plugins/<id>.mjs`**：使用者自己寫一個
  小模組，工作流就能多一種動作。契約：`export function run(ctx)`，`ctx` 給
  `input`／`upstream`／`config`／`state`／`game` 的**唯讀複本**；回傳
  `{ text, state, game, log }`。宿主半載入模組、套用 state patch 與 game 動作，
  文字流給下游。失敗（throw／找不到／超過 5 秒）只讓那一顆節點失敗，整輪照跑。
  契約與安全邊界：**`docs/plugin-plan.md`**。
- **每個節點自己的模型**：`cast`／`discuss`／`judge`／`system` 節點多了
  `config.model`（`provider/model`）與 `config.effort`。送 prompt 之前透過宿主半
  的 `model.select` 換那一顆 session 的模型（**不動使用者的 profile 預設模型**
  ——那一個 side effect 是 DSH 的模型 chip 才該有的）。留空＝跟房間層，零回歸。
- **驗證**：`validateWorkflow()` 會警告「只寫模型 id」／「effort 沒 model」／
  「同一張卡被指定兩個不同模型（同一輪會互相蓋掉）」——這些都是「填了但沒生效」
  的典型形狀，寧可先說。

### 為什麼不是 DSH bundle

DSH 的插件是 profile 級：裝一次、要重啟、影響所有 session；而「機制」是一間酒館／
一條 campaign 的資產。所以插件住在酒館資料夾裡，改一個檔案就生效，跟
`game.json`／`worldbook` 同一個生命週期（`docs/plugin-plan.md` §1）。

### 審計順手發現、但**這一輪沒有改**的（寫進缺口文件）

- `judge` 讀不到 `game`、`lib/game.js` 的 `gameBrief(all:true)` 從來沒有被呼叫過
  ——「給裁定者看全部數值」的橋只做了一半。
- `game` 判定的 `success` 只進 `meta.results`，**沒有任何下游消費者**。
- `edge.port` 只保留不清洗、`tool`／`history`／`merge`／`director` 沒有型別、
  `onError: stop` 沒有、run log 檢視 UI／重播／畫布縮放沒有。
- 下一步排序（P1–P5）見 `docs/rpg-simulator-plan.md`。

### 出貨前審查（對抗式）抓到並修掉的

一個獨立 reviewer 對著 diff 找 bug，實際抓到六個「會安靜壞掉」的：

- **插件 `game` 動作的結果與失敗原因整段消失**：只回 `game: [{action:'check'}]`
  的插件，使用者看不到骰幾點。→ 動作結果變成節點 `text`，失敗進 `dropped`／
  run log（`smoke.mjs` ⑩ 新增斷言）。
- **5 秒逾時沒有涵蓋「載入」**：插件頂層 `await` 卡住時 `plugin.run` 永遠不
  settle。→ 載入＋`run()` 同一個 race。
- **同層兩顆插件互相覆蓋**：`插件A → 插件B` 並聯時，read→write 沒有鎖，後寫的
  蓋掉先寫的而兩顆都回報成功。→ 同一間房的寫入排隊（`withRoomWriteLock`）。
- **驗證漏了最常見的撞模型情況**：兩顆「沒填卡」的裁定／兩顆「沒填成員」的多輪
  交談，執行時共用同一顆 session，但驗證把它們當成不同 session → 不警告。
  → session 身分跟執行器對齊（無卡 judge＝`__judge__`、無成員 discuss＝房間成員）。
- **舊宿主沒有 `plugin.list` 時，面板說「還沒有插件」**（明明放了檔案）。
  → 改成「讀不到插件清單（請重啟 dsh web）」。
- **清洗器自己的 dropped 沒有上限**：五萬個未知鍵會吐 9MB 回RPC；
  getter 丟錯會裸穿出去。→ 回報上限、稀疏陣列先切、外層 try/catch。

另補：`verify.mjs` 新增「變數 specifier 的動態 import 只准出現在插件載入器」
（把 2.30 的例外釘成唯一例外）；`mtime` 快取鍵不再取整；思考強度先對模型目錄
驗（打錯字在送出前就報錯）；插件寫的 `state` 會同步回客戶端（同一輪後面的裁定
看得到）。

### 測試

- 新增 **`test-plugin.mjs`**（純函式：id／notes／回傳清洗／上限／路徑安全）。
- `test-workflow`：節點清單契約、**6g2 插件與每節點模型**（進計畫、半成品只警告、
  模型格式、同卡撞模型）。
- `test-client`：**9n 插件節點**（不呼叫模型、餵對參數、失敗不中斷）、
  **9o 每節點模型**（參數、同組合不重打、換模型重套、壞設定只讓那一顆失敗）、
  14q 面板（＋ 插件、模型欄）。
- `smoke`：真的 HTTP 走一圈 `plugin.list`（不執行模組）／`plugin.run`
  （真的載入 `.mjs`、真的改 state／game、找不到／throw／沒有 run 都回 ok:false）、
  `model.select` 的降級。
- `npm test` 全綠；`verify.mjs` 的零依賴檢查維持（動態 `import()` 只出現在
  插件載入器，specifier 由 `pathToFileURL` 產生）。

⚠️ 前端（`lib/client.js`）、宿主半（`lib/index.js`）都改了：
**重啟 `dsh web`，再 F5**（版本三面 2.30.0）。

---

## 2.29.0 — 工作流＝總控台：狀態與裝備併進工作流 UI

使用者的要求：

> 這應該是有一個小型的數據庫儲存，是應該在工作流的 UI 當中，而不是獨立出來。
> 工作流應該是裏面功能最豐富的反映，會看見人物的各種狀態其他東西什麼的。

### 這一輪做什麼

- **資料還是那兩份 JSON**（`state.json`＋`game.json`，不改格式）——它們就是這個
  產品的「小數據庫」；這一輪動的是**它的 UI 位置**，不引入真正的資料庫引擎
  （零執行期依賴的硬規則不變）。
- **🕸️ 工作流變成總控台**：
  - 上方多一條「本房一覽」：地點／時間／天氣、氣氛、張力 ＋ 成員 chips（點誰就編輯誰）。
  - 畫布上的 `cast`／`discuss` 節點卡多一行 live chips：`心：警戒 · HP 18/20 · ATK 7`
    （由 `state.json`＋`game.json` 現算，沒資料就不畫）。
  - 右側面板＝節點設定 ＋ **🎭 角色一覽** ＋ **🪞 狀態（state.json）** ＋
    **🎒 裝備與數值（game.json）**：儲存狀態走 `state.write`、穿脫／使用走
    `game.apply`，全部用回傳值即時重繪。
- **移除獨立分頁**：對話頁拿掉 🪞 狀態 與 🎒 裝備（分頁回到 9 個）；
  `RoomStatePane`／`RoomGamePane` 拆成工作流面板內的區塊。
- 舊宿主（沒有 `state.*`／`game.*`）時，那兩塊顯示一行「請重啟 dsh web」，
  圖本身照樣能用。

### 測試

- `test-client` 14c（分頁回到 9）、**14u（工作流總控台：一覽＋chips、成員列、
  狀態寫入、裝備穿脫都在同一頁）**；移除舊的 14s／14t（獨立分頁）。
- 14m／14o／14q 畫布測試沿用（load 現在會多讀 state/game/room，mock 補上）。
- `test-workflow`／`test-agent`／`smoke` 不動；`npm test` 十六套全綠。

⚠️ 前端（`lib/client.js`）改了，宿主半也要一併重啟（版本三面 2.29.0）：
**重啟 `dsh web`，再 F5**。

---

## 2.28.0 — 裝備與數值：工作流裡的遊戲層

使用者的要求：

> 嘗試建立一個複雜一點的工作流，測試它是否能夠運作，例如建立一個裝備系統，
> 讓它能夠觸發某些數值加減，這樣能夠減低上下文東西的丟失，也能夠更好地豐富玩法。

### 裝備與數值

- **`rooms/<room>/game.json`**：物品目錄（槽位、數值修正、消耗品效果）＋
  每個角色的基礎數值／裝備／背包／回合效果。**讀取不建檔**；壞值丟掉並回報。
- **派生值不落地**：`atk／def／hp…` 每次由 `base ＋ 裝備 mods` 算出來，
  所以脫裝備一定還原；`hp` 夾在 `maxHp`、`gold` 不下負。
- 動作：`read`／`equip`／`unequip`／`add`／`use`／`adjust`／`check`／`turn`。
  - 穿脫**物品守恆**：裝備從背包拿出來、脫下放回背包。
  - `check`＝派生數值＋骰子對 DC；`turn`＝中毒／回復等效果逐回合結算。
- `game.read`／`game.write`／`game.apply` 三個 op；`apply` 接受動作陣列，
  一個失敗不中斷其他動作，且只有真的變更才寫檔。

### 工作流

- 新增 **`game` 節點**（🎒 裝備與數值）：不呼叫模型，直接讀／改 `game.json`。
  - `read` 輸出摘要；`equip／unequip／add／use／adjust／check／turn` 各是一個動作。
  - 複雜流程＝串多顆，例如：
    ```text
    輸入 → 回合效果(中毒) → 裝備鐵劍 → 攻擊判定 → 裁定 → 一張卡
    ```
  - 失敗的動作會計入 failed，但下游仍拿到「失敗：…」文字（裁定者看得到）。
- 畫布多一顆「＋ 裝備」與自己的設定面板；`game` 節點有動作／角色／物品／
  槽位／數值／DC／骰子等欄位（依動作顯示）。

### 不靠上下文記住

- Agent 面在 `agent/pre-step` 把「你的裝備與數值」接在最新使用者訊息前面
  （跟狀態／記憶／世界書同一條路）。模型不需要記得三小時前撿到什麼。
- 摘要每輪由 `game.json` 重算，所以不會出現「提示詞說裝備還在、檔案說已經脫掉」。

### 房間 UI

- 房間頁新增 **🎒 裝備** 分頁：派生數值、裝備槽（可穿脫）、背包（可用消耗品）、
  回合效果。所有操作都走 `game.apply` 並即時更新。
- 目前房間已建立一個示範：
  - 新房間「裝備測試」＋工作流 `workflows/裝備與判定.json`：
    `turn／equip 鐵劍／check atk DC 10` 三顆都接 `judge → output(card)`。
  - `game.json` 有鐵劍／皮甲／治療藥水／火把與「中毒」效果。

### 測試

- `test-workflow` 6h：派生值、穿脫守恆、消耗品、判定、回合效果、檔案層。
- `test-client` 9l：`equip→adjust→check→一張卡` 的執行器；失敗不中斷。
  `14t`：🎒 裝備分頁的派生值／穿脫／使用。
- `test-agent` 9a：裝備摘要真的接在訊息前面；合成角色不注入「自己的」摘要。
- `smoke` 11l：`game.*` 走真的 HTTP 一圈。
- `npm test` 十六套全綠。

⚠️ 宿主半（`lib/index.js`／`lib/workspace.js`／新增 `lib/game.js`）、Agent 面與
前端都改了：**要重啟 `dsh web`**，再 F5。

---

## 2.27.0 — 群像工作流：角色狀態、多輪交談、裁定、房間圖、一張卡

使用者的要求（整理）：

> 要有一個位置儲存房間圖片，然後隨時根據對話需要使用圖片的能力。
> 加入完善多角色對話的功能，有時可能我要添加系統角色，最後把所有人的回覆
> 才定用一個卡片，所以這裏應該可以有多輪對話的能力。
>
> 不同的角色可能會處於不同的狀態想法。他們想向某種劇情偏向發展，
> 然後用戶輸入後對用戶的輸入劇情發展作出反應，然後再經過中間的裁定
> 以及系統對某些參數的調整，最後才統一輸出。

### 角色狀態

- **`rooms/<room>/state.json`**：這一場的場景（地點／時間／天氣／氣氛／
  張力／劇情走向）＋每個角色的心情／打算／劇情方向／信任／`flags`。
  只存純量、壞值丟掉並回報、**讀取不建檔**。
- Agent 面在 `agent/pre-step` 把「這個角色現在的狀態」接在最新使用者訊息
  前面（跟記憶／世界書同一個位置）——**不進系統提示**，避免 KV 快取前綴
  每輪失效。合成角色（裁定者／系統角色）不注入「自己的角色狀態」。
- 房間頁新增 **🪞 狀態** 分頁：手動修正場景與每個成員的狀態；按儲存才生效。
- `state.read`／`state.write`／`state.apply` 三個 op；裁定節點用 `apply`
  只改它指到的欄位，不會蓋掉同時的手改。

### 房間圖片

- 🖼️ 插圖分頁的圖（`rooms/<room>/art/`）就是房間圖庫。模型可以在回覆裡寫
  **`[[img:檔名]]`**，畫面渲染時換成那一張圖；原文照存（`docs/reply-format.md` §10）。
- Agent 面把圖片清單（含 `art/notes.json` 的描述）接在最新訊息前面，模型才知道
  有哪些圖、怎麼放。
- 新增 **`image` 節點**：指定一張圖，或從上游文字自動挑一張（只用檔名／描述
  做字面比對，不呼叫模型；挑不到就不放）。

### 工作流 v2：多輪、裁定、系統角色、一張卡

- **`discuss`（多輪交談）**：N 個角色 × R 輪（1–6），**照順序**跑，後講的人
  看得到先講的人。每個人先寫內心（`think`）再寫公開台詞（`say`）；內心只進
  run log 與裁定者的提示詞，不進對話。
- **`judge`（裁定）**：讀所有人的內心與狀態、裁定實際發生什麼、寫出敘事，
  並把 `[[state]]` 區塊寫回 `state.json`。內建裁定者是合成 session
  （`__judge__`），不佔任何人物卡的對話；也可以指定一張主持人卡。
- **`system`（系統角色）**：不是人物卡的旁白／世界／規則。一個節點＝一個
  合成 session（`__sys-<節點 id>`）；Agent 面給它內建的系統卡。
- **`output` 的 `card` 模式**：一則訊息、一張卡，裡面是所有人的最後發言
  （`extra.card`）；`text` 仍然是一份可讀純文字，匯出／ST／搜尋都讀得懂。
- 畫布多五個「＋」：角色／多輪／裁定／系統／房間圖；每一種都有設定面板。
  沒加新節點的房間，行為與 2.26 一字不差（預設圖仍然是三顆）。
- 設計與格式：**`docs/ensemble-plan.md`**。

### 測試

- `test-workflow` 6e–6g：狀態模型／狀態檔／合卡、新節點在圖層與半成品只警告。
- `test-client` 9g–9k：純函式、多輪順序與內心隔離、裁定寫回狀態、系統角色＋
  房間圖、一張卡；14q–14s：新節點畫布／面板、`[[img:]]` 與卡片渲染、🪞 狀態分頁。
- `test-agent` 9a：狀態與圖清單在 pre-step 注入、合成角色用內建系統卡。
- `smoke` 11l：`state.*` 走真的 HTTP 一圈。
- `npm test` 十六套全綠。

⚠️ 宿主半（`lib/index.js`／`lib/workspace.js`／新增 `lib/state.js`）、
Agent 面（`lib/agent.js`）與前端都改了：**要重啟 `dsh web`**，再 F5。

---

## 2.26.1 — 酒館街的位置由使用者設定（照「念頭」）

使用者的要求：

> 酒館街應該讓用戶去設置的，你可以看一看念頭那個模組。

- **第一次設定變成「街的位置」那一列**（不是另一張畫面）：標題下面固定一列，
  顯示時是「街的位置：<路徑>［改］」，未設定／按「改」時**同一列**變成
  「輸入框（預填建議位置）＋瀏覽…＋開始」。設定前後是同一個位置、同一個版面，
  不會換一個 App。建議位置 `~/Documents/酒館街`（`DSH_TAVERN_STREET` 可覆寫）。
- **未設定＝先被迫做這件事**：第一次載入直接開那一列（預填），沒有「取消」；
  街頁只說「先幫這條街找個位置」，不給「新增酒館」。按「開始」之前不會建立任何資料夾。
- **換位置**：已設定時同一列的「改」就是換位置（預填目前路徑、有「取消」）；
  街裡的酒館會搬到新位置，舊 session 封存（對話紀錄仍在），**舊資料夾不刪**。
  標題列不再重複放「設定／換位置」——只有 重新整理 與 ＋ 新增酒館。
- **換位置會收掉舊街那個空的工作區登記**（`deleteDshWorkspace`）：不然側邊欄
  會留一個沒有對話的舊分組。
- 回應（`tavern.list`／`street.cards`／`workspace`）多一個 `streetDefault`
  （只是表單的預填值，不是硬性預設）。
- 測試：`test-client`（入口→表單、預填、瀏覽、開始、換位置與取消）、
  `smoke` §21（換位置真的搬＋舊工作區收掉）。`npm test` 十六套全綠。

⚠️ 宿主半（`lib/index.js`／`lib/registry.js`／`lib/street.js`）與前端都改了：
**要重啟 `dsh web`**，再 F5。

---

## 2.26.0 — 酒館街＝一個工作區

使用者的要求：

> 現在每一個酒館都是獨立一個工作區，我現在想修改為一開始就設定一個工作區成為酒館街，
> 然後餘下的酒館全部都在同一個位置開，這樣我方便集中管理。

- **街是一個資料夾，也是唯一的工作區**：第一次使用時用資料夾選擇器選一個資料夾當
  「酒館街」，所有酒館住在 `<街>/taverns/<slug>/`，所有酒館 session 的 `cwd` 都是街
  ——DSH 的側邊欄只剩一個分組。原因：DSH 的工作區判定是 `cwd` **完全相等**，
  子資料夾不會自動歸屬（見 `docs/street-workspace-plan.md`）。
- **街層綁定**：`<街>/.sessions/<sessionId>.json` 記 `{ tavern, character, room, chat }`；
  Agent 面（`resolveBinding`）先讀它，再讀酒館自己那一份（真相）。解綁／刪房／
  搬家都會一起收掉指標。
- **新 op**：`street.setup`（設定街＋把名冊上還在街外的酒館一次搬入）、
  `tavern.create`（在街裡開一間，只要名字）、`tavern.move`（把「街外」的店搬進街）。
  `tavern.add` 變成「匯入既有資料夾」（不搬；卡片標「街外」）。
- **搬遷會作廢舊綁定**：搬之前先確認沒有對話在跑、封存舊 session、刪掉舊的 DSH
  工作區登記，搬完把 `.sessions/`、`room.json.sessions`、`chat.jsonl` 標頭的
  `dsh_session_id` 全部清掉（不清的話開房會把舊資料夾 `mkdir` 回來）。
  跨磁碟區時改成「複製＋驗證」，原資料夾保留、不刪使用者的東西。
  代價：舊對話的模型上下文不能跟著搬家（`cwd` 不可變）——對話文字仍在，
  下一次聊天用新 session。UI 與文件都寫明了。
- **名冊 v2**：`~/.dsh/taverns.json` 多 `street`、每筆酒館多 `slug`。沒有 `street`
  的舊名冊＝完全走舊行為（酒館資料夾＝工作區），升級不會動任何資料。
- **順手修**：`resolveCardFile()` 以前只認 `characters/<id>.json`，而預設老闆娘與
  匯入的卡都是 **PNG 卡**（提示詞在 `ccv3`）——Agent 面因此讀不到提示詞。
  現在 `.json` 不在就退 `.png`，`readCard()` 用 `readCardFromPng()` 解。
- 測試：`test-registry` 10／10b、`test-workspace` 13a、`test-agent` 8b、
  `smoke` 21、`test-client`（設定畫面／新增酒館表單／街外卡片／搬進街）。
  `npm test` **十六套全綠**。
- 文件：新增 `docs/street-workspace-plan.md`；`docs/plan.md` §2.26.0、
  `docs/storage-layout.md`、README 同步。

⚠️ 宿主半（`lib/index.js`、`lib/registry.js`、`lib/workspace.js`、`lib/agent.js`）
改了：**要重啟 `dsh web`**，再 F5。沒重啟時街頁會顯示讀取失敗，既有酒館不受影響。

---

## 未發布 — 儲存與檢索的實測（只有文件與基準腳本）

- 新增 `bench/storage-bench.mjs`＋`docs/storage-benchmark.md`：在宿主 Node 24.21.0
  實測 5k／30k／120k 則的純文字掃描、SQLite `instr`、FTS5 `unicode61`／`trigram`、
  bigram 文字索引、向量暴力檢索、`turns/` 投影與 SQLite WAL／鎖。
- 結論不變：**檔案是真相，SQLite 只可能是可丟索引，向量不需要資料庫**。
  `docs/turns-memory-plan.md` §1 的三個理由改成量到的（中文 FTS5 召回 0、
  只複製 `.db` 少列、`node:sqlite` 的版本矩陣）。
- 沒有版本號變更：宿主半／瀏覽器半／agent 面一行程式都沒動，`npm test` 十三套不變。

## 2.25.0 — 神經模型可選（small／base／large）

使用者的要求：

> 好的，請幫我添加這個功能我再測試驗證有什麼分別？

- **`lib/neural.js`**：新增 `NEURAL_MODELS` preset（全部 MIT、q8_0）：
  - `bge-small-zh-v1.5-q8_0`：25 MiB、512 維（**預設**）
  - `bge-base-zh-v1.5-q8_0`：105 MiB、768 維（品質較好，推薦）
  - `bge-large-zh-v1.5-q8_0`：332 MiB、1024 維（慢、索引大）
  選擇存在 `~/.dsh/cache/dsh-tavern/neural/config.json`（全 DSH 共用）；
  `neural.select` 只記選擇、不下載；下載器只下載目前選的模型，runtime 已存在
  就重用；`ensureServer` 發現模型換了會自動重啟 llama-server。
- **索引按模型分開**：`effectiveModel()` 對 neural 引擎回傳目前選的模型 id，
  所以換模型＝新的索引資料夾（不會混向量）；舊索引保留，可自行清。
- **⚙️ 設定 →「🔎 向量引擎」**：神經區多一個**模型下拉**（顯示維度、大小、
  是否已下載），狀態文字顯示目前模型；換模型後提示索引要重建。
- 測試：`test-neural` 4b（preset／讀寫／路徑／狀態）、`test-client` 4z2
  （模型下拉／`neural.select`）、`test-vector` 隔離 env；`npm test` **十六套全綠**。
- 文件：`docs/vector-memory-plan.md` §2.2b／§4、README 同步。

⚠️ 宿主半（`lib/index.js`）與 client 改了：**重啟 `dsh web` ＋ F5**；預設仍是
small，不下載新模型就沒有額外磁碟。

---

## 2.24.0 — 向量設定的層級歸位（酒館層設定、房間層索引）

使用者的指正：

> 所以你的描述是在房間中設定向量，而不是在酒館當中設定向下載向數據庫就好像怪怪的

對，之前把「引擎／embedding 來源／神經引擎下載」全部畫在**房間**分頁，
但這三樣東西的層級其實是：權重與 server＝**全 DSH 共用**、引擎與來源＝**酒館層
（所有房間共用）**、索引與記憶才是**每間房各自一份**。這一版把 UI 跟層級對齊：

- **⚙️ 設定 新增「🔎 向量引擎」**：啟用／引擎／來源／模型／金鑰／檢索參數，
  加上神經引擎的**下載／啟動／停止／刪除**（標明全 DSH 共用）。
- **房間的「🔎 向量」只剩索引**：狀態、建立／更新、清除；不再有引擎選單、
  來源欄位或下載按鈕，改為顯示「這間酒館目前的引擎」＋指向 ⚙️ 設定。
- 宿主半新增 `vector.config`（酒館層設定，不需要指定房間；回 config ＋ neural 狀態）。
- 測試：`test-client` 4z（房間索引）＋ 4z2（酒館層引擎：全房共用、神經下載需
  `confirm`、外部欄位）；`npm test` **十六套全綠**。
- 文件：`docs/vector-memory-plan.md` §2.0 層級表、§4 兩塊 UI；README 同步。

⚠️ 宿主半（`lib/index.js`）與 client 都改了：**要重啟 `dsh web` 並重新載入頁面**。

---

## 2.23.0 — 神經引擎「按才下載」（插件本身仍然零權重）

使用者的要求：

> 要神經 embedding 就必然要引入模型權重＋ONNX runtime（幾百 MB 依賴）
> 這部份就可以幫助用戶下載讓他們自己選擇去下載，而不是直接放進去插件當中

所以這一版加的是**下載器**，不是權重：

- **`lib/neural.js`**（新）：選用的神經引擎。使用者按「下載神經引擎」才下載
  - llama.cpp prebuilt（`llama-server`；GitHub Releases，GitHub API 解析最新版，
    macOS arm64 有釘住的保底版本）
  - `bge-small-zh-v1.5-q8_0.gguf`（HuggingFace，**26 MB**）
  到 `~/.dsh/cache/dsh-tavern/neural/`（**不進 git、不進插件包**，可一鍵刪除）。
  下載完由本機 llama-server 提供 OpenAI 相容 `/v1/embeddings`；`ensureServer()`
  自動啟動／重用、`/health` 輪詢、`server.json` 記錄 pid／port。
- **`lib/vector.js`**：新增引擎 `neural`（索引按引擎分資料夾；模型 id
  `bge-small-zh-v1.5-q8_0`）；embedding 走本機 `/v1/embeddings`，客戶端邏輯與
  外部 OpenAI 相同；server 沒開就明確報錯（agent 面照舊安靜跳過）。
- **宿主半**：`neural.status/download/start/stop/remove` 五個 op；`vector.build/
  test/query` 在 neural 引擎下會先 `ensureServer()`（不用自己按啟動）。
- **🔎 向量分頁**：引擎選單多「神經」；顯示下載進度（runtime／模型、%／MiB）、
  下載／啟動／停止／刪除；下載是背景 job，關掉分頁也會繼續（輪詢狀態）。
- **測試**：`test-neural.mjs`（平台／asset／保底／路徑／狀態，不真的下載）加入
  `npm test`；`test-neural-live.mjs` 手動跑真的下載＋llama-server＋相似度驗證；
  `test-vector` 補 neural 引擎；`test-client` 4z 補下載／啟動 UI。
  `npm test` **十六套全綠**。
- **真實驗證**（`test-neural-live.mjs`，macOS arm64／Node 24.21）：真的下載
  llama.cpp prebuilt（壓縮 11 MiB → 解壓 58 MiB）＋ bge-small-zh 模型（25 MiB）、
  啟動 llama-server、打 `/v1/embeddings` → **512 維**；相關句子相似度 **0.711**、
  無關句子 **0.383**；第二次 ensureServer 重用同一個 server。
- 文件：`docs/vector-memory-plan.md` 補神經引擎（§2.2b：來源、大小、生命週期、
  平台、成本、限制）。

⚠️ 宿主半（`lib/index.js`）改了：**要重啟 `dsh web`**。不下載神經引擎就完全
沒有額外負擔（預設仍是內建引擎）。

---

## 2.22.0 — 向量引擎內建（單一插件、零外部依賴）

使用者的要求：

> 我並不會透過外部安裝拆件，也就是如果這個插件需要插件的話，應該自己具備，
> 不要倚賴外部的東西。

所以 2.21.1 的 companion 插件（`plugins/dsh-embed-local`，Transformers.js／ONNX）
整包移除——那仍然是「另一個要裝的東西」。這一版把向量能力直接做進
`lib/vector.js`：

- **內建引擎 `builtin-hash-v1`**：字元 n-gram（中文 2/3-gram、拉丁字詞）特徵哈希
  → 1024 維 → TF `1+log(count)` → L2 正規化；查詢與文件同一個函式，點積＝餘弦。
  **純 JS、零依賴、免安裝、免 API、完全離線**；把全域 `fetch` 拿掉也照樣運作。
- ⚠️ 誠實限制：它是**字面特徵向量**，不是神經語義模型（「客棧」≠「旅店」）。
  要神經 embedding 的人在 🔎 向量 選「外部 OpenAI 相容」自己填 provider 即可
  ——**選項，不是依賴**；不填也完全能用。
- `lib/vector.js`：`provider.engine: 'local' | 'openai'`（預設 local；舊設定
  用「有沒有 baseUrl」推斷）；內建模型固定 `builtin-hash-v1`；切引擎不會把外部
  金鑰帶過去；外部路徑的批次／錯誤處理維持原樣。
- 🔎 向量分頁：**引擎選單**（預設內建 → 不出現來源／模型／金鑰欄位）；
  內建按鈕叫「測試向量」、外部叫「測試連線」。
- 測試：`test-vector.mjs` 重寫（內建引擎的相似度／離線、增量、外部客戶端錯誤、
  檢索失敗路徑）；`test-agent` 9e 改用內建引擎（完全不需要 fetch）；
  `test-client` 4z 驗引擎切換與 patch 形狀。`npm test` **十五套全綠**。
- 文件：`docs/vector-memory-plan.md` 重寫（官方查證＋為什麼不拆插件＋內建引擎的
  限制）；README／`docs/plan.md` 同步。

⚠️ 宿主半（`lib/index.js`）與 agent 面都改了：**要重啟 `dsh web`**。
向量預設關閉；到 🔎 向量 開啟、存一次、按「建立／更新向量」即可（不用裝任何東西）。

---

## 2.21.1 — 本機 embedding 插件（DSH 是萬物皆插件）

使用者的修正：

> 但是 DSH 是萬物皆插件喎，唔應該咁㗎喎，而且對方也是用 note JS

上一版把「DSH 核心沒有 embedding 服務」誤當成「embedding 一定要外接」——那是錯的。
DSH 的能力本來就該做成插件（`@deepseek-ai/dsh-llm` 自己就是服務＋adapter 插件）。
這一版補上 companion 插件 **`plugins/dsh-embed-local`**：

- 獨立 bundle（`dsh.bundle.patch`），依賴 `@huggingface/transformers`（ONNX）只住在
  這個插件裡；`index.js` 只 import `node:`，重依賴**第一次算向量時**才動態 import
  → 缺依賴回 503，DSH 照樣啟動（不重蹈「宿主同步導入失敗整個 dsh web 起不來」）。
- OpenAI 相容端點：`/api/dsh-embed/v1/embeddings`、`/health`、`/models`；
  本機同源圍籬；依 `maxBatch` 分批；錯誤明確（503 缺依賴／500 模型錯誤）。
- 預設模型 `Xenova/jina-embeddings-v2-base-zh`（768 維、中英），可改 `model`／
  `dtype`（fp32／fp16／q8）／`maxBatch`；模型下載到 `<DSH_HOME>/cache/dsh-embed/`。
- 酒館 🔎 向量多一顆 **「用本機插件」**：把來源填成 `<目前 origin>/api/dsh-embed/v1`
  （只填網址，不呼叫）；儲存後按「測試連線」。
- 實測：本機 Node 24.21.0 用 `Xenova/all-MiniLM-L6-v2` 載入模型、2 段文字 → 384 維 OK。
- 測試：`plugins/dsh-embed-local/test-route.mjs`（形狀／分批／圍籬／缺依賴 503，
  **不需要模型**）加進 `npm test`；`test-embedder.mjs` 會下載模型，手動跑。
  `npm test` **十六套全綠**。

⚠️ 這是**另一個插件**：要另外安裝（Plugins → Add plugin，選
`plugins/dsh-embed-local`）。不裝也不影響酒館——只是沒有本機 embedding 來源，
仍可填外部 OpenAI 相容 provider。

---

## 2.21.0 — 向量記憶（官方怎麼做，我們跟著做哪一半）

使用者（原始需求）：

> 我並不需要跨房間搜尋，我只需要一些向量數據庫和普通的記憶系統，真的不需要嗎？
> 你去看看官方怎樣做先？

**先查官方**（結論寫在 `docs/vector-memory-plan.md`）：

- SillyTavern 官方的形狀是 **本機檔案型向量索引（Vectra，JSON 存在使用者資料夾的
  `/vectors`）＋ 使用者自己選的 embedding provider**（本機 Transformers／Ollama／
  vLLM，或 OpenAI／Cohere／SiliconFlow 等 API）。Chat Vectorization 的預設值是
  「每則訊息切 400 字塊、最近 2 則當查詢、門檻 25%、取 3 則、最近 5 則不檢索」。
- **DSH 官方沒有** embedding 服務／向量索引／RAG 套件：唯一的模型入口
  `@deepseek-ai/dsh-llm` 只有文字串流。所以 embedding 一定得外接——這點跟 ST 相同。

**這一版照那個形狀做**（不引入任何依賴）：

- **`lib/vector.js`（新）**：OpenAI 相容 `/embeddings` 客戶端（批次、金鑰、
  錯誤明確）；切塊（400 字、自然邊界）；增量索引（`sha1(model+原文)` 沒變就不重算）；
  索引＝`~/.dsh/cache/dsh-tavern/<酒館>/vectors/<room>/<model>/` 的
  `manifest.json` ＋ `vectors.f32`（L2 正規化、點積＝餘弦）；檢索（門檻／topK／
  retain 最近 N 則不檢索）；失敗一律安靜跳過。
- **宿主半 6 個 op**：`vector.read/write/build/purge/test/query`。
- **agent 面**：`agent/pre-step` 用最近幾則訊息檢索，命中片段以「過去的片段」模板
  接在最新使用者訊息前面（走跟記憶／世界書同一條路；**不動系統提示前綴**，
  對 KV 快取友善）。
- **🔎 向量分頁**：啟用開關、來源／模型／金鑰（空白＝保留，另有清除金鑰）、
  查詢則數／取回塊數／門檻、儲存、測試連線、建立／更新向量（回報新算／沿用）、
  清除（二段確認）、狀態（塊數／維度／大小／是否過期）。
- **文件**：新增 `docs/vector-memory-plan.md`（官方查證＋設計＋成本＋限制）；
  README／`docs/plan.md`／`docs/storage-benchmark.md`／`docs/turns-memory-plan.md` 同步。
- **測試**：新增 `test-vector.mjs`；`test-agent` 9e（pre-step 真的注入、關掉不動、
  provider 掛掉放行）；`test-client` 4z（分頁／RPC 參數／二段清除）。`npm test`
  **十五套全綠**。

⚠️ 宿主半改了（`lib/index.js`、`lib/agent.js`）：**要重啟 `dsh web`**；
向量預設關閉，要到 🔎 向量 分頁設好 provider 才會作用。

---

## 2.20.0 — 跨房搜尋（純檔案、可丟索引）

使用者（原始需求）：

> 我應該用 SQLite 做記憶系統好還是直接用純文本記錄好？還有一些小工具也是這些問題，
> 例如向量數據庫這些

**先量再講**：`bench/storage-bench.mjs`＋`docs/storage-benchmark.md` 把三條路都實測了
（12 萬則：純文字掃描 114 ms、SQLite 全表掃描 28 ms、FTS5 中文召回 0、
bigram 索引查詢 ≈0 ms、向量暴力 79 ms／10 萬條）。結論是**檔案仍然是真相**，
所以這一版照那個結論做了第一個「小工具」：搜尋。

- **`lib/search.js`**（新）：掃描 `chat.jsonl`（`seq` 與 `turns/`／記憶來源同一套號碼），
  加上選用的 bigram 索引。索引只是一份 JSON，住
  `~/.dsh/cache/dsh-tavern/<酒館>/search/`（per-room `mtimeMs`＋`size` 指紋判斷過期）；
  過期／壞掉／刪掉一律退回掃描，`chat.jsonl` 一個字都不動。
- **三個 op**：`search.query`／`search.index`／`search.status`（宿主半）。
- **🔍 搜尋分頁**（瀏覽器半）：這一間房／整間酒館、命中列顯示「第 N 句 · 誰」與前後文、
  點一下跳到那一則（跨房先換房間再捲）；「⚡ 建立索引」按鈕顯示索引大小。
- **測試**：新增 `test-search.mjs`（`seq` 對帳、召回、索引＝掃描、過期／壞掉退掃描、
  快取不進酒館資料夾）＋ `test-client` 4y（分頁、RPC 參數、seq／snippet、跳轉、
  範圍切換、空查詢）。`npm test` **十四套全綠**。
- 文件：`docs/search-plan.md`（設計）、`docs/storage-benchmark.md`（實測）、
  README／`docs/plan.md`／`docs/turns-memory-plan.md` 同步。

⚠️ 宿主半改了（`lib/index.js`）：**要重啟 `dsh web` 才有搜尋 op**；瀏覽器半會自己推上去。

---

## 2.19.1 — 整合 `origin/main` 的 2.14.1（模型選單捲動）

這一版沒有新功能，只有**把遠端 2.14.1 整合進來**：

- `origin/main` 的 2.14.1 修了 **模型／工具權限選單不能捲**（面板改成直的 flex、
  清單給高度來源 `flex:1 1 auto;min-height:0`）。那一段**手動套用到 `lib/client.js`**，
  因為本地 2.15–2.19 已經改過同一個檔案。
- preset 的實作**沿用本地 2.15.0**（子外掛用 `file://` 絕對路徑、`preset.status`
  回報名冊狀態）；2.14.1 的 `ensureRuntimePreset` 沒有保留，歷史說明留在下面。
- 合併之後 `npm test` **十三套全綠**。

---

## 2.19.0 — 世界書補完：跨輪掃描、機率、遞迴掃描

使用者（2026-11-13）：

> 還有世界書這些都未十分完善

照 `docs/worldbook-plan.md` §2 的順序做了前三項（三個都會動 `collectLore()`
的輸入形狀，所以一起改最便宜）。**預設行為一個字都不變**——三個新欄位都是
SillyTavern 的同名欄位，沒有它們的書完全照舊。

### 1. `scanDepth`：跨輪掃描

以前關鍵字**只掃這一輪**。所以「上一輪提過鳳梨、這一輪沒提」那條設定就消失了。

- `scanDepth: 3` ⇒ 掃最近 3 則訊息（**每條條目自己算**，不是全體一個範圍）
- 歷史從 `agent.session.deriveMessages()` 拿（DSH 投影好的那一份），只收
  `user`／`assistant`——系統提示與工具結果不是「對話」
- 沒有 `scanDepth` ⇒ **只掃這一輪**（與以前一字不差）
- 上限 100；字串數字也收（ST 匯入的書常常是字串）

### 2. `probability`：機率

- `probability: 60` ⇒ 六成機率注入；`useProbability: false` ⇒ 一律注入
- 沒有欄位 ⇒ 100%（行為不變）
- 骰子順序照 ST：**先過關鍵字，再擲骰子**；`constant` 也要過
- ⚠️ 亂數來源可注入（`options.random`）：`collectLore()` 以前是純函式，
  測試要能固定骰子，不然測試會變成擲骰子

### 3. 遞迴：`excludeRecursion`／`preventRecursion`／`delayUntilRecursion`

被注入的內容**可以觸發別的條目**：

- `delayUntilRecursion: true` ⇒ 只在遞迴層出現（第一次掃描跳過）
- `excludeRecursion: true` ⇒ 不可以被別人的內容觸發（第一次仍可）
- `preventRecursion: true` ⇒ 它會被注入，但**它的內容不再拿去掃**
- 深度上限 0～5；**預設 0（不開）**，只有書裡真的用了上面任一旗標時才自動 2 層
  ——既有書的行為不變，而作者寫了旗標就代表他要遞迴
- 已選過的不會重選，兩條條目互相提到也不會無限迴圈

### 刻意沒做

`sticky`／`cooldown`／`delay`（不包含 `delayUntilRecursion`）：它們需要
**每一份對話的回合狀態**（誰在第幾輪生效過），要一個側檔——那是下一個大工程。
`depth` 也還是不做：插在中間會讓 KV 快取的前綴失效。

### 測試

- `test-worldbook` 10：`scanDepth` 每條自己算、沒有 depth 照舊、字串／上限。
- `test-worldbook` 11：0／50／100、`useProbability:false`、constant 也過骰子、
  亂數注入。
- `test-worldbook` 12：三個旗標、深度 0/1/2、環、`preventRecursion`、
  自動開關（沒旗標的書不變）。
- `test-agent` 9c：`session.deriveMessages()` 真的被拿來掃；沒有歷史／歷史壞掉
  就退回這一輪。

### 要重啟

agent 面改了（`scanDepth` 要讀歷史）⇒ **重啟一次**。

---

## 2.18.0 — 回覆格式真的可以「控制」了：標記／引號／括號編輯器 ＋ 房間層只蓋模式

使用者（2026-11-13）：

> 佢亦無法啟動…控制回覆的格式

### 以前只能手改 JSON

`render.json` 有 `mode`／`markers`／`quotes`／`parens`／`choicesClickable` 五組，
而介面只有兩格（模式、選項可不可以點）。想改 `<台詞>` 這個標籤名、或加一組
`《》`，只能自己去翻檔案——那正是「格式控制不起來」的另一半。

### 這一版加了什麼

**⚙️ 設定 → 回覆格式** 現在有三組編輯器：

| 編輯器 | 規矩（本機先擋，宿主再驗一次） |
|---|---|
| 標記（只在 `marked` 模式用） | 一行一個標籤；不可以有空白或 `< > /`；同名**後面的贏**；最多 12 個 |
| 引號 | 成對；左右都要填、不可以一樣；**至少留一對**；最多 8 對 |
| 括號 | 同上；最多 6 對 |

- 編輯的是**草稿**，按「儲存標記與符號」才寫（逐鍵寫會讓 `render.json`
  一直在半完成狀態）。
- 儲存是**整份寫入**（markers＋quotes＋parens 一起），所以三組不會互相蓋掉。
- 本機擋下來時**一個字都不送**，並說出哪一格不對——不要等宿主回一個 `dropped`
  才讓使用者猜。

### 房間層：**只蓋模式**

`room.json` 多了 `renderMode`（`''`＝聽酒館的；`plain`／`marked`／`structured`）。
⚙️ 房間 多一格「這一間房的回覆格式」。

⚠️ **只蓋模式，不蓋標記／引號／括號**：那些是「這間店怎麼讀訊息」的定義，
分散到每一間房會讓同一句話在 A 房是台詞、B 房是旁白。

兩邊都要生效：

- **提示詞**：`renderDirectiveFor(cardFile, roomRenderModeOf(binding))`
- **解析**：`parseConfigFromRender(..., modeOverride)`——選完**立刻**用新模式解析，
  不必等清單重讀（`chat.roomRenderMode` 是解析那一邊的草稿）。

### 測試

- `test-render`／`test-client` 4s：房間覆寫的鏡射（合法才蓋、否則聽酒館的）；
  `RENDER_LIMITS` 兩邊一致（12／24／8／6）。
- `test-client` 4y：編輯器真的畫出來、改標籤要按儲存才送、整份寫入帶著
  引號／括號、本機擋壞值（不送）、引號改一對、房間選單送 `{ renderMode }`。
- `test-client` 4s：`sanitizeMarkers`／`sanitizePairs` 的每一條規矩。
- `test-agent` 15：`renderDirectiveFor` 的房間覆寫（marked／structured／不認得的值）
  與原始碼接線。
- `test-workspace` 15f：房間 `renderMode` 預設、寫入、清單投影、壞值回報
  **不清掉上一個合法值**、讀取不改檔。

### 要重啟

宿主半／agent 面都改了 ⇒ **重啟一次**。

---

## 2.17.0 — 記憶管理器 v1：一條記憶一個檔，永遠注入

使用者（2026-11-13）：

> 繼續完善餘下的酒館流程…世界書這些都未十分完善，記憶管理器這些

### 這是什麼

房間頁多了 **🧠 記憶**：這一間房的長期記憶，**一條一個 `.md`**：

```
rooms/<roomId>/memory/
├── 還欠你一頓飯.md
└── 阿玉的口頭禪.md
```

```markdown
---
id: "m1k3x9-a7f2"
title: "還欠你一頓飯"
kind: "thread"
enabled: true
order: 20
position: "inherit"
source: [3, 7]
createdAt: "2026-11-13T13:40:00.000Z"
updatedAt: "2026-11-13T13:40:00.000Z"
---
她說過下次你來不用付錢。
```

### 它跟世界書哪裡不一樣

| | 世界書 | 記憶 |
|---|---|---|
| 住哪 | 酒館層（`worldbooks/`） | **房間層**（`rooms/<room>/memory/`） |
| 什麼時候出現 | **關鍵字命中**才注入 | **永遠注入**（這一場已經發生的事） |
| 預設位置 | 書 → 房 → 酒館 → `in-chat` | 條目的 `position` → 房間的 `memoryPosition` → `in-chat` |
| 預算 | 全域字元預算 | 房間的 `memoryBudgetChars`（預設 2000），**三堆共用**、逐條放、放不下整條跳過 |

### 零模型

**插件不呼叫模型**：沒有「自動摘要」按鈕。研究報告的結論是「摘要需要模型，
但那應該是使用者明確觸發的 agent 行為」。所以：

- 使用者自己在 🧠 記憶 新增／編輯
- 或外面的 agent 讀 `turns/`、寫 `memory/`（**每句一檔**的第二個用途）

### 手改是合法的

front matter 是**受控方言**（`key: <JSON 值>`）。不認得的鍵、註解行會原樣保留，
**我們重存一次不會洗掉你的欄位**。沒有 `id` 的手寫檔用檔名推一個**穩定**的 id
（同一個檔名永遠同一個 id，不會讀兩次變兩條記憶）。

### UI

房間頁 → 🧠 記憶：

- 設定：啟用／位置（訊息前、系統提示前／後）／預算
- 清單：標題、分類、順序、位置、來源、正文摘要、逐條注入開關
- 編輯：標題、內容、分類（canon／summary／thread／note）、位置、順序、來源
  （`3-7, 12` → 整數陣列，對得上 `turns/` 的 `seq`）
- 刪除：二段確認（第一次只提醒）

### ⚠️ 兩個容易安靜壞掉的接點

1. **逐條開關只送 `{ id, enabled }`。** `memory.write` 是整份寫入，但宿主半會
   **先讀舊的那一條再合併**——所以正文不會被清掉。反過來說，如果有人把那個
   合併拿掉，症狀會是「按一下開關，正文就不見了」。
2. **`useWorldbook: false` 不再等於「不掛 pre-step」。** 記憶也走那一條路；
   世界書那一段自己看那個開關。舊的「關掉世界書就完全不掛 hook」在 2.17 改掉了。

### 測試／文件

- 新 `test-memory.mjs`：front matter 往返（冒號／引號／正文分隔線／extras 保留）、
  正規化、渲染預算、三堆共用預算、`inherit`、房間設定、穩定 id。
- `test-agent` 9b：系統提示與訊息兩條路都注入、關掉就沒有、`system-after` 只在系統提示、
  預算只放得下 order 小的、沒有綁定就放行。
- `test-workspace` 15d／15e：CRUD、改標題不改 id、手改欄位保留、壞 id 報錯、
  手寫檔 id 穩定、房間三格與清單投影。
- `smoke` 11m：走真的 HTTP 的 `memory.list`／`write`／`delete` 與 `room.write`。
- `test-client` 4x：清單／設定／開關只送 id＋enabled／二段刪除／新增編輯器／
  來源鏡射（`3-7, 12` → `[3,4,5,6,7,12]`）。
- 設計與「為什麼不要資料庫」：`docs/turns-memory-plan.md`。

### 要重啟

宿主半多了三個 op、agent 面改了注入路徑 ⇒ **重啟一次**。

---

## 2.16.0 — 每句對話變成一個檔案（`rooms/<room>/turns/`，投影）

使用者（2026-11-13）：

> 如果需要的話可以直接每句對話變成一個具體的文件

### 這是什麼

對話頁 → 📄 檔案 → 「📝 匯出每句一檔」。按一下之後：

```
rooms/<roomId>/turns/
├── 000001.md
├── 000002.md
└── …
```

```markdown
---
seq: 2
who: "老闆娘"
role: assistant
at: "2026-09-27T13:30:36.502Z"
---
「坐吧。」
她把杯子推過來。
```

### ⚠️ 它是投影，不是真相

`chat.jsonl` **一個字都不會變**（I2）。`turns/` 由它生成：

- 可以整包刪掉，按一下重新生成
- 刪過訊息再按，舊投影會自動清掉
- **只清我們自己的檔名**（`000002.md` 這種）；`turns/` 裡你自己放的筆記一律不動

不讓它當真相的三個理由寫在 `docs/turns-memory-plan.md` §2.3：原子追加、
SillyTavern 讀得懂、一行壞掉只損失一行。

### front matter 只有原文就有的東西

序號、誰說的、角色、時間。**沒有 `kind`**——那是解析出來的語意，
而 `docs/reply-format.md` 的 I3 說解析只發生在渲染期。寫進檔案就等於把規則寫進資料。

### 為什麼要兩個檔名以外的東西

使用者要的是「給人看、給外面的 agent 讀」的形狀：可搜尋、可 diff、可單獨開啟。
記憶管理器（下一個）就是靠讀 `turns/` 與寫 `memory/` 來運作——
**插件自己不呼叫模型**，摘要留給外面的 agent 由使用者明確觸發。

### 效能

一萬則 ≈ 一萬個小檔。所以它是**按需生成**，不是每次送訊息都寫。
要不要加索引（可丟棄、住 `~/.dsh/cache/`）先量再講——
**不引入資料庫**，理由在 `docs/turns-memory-plan.md` §1。

### 測試／文件

- `test-workspace` 15c：一則一檔、front matter、`chat.jsonl` 不動、重複按冪等、
  刪訊息之後清舊投影、**不碰使用者的檔案**、路徑跳脫擋下。
- `test-client` 14c：檔案分頁看得到 `turns/`、說明「可以整包刪掉重建」、有按鈕。
- `smoke` 12：跨半契約 52 個 op（新增 `room.turns`）。
- 新文件：`docs/turns-memory-plan.md`（含「為什麼不要迷你 DB」與記憶管理器的設計）。

### 要重啟

宿主半多了 `room.turns` ⇒ **重啟一次**。

---

## 2.15.0 — 酒館模式真的開得起來了：preset 改成註冊進 DSH 的名冊

使用者（2026-11-13）：

> 酒館對話好像有點…佢亦無法啟動。那個酒館模式控制回覆的格式

### 問題在哪裡

**DSH 0.2 把「Agent preset」從資料夾改成名冊上的一列**：

| | 舊 | 新（0.2 起） |
|---|---|---|
| preset 在哪 | `~/.dsh/.agent-presets/<id>/`（`preset.yml` ＋ `agent.cordis.yml`） | `agentPresets` 服務的名冊；宣告來自 bundle patch，載入器掛載 |
| 誰讀它 | 舊版 DSH 的 preset 掃描 | **沒有任何程式讀那個資料夾**（upstream `dsh-doc` 的 compositions 文件寫得很直接：*Nothing reads that directory any more.*） |

而插件一直只寫那個資料夾（`lib/preset.js` 的 `ensurePreset()`），所以：

- `preset.ensure` 回 `action: 'created'`、畫面一切正常
- 但名冊上**沒有** `dsh-tavern`
- 於是 `session.create({ agentPreset: 'dsh-tavern' })` 查不到 ⇒ **酒館對話開不起來**
- 而**回覆格式、世界書、角色卡提示詞、每房設定全部掛在那份 agent 面上** ⇒
  使用者看到的是一整片「酒館模式沒有作用」，而且沒有任何錯誤訊息指向 preset

⚠️ 這是**安靜的失敗**：舊資料夾存在、檔案內容正確、`preset.status` 也說「有」。
真正的判斷依據只有一個——**名冊上那一筆**。

### 修法

- `lib/preset.js` 新增 `registerAgentPreset()`：向執行中的 `agentPresets` 服務
  `register()` 一份定義（`id`／`name`／`description`／`order` 與舊的 `preset.yml`
  一字不差）。**冪等**：名冊上已經有就什麼都不做；兩個呼叫同時註冊時的
  `Duplicate agent preset` 也當成「已經在了」，不擋開房。
- 子外掛那一列的 `name` 用 **`file://` 絕對路徑**（`pathToFileURL`）。
  `register()` 掛載子外掛時用的是**它自己的 baseUrl**，不是我們的套件目錄——
  相對路徑與套件名都會走散，而失敗同樣是安靜的（名冊上有、標成 broken）。
  同一台機器上的「嘉立創模式」踩過這一條。
- `preset.ensure`：有 `agentPresets` 服務就走註冊；**沒有**（舊版 DSH）才退回寫
  那個舊資料夾。**註冊失敗不會偷偷改寫舊資料夾**——那只會回一個假的成功。
- `preset.status` 現在同時回報兩邊：`via`（`registry`／`legacy`）、`registered`、
  `broken`。只有舊目錄存在、名冊上沒有的狀態，面板說得出來。
- 客戶端 `ensureChatSession()`：`preset.ensure` 回 `ok: false` 就**停下來**並說清楚
  「preset 沒有註冊成功，請確認 DSH 已重啟」，而不是讓使用者去猜
  `Unknown agent preset` 是什麼意思。

### 要重啟

宿主半改了 ⇒ **`dsh web`／Desktop 一定要重啟一次**（瀏覽器半的改動重新整理就好）。
重啟之後第一次開房（或送訊息）就會註冊；既有對話直接恢復，不需要重建。

### 測試／文件

- `test-preset.mjs` 2b：`register` 真的被叫到、子外掛是 `file://` 絕對路徑、
  `config` 原樣傳遞、名冊已有時不重複註冊、`Duplicate` 當成成功、
  其他錯誤回 `ok: false`。
- `smoke.mjs` 11c：走真的 RPC。先關掉 `agentPresets` 驗舊目錄退路，
  再打開它驗「名冊上多一筆、舊目錄不再被寫」、第二次不重複註冊、`preset.status` 說得出來。
- `verify.mjs` 的「不准碰使用者的預設 preset」：把「任何 `agentPresets` 字樣」放寬成
  「`.select()`／`.defaultId`／`remote.settings`／`settings.yaml`」——
  `register()` 與 `list()` 是**必要**的（理由寫在那一條的註解裡）。
## 2.14.1 — 開新對話失敗（`Unknown agent preset: dsh-tavern`）＋ 模型選單不能捲

> **2.15.0 起由 `registerAgentPreset()` 接手**（子外掛改用 `file://`、`preset.status` 也回報名冊狀態）；下面保留 2.14.1 當時的記錄。

使用者：

> 開新對話失敗：Unknown agent preset: dsh-tavern
> 然後就是選擇模型的時候無法滾動所以我能選擇的受到限制

### 1. preset：DSH 換了機制，我們還停在舊的

| | 舊版（我們 2.6.x 寫的） | 新版（現在） |
|---|---|---|
| preset 住在哪 | `<DSH home>/.agent-presets/<id>/agent.cordis.yml` | **執行中的 `agentPresets` registry**（`@deepseek-ai/dsh-agent-preset` 的一列） |
| 誰讀它 | harness 啟動時掃那個資料夾 | 只認 registry；**不再掃資料夾** |

所以檔案還躺在 `~/.dsh/.agent-presets/dsh-tavern/`，但是沒有人讀它
（registry 的 `available` 只有內建的 `standard`／`ptc`／`minimal`／`cordis`）。

修法（`lib/preset.js` 的 `ensureRuntimePreset`）：

- `preset.ensure` **先**走 `ctx.get('agentPresets').register()`——形狀照出貨的
  `presets/minimal.patch.yml`：`{ id, name, description, order, plugins }`，
  `plugins` 是 loader 的 entry list，`name` 收 `lib/agent.js` 的**絕對路徑**。
- **再照舊寫檔案**：新版多一個沒人讀的資料夾不會壞，舊版少了它就開不了對話。
- ⚠️ `register()` 對 mount 失敗**不丟錯**（記在 `record.broken`），所以註冊完要再
  `resolve()` 一次，把真正的原因帶回去——否則使用者只會看到一句沒有資訊的失敗。
- ⚠️ 重複註冊會丟 `Duplicate agent preset`：先用 `list()` 查、`created: false`
  沿用，不會每次開對話都重新註冊。
- 註冊是**執行時**的，不寫任何使用者設定；DSH 重啟之後第一次要開對話時再註冊。

`verify.mjs` 那條「不准碰使用者的預設 preset」跟著放寬：原本 `agentPresets`
一律禁止，現在**只准註冊我們自己那一個 id**，`agentPresets.select`／`defaultId`／
`config` 仍然禁止——那條規則原本要防的是「用過酒館之後所有新對話都變成酒館模式」，
理由沒有變。

### 2. 模型／工具權限選單不能捲

`.dsh-tv-modelPanel`／`.dsh-tv-permPanel` 把 `overflow` 蓋成 `hidden`，可是面板
**不是 flex 容器**——裡面的 `.dsh-tv-modelList` 只會長到內容那麼高，超出的部分被
切掉，連捲軸都不會出現。模型一多就只能看到前面幾顆。

修法：面板 `display:flex;flex-direction:column`，清單 `flex:1 1 auto;min-height:0`
（它本來就有 `overflow-y:auto`，缺的是**高度來源**），再加 `overscroll-behavior:contain`。

### 測試／文件

- `smoke` 11c：假 ctx 多一個 `agentPresets`，驗 registry 真的被註冊、`id` 與
  `plugins[0].name` 都對、第二次是沿用不是重複註冊。
- `npm test` 十二套全綠（`preset.ensure` 的回應**保留舊欄位** `action`／`dir`，
  新的東西只加一格 `runtime`）。

---

## 2.14.0 — 酒館資料夾＝它在 DSH 的工作區（不再是一堆「未分組」）

使用者：

> 我的意思是我開新酒館的時候會讓我選擇一個路徑，然後展開對話也會幫我開入工作區
> 我期待是可以直接用那個作爲工作區而不是用 temp / 未分組

### 問題在哪裡

酒館的每一間房都是一個**真的 DSH session**（`session.create({ cwd })`），而
session 只帶 `cwd`；DSH 側邊欄的分組單位是**工作區**。`cwd` 不屬於任何工作區的
session 只能落到「未分組」——所以選了資料夾開酒館，對話卻全部散在未分組裡。

### 修法：三個時機登記同一條路徑

| 時機 | 為什麼是這裡 |
|---|---|
| `tavern.add` | 使用者剛選完資料夾——那一刻就該是它的工作區 |
| `session.bind` | 這一間酒館要開始用 DSH 的 session 了（第一次出現在側邊欄） |
| `tavern.workspace`（新 op） | **既有的**酒館／既有的對話不會再走前兩條；開房間時補登記 |

- 走 `ctx.get('workspaceController').create({ path })`——**不是**直接改
  `storages/workspace.json`。那個服務的 `create` 本身是冪等的（同一條正規化路徑
  再叫一次回既有那一筆，`created: false`），而且**已登記的工作區不會被改名**
  （`title` 只在建立時使用）。
- 用 **lazy `ctx.get()`**（同 `archiveDshSessions`）：舊版 DSH 沒有這個服務就安靜
  跳過。工作區只是側邊欄的分組，不該讓「加酒館」或「送訊息」失敗。
- 客戶端只在**換酒館**時問一次（`ChatPanel` 的 `workspaceAsked`），不是每開一間房
  都問。

### 刻意沒有做的事

- **移除酒館不會刪掉那個工作區**：只封存 session（原本的行為）。工作區是使用者
  資料夾的登記，刪掉它等於替使用者決定「這個資料夾不該在側邊欄」。
- **不改工作區的名字**：名字是 DSH 建檔時用的資料夾名，要改請在 DSH 那邊改。

### 測試／文件

- `smoke.mjs` 4：`tavern.add` 送出的路徑**就是**酒館資料夾（而且只有一次）；
  新的 `tavern.workspace` op 存在、回報 `ok`、再叫一次仍是同一條路徑。
- 假 ctx 的 `workspaceController` 多了 `create`（只記錄路徑——真正的分組是 DSH
  的 registry 做的）。

---

## 2.13.0 — 更多可以調的店面元素：邊框形狀、屋簷、植物、窗與門

使用者：

> 很接近，最好多幾個元素可以這樣調整，然後就是邊框形狀這些也應該是可以調整的。

### `shop.json` 多五個欄位

| 欄位 | 值 | 預設 | 意思 |
|---|---|---|---|
| `frameShape` | `rounded`／`sharp`／`arch`／`soft` | `rounded` | 卡片邊框：圓角／方角／拱頂／大圓。 |
| `roof` | `none`／`eaves` | `none` | 店頂加一道伸出的屋簷。 |
| `plant` | `none`／`pot`／`bush` | `none` | 門口植物：一盆／一叢。 |
| `windows` | `cross`／`plain`／`none` | `cross` | 十字窗／素面窗／不要窗。 |
| `door` | `arch`／`square` | `arch` | 拱門／方門。 |

- **邊框形狀**會同時套到卡片與店面裁切（`data-shape`）；拱頂的上面兩角是
  `--tv-street-radius-arch`，不會出現「卡片圓、圖不圓」的缺口。
- **屋簷**、**植物**畫在裁切層外面，所以只有 `frame: "break"` 的卡可以伸出卡外；
  規矩卡會被卡框收回。招牌、屋簷、植物可以各自破框，不一定要一起。
- **窗與門**在店內，不會破框；只改變店面的樣子。

### UI

⚙️ 設定 → 🏮 店面 多了：**邊框形狀、屋簷、門口植物、窗戶、門**。
所有欄位一樣走 `shop.write` 整份寫入；顏色仍然跟 `theme.json`。

### 測試／文件

- `lib/shop.js` 五個欄位的列舉與預設；`test-workspace` 2c 驗預設、寫入、打錯落回。
- `test-client` 的店面 seed 加 `arch`／`eaves`／`bush`／`plain`／`square`，
  驗 `data-shape`／`data-roof`／`data-plant`／`data-windows`／`data-door`；
  `ShopSettings` 驗完整 patch。
- `docs/shop.md` 更新欄位表與 UI；`README` 補一句。
- 宿主與 client 都改了；**要重啟一次**，再硬重新整理。

---

## 2.12.0 — 破框：規矩是常態，少數店可以越界

使用者：

> 太規矩了、太規定了。正常情況或者我期待的樣子是有些招牌會跨界越界，
> 就像某些遊戲卡片一樣：有一個明確的規限，但一些特殊的卡片為了突顯特色
> 會做一些超越界限的 UI。現在這種限制就讓風格太死板，並沒有熱鬧繽紛的感覺。

### 框架：`frame`

`shop.json` 多一個欄位：

```json
{ "frame": "normal" }
```

| 值 | 意思 |
|---|---|
| `normal`（預設） | 招牌留在卡片邊界內；卡片排得整齊。 |
| `break` | 卡片 `overflow` 打開，招牌可以伸出卡外；卡片微微旋轉 −0.6°，hover 回正。 |

**只有那張卡破框**。街道骨架、路面、彩旗、其他卡仍然守規矩——先有框架，破框才
看得出來。UI：⚙️ 設定 → 🏮 店面 → **框架（規矩／越界）**；只建議少數店用。

### 新的招牌樣式

- `projecting`（伸向街道）：招牌從店側伸出去，附一根小支架；左邊的店往右伸、
  右邊的店往左伸。需要 `frame: "break"` 才不會被卡片裁掉。
- `marquee`（橫跨店頂）：招牌橫過整個店頂，左右各伸出 6%；同樣需要 `frame: "break"`。

### 街道：彩旗與更活的節奏

- 路口多一串**彩旗**（`.dsh-tv-streetBunting`）：顏色直接取每間店的 `accent`，
  不是另一套固定色；窄螢幕收起。
- 破框卡 hover 時 z-index 提高，招牌可以壓過鄰卡／路面；平常規矩卡不會。
- 卡片前面多一層 `.dsh-tv-shopClip`：牆／圖／門／窗／遮陽棚在裡面裁圓角；
  **招牌與燈籠在外面**，所以破框時不會被圓角或 overflow 切掉。
- 街頁 `overflow-x:hidden`（`overflow-y:auto` 不變），破框招牌不會讓整頁長出橫向捲軸。

### 測試／文件

- `lib/shop.js`：`frame`、`projecting`、`marquee` 的驗證；`test-workspace` 補預設與
  寫入（含打錯的值落回 `normal`）。
- `test-client`：破框卡的 `data-frame`／`data-sign`、彩旗數量與顏色、`ShopSettings`
  的 frame 儲存。
- `docs/shop.md` 加「破框」一節；`design-language.md` §0.0 註明「破框是幾何例外，
  不是顏色例外」。
- 宿主改了 `shop` 的正規化（新欄位）；**要重啟一次**，再硬重新整理。

---

## 2.11.0 — 每間店有自己的店面：`shop.json`、招牌與店面樣式

使用者：

> 顏色問題所以並沒有很好地呈現，而且店舖也很死板，並沒有呈現到內部的裝修風格，
> 讓酒館各有特色。這部份可能你也要設計個框架，讓這些文件夾能夠自定義自己的面板招牌。

### 三層，分清楚

| 層 | 決定什麼 | 誰決定 |
|---|---|---|
| 街道 | 牌坊、路面、卡框、按鈕 | **DSH 原生** |
| 店面 | 招牌、牆、門、窗、遮陽棚、燈籠、店面圖 | 這間酒館的 **`theme.json` 色盤** ＋ `shop.json` |
| 室內 | 大廳／房間的 UI | 這間酒館的 `theme.json` |

店面卡的下半（名字、計數、按鈕）維持 DSH 的閱讀層；**上半的店**吃這間酒館的
theme 色盤。所以「墨藍」那間店在街上會是藍灰的店面，而不是全部店都同一個顏色。

### 店面（`shop.json`）

新增 `lib/shop.js`（純資料／驗證）＋ `<酒館>/shop.json`：

```json
{
  "version": 1,
  "sign": "醉月樓",
  "tagline": "今夜有酒，也有故事。",
  "signStyle": "plaque",
  "facade": "noren",
  "awning": "solid",
  "lantern": "cool"
}
```

- `sign`：招牌字（留空＝酒館名稱）；`tagline`：一句話。
- `signStyle`：`hanging`（吊牌）／`plaque`（門楣）／`banner`（店側）。
- `facade`：`classic`（門＋兩窗）／`noren`（暖簾）／`counter`（開放櫃檯）。
- `awning`：`stripes`／`solid`／`none`；`lantern`：`warm`／`cool`／`none`。
- 沒有檔案是正常的；壞檔回預設但 `broken: true`；不認得的 key 丟掉；長度／控制
  字元在宿主收斂。詳細：[docs/shop.md](docs/shop.md)。

宿主：`shop.read`／`shop.write`；`street.cards` 每張卡多一個
`shop`（含 `palette`：從 `theme.json` 算好的 accent／surface／text／line／glow）。
`palette` 一次回，街不必為每間店再打一次 `theme.read`。

### 店面長什麼樣

- 沒有店面圖：用 CSS 畫**牆、門（拱形）、兩扇窗、遮陽棚、招牌、燈籠**；
  `noren` 加門簾、`counter` 改成櫃檯。
- 有店面圖：圖就是牆，門／窗／櫃檯藏起來；招牌、遮陽棚、燈籠疊在圖上。
- 招牌吃 `--shop-surface`／`--shop-text`／`--shop-accent`；遮陽棚吃
  `--shop-accent-soft`；燈籠暖色用 `glow`、冷色用 `accent`。
- 左右錯位、路面、牌坊維持 2.10.1；店舖比例不變（330／112）。
- 店面卡的文字（名字／tagline／計數）維持街道的 DSH 色，只有「店」是酒館色。

### UI：⚙️ 設定 → 🏮 店面

酒館設定多一區「店面（街上看到的那張臉）」：

- 招牌字、一句話；
- 招牌樣式、店面樣式、遮陽棚、門邊的燈；
- 「儲存店面」寫 `shop.json`。

顏色仍然在**房間的 ⚙️ 房間 → 🎨 這間酒館的外觀**（2.10.0 的五個 preset）；
店面會跟著變，街道不會。

### 測試

- `test-workspace` 2c：`shop.json` 預設、寫入、壞檔、未知 key、長度／列舉收斂。
- `smoke` 4c：`street.cards` 帶 `shop` 與 `palette`；`shop.read`／`shop.write` 契約。
- `test-client`：店面 seed（招牌／tagline／data-*／`--shop-accent`）、沒有 shop 的
  預設 fallback、`ShopSettings` 儲存送出的完整 patch。
- 版本 2.11.0；**宿主多了 `shop.read`／`shop.write`，要重啟一次**（店面卡才有
  `shop.palette`；硬重新整理只會有預設樣式）。

---

## 2.10.1 — 把街道還給街道；店舖收小、可捲動

使用者：

> 滾動呢？街道呢？店舖太大了，把街道完全佔據了，變成一個分隔線，不夠明顯的街道感。

### 街的比例

- **卡片收小**：店面卡最大寬度 `440 → 330`、店面高度 `136 → 104`、店招
  `66 → 56`、內文與按鈕一起收；一間店不再佔掉半條街。
- **街道變寬**：兩欄間距 `88px → clamp(150px, 19vw, 250px)`，中間不是一條
  2px 虛線，而是一條**有路緣、鋪面、中線的路**：
  - `.dsh-tv-streetRoad`：寬 `clamp(110px, 14vw, 200px)`，左右各一條路緣；
  - 鋪面用低對比的點狀紋理（DSH 的 line token，不是貼圖）；
  - 中間一條虛線；兩側留出人行道，店舖的內側對齊街道。
- **街尾的新增**：從 180px 的大卡改成 **一條約 56px 的虛線膠囊**「新增酒館」，
  不再把頁面拉長；上方牌坊的「＋ 新增酒館」仍然是主要入口。
- **左右錯位**：右邊的店往下錯開 28px（窄螢幕取消），街道不會像表格。
- **窄螢幕**：`900px` 以下牌坊的按鈕先收到下面；`820px` 以下改成單欄，
  街道變成**左側 16px 的路面**（不是消失），卡片沿著路邊排。
- **牌坊收斂**：高度 `132 → 118`，街招 padding／字級跟著收，讓第一排店
  更快出現在視窗裡。

### 滾動

- `.dsh-tv-streetPage` 現在是 **`height:100%; overflow-y:auto`** 的捲動容器
  （`overscroll-behavior:contain`）。主面板高度不是無限的；店舖變多或視窗變矮時，
  街可以自己捲，不再被切掉。
- 骨架卡高度 `250 → 190`，載入時不會先撐出一大塊空白。

### 測試

- `test-client.mjs`：街的容器現在是「兩間店＋一條街」（3 個 child）；
  新增 `dsh-tv-streetRoad` 的存在斷言與「街頁要 `overflow-y:auto`」的斷言。
- 沒有資料變更；client-only，**硬重新整理**即可。牌坊／店面的主機欄位若還沒
  重啟過宿主（2.8/2.9），照舊要重啟一次才會有 `front` 店面圖。

---

## 2.10.0 — 街門（牌坊）、左右店面、街跟 DSH；換色搬進房間

使用者：

> 入口有一座牌坊，然後店舖一左一右，現在只是一個簡單的列表就沒有那麼好的感覺。
> 配色也要再處理……我是希望進去房間後才處理的。現在元件的顏色盡量貼合 DSH，
> 酒館的裝修也應該是可以調整的，不過街道就盡量貼合 DSH。

### 街：一條有門的街

- **入口牌坊**：`酒館街` 街招掛在牌坊正中央（`dsh-tv-paifang`），屋頂／橫樑／
  兩柱／兩盞燈都是 CSS 畫的，沒有貼圖。街招上的字才是 `h2`（牌坊結構
  `aria-hidden`），讀屏不會讀到一堆裝飾。
- **店面一左一右**：`dsh-tv-streetAvenue` 是兩欄網格，卡片照 DOM 順序輪流放左右，
  中間一條虛線是街道。窄螢幕自動收成單欄；DOM 順序不變（Tab 與讀屏照原順序）。
- **「新增酒館」移到街尾**：像街底的一塊新地，不再跟店面搶位置。
- **街招下的一行**：`N 間酒館・目前：…`，然後才是說明；說明置中、最多 560px。

### 顏色：街道跟 DSH，房間才是酒館的

- **街的 CSS 不再用 `--dsh-tv-*`**（那是酒館 theme）。街先把 DSH 原生
  `--dsw-alias-*` 收斂成 `--tv-street-*`（表面、文字、線、brand、danger、
  `--dsw-radius-*`、`--dsw-shadow-lv3`），所有街的規則只碰這一組。
- **街不再呼叫 `ensureTheme`**：從酒館回到街，街不會被上一間酒館的色盤染色。
  主題在 `openTavern`／`continueTavern` 進酒館時才讀。
- **街上的按鈕也走 DSH**：`MapBtn` 在 `.dsh-tv-streetPage` 底下被覆寫成
  DSH 的 primary／border／label 色；`IconShopSign`（店招）與 `IconStreetMark`
  （空街的牌坊）是 `currentColor`，不再借用酒館主題的燈籠。
- **酒館區不動**：大廳／包廂／卡司／藏書／房間照舊吃 `theme.json`。

### 換色：進房間之後

- 對話頁的 **⚙️ 房間** 分頁最下面多一塊 **「🎨 這間酒館的外觀」**：
  `暖燈`／`墨藍`／`森林`／`紙白`／`夜紫` 五個 preset，按一下
  `theme.write`（整份 `{ base, tokens, style }`），再 `theme.read` 重新套用。
- preset 是**酒館主題**，不是街的皮膚；套用到這間酒館的所有房間。`custom.css`
  仍然是最後一層。按鈕有 `aria-pressed`、`focus-visible`，切換中停用。
- 這一塊放在房間裡是刻意的：使用者「進去房間後才處理」；街是 DSH 的導航。

### 測試與文件

- `test-client.mjs`：街頁加牌坊／街招／街道容器（兩張卡都在街上）的斷言；
  新增「房間快捷換色」：五個 preset、按「墨藍」會送 `theme.write` 的
  `base`／`tokens`；token 分區掃改成 **DSH 區（側邊欄＋街）vs 酒館區**，
  並釘住街的 `--tv-street-* ← --dsw-*` 收斂。
- `design-language.md` §0.0 從「兩個區」改成「兩個規矩、三個區」：街在 main
  面板，但屬於 DSH 導航區；新增「換色在哪裡按」。
- 沒有資料遷移；這一版是 client（加大廳/房間的 UI）＋測試／文件。
  **街的牌坊/左右店面/DSH 顏色是 client 變更，硬重新整理即可；`theme.write`
  是既有宿主 op，不需要為換色重啟。**

---

## 2.9.0 — 酒館街的店面卡（P5）

使用者：

> UI 上可不可以「街」多一點點？

街頁從「一排功能卡」變成街道：**店面圖／遮陽棚／街招／計數／最近一間房**。

### 這一版做了什麼

| | |
|---|---|
| **街招** | `酒館街` ＋ 一句「今晚想在哪一間坐下？」；暖光暈、細底線；載入完成後一行 `N 間酒館・目前：…`。 |
| **店面卡** | 卡片上半是店面：有 `art/tavern/` 的主圖就當橫幅（`street.cards` 新回傳 `front`），沒有就畫遮陽棚＋燈籠／圖示；右上角「目前」；下半是名字、路徑、`N 張卡／N 本書／N 間房`、最近一間房。 |
| **統計改成文字 chip** | 不再用 🎭／📖／💬 當結構圖示（emoji 只留給使用者自己選的酒館圖示）；文字在深淺色都比較穩。 |
| **載入／空街** | 載入時三張骨架卡（`aria-busy`／`role=status`），不是一句「讀取中」；空街是燈籠＋說明＋一顆「選一個資料夾，開第一間酒館」。 |
| **可及性** | 卡片主體與「新增酒館」有 `:focus-visible` 外框；`MapBtn` 也補上；`prefers-reduced-motion` 關掉 hover 位移與 shimmer；窄螢幕單欄。 |
| **對比** | 路徑從 text-3 提到 text-2（11px 小字在淺色主題下也讀得到）。 |
| **測試** | 街頁測試改驗新的統計文字與「最近」；CSS 重複 class 的圍籬照舊（media query 用 `.dsh-tv-streetPage .xxx` 前綴，避免被當成同一個 class 定義兩次）。 |

### 沒動到的

- 房東、插件分頁、燈籠、`main:tavern-street` 的導航不變；這一版只動街頁的外觀與 `street.cards` 多一個 `front`。
- 店面圖是**酒館的主圖**（`art/tavern/` 裡 `tavern.json` 指定的那一張，沒有就第一張）；沒有圖也不會壞，遮陽棚就是預設店面。

---

## 2.8.0 — 酒館街搬進插件、房間改成 `rooms/<roomId>/`

使用者：

> 點擊進去先進入街道後才進入酒館，街道可以建立很多酒館。
> 燈籠留着當快捷入口。……對話儲存在哪裏怎樣區分，你再計劃一下，現在的做法好像有點怪怪的。

以及：

> 順便把以前的左下角的位置也移除了，不需要了。

這一版把「酒館街」從側邊欄搬走，也把房間的儲存佈局重做了一次。

### 街：插件頁的分頁 ＋ 燈籠捷徑

```
插件頁 →「酒館街」分頁 ─┐
                        ├→ 街（酒館卡片）→ 酒館 → 房間
燈籠（sidebar.panellist）┘
```

- **`main:tavern-street`**：街是真正的主面板（`TavernStreetPage`），卡片＝酒館，
  「＋」＝選資料夾開一間，「繼續」＝直接開最近一間房。
- **`plugins.tab`**：插件頁多一個官方分頁「酒館街」（`id: tavern-street`,
  `order: 100`）。官方的「發現」也是用這個座位——不接管任何 single 座位。
- **燈籠**：`sidebar.panellist` 的 `id` 改成 `tavern-street`（按下去是街）。
- **酒館頁／對話頁加了「上一層」**：`← 酒館街`、`← 酒館`。側邊欄那棵樹收掉之後，
  導航必須畫在頁面上。
- **舊的左下角整組拿掉**：`sidebar.workspaces` 的接管、`TavernSidebarRegion`、
  子座位鏡射、拖曳分隔線、高度記憶全部刪除。側邊欄回到原生工作區。
  （2.7.2 為了解決「退位」而做的五個子座位鏡射，也隨著接管一起刪掉；那個 bug
  的記錄留在 2.7.2，程式不再需要它。）
- **新宿主 op `street.cards`**：一次回每間酒館的計數＋最近三間房（避免 N 間酒館
  打 N 次 `room.list`）。舊宿主沒有這個 op 時，客戶端退回 `tavern.list`。

### 儲存：房間搬到 `rooms/<roomId>/`

```
<酒館>/
├── rooms/<roomId>/
│   ├── room.json     name / host / cast / sessions{角色→session}
│   ├── chat.jsonl
│   ├── art/ files/ runs/
├── characters/ worldbooks/ art/ workflows/
├── tavern.json       layout: 3
└── .sessions/<sessionId>.json   session → 房間（agent 用的反向索引）
```

為什麼：

1. **路徑不該有角色。** 一間房可以有多個角色（`cast`），舊的
   `chats/<角色>/<roomId>/` 卻把「建立時選的那個角色」寫進路徑——加人、換人、
   改名都不動它，路徑變成歷史遺跡，連資產 URL 也跟着用 `角色/roomId`。
2. **房間要自己講得出有哪些 session。** `room.json.sessions` 是「房間 → session」
   的真相（一個成員一個）；`.sessions/` 是「session → 房間」的反向索引（agent 讀它）。
   以前只有索引，索引掉了就**連房主以外的成員都救不回來**（標頭只認房主）。
3. **清單按最後一句話排**：`chat.jsonl` 的 mtime，不是資料夾 mtime（改設定、丟圖
   都會動到資料夾 mtime，排序會亂跳）。

其他一起改的：

| | |
|---|---|
| **一次性遷移** | `migrateLayout()`：`chats/<角色>/<roomId>/` → `rooms/<roomId>/`，只做 `rename`、冪等、不覆蓋（撞號就停下來回報）；搬之前補 `host`／`sessions`，並把主圖 key 從 `chat:<角色>/<roomId>` 改成 `chat:<roomId>`。舊的 `chats/<角色>/*.jsonl`（2.6 以前）不動也不讀。 |
| **`room.json` v2** | `host`、`sessions`；舊房間讀的時候自動補 `host`（＝舊路徑那一層），`cast: []` 的行為不變。 |
| **綁定雙向** | `bindSession` 同時寫 `.sessions/` 與 `room.json.sessions`；`unbindSession` 兩邊一起清；`rebuildSessionBindings` 優先用房間那一側，再退回 `chat.jsonl` 標頭。 |
| **agent 面** | `roomJson()` 先找 `rooms/<roomId>/room.json`，再退回舊 `chats/...`——多人房間的非房主成員也讀得到每房設定（以前用成員當路徑，讀不到）。 |
| **資產 owner** | 房間資產的 owner 改成**房間 id**（一段）；舊的 `角色/roomId` 仍然收（取最後一段）。主圖 key 由遷移改寫。 |
| **附件路由** | `rooms/<roomId>/files/`；舊的三段 URL `/<角色>/<roomId>/<檔名>` 仍然收。 |
| **session 狀態** | 進房時讀 `room.json.sessions` ＋ `remote.session.list`：不見了就**在送訊息前**說「送訊息會開一個新的，模型不會記得舊對話」；還沒有 session 時也說「第一次送訊息會開一個」。讀不到任一邊就不顯示。 |
| **出廠預設** | 新酒館直接寫 `layout: 3`、`rooms/`；舊酒館第一次被讀到時自動遷移。沒有 `tavern.json` 的資料夾（v1 殘留）**不遷移、也不補檔**——`scaffolded` 的判斷要靠那個檔案。 |

### 插件有沒有資料庫？

沒有「給使用者資料用的資料庫」。DSH 宿主有 `ctx.storageDomain`（JSON／SQLite 後端、
schema 驗證的 KV），但它是**宿主半專用**、住在 DSH 的資料目錄，不能跟着酒館帶走；
DSH 的 session 是 JSONL，另有 `dsh-session-query-sqlite` 當搜尋索引。酒館維持
**檔案是真相**；要加速只做可重建的快取。詳見 `docs/street-storage-plan.md` §6。

### 測試

- `test-workspace.mjs`：新增 13b（房間的 session 清單）與 13c（舊佈局遷移：
  host／sessions／主圖 key／冪等／撞號）。
- `smoke.mjs`：新增 4c（`street.cards`）；房間、資產、附件、workflow run 全部改走
  `rooms/`；舊版殘留仍然是「讀取不補檔」。
- `test-client.mjs`：街頁（卡片、計數、missing、繼續、空街、插件分頁共用同一份）、
  座位清單（街＋酒館＋對話＋插件分頁）、拿掉舊側邊欄那組測試。
- `test-registry.mjs`／`test-workflow.mjs`：路徑改成 `rooms/`。

> ⚠️ 這一版**動了使用者資料夾**（一次遷移）。測試釘住「只 rename、不覆蓋、撞號停下來」；
> 遷移前的資料不會被刪，舊的 `chats/` 裡如果有 2.6 以前的 `.jsonl` 也原樣留著。

---

## 2.7.2 — 酒館街回來了（2.7.1 的診斷是錯的）

使用者：

> 幫我繼續完善這個酒館功能，現在有一些功能隨着更新遺失了，例如酒館街的概念。

### 2.7.1 說「-1 輸給原生 0」——不是，是我們自己崩了

2.7.1 的座位快照長這樣：

| 座位 | 住戶 | priority | active |
|---|---|---|---|
| `sidebar.workspaces`（single） | `dsh-tavern` | -1 | ❌ |
| `sidebar.workspaces`（single） | 原生工作區瀏覽器 | 0 | ✅ |

當時的推論是「priority -1 搶不到 0」，於是只補了一顆 `sidebar.panellist` 燈籠，
酒館街留著但當成「搶不到座位」不再處理。**那個推論是錯的**，而且錯得很貴：
它讓使用者失去了整個導航（酒館街 → 酒館 → 對話）。

真相在 DSH 的 `SlotCore` 裡（`dsh-web-frontend` 的 slot 核心）：

- 座位排序是 **priority 由小到大**，第一個勝出——原始碼的錯誤訊息寫得很直白：
  「register at a different priority to shadow it (lowest renders)」。
  **`-1` 比原生的 `0` 小，所以我們本來就是勝出者。**
- `active: false` 不是「輸了」，是 **abdicated**（渲染期崩掉、被退位）。
  `entriesOfSlot()` 會濾掉退位的那一筆，下一個候選人（原生）補上。

那一筆為什麼崩？`renderSlot` 是**綁在「勝出的那一筆註冊」**上的：它只認那一筆
`children` 裡宣告過的子座位，其他的一律丟 `SlotOwnershipError`。原生的
`WorkspaceBrowser` 每畫一條 session 列就會呼叫：

```
sidebar.workspaces.session.row.action
sidebar.session.row.leading
sidebar.session.row.trailing
sidebar.session.row.hover
```

而我們只鏡射了 `directoryFlow`。**第一條手動展開的列一畫，整個酒館街就退位**，
原生安安靜靜地接手——沒有錯誤訊息、也沒有日誌，只有「側邊欄裡什麼都沒有」。

### 這一版做了什麼

| | |
|---|---|
| **五個子座位全部鏡射**（`WORKSPACE_CHILD_SLOTS`） | 原生宣告幾個，我們就宣告幾個**新名字**的鏡射座位（`dsh-tavern.workspaces.*`）。不能沿用原名——原生那一筆還活著，名字已經被它宣告走了，再宣告一次會丟「already declared」 |
| **住戶跟著搬**（`syncWorkspaceMirrors`） | 不只初始那一次：`slots.subscribe(seat, …)` 之後來源座位一有增減就跟著補／拆。搬的是 `entriesOfSlot()` 的**勝出者**（已退位的不搬，不然會把崩掉的那一筆再搬一次） |
| **每一個 `renderSlot` 鍵都換**（`TavernSidebarRegion`） | 逐一映射到鏡射座位；**未知的鍵回 `null` 並警告一次**——DSH 以後多一個子座位時，最壞是少一小塊，不是整個酒館街消失 |
| **priority 維持 `-1`** | 不要再「修」成 `+1`：那才會真的輸掉（`lowest renders`）。測試把這一條釘住 |
| 燈籠留著 | 它是第二個入口（面板入口），不是酒館街的替代品 |
| 測試 | `test-client.mjs` 新增一節：宣告清單、鏡射座位、嚴格版 `renderSlot`（沒宣告就丟錯，跟 DSH 一樣）驅動假的原生瀏覽器把五個座位全打一次；再加一個「未知子座位」的情境 |

### 這一版學到的（給下一個接手的人）

1. **`active: false` 先想「崩了」，再想「輸了」。** 兩種症狀一模一樣（什麼都沒出現），
   但修法完全相反：一個要補授權，一個要改 priority。
2. **接管了一個座位，就要接管它**整個**子樹。** 只鏡射畫面上看得到的那一個洞
   （資料夾選擇）不夠——列上的裝飾、動作、hover 都是子座位，漏一個就退位。
3. **錯誤訊息原文比推論可靠。** `SlotOwnershipError`、`(lowest renders)` 都在
   DSH 的原始碼裡；當時如果有人去讀那份原始碼，2.7.1 就不會只補一顆燈籠。

---

## 2.7.1 — 側邊欄入口（「裝好了卻什麼都看不到」）

使用者：

> 現在我應該是有安裝的但好像不生效。

### 症狀與真正的病灶

外掛**裝好了**：profile 的 bundle 清單裡有它、`sidebar.workspaces` 座位上甚至有我們
的住戶。但側邊欄裡什麼都沒有。座位快照長這樣：

| 座位 | 住戶 | priority | active |
|---|---|---|---|
| `sidebar.workspaces`（single） | `dsh-tavern` | **-1** | ❌ |
| `sidebar.workspaces`（single） | 原生工作區瀏覽器 | 0 | ✅ |

`sidebar.workspaces` 是 **single** 座位，酒館街用 `priority: -1` 去「接管」它——
**-1 輸給原生的 0**，那一筆只被標成 `active: false`，畫面靜靜地不變。
沒有錯誤、沒有日誌，客戶端也確實載入了：**「有註冊」不等於「看得到」**。

而這版以前又刻意把另一個入口（`sidebar.panellist` 的那顆燈籠）拿掉了，
理由是「酒館街就是入口」——於是兩邊同時成立時，外掛就變成了一個沒有門的房子。

### 這一版做了什麼

| | |
|---|---|
| **側邊欄入口**（`lib/client.js`） | 註冊 `sidebar.panellist`：`id: 'tavern'` ＋ `label: '酒館'`，一個 id 對一個 `main` key，按下去就是 `main:tavern` |
| 為什麼是 list 座位 | `sidebar.panellist` 是 **list**：加進去就好、不會蓋掉別人（原生那兩顆 `plugins` / `schedules` 照舊），跟 `sidebar.workspaces` 的「接管」是兩件事 |
| `IconLantern` 吃 `size` | 側邊欄那顆按鈕的尺寸是**側邊欄給的**（`SidebarPanelIconOwnerProps.size`）；寫死 16 在收合／展開的側邊欄裡會歪。酒館街的列不傳，維持 16 |
| 測試 | `test-client.mjs`：座位清單加 `sidebar.panellist:tavern`、驗 id 對得上 `main:tavern`、驗圖示照 `size` 畫；逐個元件的試渲染對「只畫圖示的座位」改成驗 svg（它本來就沒有文字可量） |

> 酒館街那條接管路線**沒有動**：它現在仍然是 inactive，側邊欄的工作區區塊維持原生。
> 要讓酒館街真的出現，得改 priority（風險是整個側邊欄都要我們自己畫）——那是另一個決定。

## 2.7.0 — 工作流（圖的資料層 ＋ 執行器：送訊息真的走這張圖了）

使用者：

> 我想建立一個工作流的UI是綁定聊天室的，然後用線來將一個一個角色串聯／並聯起來，
> 將輸出和輸入串起來……我們假設現在的行為就已經是一個完整的工作流，我創建房間，
> 然後選擇了一個角色進去裏面就應該是有一個預設的用戶輸入進入角色然後輸出的樓，
> 我們直接把它拆散就可以了

### 這一版的核心判斷：**預設圖＝現在的行為**

工作流不是一套新的東西，而是把現在單人對話的那一條路**畫出來**：

```
使用者輸入（input） → 角色（cast） → 輸出（output）
```

任何一間房（包含這一版以前就存在的）打開工作流時，看到的都是這一張圖——而且它
**跑起來與現在的單人對話一字不差**。使用者要做的不是「學會畫圖」，是「把這一張拆開、
在中間插東西」。多人房間、導演節點、工具節點都是**在這張圖上多接幾個節點**。

### 這一版做了什麼

| | |
|---|---|
| `lib/workflow.js`（新） | 圖的模型：預設圖、清洗、驗證、拓撲分層、**執行計畫**。**純函式、零 import**——連 `node:` 都不用，所以可以單獨測 |
| `workflows/` | 酒館的新子資料夾（`workflows/<id>.json`），跟著酒館走 |
| `room.json` 的新鍵 `workflow` | 這一間房用哪一張圖；**`''`＝沒有指定**（跑算出來的預設圖，而且不寫檔） |
| 四個新 op | `workflow.list`／`workflow.read`／`workflow.write`／`workflow.delete`（綁定走既有的 `room.write`） |
| **執行器**（`lib/client.js`） | `runWorkflowTurn()`：照宿主算好的層跑（同層**並聯**）、逐節點回報、失敗不中斷。拓撲不在客戶端算——兩邊各寫一份圖的邏輯＝兩份會走散的真相 |
| **送訊息改走工作流** | 「使用者輸入 → 角色 → 輸出」那條路**現在真的是照圖跑的**。讀不到圖（壞掉／舊宿主）**退回直接那一條路**——圖壞掉不該讓人不能聊天 |
| **執行紀錄** | `chats/<角色>/<roomId>/runs/<runId>.jsonl`（一個節點一行）＋ `run.append`／`run.list`／`run.read`。**私有輸出住這裡**，不進 `chat.jsonl` |
| 測試 | `test-workflow.mjs`（新，九節）＋ `test-client.mjs` 新增 9b–9e ＋ `smoke.mjs` 新增 11l（走真的 HTTP） |

### 動工時抓到的兩個 bug（都是自測抓到的，不是推論）

1. **`sendChatMessage` 只在有 `onDelta` 時才累積文字**。執行器原本「沒有人要看就不給
   `onDelta`」——那會讓角色的回覆**接回來但是空的**，而且畫面上一切正常（因為有串流）。
   症狀會是「角色明明有講話，寫進紀錄的卻是空的」。
2. **「有上游、但上游是空的」不可以退回使用者輸入**。原本兩種情況都退回，於是一次角色
   失敗會讓 `output` **把你說的那句話當成角色的回覆寫進對話紀錄**——那比沒有回覆更糟
   （紀錄開始說謊）。

兩個都有測試釘住（`test-client.mjs` 9b／9d）。

### 三個刻意的決定

1. **讀取只讀**（`docs/plan.md` 的既有硬規則）：沒有綁圖的房間問一次工作流，
   回的是**算出來的**預設圖，**一個檔案都不寫**。只有使用者真的改了圖才會落地。
2. **壞掉的圖照樣存**：有環、沒有起點都存得下去，回傳 `errors`／`warnings` 讓 UI 說，
   **執行**那一端才擋。編輯到一半的圖一定會經過「還不完整」的狀態，拒絕存檔＝把
   使用者的工作丟掉。（設計書本來寫「存檔就報錯」，動工時改掉了。）
3. **指到的圖被刪掉時不丟錯**：退回預設圖並回報 `dangling`，讓 UI 說「你原本用的圖
   不見了」——整頁打不開是最糟的失敗方式。

### 節點畫布（房間頁的「🕸️ 工作流」分頁）

對話頁多第六個分頁：**畫的是這一間房現在實際會跑的那張圖**。沒綁圖的房間看到的是
**算出來的預設圖**（使用者輸入 → 房主 → 輸出）——所以打開這一頁的第一句話不是
「我要先建立什麼」，而是「喔，原來現在是這樣」。

| | |
|---|---|
| 節點 | 絕對定位的卡片（座標＝`node.at`）；角色節點顯示它選了哪一張卡 |
| 線 | 一層 SVG 的貝茲曲線（從右緣的埠到左緣的埠） |
| 拖曳 | 拉標題列換位置——⚠️ **用位移量**，不是「滑鼠減座標」（後者會讓節點在按下的瞬間跳走） |
| 設定 | 點一顆節點→右邊改它（角色卡的下拉、指令模板） |
| 儲存 | `workflow.write` → `room.write { workflow }` → **清掉執行計畫的快取** |
| 執行 | **不在這一頁**：在 💬 對話送一句話就是執行它（多一顆按鈕會讓人以為有兩種執行，而其中一種不會寫進對話） |

⚠️ **這一版還不能拉線**：線是唯讀的（畫的是節點之間的資料流）。拉線、試跑（跑給你看、
不寫紀錄）、節點的新增／刪除是下一塊。

### 多人房間（同房多角色）

`room.json` 多一個鍵 `cast`（成員的卡 id，**順序有意義**）——它就是「這一間房有誰」。

- **空陣列＝單人房**（＝2.7.0 以前的所有房間）：那時成員就是**房主**，所以既有房間的
  行為一個字都不變。`membersOf()` 是唯一算出成員名單的地方（去重、去空白、「空＝房主」
  只有一份）。
- **只收認得的卡**：打錯一個名字會回報 `dropped`，不會留下一筆永遠不生效的成員。
- ⚙️ 房間 分頁多了「這一間房有誰」：膠囊列（房主有 accent 邊）＋ 加入／移除。剩最後
  一個人時**不給移除**（一間沒有人講話的房沒有意義）。
- **改了成員會清掉執行計畫的快取**——預設圖是照成員畫的，不清的話症狀是
  「我加了人，但它還是只有房主在講話」。
- ⚠️ 換房間時**成員不可以跟著過來**（`chat.members = undefined`）：跟著過來的話
  換到另一間房會看到上一間房的人，而且一按加入就會把他們寫進去。

### 預設圖：成員一人一顆節點，**並聯**

```text
                 ┌─ 老闆娘 ─┐
  使用者輸入 ────┼─ 酒保 ───┼──→ 輸出（一人一則）
                 └─ 常客 ───┘
```

⚠️ **預設是並聯不是串聯**：串聯＝「後面的角色看得到前面的發言」，那是**這張圖要表達
的東西**，要由使用者自己拉線決定（那也正是「先想心理狀態、再交給導演」那一種流程的
起點）。預設做成串聯＝我們替他決定了群聊的規則。

### 多說話者氣泡（執行器的 `output` 節點）

`output` 現在把**每一個有話說的上游各寫一則**（`chat.jsonl` 的每一則本來就帶 `name`）：

- 三個角色講的話各自一個氣泡、各自的**頭像**（`avatarUrlFor()` 照 `message.name` 找卡）
  與名字——接成一則的話，三句話會擠在同一個泡泡裡、頭像只有一個人。
- 上游沒有名字（例如中間節點）時整段合成一則、掛房主名下（安全的退路：寧可名字不精準，
  也不要寫出一則沒有名字的訊息——那在畫面上會變成 `unused`）。
- 本輪的用量／用時／路由掛在**第一則**（那是「這一輪」的數字）；其餘留空，重複貼三次
  只會讓人以為跑了三輪。

### 拉線（這一版最重要的一件事）

使用者要的是「**用線來將一個一個角色串聯／並聯起來**」——在那之前畫布的線是**唯讀**的，
所以那一句話只完成一半（預設圖幫你排好了，但你不能自己接）。現在：

| 動作 | 怎麼做 |
|---|---|
| **接一條線** | 從節點**右邊的圓點**按下、拉到另一顆**左邊的圓點**放開 |
| **剪一條線** | 點那一條線（有一層 12px 的透明命中層——細線本來就點不到），或右邊「上游」清單的 ✕ |
| **加角色節點** | 工具列的「＋ 角色節點」（`cast-2`、`cast-3`…自動讓路） |
| **刪節點** | 節點標題列的 ✕（**接在它身上的線一起消失**） |

⚠️ **圖的兩端（輸入／輸出）沒有刪除鍵**：刪掉就沒有人知道這一輪從哪裡開始、結果要
寫去哪裡，而使用者也沒有辦法把它加回來。

**五種「不給接」各有各的訊息**（安靜地不接＝使用者以為自己沒拉到，然後一直重試）：
接回自己、接去「使用者輸入」、從「輸出」拉出來、已經接過、**會造出循環**。
循環是**畫布上就先擋**的（`flowWouldCycle`）——不擋的話他要按「儲存」才會看到紅色錯誤，
而那時他已經忘了自己剛拉了哪一條。⚠️ 權威仍然是宿主半的 `planRun()`／`validateWorkflow()`。

### 動工時抓到的第三個 bug

**迴圈裡的 `onClick` 抓到最後一條線**：`var` 是函式作用域，所以 SVG 那條「拿來點的」
線的點擊處理器在**每一條**上都指向最後一條——症狀是「點任何一條線都剪到最後一條」。
修法是把「產生那一條線」抽成吃 `edge` 參數的函式（`flowWireHit`）。測試抓到的。

### 兩個在真的 GUI 上抓到的 bug（2026-09-27，使用者回報）

#### 1️⃣ 送出的訊息被吞掉（`submit()` 把 Promise 當成值）

```js
var planned = ensureRoomPlan(...)                       // ← Promise
var plan = planned !== null && typeof planned === 'object' ? planned.plan : null   // → undefined
if (planned === null) { …走舊路… }                       // → 永遠 false
```

`ensureRoomPlan()` 是**非同步的**，而第一版把它當成值用：於是每一輪都去跑一張
**不存在的圖**（0 層）→ 拋出「工作流跑完了，但沒有產生任何文字」→ 那句話寫在訊息區
**最上面**（使用者貼底時看不到）→ 訊息沒有寫進 `.jsonl`，重新整理之後就像「被吞了」。

修法：在那裡**等它**（`planned.then(...)`）。新增 **端到端測試**
（`test-client.mjs` 14p：填輸入框 → 按送出 → 驗「角色節點真的送了 prompt」「兩則一起
寫進紀錄」「三行執行紀錄」「沒有錯誤」），並且用**變異測試**確認把 bug 放回去時它會紅。

#### 2️⃣ 酒館的畫面蓋住整個側邊欄（`pI_x6G_sidebarCol`）

在真的瀏覽器上量的：

```
酒館的 view： x=0  y=0  w=1200 h=768      ← 蓋滿整個 frame
側邊欄    ： x=0  y=0  w=280
側邊欄那個位置上「最上面」的元素：dsh-tv-chatLog
```

`.dsh-tv-view{position:absolute;inset:0}` 的**最近可定位祖先**是 `pI_x6G_frame`
（`position:relative`，整個視窗）——因為中間那層 Slot wrapper 是 **`display:contents`**，
而 `pI_x6G_centerCol` 是 `static`。所以酒館的 view 撐滿 1200px、蓋掉左邊 280px 的側邊欄。

修法：那一顆其實**就是** centerCol 的直屬 flex 項目，所以改成
`position:relative;flex:1 1 auto;min-height:0;width:100%;height:100%`。
修完實測：酒館從 **x=280** 開始、寬 920，側邊欄 280px 可見，那一點上最上面的是 DSH
自己的會話列。`test-client.mjs` 新增 17b 把它釘住（同樣做過變異測試）。

### 刪掉房間時，DSH 那一列也一起收起來（2.7.0）

使用者：「我剷除的時候，他沒有順便幫我剷除 dsh 的紀錄」。

每一場酒館對話背後都是一個 DSH session（`cwd` 指著酒館資料夾，所以它會落在 DSH
側邊欄的「未分組」）。刪掉房間之後那個 session 已經**沒有任何東西對應**——留著它
就是清單上一列孤兒。

⚠️ **DSH 沒有「刪除 session」**：它原生選單只有「改名／分支／**封存**」
（`dsh-client-ui-workspace` 的 `archiveSession`），而封存就是「從清單上收起來」
（`archivedSessionIds`）。所以酒館做的是**封存**，不是刪除。

| 入口 | 行為 |
|---|---|
| `room.delete`（包廂清單、側邊欄 ⋯ 選單） | 解綁之後，把剛剛解掉的 session 封存 |
| `tavern.remove`（把酒館從酒館街移除） | **先把綁定讀出來**，移除酒館之後把那些 session 全部封存 |

做在**宿主半**（不是客戶端）：三個刪除入口共用一份，而且用 lazy `ctx.get('workspaceController')`
——這個部署沒有那個服務時**安靜地跳過**（收不起來只是清單多一列，不該讓刪除失敗）。

#### 封存 ≠ 刪掉（使用者問：「封存是什麼概念？真的不能移除嗎？」）

| | 做什麼 | 可逆嗎 |
|---|---|---|
| **封存** | DSH 把 id 記進 `archivedSessionIds`，清單畫的時候濾掉 | ✅ 把 id 拿掉就回來 |
| **刪檔** | `~/.dsh/sessions/<cwd 的變形>/<id>/`（`session.v3.jsonl.zstd`）＋ 投影快取 | ❌ 不可逆 |

DSH **沒有提供刪除 session**：它的 ⋯ 選單只有「改名／分支／归档会话」，
`dsh-api-session-controller` 也沒有任何刪 session 的介面。所以「真的移除」只能自己動檔案。

使用者選的是**兩個都做**（2.7.0）：`room.delete`／`tavern.remove` 現在會**封存 ＋ 真的刪檔**，
回應多兩個欄位 `purged`（真的刪掉幾個）與 `skipped`。

⚠️ **還活在記憶體裡的 session 只封存、不刪檔**：檔案刪掉之後，它會在下一次寫入時
**又長出一個新的 `.jsonl`**（只有未來事件的空殼——看起來像一場對話，其實只有一半）。
所以先問 `ctx.get('sessions')`，活著的不動，並在 `skipped` 裡回報，使用者才不會以為
「刪了但空間沒少」是 bug。

⚠️ **位置是「找出來」的，不是「算出來」的**：`sessions/<cwd 的變形>/` 那個變形
（非 ASCII 會被換掉）是 DSH 的內部規則——自己重算一份＝兩份會走散的真相，
而且算錯會**刪到別的資料夾**。所以只掃 `sessions/` 底下的一層，找到同名的那一個才動手。

⚠️ **封存不影響酒館自己**：恢復一場對話走的是酒館的綁定表 ＋ `session.create({sessionId})`，
那條路不看 `archivedSessionIds`，所以已經綁好的對話照樣打得開。
（`smoke.mjs` 的 11d 加了一個假的 `workspaceController` 釘住這件事。）

### 刪掉房間時，圖與附件先搬去救援（使用者：「原本綁定的圖片不見了」）

使用者回報之後查到的兩件事：

1. **房間的資源是跟著房間走的**：`deleteRoom` 刪的是**整個資料夾**
   （`chat.jsonl` ＋ `art/` ＋ `files/`）。這在 `deleteRoom` 的註解裡是刻意的
   （「我把這間房拆了」），但——
2. **畫面在說謊**：刪除鈕的 tooltip 寫「會真的刪掉 chats/….jsonl」、成功訊息寫
   「（對話室插圖**留著**；…）」。那兩句都是**舊行為**的文字（那時只刪 `.jsonl`、
   插圖留在原地）。使用者照著它預期 → 圖不見了 → 他回報的正是這個。

修法不是改那句話，是**讓它變成真的**：`deleteRoom` 現在會先把 `art/` 與 `files/`
**搬到 `<酒館>/art/_deleted/<角色>-<房id>-<時間>/`**，再刪房間，並在回應裡回報
`rescued`（搬了什麼、搬到哪）。訊息與 tooltip 也一起改成實話。

⚠️ 為什麼圖值得救：它是**重建不出來的位元組**——對話可以重打、房間可以重建，
圖沒了就沒了。放在 `art/_deleted/` 而不是 `chats/`：圖只有一棵樹，要清就在同一個
地方清；它不會出現在插圖管理器裡（那一頁只列認得的實體），但在檔案總管看得到。

### 舊酒館的預設角色卡：**沒有圖的 JSON → 出貨的 PNG**（使用者：「老闆娘應該是有一張預設的 PNG 的」）

出廠那張卡（`samples/characters/老闆娘.png`）是**卡與圖同一份**：提示詞住在 `ccv3` 裡，
而那張圖就是她的立繪。但**早期版本寫的是純 JSON**（`characters/老闆娘.json`），
於是那些酒館的老闆娘**沒有臉**——一個字母頭像，而使用者的印象是「本來有一張預設的 PNG」。

`seedDefaultCard()` 只在「兩個檔案都不在」時才跑，所以**既有的酒館永遠補不到**那張卡。
修法：`repairDefaults()`（「🧩 補上／更新預設內容」）多一條路——**沒改過就換成 PNG**。

⚠️ **「沒改過」的判斷比逐字比對寬一點，這是刻意的**：出廠卡改過兩次（2.6.44 補上
「她的長相」那段文字 ＋ 連圖），所以舊酒館裡的出廠卡**一定不會**與現在的出貨卡逐字相同
——嚴格比對的結果是**每一間舊酒館都永遠沒有臉**。所以看兩件事：

1. 除了 `description` 以外，五個核心欄位與出貨卡一字不差（`description` 例外＝那正是
   2.6.44 補上長相的那一段）
2. `description` **還留著出廠註記**（「（這是一張預設卡片——…」）——那句話就是
   「這是預設卡、你可以改」的標記

兩條有一條不成立 ⇒ 不動他的角色，並回報「你改過它，所以原樣保留」。
換的時候**一定要把 `.json` 刪掉**：`cardFileOf()` 是 `.json` 優先，留著它＝新的 PNG 被無視。

#### 順手抓到的第三個說謊訊息

`upgradeFormatBook()` 以前用 `null` 同時代表「你改過它」與「已經是最新版（不必寫檔）」，
於是**剛建好的酒館**按「🧩 補上／更新預設內容」會被回報成
「worldbooks/輸出格式.json（**你改過它**，所以原樣保留）」——而他什麼都沒改。

現在兩者分開（`null` ＝不是我們的原版；`'same'` ＝已經是最新版），
`repairDefaults()` 多回一個 `unchanged`，畫面說「沒有東西要補（已經是最新的）」。

### 還沒有（下一塊）

試跑（跑給你看、不寫紀錄）、run log 檢視面板、導演與工具節點、節點複製與自動排版。
設計與分期見 `docs/workflow-plan.md`。

> ⚠️ 執行紀錄有上限（一間房 50 份，追加時順手刪最舊的）——它是**可以丟的**
> （跟 `session_projcache` 同一種東西）：刪掉只失去重播，不失去對話。

## 2.6.72 — 「▸ 條目」改成「✎ 修改」（跳去 📖 藏書），摺疊改成整條列

使用者：

> ▸ 條目，這個按鈕其實可以是跳轉去修改
> 然後摺疊功能改為整條都可以摺疊

### 兩個動作分開，各自只有一個入口

| | 做什麼 |
|---|---|
| **整條列**（點了就展開／收起） | 看這一本書的每一條，並調**這一間房**的優先序（內容仍然唯讀） |
| **「✎ 修改」按鈕** | 離開這一頁，到酒館的「📖 藏書」打開這一本——在那裡改標題、關鍵字、`order` 與**內容** |

⚠️ **「✎ 修改」就是 2.6.66 做過、2.6.68 拿掉的那一條路**（`jumpToBook` 那一組）。
當時使用者的理由是「房間不預期改動，所有藏書統一在酒館改」——現在的差別是
**房間這一頁已經有自己的展開內容**（條目清單 ＋ 優先序），所以「展開」與「去改」
必須是兩個入口，不然同一顆按鈕要先做一半另一顆的事（2.6.66 的原話：
「看內容其實你的設計方法是將他接的起來了，所以按鈕可能要再設計一下」）。

實作直接沿用舊的（沒有重寫一份）：`pendingBookOpen`（交接格）＋ `bookOpenChannel`
（換書的通道）＋ `jumpToBook()`。⚠️ 那一支**三件事缺一不可**，少一件的症状是
**什麼都沒有發生**（2.6.66 實際回報過「去改它沒有跳過去」）：

1. `pendingBookOpen = id`——交給 `MapWorldbooks` 撿（掛載時撿一次，另外訂閱通道，
   因為「人已經停在 📖 藏書」時它不會重新掛載）。
2. `currentZone = 'books'` ＋ `refreshChannel.bump()`——分區是模組層級狀態。
3. `selectPanel(TAVERN_SETTINGS_KEY)`——**主面板也要指過去**，房間那一頁是另一張面板。

⚠️ `pendingBookOpen` 宣告在檔案**最前面**（跟 `currentZone` 一起）：`var` 的提升
只提升宣告、不提升值——這一型踩過三次（2.6.57 的 `PARSE_DEFAULT_CONFIG` 是整頁白屏、
2.6.65 的 `pendingBookOpen` 是「靜靜地什麼都不做」）。

### 整條列都可以摺疊

- **每一列最左邊多一個折疊箭頭**（`▸` → 展開時轉 90°）。⚠️ 用 `transform` 而不是
  換字：換字會讓那一格寬度改變，整排就會在展開／收起時左右跳——這個 repo 對
  「按鈕錯位」已經吃過一次（同一版稍早的「書自訂」標籤）。
- ⚠️ **列上的控制項自己吃掉 click**（`.dsh-tv-rowCtl`，`display:contents` 不參與排版）：
  不然按「用這本書」的開關會順手把整列展開／收起。漏掉一個的症状是
  「按那個東西畫面會多跳一下」——很容易被當成「本來就這樣」。
- ⚠️ 鍵盤也要能用：`role="button"` ＋ `tabIndex` ＋ Enter／Space ＋ `aria-expanded`。
  「整條可以按」用滑鼠做得到、用鍵盤做不到是壞的。

### 真瀏覽器實測（F5 之後）

| 動作 | 結果 |
|---|---|
| 停在房間的 📖 藏書 | 三列都有箭頭，`aria-expanded=false`，右邊「✎ 修改」右緣 **1233**（兩列一樣） |
| 點書名那一格 | 那一列展開（箭頭轉、`aria-expanded=true`）、讀到 3 條條目 |
| 點列上的開關 | 那一列**沒有**被收起（攔冒泡有效） |
| 點第二列的「✎ 修改」 | 主面板切到酒館的「📖 藏書」、**輸出格式**被打開（清單上那一項反白） |

> ⚠️ 實測時我按了那顆開關（它就是為了測攔冒泡才按的），那是一次**真的寫入**
> （`worldbookOverrides.酒館.enabled = false`）；量完立刻按回去，`room.json` 已確認
> 回到 `{}`／`{}`／`null`。

## 2.6.71 — 房間調的是**條目**的優先序（2.6.70 走錯了，這裡改回來）

使用者：

> 幫我 完善房間藏書，現在我的處理是希望，酒館有個圖書館，開房間的時候會將所有預設
> 放進去，然後房間自己可以微調修改，**不包括內容只是修改，位置以及優先序**

⚠️ 2.6.70 的第一版**做錯了**，使用者在驗收時當場打回來：

> 等等為什麼多了這些東西，我說的次序可能和你說的次序不一樣，
> 我看見**世界書裏面有不同的項目設定次序**，我說的是那個，
> **你獨立給了我另一個次序了**

他看得到的是**條目自己的 `order`**——「📖 藏書 → 點一本書 → 每一條條目」下面
標著「優先序」的那個數字（ST 的欄位）。2.6.70 加的是我自己發明的**書層**優先序
（一本書一個數字、整本排在別本前面），那是**另一套次序**，這一版整個拆掉。

> **教訓**：要加一個新的抽象之前，先確認使用者指的是**畫面上哪一格**。
> 他講「優先序」的時候，畫面上已經有一個叫「優先序」的欄位了。

### 現在的樣子

| 層 | 誰調 | 存在哪 |
|---|---|---|
| **條目的 `order`**（ST 的欄位，大的先注入） | 📖 藏書 的條目編輯器（酒館層，**書的檔案**） | `worldbooks/<書>.json` 的 `entries[].order` |
| **這一間房對某一條的覆寫** | 房間的 📖 藏書 → 展開「▸ 條目」 | `room.json` 的 `worldbookEntryOverrides` |

```
優先序 = 這一間房對某一條的覆寫  →  書自己的 order  →  ST 的預設 100
```

⚠️ **書的檔案一個字都不會被改**（使用者：「不包括內容」）。這正是為什麼要有這一層：
書是使用者的 ST 檔、而且是**所有房間共用**的，房間只該決定「這一場怎麼讀它」。

### 形狀與那個**一定要用 `uid`** 的理由

```json
"worldbookEntryOverrides": { "酒館": { "0": { "order": 950 } } }
```

第一層鍵＝書的 id，第二層鍵＝**條目的鍵**（`uid` 優先，沒有 `uid` 才用 `#<索引>`）。

⚠️ **用索引當鍵會安靜地錯**：書裡插一條，整份覆寫就**位移到別的條目上**
——使用者只會覺得「我設定的順序自己跑了」，而且查不出來。`uid` 是 ST 給條目的
識別碼，改內容、改關鍵字都不會動到它。

⚠️ **鍵由宿主半算**（`entryKeyOf`）並隨新 op `worldbook.roomEntries` 一起回去，
客戶端**不自己推**——兩邊各算一份就是同一個東西兩個來源，走散時是安靜的。

### 介面：那一格**永遠是一個數字**（這一條沿用 2.6.70 的結論）

使用者驗收 2.6.70 時說的：

> 不設定就設定預設的數字，現在不設定就直接零，那麼我輕輕一改就無法復原

所以展開之後每一條的「優先序」：

- **永遠顯示一個算完的數字**（這一間房的覆寫 → 書自己的 → 100），沒有空格子
- **灰色＝那個數字是書自己的**（不在這一間房指定）
- **打回那個數字 ⇒ 真的還原**（把這一間房的覆寫刪掉，不是留一個同值的鍵）
- **清空 ≠ 0**：清空是「不改」（手滑刪掉不該變成一次寫入）

### 順手留下來的兩件事

1. **「書自訂」那個標籤排在那一排按鈕的最左邊**（上一版放在最右邊，使用者更正：
   「說錯了左右，應該放在哪排按鈕的最左邊，這樣按鈕就不會錯位」）。真瀏覽器量到的
   數字：標籤在最右邊時，有標籤那一列的 `▸ 內容` 右緣是 **1176**、沒標籤的是 **1233**
   （位置選單 962／1019、優先序 1012／1070）——整排被推著走。放到最左邊之後
   兩列都是 1233／1019／1070。
2. **關掉一本書不會再清掉同一本書的其他設定**：`patchBook` 以前是整格取代，
   所以按一次開關會把「放在哪」一起丟掉（而且畫面不會說）。現在是合併。
   ⚠️ 舊測試把那個行為**寫成預期值**，所以它不會自己變紅。

### 也順手補上的兩件

1. **位置清得掉**：`worldbook.position`（`lib/workspace.js` 的 `writeWorldbookPosition`）
   現在收 `null`／`''` ＝ **把書裡的 `position` 刪掉**（＝回到跟著酒館預設）。在那之前
   畫面上寫著「要回到『跟著酒館預設』，請到原始 JSON 把 position 刪掉」——那是一個
   **叫使用者去用別的工具**的設定。
2. ⚠️ **`unknown op` 翻譯成人話**（這一版真的踩到）：`link:` 安裝時「**瀏覽器半
   重新整理頁面就生效、宿主半要重啟 `dsh web`**」，所以「新前端 ＋ 舊宿主」是常態，
   而它的原始訊息是

   ```
   讀不到內容：unknown op "worldbook.roomEntries"
   ```

   ——對使用者**沒有任何用處**（他不知道那是誰的問題、也不知道要做什麼）。
   `rpc()` 現在把 `unknown op` 換成「宿主半沒有這個功能……通常是改完插件還沒重啟
   `dsh web`」。⚠️ **判斷字串而不是自己列一張 op 清單**：清單會過期，而
   `unknown op` 是宿主半自己講的話。

## 2.6.70 — ⚠️ **這一版的方向是錯的，功能已在 2.6.71 拆掉**

（保留這一節是為了留下教訓，不要重犯。）

它加了一個**書層**的優先序 `priority`：一本書一個數字，整本排在別本前面。
那是我自己發明的抽象，理由是「房間不該改書的內容，所以缺一個『這一本比那一本
重要』的槓桿」——而使用者要的是**他已經看得到的東西**（條目的 `order`）。

同版順手做的事有兩件留下來了（見 2.6.71）：`patchBook` 的合併、
以及真瀏覽器量到的兩個排版問題。另外兩件**一起被拆掉**：`worldbookOverrides[id].priority`
與 `worldbook.meta` 那一支 op（位置那一半改成 `worldbook.position` 的三態）。

## 2.6.69 — 房間的位置**蓋過**書自己的（那一格從此每一本都改得動）

使用者：

> 確定你為什麼有些隱藏不讓我設定為什麼有些可以設定，還有摺疊內容我都要

> 應該說我在房間可以設定位置以及層級，預設值是跟酒館，這樣是不是解決了？

### 優先序反過來

| | 2.6.64–2.6.68 | **2.6.69** |
|---|---|---|
| 1 | 書自己的 `position` | **這一間房對這一本書的指定** |
| 2 | 這一間房對這一本書的指定 | 書自己的 `position` |
| 3 | 這一間房的預設 | 這一間房的預設 |
| 4 | 酒館的預設 | 酒館的預設 |
| 5 | `in-chat` | `in-chat` |

舊的順序讓「書自己指定過的那一本，房間怎麼選都不會生效」——那一格能改卻改不動，
2.6.67 只好把它鎖起來。**房間是更窄、也更晚決定的那一層**，所以它該贏：
「我在房間可以設定位置」要對**每一本**成立。鎖於是沒有理由存在（連 CSS 一起拿掉）。

⚠️ **只有「這一間房真的指定了那一本書」時才不一樣。** 房間沒指定時，
書自己的值照樣贏過「這一間房的預設」與「酒館的預設」——沒設定的房間行為一字不差。

### 空選項的標籤要老實

不指定時那一本書會用什麼，取決於**書自己有沒有指定**。所以宿主半多回一個
`ownPosition`（書檔案裡的原值），空選項就寫得出正確的標籤：

| 書 | 空選項顯示 |
|---|---|
| 輸出格式（檔案裡有 `position: system-after`） | **書自己的（系統提示・後）** |
| 酒館（沒有那個欄位） | **聽這一間房的** |

⚠️ 不能用算完的 `position` 去填那一個標籤：這一間房指定過的時候它是**房間的值**，
拿它來當「書自己的」就是說謊。

### 「▸ 內容」回來了

使用者：「還有摺疊內容我都要」。它按了才讀那一本（`worldbook.read`）、就地展開每一條
（唯讀），再按一次收起——**只做這一件事**，不離開這一頁也不改書。

那一列現在是自己的 `.dsh-tv-bookRow`（`flex-wrap:wrap` 的**橫向**容器）：展開的預覽
寫著 `flex-basis:100%`，而那個值在 2.6.65 的直向容器裡管的是**高度**——同一個值、
不同的意思，順手改對了。

## 2.6.68 — 房間那一頁：拿掉「跳去改」，摺疊內容留著

使用者：

> 有點不太明白添，因為房間中原本也不預期改動，我實際上只需要管理啟動與否和位置
> 就可以了，所有藏書都會同一在酒館中修改設定，所以你添加了很多其他設定。

> 還有摺疊內容我都要

所以 2.6.66 加的那個入口**收回來**，但**摺疊內容留著**：

| | 現在 |
|---|---|
| **書名** | **純文字**（2.6.66 曾經是「跳去酒館改」的連結，拿掉） |
| **▸ 內容** | **留著**：按了才讀那一本、就地展開每一條（唯讀），再按一次收起 |
| 跳轉的管線 | 一起拿掉（`jumpToBook`／一格交接／一條通道／`MapWorldbooks` 裡撿書那一段） |

房間的 📖 藏書 分頁現在是：

- **這一間房的藏書預設放在哪**（三態：聽酒館的／三個位置）
- 每一本：**用這本書** ☑、**放在哪** ▾、**▸ 內容**（唯讀預覽）
- 「書自己指定」的短標籤（那一本的位置選單是鎖住的，見 2.6.67）

### 一起清掉的死碼

`jumpToBook`／`pendingBookOpen`／`takePendingBookOpen`／`bookOpenChannel`
與 `MapWorldbooks` 裡「撿走要打開哪一本」那一段。2.6.66 修好的那個 bug
（只換分區、沒換主面板）連同程式碼一起退場——修法本身留給下一個真的需要跳轉的
功能參考（`git show 4b4501e`）。

### 形狀也順手改對了

那一列以前掛在 `.dsh-tv-entry`（`flex-direction:column`）底下，而展開的預覽寫著
`flex-basis:100%`——**在直的容器裡那個值是高度**，不是寬度。現在列是自己的
`.dsh-tv-bookRow`（`flex-wrap:wrap` 的橫向容器），`flex-basis:100%` 才是
「這一塊自己佔滿一行」。

## 2.6.67 — 「書自己指定」那一本的位置選單鎖起來

使用者：

> 書自己指定 --- 什麼有些有有些沒有

標籤的意思：**那一本書的檔案裡有 `position`**。所以

| 書 | 檔案裡有 `position` 嗎 | 這一頁的選單 |
|---|---|---|
| **輸出格式**（出貨的預設） | 有（`system-after`） | 顯示「系統提示・後」、**鎖住** |
| **酒館**（自己建的） | 沒有 | 顯示「聽這一間房的」、可以改 |

⚠️ **鎖住是這一版才對的**：優先序是「書自己指定的 → 這一間房的覆寫 → …」，
所以房間的覆寫寫得進 `room.json`、卻**永遠蓋不過書自己的 `position`**。
在那之前那一格是可以改的——改完畫面看起來也接受了，實際送去的位置一點都沒變。
留一格能改卻改不動的選單是騙人的（這個 repo 已經有一條同樣的規矩：
按了沒東西的問號比沒有問號更糟）。

現在那一格淡化 ＋ `cursor:not-allowed`，而它的 `title` 寫明白：
「這一本書自己在檔案裡指定了位置（系統提示・後），這一間房蓋不過它
——要改請點書名去「📖 藏書」改那一本書」。標籤那顆也一起講清楚。

## 2.6.66 — 修好「去改它」，並把那一列改成一個動作一個入口

使用者：

> 去改內容失效沒有跳過去，還有你設計有點點問題因為看內容其實你的設計方法是將他接的
> 起來了，所以按鈕可能要再設計一下。

兩件事一起改，因為它們都是 2.6.65 那一列的**結構**問題。

### ① 為什麼「去改它」按了沒反應

跳轉只做了**一半**：換了分區（`currentZone = 'books'`）卻沒換**主面板**。
房間那一頁是另一張面板（`tavern-chats`），而 📖 藏書 住在酒館設定那一張（`tavern`）
——所以畫面完全不動，看起來就像按鈕壞了。現在三件事一起做：

| 做什麼 | 為什麼 |
|---|---|
| 放書 id（`pendingBookOpen`） | 要打開**哪一本** |
| `currentZone = 'books'` ＋ `refreshChannel.bump()` | 換**分區**（模組層級狀態，不會自己重畫） |
| `selectPanel(TAVERN_SETTINGS_KEY)` | 換**主面板**（少了這一下，人還留在房間裡） |

### ② 只靠「掛載時撿一次」不夠

`MapWorldbooks` 只在 `currentZone === 'books'` 時才掛著。所以**人已經停在 📖 藏書**、
又從房間那一頁按了另一本書時，它**不會重新掛載**——掛載 effect 那一下跑不到，
第二本書點了就沒反應。所以多一條只有它在聽的通道（`bookOpenChannel`）：
掛載時撿一次、收到通知再撿一次。

⚠️ 不搭 `refreshChannel` 是刻意的：那一條的語意是「清單可能過期了，重讀」，
拿它來傳「要開哪一本」會讓兩個訂閱者的行為不能預期。

### ③ 兩顆按鈕改成一個動作一個入口

「看內容」按下去當場就把內文攤開，而旁邊那顆「去改它」只是換一頁
——**兩顆長得一樣、其中一顆先把另一顆的事做掉一半**，看不出差別。

| 現在 | 做什麼 |
|---|---|
| **書名**（底線連結） | **去別的地方改**：換到 📖 藏書 分區、換主面板、直接打開這一本 |
| **▸ 內容** | **就地展開**（唯讀，不離開這一頁）；展開後變 `▾ 內容`，`aria-expanded` 跟著換 |

「名字可以點」是清單既有的直覺，比多一顆按鈕好記；而位置那一格也從 `MapSelect`
（標籤在上、選單在下的一整格）換成一顆擠在同一列的 `select`
——它的標籤寫的正是左邊那個書名，同一句話出現兩次。

### 測試

`4w. 房間藏書列`：跳轉真的換分區又換面板、交接值**撿走就清掉**、
掛載之後還有第二條通道、書名按下去會跳、位置三態（覆寫 → 書自己指定的贏 → 聽這一間房的）。

## 2.6.65 — 房間那一頁可以「看內容」與「去改它」

使用者：

> 最好有個位置給我看一看內容，或者讓我跳過去。

房間的 📖 藏書 分頁每一列多兩顆按鈕，因為它們答的是**不同的問題**：

| 按鈕 | 做什麼 |
|---|---|
| **看內容** | **留下來**看：就地展開這本書的每一條（標題 ＋ 內文），唯讀 |
| **去改它** | **去改它**：換到 📖 藏書 分區，並**直接打開這一本** |

⚠️ 這兩件事分開是刻意的：只想確認「這本書到底寫了什麼」的人不該被踢去別的分頁
（失去當下的對話脈絡），而要改書的人也該一步到位、不必自己再找一次。

### 「跳過去」有兩個坑（都是這個 repo 踩過的）

1. **換分區只是換「要畫哪一區」，而分區是模組層級的狀態**——主面板已經停在這一頁時
   它不會自己重畫。所以要借 `refreshChannel.bump()` 通知它
   （跟側邊欄那顆 ＋ 同一個坑，`plan.md` 早寫著）。
2. **「打開哪一本」用一格交接**（`pendingBookOpen`）：房間那一頁放 id，
   `MapWorldbooks` 的**掛載 effect** 撿走、`open(id)`、然後清掉。
   這樣「換分區」與「打開書」是**同一次重畫**——不會先看到空畫面再跳。

### ⚠️ 又是「宣告順序」：第**三**次同一型

`pendingBookOpen` 我一開始宣告在檔案中段（跟其他 chat 分頁的狀態放一起），
而 `MapWorldbooks`（**更前面**）就在讀它。`var` 的提升**只提升宣告、不提升值**
——所以那裡讀到的是 `undefined`，而 `undefined !== ''` 是 `true` ⇒
`open(undefined)` 靜靜地什麼都不做。

同一個坑的三次：2.6.57 的 `PARSE_DEFAULT_CONFIG`（白屏）、2.6.64 的
`pendingBookOpen`（靜默無反應）、還有一次是同一輪裡我自己把 `currentZone`
一起搬下去。所以這次**兩個都放在 `factory` 的最上面**，並在原地留了一段
「不要往下搬」的註解。

> **教訓**：模組層級的 `var` 只要「使用點」比「宣告點」前面，就是 `undefined`
> ——而且症狀**取決於怎麼用**：讀欄位會白屏、比對會靜默、算術會 `NaN`。
> 這個 repo 沒有 bundler 幫忙檢查，所以只能靠「模組狀態一律宣告在最上面」這條紀律。

⚠️ 純客戶端改動 → **重新載入頁面**就生效。

## 2.6.64 — 房間自己的**藏書管理頁**（📖 藏書 分頁）

使用者：

> 我的意思是房間也要**世界書管理頁面**，酒館的是預設、所有房間都會是預設，
> 房間的時候其微調可以自己在整理兩層，所以要**加一個新標籤**。

2.6.63 只做了「房間的**預設位置**」——那不是他要的。他要的是**房間可以逐本書調**。

### 對話頁多一個 `📖 藏書` 分頁

| | |
|---|---|
| **酒館層**（📖 藏書 分區） | 建／改／刪世界書，以及**所有房間的預設** |
| **房間層**（對話頁 📖 藏書 分頁） | **這一間房**要不要用某本書、把它放在哪 |

分頁裡每一本書一列：**用這本書**（開關）＋ **放在哪**（三態）＋
標著「書自己指定」的那一本（它的位置由它自己決定，這一頁改不動它）。

⚠️ **為什麼是獨立分頁而不是 ⚙️ 房間 裡的一格**：藏書是**清單**（一本一列），
塞進設定那一頁會變成一大塊——分頁列上的名字就是「這是什麼」。

### 資料放哪裡，以及一個刻意的粒度選擇

覆寫存在 `room.json` 的 `worldbookOverrides`：

```json
{ "酒館": { "enabled": false }, "輸出格式": { "position": "system-after" } }
```

⚠️ **粒度是「一本書」而不是「一條條目」。** 條目是**書的內容**（使用者的 ST 檔），
房間要調的是「這一場要不要用它、放在哪」——那是「這一場怎麼演」。
所以**書的檔案一個字都不會被房間改到**（測試有一條專門釘這個）。

⚠️ **沒列在上面的書 ＝ 完全照酒館那一層**，所以既有房間（沒有這個鍵）行為不變。

### 優先序（由窄到寬，多了一格）

```
書自己的 position  →  房間對這本書的覆寫  →  房間的預設  →  酒館的預設  →  in-chat
```

⚠️ **`positionIfUnset` 是影子欄位**：房間的逐書位置刻意**不寫進 `data.position`**，
而是寫在另一個名字上——因為它要排在「書自己指定」**後面**。
直接覆寫 `position` 會讓使用者手動指定的位置被某一間房悄悄改掉，那是錯的。

⚠️ 但**「關掉」與「放在哪」是兩個軸**：房間可以關掉一本「自己指定了位置」的書
（要不要用 vs 放在哪）。測試把這一條分開驗。

### 幾個「不該留下一筆沒有作用的設定」的決定

- **`enabled: true` 不寫進檔案**（與「沒有這一項」意思一樣）——不然 `room.json`
  會慢慢累積一堆沒有作用的鍵。
- **不認得的書 id 要回報**（`dropped`）：打錯一個字會留下一筆**永遠不會生效**的
  設定，而使用者以為自己關掉了那本書。
- **不合法的位置要回報**，而且不留半筆。
- 送 `null` ⇒ 整份清掉（全部還原成酒館那一層）。

### 測試

`test-worldbook` **第 8 節**（關掉一本、指定位置、**書自己指定贏過房間**、壞覆寫不丟錯，
以及「原物件不可以被改到」）、`test-workspace` **第 22 節**（存得下去、清單看得到
`enabled`／`overridden`、**書的檔案不被改到**、不認得的書回報、`enabled: true` 不留鍵）、
`test-agent` **第 10 節 ⑦**（⚠️ **兩條路都要驗**：房間關掉的書不該在**系統提示**
也不該在**訊息尾巴**裡）、`test-client` 的分頁斷言改成五個。

⚠️ 順手被自己的測試抓到一次：`roomWorldbookPositions()` 一開始讀的是**原始檔案**，
沒有先 `applyBookOverride` ⇒ 房間指定的位置不會出現在「最後會放在哪」裡面，
而那一格正是使用者要看的東西。

⚠️ **動到宿主半與 Agent 面 → 要重啟 `dsh web`**；新的分頁重新載入頁面就會出現。

## 2.6.63 — 藏書的位置也要有**兩層**（酒館 ＋ 房間）

使用者：

> 然後就是，酒館的藏書應該是有分**酒館 global 以及房間**，所以要有**兩個設定位置**，
> 現在只有酒館沒能在房間中仔細設定。

**對。** 生成參數與工具權限都有兩層，位置卻只有一層——那不一致，而且少掉的是
「同一本書、這一場想讀得不一樣」這個用法（最常見的是某間房要格式嚴格一點）。

### 優先序（由窄到寬，與生成參數同一條規矩）

```
這本書自己的 position  →  room.json 的 worldbookPosition  →  tavern.json 的 worldbookPosition  →  in-chat
```

⚠️ **最後那個 `in-chat` 仍然是「兩層都沒設」的答案**，所以既有酒館**一個字都不變**。

⚠️ **書自己的 `position` 還是最優先**——房間那一格是「這一間房的預設」，
不是「強制覆蓋全部」。所以已經在手動指定位置的書不會被房間那一格動到。

### 三態（同 `stopEnabled`）

| 值 | 意思 |
|---|---|
| `null`／`''` | **聽酒館的**（房間的預設值） |
| 三個位置名之一 | 這一間房自己的選擇 |

⚠️ **壞值要回報、不覆蓋原本的值**（`dropped`）——打錯一個位置名而落回
「聽酒館的」，使用者會以為自己設好了。

### 兩支 op 答**不同的問題**（這一條最容易做錯）

| op | 答什麼 | 誰用 |
|---|---|---|
| `worldbook.positions` | 酒館層的預設算出來的 | 📖 藏書 那一頁 |
| **`worldbook.roomPositions`** | **這一間房**（書 → 房 → 酒館 三層） | ⚙️ 房間 那一頁 |

⚠️ 拿錯那一支會顯示**錯的位置**，而那是**安靜的**：使用者看到一個位置、
實際送去的是另一個。測試同時驗兩支（smoke 11k 第 ② 條：寫了房間層之後，
酒館那一支**不可以**跟著變）。

### 改到的地方

- `lib/worldbook.js`：`positionOf(data, roomFallback, tavernFallback)` 三段式；
  `collectLore` 的 `options.roomPosition`
- `lib/workspace.js`：`room.json` 的白名單 ＋ `writeRoom` 的三態 ＋
  `roomWorldbookPositions()` ＋ 房間清單的投影
- `lib/agent.js`：`roomPositionOf(binding)`，兩個地方（`pre-step` 與系統提示）都傳
- `lib/client.js`：⚙️ 房間 多一格「這一間房的『藏書放哪裡』」

### 測試

`test-worldbook` **第 7 節**（三段優先序，含「房間的 `null` ＝ 聽酒館的」）、
`test-workspace` **第 21 節**（三態／房間蓋過酒館／書最優先／**兩支 op 各答各的**）、
`test-agent` **第 10 節 ⑥**（⚠️ 最後一哩：`room.json` 真的會改變那一本書被放在哪
——純函式測得動規則，測不到接線）、`smoke` **11k**（走真的 HTTP）。

⚠️ 順手被 `ReferenceError` 抓到一次：我把 `worldbookPosition` 的區塊寫在
`roomDropped` 的宣告之前（`const` 沒有提升）。已移到它後面，並在註解裡記下這一條。

⚠️ **動到宿主半與 Agent 面 → 要重啟 `dsh web`**；客戶端那一格重新載入頁面就會出現。

## 2.6.62 — 修正 `system-after` 那句警告（它寫得太粗）

使用者讀了那格說明之後問：

> 放在角色卡後面……**代價是系統提示每輪變一次，KV 快取的前綴會失效**。
> 什麼意思，**我不會改就不會失效對吧**？

**他讀懂了，是我的說明寫得太粗。** 「系統提示每輪變一次」聽起來像
「用了這個位置就會一直失效」，而事實不是那樣。實測（890 輪的 log）：

| 第幾輪 | input | cacheRead | 命中 |
|---|---|---|---|
| 1 | 162 | 17152 | **99%** |
| 2 | 17263 | 17408 | 50% |
| 3 起 | — | — | 96～100% |

**第 1 輪就命中 99%** —— 那代表連系統提示本身都被重用了。如果系統提示每輪在變，
這種數字不可能出現。而 890 輪的 log **每一輪的系統提示都一字不差**。

### 真正該說的是這一句

| 情況 | 代價 |
|---|---|
| 書是**常駐**（`constant: true`） | **沒有代價**——每輪一字不差，快取照樣命中 |
| 書是**關鍵字觸發**、又放在 `system-*` | 命中關鍵字的那一輪系統提示會變，**那一輪**的前綴要重算 |

修正的地方：`lib/worldbook.js` 的 `WORLDBOOK_POSITION_INFO` 與 `lib/client.js`
的鏡射（就是畫面上那顆 `?` 展開之後看到的字）。

> ⚠️ **教訓**：「有代價」要講清楚**在什麼條件下**才有代價。一句概括的警告
> 會讓使用者避開一個其實對他無害的選項——而他問的那一題（「我不會改就不會
> 失效對吧」）本來應該由那句說明直接回答。

## 2.6.61 — 說明改成 TrueNAS 那顆 `?`：平時摺疊，要看才展開

使用者：

> 看見了，然後在附近有沒有解釋？我以前玩 **TrueNAS**，附近有個**問號**讓我
> 能夠看看是什麼意思，**平時就摺疊起來**。

2.6.60 我把解釋從選項搬到「選中那一項的說明」——那一半是對的，但它還是
**永遠攤開**在欄位下面。這一版把它收進一顆 `?`。

### 做法：一個共用的 `FieldLabel`

新的 `FieldLabel`（欄位標籤 ＋ `?`）：

- 平時畫面上**只有標籤**（乾淨、可以掃視）
- 按 `?` 展開說明、再按一次收起，`aria-expanded` 跟著切
- `aria-label` 是「『<欄位名>』是什麼意思」——螢幕閱讀器唸得出是哪一格
- ⚠️ **沒有 `hint` 就完全不畫那顆 `?`**：一個按了沒東西的問號比沒有問號更糟
  （欺騙性的 UI，這個 repo 已經有同一條規矩）。測試用否定的斷言釘住。

### 展開狀態放在**模組層級**，不是 `useState`

⚠️ 這一條是為了**測得到**：離線測試的假 React 把 `useState` 的 setter 做成空的
（`() => {}`），所以用 `useState` 的話「按了會不會展開」根本驗不到——而展開
正是這一格唯一的行為。

所以狀態是一個模組層級的物件（key ＝**欄位標籤文字**），重繪走
`useForceRender()`（它只依賴 `useState`，在這個 repo 是既有的慣例）。
⚠️ key 用標籤文字而不是索引：清單重畫（例如多了一本書）時索引會位移，
說明會跳到別格去。

註冊／卸載重繪函式放在 `useEffect` 裡（不是渲染期）：渲染期註冊會讓
StrictMode 的兩次渲染留下兩份，而卸載只清掉一份。

### 換過去的地方

`MapSelect`（四個選單：世界書位置 ×2、回覆格式、工具權限 ×2、房間停止序列）
與 `MapField`（**所有**用它的欄位）都改用 `FieldLabel`——所以整館的說明
現在都是同一種行為，不必逐格改。

### 兩個實作細節（都是「點下去會出事」那一類）

1. `?` 在 `<label>` 裡，而 `<label>` 的點擊會**順便把下拉選單打開**。所以
   `onClick` 要 `preventDefault` ＋ `stopPropagation`。
2. 展開的說明也在 `<label>` 裡（`flex-basis:100%` 讓它獨佔一行），點說明同樣
   會開選單。CSS 給它們 `pointer-events:none` 解決——**不必再多一個 handler**。

⚠️ 順手撞到一次既有的測試：`.dsh-tv-fieldLabel` **不准定義兩次**（後面的規則會
半途蓋掉前面的）。新的 flex 屬性因此**併進原本那一條**，不是新增一條。
那個測試是對的，它當場就紅了。

### 測試

`test-client.mjs` 新增 **4v**：有說明才有問號、平時 `aria-expanded="false"`
而且**沒有說明內文**、展開的是**目前選中那一項**、換選項時說明跟著換、
沒有說明時不畫問號、再按一次收得起來。

⚠️ 純客戶端改動 → **重新載入頁面**就生效，不必重啟。

## 2.6.60 — 選項只有名字，解釋另外放（使用者的介面評語）

使用者：

> 你很多東西都是一大段一大段的，正常的做法應該是**名字加解釋**，
> 這樣按鈕區域沒有一個統一的名稱就很麻煩，直接提高了溝通成本。
> 你看一看酒館的做法是直接問你要放在哪裏，系統還是什麼的，
> 然後我們才想辦法跟用戶解釋這個選項是什麼意思。

**他說得對，而且那是我在 2.6.59 自己做出來的。** 我把解釋塞進選項的文字：

```
只讀——它可以自己翻角色卡、世界書與對話紀錄，但不會改任何檔案
```

兩個問題一次講清楚：

1. **收合時看不到**——`<select>` 關著只顯示那一條長字串，而使用者要的是「一眼知道現在選的是哪一個」
2. **沒有統一的名字**——選項清單本身就不能掃視了

### 改法：`label` 是短名字、`hint` 是解釋

`MapSelect` 多了一條規矩（寫在它的註解裡）：`options[].label` 是**短名字**，
`options[].hint` 是那一項的解釋，而**只有「現在選中的那一項」的解釋會顯示在下面**。

這比「每個呼叫端自己寫一份 hint」好的地方是：**解釋與選項永遠對得上**
——切換選項時下面的說明跟著換，不會出現「上面寫只讀、下面在講上網」。

改到的四組選單（全館一次改完）：

| 選單 | 以前 | 現在 |
|---|---|---|
| 世界書放在哪 | `角色卡後面（系統提示）——規則與格式，遵從度最高` | **系統提示・後** ／ 說明：「放在角色卡後面。規則與格式該在這裡…⚠️ 代價是 KV 快取的前綴會失效」 |
| 回覆格式 | `structured——一行一個 JSON 物件（最精確）` | **JSON（一行一個）** ／ 說明：「最精確——誰說的、選項、數值狀態才可靠；代價是每一行多約 30 個字元」 |
| 工具權限（⚙️ 設定） | `只讀——它可以自己翻角色卡…` | **只讀** ／ 說明：「可以自己翻角色卡、世界書與對話紀錄，但不會改任何檔案」 |
| 工具權限（⚙️ 房間） | 同上（**各有一份自己的清單**） | 同上，而且**與 ⚙️ 設定 共用同一份**（`ROOM_TOOL_LEVEL_OPTIONS`） |
| 房間的停止序列開關 | `開——這一間房也送內建的停止序列` | **開** ／ 說明：「這一間房也送內建的停止序列」 |

⚠️ 順手拆掉一個「兩份清單」的溫床：那兩處工具權限原本**各有一份自己的選項陣列**，
而它們的 `value` 必須與 `lib/workspace.js` 的 `ROOM_TOOL_LEVELS` 一字不差
——兩份走散的症狀是「選了卻存不進去」。

### 還有一個「看不見」的問題（清單上的位置標籤）

使用者同一則訊息裡也提到「我沒有看見設定位置的按鈕」。原因與選項無關：
**位置那一格住在編輯器裡**，而編輯器要**先選一本書**才看得到——所以沒點進
任何一本書的時候，整個介面上完全看不到「位置」這件事。

現在**世界書清單上每一列右邊多一個短標籤**（`系統前`／`系統後`／`訊息前`）。
⚠️ `in-chat` **也要畫**——不畫會變成「沒有標籤＝沒有設定」，而它其實是預設值。
測試用否定的斷言釘住這一條。

### 測試

`test-client.mjs` **4u** 擴充：位置清單的**短名字要 ≤ 10 個字**（解釋必須在 `hint`），
而且 `in-chat` 不可以被當成「沒設定」而不畫標籤。另外兩條既有斷言跟著更新
（`label` 的契約是「同一組位置」而不是「同一串字」；權限說明搬進 `hint` 之後
比對的句子跟著改）。

⚠️ 純客戶端改動（`lib/client.js`）→ **重新載入頁面**就生效，不必重啟。

## 2.6.59 — 世界書的**注入位置**：三個位置，使用者自己選

使用者看完 `老闆娘/mudr85ml-irox` 那間房的檢查之後說：

> 「這應該是酒館設定不同注入詞的位置吧，**用戶可以自己設定這本書放在哪裏**」

**完全正確。** 而這一輪同時推翻了一份舊的判斷。

### ⚠️ 舊判斷：`docs/worldbook-plan.md` 第 131 行說「我們只有一種位置」

那一行寫著：DSH 的 session 只給「使用者訊息」一個槓桿，而系統提示在開 session
時就固定了（`complete: true` 的角色卡）——所以 SillyTavern 的八種位置我們只有一種。

**那只對一半。** 2.6.47 的 live-reload 早就證明了：
`ctx.systemPrompt.variable()` 的取值函式**每一輪都會重跑**（卡片檔改了、下一輪的
提示詞就變了，不必重開 session）。所以**系統提示是第二個槓桿**。

### 三個位置（每一本書自己選，存在書的檔案裡）

| 位置 | 放哪裡 | 什麼時候用 | 代價 |
|---|---|---|---|
| `system-before` | 角色卡**前面**（系統提示） | 世界背景 | 快取前綴失效 |
| `system-after` | 角色卡**後面**（系統提示） | **規則與格式**——遵從度最高 | 快取前綴失效 |
| **`in-chat`（預設）** | 接在**最新訊息**前面 | 關鍵字觸發的設定 | 模型會讀成「使用者說的話」 |

優先序：**這本書自己的 `position` → `tavern.json` 的 `worldbookPosition` → `in-chat`**。
⚠️ 最後那一個**必須是 `in-chat`**：那是 2.6.58 以前的行為，所以「沒設定」的既有
酒館**一個字都不變**。

### 四個刻意的決定

1. **位置是「這一本書」的屬性，不是單一條目的。** 同一本書的條目該被讀成同一段
   文字；散在不同地方只會讓它們互相失去上下文。
2. **`system-after` 是唯一有代價的位置**（系統提示每輪變 ⇒ **KV 快取前綴失效**，
   而實測 77～82% 的命中率正是靠「只動尾端」換來的）。所以它**不是預設**，
   而且畫面上的說明直接寫出代價——不然「遵從度最高」會讓所有人把它打開。
3. **ST 的數字接得住**：匯入的書帶著 `0`～`7`（角色定義前後、對話中第 N 層…）。
   `0` → `system-before`、`1` → `system-after`、其餘 → `in-chat`（那是它們本來的
   行為）。**只認 0～7**：一個不存在的數字（`42`）當作「沒指定」，不可以蓋掉酒館預設。
4. **改位置只改一個欄位**（`worldbook.position`），不是叫客戶端送整本書回來。
   那是使用者的 ST 檔，裡面幾十個我們不認得的欄位——「整本送回來再寫回去」等於
   相信那一趟來回沒有掉東西。測試的重點斷言就是**「其餘欄位一個都沒動」**。

### 接線（這一輪最容易做錯的地方）

- **`agent/pre-step` 只接 `in-chat` 那一堆**（另外兩堆走系統提示，不可以在這裡
  再送一次——那就變成送兩份）。
- 系統提示那一邊在 `CARD_VARIABLE` 裡算（它每一輪重跑）。⚠️ 那裡**看不到
  messages**，所以 `pre-step` 把這一輪的掃描文字留在一個 **per-agent 的快取**裡
  （key 是 agent id——同一份 preset 服務所有 session，共用一格會讓 A 房的關鍵字
  觸發 B 房的條目）。拿不到時只有 `constant` 條目會出現：**安全的降級**，
  不會讓關鍵字條目在不知道對話內容的情況下亂觸發。
- `system-before` 與 `system-after` **兩堆都不在** `parts`（那一段接在卡片後面）：
  `before` 要貼在卡片**前面**，所以是 `head + 卡片 + parts + after`。
  測試用「沉默」（卡片的 description）當錨點驗順序。

### 測試

| 檔案 | 內容 |
|---|---|
| `test-worldbook.mjs` | 新增**第 7 節**：優先序三層、ST 的 0～7 映射、`42` 不算、分三堆、排序在切開後仍成立 |
| `test-workspace.mjs` | 新增**第 18 節**：只改一個欄位、ST 欄位不掉、書蓋過酒館、壞值回報 |
| `test-agent.mjs` | 新增**第 10 節**：⚠️ **`system-*` 真的進系統提示**（`before` 在卡片前、`after` 在後）、`in-chat` 照舊、**不重複送** |
| `test-client.mjs` | 新增**第 4u 節**：鏡射一致、酒館預設可選、**書那一格顯示檔案的原始值**（不是算完的結果） |
| `smoke.mjs` | 新增**11j**：走真的 HTTP，驗「只改一個欄位」與壞值報錯 |

⚠️ 順手修掉一個測試的脆弱點：`test-client.mjs` 用**函式簽章的字串**切程式碼範圍
（`sliceOf('function MapWorldbooks()', …)`），而這一輪給它加了 `props` ⇒ 切片變成空的。
簽章改了就要一起改那一行（已加註解）。

### ⚠️ 動到了三個面 → 要重啟 `dsh web`

宿主半（新的 op `worldbook.positions`／`worldbook.position`、`writeSettings` 多一格）、
Agent 面（注入位置）、瀏覽器半（📖 藏書 的兩格選單）。

## 2.6.58 — 世界書教的舊寫法也吃得下（`\n` 轉義 ＋ 內容在 `text` 裡）

使用者重啟之後說：「**重啟了這些都是預設的提示詞、世界書用的**」。
去讀他的酒館才發現：他**早就有一本叫 `輸出格式.json` 的世界書**在做同一件事
——也就是說 `render.json` 的 `structured` 模式與他的世界書是**同一個功能的兩種做法**。
而那個發現順手抓到兩個真的壞掉的地方。

### ⚠️ `data`／`choices` 的「舊寫法」原本一律降級成旁白

他的世界書教的是：

```
{"kind":"data","text":"時間：晚上十一點\n心情：疲倦"}
```

（內容在 `text` 裡，用 **JSON 轉義的 `\n`** 分行。）而 2.6.57 的第一版修法
只認 `rows`／`items`，所以那一行永遠是 `missing-rows`（fatal）→ 降級成一個旁白節點。
**症狀是安靜的**：畫面上出現的是一行**夾著看得見的 `\n`** 的文字，而不是一張表。

兩個地方要一起改，缺一不可：

1. **`parseDataRows()` 要同時認「真的換行」與「字面上的 `\n`」。**
   結構化的一行是 JSON，而 JSON 裡的多行**只能是 `\n` 轉義**——所以那個 `\n`
   解析之後是**兩個字元**（反斜線 ＋ n）。只 `split('\n')` 的話整串是一行
   ⇒ 找不到合法的 `key: value` ⇒ 回 `null`。`parseChoices()` 同一型（兩個選項會黏成一個）。
2. **`parseStructuredLine()` 要「先試 `rows`／`items`、再試 `text`」。**
   模型有兩種同樣自然的寫法，而我們兩種都要收（第 3 條才是降級）。

> **教訓**：我在 2.6.57 修「`data`／`choices` 永遠解析不了」的時候，**只修了一半**
> ——我照著**自己寫的指令**（`rows`／`items`）修，而使用者實際在用的寫法
> 是他世界書教的那一種。**修一個格式問題之前，要先看使用者手上真正的樣本。**
> 這件事本來會在他的畫面上表現成「表格不見了」，而所有測試都是綠的。

### ⚠️ `verify-stop.mjs` 的第一版有副作用（已改成**完全唯讀**）

使用者的重啟驗收逼出來的。原本的設計是「送一個**故意不合法**的值給
`settings.write`——不合法就不會被寫進檔案」，聽起來很安全，但有兩個問題：

1. **Node 的 `fetch` 送的 body 到不了這個宿主半的路由。** 實測：`fetch`（含
   `node:http`）送 `{"args":{…}}` → 宿主收到的是**空的**，於是
   `writeSettings({})` 靜靜地把 `updatedAt` 更新一次、什麼都沒改；
   **同一件事用 `curl` 或 PowerShell 送就正常**。所以那個探針其實從來沒有
   驗到任何東西（而它看起來像驗過了）。
2. 就算 body 到得了，「不合法」的判斷會**隨版本漂移**：2.6.56 的探針送 17 個
   stop（當時上限 16），2.6.57 把 `stop` 變成自由欄位之後 17 個**是合法的**
   ——於是它真的寫進了使用者的 `tavern.json`。

現在那一支**只讀**：版本 ＋ `settings.read` ＋ session log 裡的 `request/header`。
要驗「提示詞有沒有到模型」，看日誌就夠了，不需要先寫一個值進去。

> ⚠️ **`fetch` 那條要記住**：往後任何「用 Node 送一個請求給 `dsh web`」的驗證腳本
> 都可能踩到（body 消失、而且**沒有錯誤**）。要寫入就用 `curl` 或 PowerShell。
> 這一條的成因還沒查到（不是 `Content-Encoding`——undici 會自己解 gzip），
> 所以它記在這裡當**已知現象**，而不是已知原因。

### 「只留一份」變成機制：設定頁會**警告**你

使用者說：「我不確定…我最後的輸出格式應該會統一的，所以應該留一本就足夠了」。

那句話點出一個真的問題：**格式指令現在有兩個老師**——他的世界書（`constant` 條目，
住在**訊息**裡）與 `render.json`（plugin 送進**系統提示**）。兩個同時開著會給模型
**兩份規格**（例如 `data` 一邊說用 `text`、一邊說用 `rows`），而使用者看到的會是
「有時候是表格、有時候是一行文字」。

兩邊其實都吃得下（`parseDataRows()` 兩種寫法都認），但**只有一份才是可預期的**。
所以這一版把它變成看得見的東西：

- 宿主半多一個偵測：`formatSpecBooks()` 掃 `worldbooks/` 底下每一本，
  用 `looksLikeFormatSpec()` 找出**在教格式**的條目（跳過 `disable: true` 的）。
- `workspace` 這個 op 多回一個 `formatBooks`，設定頁在「回覆格式」那一格下面
  **只在真的衝突時**顯示一段低調的警告，並講清楚兩個選項各自要做什麼。
- ⚠️ **偵測是啟發式，所以「什麼時候不說話」才是重點**：只認 `"kind"` 這個鍵
  與「同一段列舉兩個以上 kind 名」。`plain` 模式下 plugin 一個字都不加，
  世界書就是唯一的老師——**那是完全可以的**，不警告。
  > 一個永遠說話的警告等於沒有警告。所以 `test-client.mjs` 用**否定**的斷言
  > 釘住三個「不該說話」的情況（plain／沒有格式書／舊宿主沒回那個欄位），
  > `test-render.mjs` 第 11 節用四個「提到 JSON 但不是教格式」的句子驗不誤判
  > （實測在他自己的《酒館》那本上跑過）。

**他現在的狀態**（實測）：世界書《輸出格式》命中、《酒館》不命中，
模式是 `plain` ⇒ **只有一個老師，不需要做任何事**。

### 測試

`test-client.mjs` **4t** 多一段：世界書教的舊寫法要拆成兩列、兩個 key、
**轉義的 `\n` 不可以畫在畫面上**、`problems` 要是空的（不可以被當成壞資料）。
同檔 **4m** 多一段：警告「什麼時候說話／什麼時候不說話」的五個情況。
`test-render.mjs` 新增**第 11 節**：偵測的正向、負向、`disable` 跳過、兩種 entries 形狀。

## 2.6.57 — 回覆格式的**指定**那一半（`render.json`），以及 stop 變成開關

使用者：「**回覆格式 §9：render.json 設定檔位置未定、choices 能不能點、rows 怎麼畫
也要設定**」＋「**我記得之前的要求是回覆的時候已經是指定的 json 格式，而不是我們現在
靠後期解碼**」＋「**剛才的設定是要成為一個開關的**」。

### ⚠️ 這一輪最重要的一件事：我們一直只有「解碼」，沒有「指定」

使用者的那句話點出了整個問題。翻開 `docs/reply-format.md` §1，那一頁從第一版
就寫著「**乙、結構化（主線）**／甲、純文字（安全網）」，而客戶端也**早就**
寫好了 `parseStructuredLine`（讀一行一個 JSON）與 `parseMarkedRegions`（讀標記）。

**但沒有任何一份提示詞告訴模型要那樣寫。** 所以實際跑起來永遠是：

```
模型寫小說  →  我們在後面猜（引號＝台詞、括號＝動作）
```

而那個猜測層**不需要模型配合**，所以它不會壞——它只會**永遠停在安全網上**。
具體的代價是三件事：

1. `who`（誰說的）不可靠：只能整則訊息用同一個角色名。
2. **`choices`／`data`／`thought`／`panel`／`title` 這五種 kind 一次都沒有出現過**
   ——它們只能由標記或結構化的一行產生，而兩者都沒被啟用。§9 那三條留白
   （`render.json` 的位置、`choices` 能不能點、`rows` 怎麼畫）之所以一直沒答案，
   是因為**沒有東西會產生它們**。
3. 走樣沒有申訴管道：模型根本不知道我們在猜。

所以這一輪把**前半段**補上：設定檔（`render.json`）→ 指令（提示詞）→ 模型照著寫
→ 我們讀得懂。後半段（解析）本來就在。

### `render.json`：位置、形狀、三種模式

住在**酒館資料夾**裡（與 `theme.json` 分開——那個管外觀、這個管「怎麼讀訊息」，
兩者改的時機完全不同）。沒有那個檔案 ⇒ 全部走預設，**所以它不存在也不會壞**。

| 模式 | 送出去的指令 | 什麼時候用 |
|---|---|---|
| **`plain`（預設）** | **一個字都不加** | 與 2.6.56 一字不差——既有對話的行為不變 |
| `marked` | 教它用標記（`<台詞>…</台詞>`） | 好讀、便宜、壞掉只損失一個區塊 |
| `structured` | 教它**一行一個 JSON 物件** | 最精確：`who`／`choices`／`data` 才可靠 |

⚠️ **預設必須是 `plain`**，而那不是保守，是「**這一版上線時既有使用者的提示詞
一個字都不變**」的實作方式。格式說明是每一輪都要付的 token，而且它會改變模型的寫法
——沒有人要求過這件事。

⚠️ **`marked` 模式下的引號／括號推斷照樣留著**：它是安全網（§1），不是被取代的東西。
反過來說，**`structured` 模式下標記是「普通文字」**——模型在那個模式裡吐了 `<台詞>`
代表它走樣了，我們**應該看見那些角括號**（`unknown-tag` 也會回報它），
不是默默畫成台詞。這一條寫在 `parseConfigFromRender()` 裡，`test-render.mjs`
第 7 節釘住它。

### ⚠️ 抓到一個真的壞掉的地方：`data` 與 `choices` **永遠解析不了**

`rows` 怎麼畫、`choices` 能不能點之所以是留白，其中一半的原因是**它們從來沒被解析過**：

`parseStructuredLine()` 對每一行都要求 `text` 是字串，沒有就是 `missing-text`（fatal）
→ 降級成一個旁白節點。而 `data` 的內容住在 `rows`、`choices` 的住在 `items`
——**這兩個 kind 從第一天起就不可能解析成功**。症狀是安靜的：模型照著指令吐出漂亮的
結構，而畫面上是一整行原始的 JSON。

現在那兩個 kind 走自己的欄位（`rows` 認 `[{key,value}]` 與 `["好感度: 62%"]` 兩種寫法、
`items` 認字串陣列），形狀不對時仍然降級。**`text` 仍然會被填**（`data` 從 rows 接回
`key: value`、`choices` 接成一行一個）——那是漸進增強：不懂 `rows` 的消費者照樣畫得出東西。

### `choices`：**可以點，但預設不能點**

使用者選的是「先填進輸入框，讓你改完再送」。實作與理由：

- **預設是關的**（`choicesClickable: false`）。模型的「選項」有可能是它自己編的劇情
  大綱，自動塞一段草稿進輸入框會讓人莫名其妙；而且它是一個**副作用**。
- 關著的時候畫成**純文字**，不是「畫成按鈕卻沒反應」——那是欺騙性的 UI
  （`design-language.md` 講過）。
- 點了**只填不送**：真的送出去是不可逆的（那一則會進 `.jsonl`）。
- 填字要走一次 `input` 事件（React 控制的輸入框不認直接改 `.value`），
  錨點是輸入框的 `aria-label="訊息"`——**那個名字是契約**，改了會讓這個功能安靜地失效。

### `rows`：表格 ＋ **只有帶單位的數字**才有進度條

使用者選的是「表格 ＋ 數字自動進度條」。實作上最重要的是**判斷要嚴格**：

只認兩種形狀——`62%`（含全形％）與 `3/10`（含全形斜線）。「好感度 62」這種
**沒有單位的數字不畫**：我們不知道 62 滿分是 100 還是 1000，而畫錯的長度比不畫
更具誤導性。時間（`晚上 11:30`）與一般文字也一律不畫——**猜錯比不畫更糟**。

### `stop` 變成開關（而且房間那一層是**三態**）

使用者：「剛才的設定是要成為一個開關的」。

- **一顆開關**（`stopEnabled`）＋ 下面那個欄位變成「**你還要加什麼**」。
  開著時送出去的是 `內建那四串 ＋ 你加的那幾串`；關掉＝**一串都不送**（連自填的也不送）。
- 內建那四串是 `\n使用者：`／`\nUser:`／`\n我：`／`\nYou:`——就是中文與英文小說裡
  「換人說話」的排版本身，而那正是模型替你說話時一定會吐出來的東西。
  ⚠️ **帶前導換行是刻意的**：沒有換行的「使用者：」會誤傷正文裡剛好提到它的句子。
- ⚠️ **開關在房間那一層是「三態」**（聽酒館的／開／關），不是布林。理由很具體：
  房間說「**關**」必須能蓋過酒館的「開」，而寫成布林的話 `false` 會被「只搬認得的
  欄位」的規矩漏掉 → 症狀是「我明明把這一間房關掉了，它還是在送」。
- ⚠️ **舊的 `tavern.json`（只有 `stop`、沒有 `stopEnabled`）不會突然開始送**
  ——沒有那個鍵就是「關」。那是這一輪最重要的向後相容。

### 測試（新增／改到的）

| 檔案 | 內容 |
|---|---|
| **`test-render.mjs`（新）** | `lib/render.js` 的十節：預設是 plain、三種模式、指令的內容與長度上限、標記／引號的每一種壞法、只有 `marked` 給標記、`parseChoices`、`progressOf`、以及 **`RENDER_KINDS` ↔ 客戶端 `PARSE_KINDS` 的鏡射** |
| `test-samplers.mjs` | 第 5 節加了**三態**那一小段、新增第 6 節（`effectiveStop`） |
| `test-workspace.mjs` | 新增 **9d**：三態存得下去、壞值不覆蓋、`render.json` 進得了酒館資料夾、壞檔落回預設 |
| `test-agent.mjs` | **13** 改成開關語意（含「房間的關蓋過酒館的開」）；新增 **14**：`render.json` → 提示詞**真的接上了** |
| `smoke.mjs` | 新增 **11h**（render 走真的 HTTP：物件陣列活著、`workspace` 帶得回來）與 **11i**（三態開關走真的 HTTP） |
| `test-client.mjs` | **4m** 擴充（模式選單、兩顆開關、鏡射）、**4r** 擴充（三態下拉選單）、新增 **4s**（鏡射）與 **4t**（訊息繪製：進度條、choices 兩態） |

### ⚠️ 動到了三個面 ＋ 一個新的檔案

宿主半（`lib/render.js` 新檔、`index.js` 的兩個 op、`workspace.js` 的讀寫、
`workspace` op 多回一個 `render`）、瀏覽器半（設定頁、房間頁、訊息繪製）、
Agent 面（系統提示多了格式指令）→ **要重啟 `dsh web`**。
`package.json` 的 `files` 已補 `lib/render.js`，`verify.mjs` 會盯著它。

⚠️ 兩個實測踩到的坑（都修了，都留了註解）：
1. **`PARSE_DEFAULT_CONFIG` 被搬上去用、但宣告還在下面** → 模組執行期讀到
   `undefined.quotes` → **整個 client bundle 掛不起來（白屏）**。
   `test-client.mjs` 第一個就抓到（`var` 的提升只提升宣告、不提升值）。
2. **`includes('dsh-tv-dataBar')` 也會命中 `dsh-tv-dataBarFill`** → 一條進度條被
   算成兩條。比對 class 要用**完整字串**。

## 2.6.56 — `stop` 序列（第三個、也是**形狀不同**的那一個生成參數）

`docs/plan.md` §8 上「DSH 支援它、但不在要求裡」的那一條。使用者挑了它。

### 它是什麼，以及為什麼不是「順便補上」

`stop` 是**閘門**，不是旋鈕——模型吐出其中任何一個字串就當場停下來，而且那一串
**不會出現在回覆裡**（`dsh-llm/lib/types/types.d.ts:427`）。角色扮演最實用的用法是
**擋住模型替你說話**（stop 放「使用者：」「User:」）。

DSH 的 `LlmCallConfig` 支援它（`call-config.d.ts:22` 的 `stop?: string[]`），所以
它與 2.6.48 的溫度／maxTokens 一樣是**做得到**的——`top_p` 仍然是做不到的那一個。

### 形狀不同，所以每一層的規矩都要重講一次

前兩個欄位是**數字**，這一個是**清單**。同一個介面裡出現第二種形狀，就是
「前兩個會過不代表這一個也會過」的地方，所以下面每一條都刻意處理了：

| | 前兩個（2.6.48） | 這一個（2.6.56） |
|---|---|---|
| 客戶端送什麼 | 數字（`<input type="number">` 的內容） | **一整段文字**（`<textarea>`，一行一個） |
| 「沒有設定」有幾種寫法 | 一種（`null`） | **兩種**（`null` 與 `[]`）→ 存檔統一成 `null` |
| 空值判斷 | `!== null` | `!== null` **且** `length > 0`（空陣列漏出去＝一個空的 stop 欄位） |
| 上限 | 範圍（`0～2`／`1～200000`） | 數量與長度（`STOP_LIMITS`：16 個／64 字） |

### 六件刻意的決定

1. **拆行是宿主半的事**（`normalizeStop()`），客戶端只把整段文字原樣送出去。
   兩邊各拆一份的結果是「面板預覽一種拆法、實際送出另一種」——這一輪刻意不要那條路。
2. **`[]` 與 `null` 都存成 `null`。** JSON 裡兩種寫法看起來不一樣但意思一樣，
   並存就會出現「這一間是空的、那一間是沒有」的假區別——而那個差別決定
   「要不要退回酒館那一組」。
3. **`stop` 也是「房間蓋過酒館」，不是兩層聯集。** 聯集在這個欄位上其實說得通
   （兩層的閘門都想要），但那樣會造出一個**只有這個欄位才有的規矩**——而
   `resolveSamplers()` 存在的全部理由就是「同一條規則只有一個來源」。
4. **只 trim 頭尾，完全相同的才去重、順序照使用者寫的。** stop 是精確比對，
   差一個空白是兩個不同的閘門；所以不 trim 內部、不模糊比對、不排序。
5. **上限是我們選的，不是 DSH 的**（DSH 沒有任何上限）。理由是可用性：
   送超過提供方上限的數量出去，症狀是**整個請求被拒絕**，那比「少一個 stop」難懂太多。
   16 個的來源是 OpenAI 相容介面普遍的上限（4）放寬到「擋幾種開頭」夠用。
6. **兩層的預設都是「沒有設定」** → 這一版上線時**既有對話的行為一個字都不變**。
   ⚠️ **精確地說是「送出去的請求一個字都不變」**：`readSettings()` 的 fallback 有
   `stop: null`，而 `writeSettings()` 是**合併寫入**，所以舊的 `tavern.json`
   被這一版寫過一次之後會多一個 `"stop": null` 鍵（值是 `null` ＝ 沒有設定）。
   那不是這一輪才有的行為——`temperature`／`maxTokens`／`userName` 等等
   都是這樣（舊檔案本來就會被補齊成當前的形狀）。刻意**不去修**它：要讓它不長出來
   就得改成「清除時刪掉鍵」，那會動到既有的欄位語意，而在這裡不值得。

### 順手拆掉的一個「只改一邊」的溫床

`writeSettings` 與 `writeRoom` 原本**各有一份一模一樣的**「驗 → 合法就正規化、
不合法就推進 `dropped`」迴圈。要加第三個欄位時那個形狀就會咬人：漏掉酒館那一半的
症狀是「酒館層存不進去、房間層可以」，而那要按到第二層才發現。
現在兩邊共用 `applySamplerPatch()`。

### 測試（新增／改到的）

- `test-samplers.mjs` **第 4 節**（新增，stop 的專屬規則）、第 5／6 節（`stop` 進了
  `resolveSamplers` 與 `samplerRequestFields`）、第 7 節（`SAMPLER_KEYS` 現在是三個，
  而且加了一條「改這一行之前先去讀 `call-config.d.ts`」）。
- `test-workspace.mjs` **9c**（新增）：拆行、`[]`／`null` 同一種結果、壞值回報、
  清單投影帶得出。
- `test-agent.mjs` **13**（新增）：**接線**——`agent/request` 真的把 stop 送到請求裡。
  純函式全綠不代表參數會到模型（2.6.44 的 `ensureTheme()` 就是那一型）。
- `smoke.mjs` **11g**（新增）：走真的 HTTP 一圈，驗「一整段文字 → 陣列」。
- `test-client.mjs` **4m**（擴充）＋ **4r**（新增）：⚠️ **房間那一層的生成參數
  以前從來沒有測試過**；4r 補上，並且釘住「那一格讀的是清單投影」。

### 新的驗收工具：`node verify-stop.mjs [port]`

重啟之後「參數真的到得了模型嗎」以前是一件要**自己寫程式**的事
（`request/header` 住在 zstd 多 frame 的 session log 裡）。現在是一個指令，
而且它**只讀不寫**（不動使用者的酒館、不建暫時酒館）。

它順手把三件很容易踩的事寫進註解了，因為三個都**實測過**：
session log 在 `~/.dsh/sessions/<工作區編碼>/<session-id>/`（**比想像中深一層**）；
一份 783KB 的 log 有 **514 個 zstd frame**，而 `zstdDecompressSync(整份)` 只回
**232 bytes**；header 在 **`data.header.config`**（不是 `.payload.header`）。
⚠️ 還有一條：非零的離開碼只能用 `process.exitCode`——`process.exit()` 與 `throw`
都會在這一台機器上觸發 libuv 的 `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`。

### ⚠️ 動到了三個面

宿主半（`samplers`／`workspace`／新的共用寫入路徑）、瀏覽器半（兩處欄位）、
Agent 面（`agent/request` 的展開）**都改了** → **要重啟 `dsh web`**。
`test-client.mjs` 4r 有一條原始碼斷言（`stopToText(selected.stop)`），
所以「投影被改掉」在離線就會紅。

⚠️ **這一輪沒有在真的 GUI 裡走過一遍**：客戶端半那一份**已經證實上線了**
（SSE 的 graph 回 `dsh-tavern` 的 rev，抓下來的 bundle 與工作區的
`lib/client.js` **逐位元組相同**、`node --check` 過），但瀏覽器裡那層 shell
要一個**每次啟動都會換的 token**，而那不在 agent 手上——所以「點開選單、
看到那一格」是留給使用者的那一半。離線那一條驗的是**元素與值**（4m／4r），
真瀏覽器那一條驗的是**排版**；這一輪的新東西是一個與既有欄位同 class 的
`<textarea>`（`.dsh-tv-ta`，樣式已在 2.6.41 驗過），所以風險集中在
「那一格有沒有畫出來」，而那正是 4m 第 ①b 條釘住的。

## 2.6.55 — 刻度寬度：拿掉我自創的那一階，回去量原版

使用者：「還是覺得原版的比較好，你去看一看原版是怎樣做的」。

### 這次不是讀 CSS，是**去量真的 DSH 對話**

上一輪我讀的是原版的 CSS 與元件碼，推論出「三階是狀態不是距離」。這一輪直接打開
使用者自己的 DSH 對話（13 輪、非酒館）量那條刻度：

| 第幾輪 | 寬度 | 顏色 | class |
|---|---|---|---|
| 1–8 | **8px** | `rgba(0,0,0,.16)` **opacity .6** | `markUnloaded` |
| 9–12 | **12px** | `rgba(0,0,0,.16)` | `mark` |
| 13（當前） | **20px** | `rgb(15,17,21)` | `markActive` |

同時量到 `--turn-natural-height = 132px`、`--turn-rail-inset = 6px`、
pitch 固定 `0,10,20,…,120` → 132 ＝ (13−1)×10+12，**2.6.53 的算式是對的**。

所以使用者看到的那個「坡度」就是 **8 → 12 → 20 的交接處**：舊的未載入、
近的已載入、當前最長。**不是「離當前越遠越短」。**

### 拿掉了什麼

2.6.54 我加的那一階「隔壁＝18px」**原版沒有**，是我自己發明的——已移除。
現在只有 12px（一般）與 20px（當前），實測酒館這一邊：`12 12 12 12 12 20`。

### ⚠️ 為什麼酒館只有兩階（而不是原版的三階）

原版的第三階是 **`markUnloaded`＝那一輪的內容還沒載進客戶端**。
酒館的 `room.messages` 一次把整個 `chat.jsonl` 讀進來、每一則都畫成氣泡，
**沒有「未載入」這一種狀態**。而一份**全部已載入**的對話在原版裡也正好只呈現
12px ＋ 20px 兩階——所以酒館現在的樣子就是原版在同樣情況下的樣子。

> 要真的做出第三階，得先做「**只渲染最近 N 輪、舊的點了才載**」那個功能
> （原版的 `aria-label` 對未載入的那一輪也是「載入並跳轉」，不只是跳轉）。
> 那是一件獨立的事，不在這一輪。

### 測試

`test-client.mjs` **4q** 改成三條**否定**斷言：`dsh-tv-turnMarkNear` 不可以存在、
刻度寬度不可以按 `Math.abs(ordinal - active)` 決定、不可以假造
`dsh-tv-turnMarkUnloaded`（酒館沒那個狀態）——外加「原始碼裡要留著『為什麼只有兩階』
的說明」，免得下一輪又想加一階。

> ✅ **純客戶端改動** → 重新載入頁面就好，不必重啟。

## 2.6.54 — 刻度的三層長度（坡度）：20／18／12

使用者：「還有一個小細節就是坡度，選中的那個和他旁邊的那個長度和最短的，有三層的」。

### ⚠️ 先說清楚原版是什麼

DSH 的刻度有**四個寬度**，但它們是**狀態**，不是「離選中多遠」：

| class | 寬度 | 什麼時候 |
|---|---|---|
| `markUnloaded` | 8px（`opacity:.6`） | 那一輪的內容**還沒載進來** |
| `mark`（預設） | 12px | 一般 |
| `markPreview` | 18px | 滑過或聚焦 |
| `markActive` | 20px | 當前那一輪 |

**酒館沒有「未載入」這一種狀態**——訊息全部從 `chat.jsonl` 讀進來，一次就是全部。
所以那個 8px 在酒館裡沒有誠實的意思，不做；一般／當前也只有兩階。

### 酒館這一條是刻意的偏離

使用者要的是**坡度**，所以做成「離當前那一輪的距離」三階——
而且**三個數字都是 DSH 自己的**，只是把 `markPreview` 那一級借來當「隔壁那一輪」：

| 距離 | 寬度 | 顏色 |
|---|---|---|
| 0（當前） | 20px | `--dsh-tv-text-1`（最亮） |
| 1（隔壁） | 18px | `--dsh-tv-text-3` |
| ≥2 | 12px | `--dsh-tv-line`（最弱） |

顏色也三階——DSH 自己也是三階色梯（`border-l4` → `label-tertiary` → `label-primary`），
只是它綁的是狀態、我們綁的是距離。

實測（6 輪，當前在第 6 輪）：`12 12 12 12 18 20`；
捲到第 3 輪：`12 18 20 18 12 12`——**坡度對稱地跟著當前那一輪移動**。

> ⚠️ 「隔壁」的判定是**距離剛好 1**。寫成 `<= 1` 或 `!== 0` 會讓整條都是 18px，
> 也就是坡度消失、變成兩階。測試把這一條釘住。

### 測試

`test-client.mjs` **4q**：三階寬度都在、**單調遞減**（20 > 18 > 12，反過來坡度就反了）、
顏色也三階、以及判定必須是 `Math.abs(diff) === 1`。

> ✅ **純客戶端改動** → 重新載入頁面就好，不必重啟。

## 2.6.53 — 刻度的間隔：我把它做成「迷你地圖」了，原版是固定 10px

使用者：「你再檢視一下現在間隔太遠了，你自己看看原版的邏輯」。

2.6.52 的刻度是**按內容比例縮放**的迷你地圖：

```js
pos = offsetTop / scrollHeight * 可見高度      // 我的
```

所以 6 輪散在 517px 上、**每 87px 一個**。原版不是這樣——回去讀
`dsh-client-ui-chat/lib/client.js` 才看到那三個常數：

```js
const TURN_SPACING_PX = 10;   // Fixed pitch between neighbouring marks
const RAIL_INSET_PX = 6;
const FADE_PX = 24;
itemPosition(index) = { "--turn-natural-position": `${index * TURN_SPACING_PX}px` }
```

**刻度之間永遠 10px，跟對話多長無關**。條帶的自然高度是
`(count-1)*10 + 12`；框高再夾成 `min(自然高度, 可用高度-64, 420px)`；
輪數多的時候原版用一個**同步捲動的內層 scroller** 讓當前那一輪留在視野裡
（`markTop` 跑出 24px 的邊界就把它置中）。

現在照這個算式重做（`turnRailLayout()`，純函式、可測）：6 輪的條帶＝62px、
刻度 6/16/26/36/46/56、**在可用高度裡垂直置中**。實測畫面上刻度 y =
354/364/374/384/394/404（間隔 10,10,10,10,10），條帶 353..415 對上訊息區
125..643 的正中間。那個內層 scroller 用**位移**（`offset`）等價取代——
少一層要同步的東西，可見結果一樣。

### 順手抓到的第二個不一致

跳過去的時候那一輪的開頭留在視窗頂端下面 8px，但「哪一輪是當前」的容差只有 4px
——所以實測「點第 2 輪，跳過去了（`scrollTop=233`、錨點在 241），
**刻度還亮在第 1 輪**」。兩個數字現在共用 `TURN_JUMP_GAP_PX`，
測試裡也寫明「這兩個必須一致」。

### 測試

`test-client.mjs` **4p**：**固定 10px 間距**（`positions` 逐項比對）、
條帶高度 `(count-1)*10+12`、框高夾在 420 與 `可用-64`、輪數多時當前那一輪
一定留在框裡、位移夾在兩端、`bandHeight` 是 0／負數／NaN 也不能爆、
以及「**第一版每 87px 一個**」這個反例（把它留在測試裡，下次才不會又做回去）。

> ✅ **純客戶端改動** → 重新載入頁面就好，不必重啟。

## 2.6.52 — 輸入框沉底 ＋ 右邊那條輪次刻度

使用者兩句話：「對話框區域可以沉底現在,不好看」＋（貼了 DSH 的 `.eGxaPq_marks`）
「還有這個工具」。

### 一、輸入框沉底、訊息區撐滿

原本的排版是兩件事湊出來的：

- `.dsh-tv-chatBody` 沒有 `flex` → 高度**依內容**決定
- `.dsh-tv-chatLog` 有 `max-height:52vh` → 訊息區**永遠只用到半個視窗**

所以訊息少的時候（或視窗高的時候）整塊內容浮在面板上半部，輸入框**不會**貼著底部，
底下留一大片空白。實測（1264×805）：訊息區只佔 52vh、面板底部空 77px。

現在：訊息區 `flex:1` 吃掉剩餘高度、輸入框與統計那兩排在尾端、訊息區自己捲。
量到：訊息區 479px（面板的 64%）、輸入框底部到面板底部剛好 20px。

> ⚠️ 這一組只加在**對話**分頁（`dsh-tv-mapBodyFill`）：另外三個分頁
> （⚙️ 房間／🖼️ 插圖／📄 檔案）是很長的表單，靠外層的 `overflow-y:auto` 捲動，
> 套上去會**捲不動**。量過切過去之後 `overflow-y` 仍然是 `auto`。

### 二、輪次刻度（右邊那條可以跳輪的短槓）

**尺寸照抄 DSH 的 `TurnNavigator.module.css`**（`dsh-client-ui-chat/lib/client.js`）：
12×2px 的短槓、靠右對齊；滑過變 18px、當前那一輪變 20px 而且用最亮的文字色。
圓角走設計 token（這個 repo 只准四階、只准 `var(--dsh-tv-radius-*)`）。

- **分輪規則**：一輪＝一條使用者訊息 ＋ 它後面的角色回覆 → 輪的起點就是使用者訊息。
  開場白不算一輪（前面沒有問題可以跳）。抽成純函式 `turnAnchorsOf()` 才測得到。
- **當前那一輪**＝最後一個已經捲過視窗頂端的錨點；**捲到底時強制算最後一輪**
  （見下面第三點）。
- 少於兩輪就不畫（單輪對話沒有「跳來跳去」可言）。
- 點了會跳過去，並且**停止貼底**（不然下一段串流會把你拉回底部）。

### ⚠️ 三個只有真瀏覽器才抓得到的東西

1. **刻度會跟著內容捲。** 第一版把刻度 `position:absolute` 放進 `.dsh-tv-chatLog`
   （`overflow:auto`）——絕對定位在捲動容器裡**會跟著內容捲**。量到：`scrollTop=0`
   時在 `131..637`（看得到），`scrollTop=900` 時變成 **`-769..-263`**（整個在畫面外）。
   也就是「一往下捲，刻度就不見了」，而那正是最需要它的時候。
2. **改 sticky 還是錯。** 照 DSH 用 `position:sticky` 插槽——但 sticky 是相對
   **自然流位置**，而插槽排在內容**最後面**（DSH 那個排在最前面），
   所以只有捲到最底才黏得住。量到 `scrollTop=0` 時在 `1560..2077`。
   → 最後用**不捲動的定位容器**（`.dsh-tv-logWrap`）：訊息區在裡面捲、
   刻度是它的兄弟節點，`height:100%` 就跟著訊息區。量到三個 scrollTop 位置
   rail 都是 `125..643`（釘住），而訊息區 `scrollHeight=1429 / clientHeight=517`
   （照樣捲得動）。
3. **捲到底時「當前那一輪」不會前進。** 只靠「最後一個捲過頂端的錨點」，
   而能捲的距離通常小於最後一輪的開頭位置——實測 6 輪的對話（可捲 912px、
   第 5 輪在 957、第 6 輪在 1196）**捲到最底之下還停在「第 4 輪」**，
   而畫面上明明就是最新的那一輪。加了「捲到底 ⇒ 最後一輪」。

### 測試

`test-client.mjs` **4o**：分輪只認嚴格 `isUser`（`.jsonl` 是使用者可以手改的檔案）、
壞資料跳過（不可以讓整條刻度消失）、開場白不算一輪、`null`／`undefined` 不丟錯；
以及原始碼那一半——刻度要有**不捲動的定位祖先**、`height:100%`、
**不可以**出現 sticky 插槽、藏了原生捲軸就要畫刻度（兩者成對）。

> ✅ **純客戶端改動** → 重新載入頁面就好，不必重啟。

## 2.6.51 — 工具權限的選單出界（被 `overflow` 裁掉）

使用者：「選單框出界不在 windows 中」。2.6.50 那顆 chip 的選單**只看得到一半**。

### 原因：兩顆 chip 在相反的兩側，選單卻用了同一條定位規則

模型 chip 在 composer 的**右邊**，所以它的選單是 `right:0`（貼右緣往左長）。
工具權限 chip 在**左邊**（📎 右邊）——2.6.50 我把兩者的定位規則**合併成一條**，
於是它也用 `right:0`，也就是往**左**長出主面板之外。

量到的數字（視窗 1264×805）：

| | 位置 |
|---|---|
| chip | `left=354` |
| 選單 | `left=147`、寬 302 → **越過主面板左界（280）133px** |
| 結果 | 只看得到 **169px**，而且 `scrollWidth === clientWidth`＝**連捲都捲不到** |

裁它的是 `.dsh-tv-mapBody`（`overflow:auto`）。修法：左邊那一顆改成
`left:0; right:auto`（貼左緣往右長）——量出來 `left=354`、**被裁 0px**、302px 全可見。

### ⚠️ 為什麼我上一輪的驗證說「沒問題」

我當時量的是 `getBoundingClientRect()` 對**視窗**：面板 `left=147 > 0` → 判定
「在視窗內 ✅」。但**真正的邊界不是視窗，是最近的捲動祖先**。
這一類 bug（面板在視窗內、卻在容器外）用視窗量永遠是綠的。

所以驗證方式改成：從面板往上找**第一個 `overflow !== visible` 的祖先**，
拿它的 rect 當邊界，四個方向都算「被裁掉幾 px」。順手用同一支把**所有**浮層
都量過一次：

| 浮層 | 結果 |
|---|---|
| 工具權限選單 | **修好之後** 被裁 0px ✅（原本 133px） |
| 模型選單 | 0px ✅ |
| 計量環面板 | 0px ✅ |
| 兩顆統計 pill 的面板 | 0px ✅ |
| 訊息上的「用量」面板 | 不是浮層（`width:100%` 隨訊息展開）→ 不適用 |

### 測試

`test-client.mjs` **4n⑦**（只能在原始碼上釘，離線的假 React 沒有排版）：
`.dsh-tv-permPanel` 必須是 `left:0; right:auto`、`.dsh-tv-modelPanel` 必須是
`right:0`，而且**兩條規則不可以合併**（合併就會有一邊出界），
以及往右長的那一條要留著 `max-width` 上限。

> ✅ **純客戶端改動** → 重新載入頁面就好，不必重啟。

## 2.6.50 — composer 上的工具權限 chip（「這個區域還未做完」）

使用者貼了 DSH composer 的 `.uV2eYG_tools`（`+指令`／`📎`／**訪問模式**）
說「這個區域還未做完」。

### ⚠️ 做的是酒館自己的工具權限，**不是** DSH 的訪問模式

兩者是**不同的軸**，而且會疊加：

| | 是什麼 | 誰決定 |
|---|---|---|
| 酒館的 **`allowTools`** | **模型看得到哪些工具**（`ctx.tools.restrict` 的遮罩） | 酒館（`tavern.json`／`room.json`） |
| DSH 的**訪問模式** | 工具跑起來之後的**沙箱邊界 ＋ 要不要問你**（`sandbox` ＋ `approval`） | 宿主半的 permission preset |

照抄一顆「訪問模式」進酒館 composer 的話，畫面上會有**兩個看起來很像、效果不同**的
權限控制——那正是 §2.6.42 記過的「欺騙性 UI」。所以只做前者：把 ⚙️ 房間 那一格
搬到手邊。

（附帶的事實：DSH 的訪問模式不是一個可以直接呼叫的服務，它是
`dsh-permission-presets` 用 `commands.register` 註冊的**宿主指令**。）

### 做了什麼

- **composer 多一顆 chip**，位置照 DSH 的 `[+指令] [📎] [modes]`：在 📎 **右邊**、
  檔案路徑**左邊**。盾牌圖示 ＋ 短標籤 ＋ 箭頭（形狀照 DSH 那顆
  `Sh0Q9G_trigger`），`aria-label` 也是同一個形狀：「工具權限，目前：只讀」。
- **選了就送**（`room.write`），不必再按儲存——那是安全開關，多一個「還沒按儲存」
  的中間狀態就多一次「我以為已經關掉了」。
- **選單六個值**，`value` 與 `lib/workspace.js` 的 `ROOM_TOOL_LEVELS` **一字不差**
  （測試釘住）。說明用「**它拿到什麼**」那套文案，不是工具名稱。
- **選中的那一顆打勾**（`IconCheckOutline16`），而且**點已經選中的＝只關掉選單**
  （`plan.md` §2.6.43 為模型 chip 定下的規矩；同一種控制項同一種行為）。
- 順手把「那個勾」抽成 `CheckMark()`——它本來有**兩份**一樣的三元式
  （模型清單與推理等級各一份），加這一顆會變第三份。

### ⚠️ 在真的瀏覽器上抓到的兩個東西

1. **`IconCheck` 根本不存在**（我寫的當下以為有）。這個 repo 的圖示慣例是
   「先找 `PRIMITIVES` 的共用圖示、沒有才退回字元」，所以照抄那個形狀才是對的。
   差一點就送出一個 render 期丟錯 → **整個 main 面板消失**的版本。
2. **「改回去」改不回去**：`setRoomTools` 拿 `selected.allowTools`（`room.list` 的
   **舊快照**）當「目前的值」，所以「inherit → read → 點回 inherit」時
   `value === previous` 成立 → 被當成「點已經選中的那一個」→ **不送請求**。
   畫面顯示 `inherit`、磁碟上是 `read`——畫面說一套、檔案另一套。
   修法：基準改成 `chat.roomTools`（**畫面顯示的那一個**）。
   測試補了一條「改回原值也要送」。

### 測試

`test-client.mjs` **4n**：六個值與 `ROOM_TOOL_LEVELS` 一致、短標籤夠短、
說明不寫工具名稱、chip 在 📎 右邊、顯示目前那一級、`inherit` 與缺欄位都落回
「聽酒館的」、點目前那一級不送請求、真的換一級才送（**帶房間 id**、只送
`allowTools` 那一格）、**改回原值也要送**、寫入失敗要退回原值並顯示錯誤。

> ✅ **純客戶端改動**（只有 `lib/client.js` ＋ `test-client.mjs`）
> → **不必重啟** `dsh web`，重新載入頁面就好（HMR 會自己推上去）。

## 2.6.49 — 每房設定**從來沒有生效過**（`session.bind` 沒有轉送 `room`）

重啟之後跑驗收，第一條（`chat.*` 拆掉了）過了，第二條（生成參數存得進檔案）也過了，
但第三條（真的送進請求）**只對了一半**：`maxTokens` 到了模型，`temperature` 沒有。
追下去發現**不是生成參數的問題**，是一個更舊、更大的洞。

### 症狀：每一筆綁定的 `room` 都是空的

`session.bind` 收 `{ character, room, chat }`，但**它沒有把 `args.room` 轉送下去**：

```js
const record = await found.workspace.bindSession(args?.sessionId, {
  character: args?.character,
  chat: args?.chat,        // ← room 根本沒有傳
})
```

而客戶端那一半更早一步就錯了：`ensureChatSession(tavernId, character, chat, root)`
只收**一個**字串，兩個呼叫點都傳 `selected.name`（**顯示名稱**）。所以每一筆綁定長這樣：

```json
{ "room": "", "chat": "老闆娘-y60f" }
```

而房間的資料夾叫 `mudkcznh-y60f`（**id**）。agent 面的 `roomJson()` 走
`binding.room || binding.chat` → 拿到顯示名稱 → `chats/老闆娘/老闆娘-y60f/room.json`
**永遠不存在**。

### 四件一起壞掉的事（全部**無聲**）

| 壞掉的東西 | 症狀 |
|---|---|
| 每房的工具權限（⚙️ 房間 → 工具權限） | 選了「只讀」，實際還是酒館那一層 |
| 「這一場的指示」 | 寫了也不會進提示詞 |
| 生成參數的房間層 | 房間填了溫度，送出去的還是酒館那一層（**這一輪驗收才發現**） |
| `chat.jsonl` 的 `dsh_session_id` | `stampChatSessionId` 走 `resolveRoom`（**只認 id**），傳顯示名稱就丟錯、被 `catch` 吃掉 → **從來沒有寫進去過** → `session.rebuild` 無從重建索引 |

### 為什麼測試全綠卻沒抓到

**離線測試用的是我自己發明的形狀，不是客戶端真的送出去的形狀。**
`smoke.mjs` 送 `chat: <房間 id>`、`test-agent.mjs` 寫 `room: <id>` 而 `chat: '夜晚'`
——兩個都「對」，但都不是真實世界的那一組。而客戶端的 §8 只驗
「有沒有送 `session.bind`」，沒有驗「送出去的兩格各是什麼」。

這是 `plan.md` §5 第 5 條（「照型別推會錯，而且都是無聲的」）的第二次現形。
**修法不只是改程式，是把測試改成真實形狀**：房間 id 與顯示名稱在測試裡**刻意不一樣**
（`m1k3x9-a7f2` vs `夜晚`），兩者相同就驗不出「有沒有送錯那一格」。

> 諷刺的是 `boundSessionId()`（`client.js`）的註解早就寫著「新綁定有 `room`；
> 舊綁定沒有 `room`，而它的 `chat` 放的是顯示名稱」——**讀的那一端為了兩種形狀
> 都容忍，而寫的那一端從來沒有產出過新的那一種**。相容層只寫了一邊。

### 修了什麼

1. **`session.bind` 轉送 `room`**，而且**蓋標頭改用房間 id**
   （`record.room || record.chat`——後面那個是舊形狀的退回）。
2. **客戶端 `ensureChatSession` 收五個參數**：`(tavernId, character, room, name, root)`，
   綁定時 `room:` 送 id、`chat:` 送顯示名稱。兩個呼叫點都改。
3. **分支那一條路也統一**：它以前把房間 id 塞進 `chat`、`room` 留空——兩個生產者
   各送一種形狀，正是這種 bug 的溫床。
4. **舊綁定自我修復**：反查到「有 `chat` 但沒有 `room`」的綁定時，照樣回復它
   （不重開，重開會斷掉 session），但**順手補一次帶 `room` 的綁定**。
   使用者不必做任何事，也不必寫遷移腳本——下一輪開那一間房就自己好了。

### 測試

- `smoke.mjs` **11b** 重寫：用**真實形狀**（id 與名稱不同）、斷言兩格各是什麼、
  **去讀 `chat.jsonl` 的第一行**確認 `dsh_session_id` 真的在檔案裡、
  確認綁定的 `room` 指到真的資料夾、確認 `session.rebuild` 之後 `room` 還在、
  以及**舊形狀（只有 `chat`）不可以壞**。
- `test-client.mjs` **8** 重寫：五個參數、兩格各是什麼、舊綁定會自我修復、
  **改過名字的房間不可以被當成新對話**（那會開第二個 session）。
- `test-client.mjs` **13c**：分支的綁定也要兩格都對。

> ⚠️ **宿主半改了**（`lib/index.js`）→ 要**再重啟一次 `dsh web`**。

## 2.6.48 — 生成參數（溫度／最多 token），以及**為什麼沒有 top_p**

使用者要的是「生成參數（溫度、max tokens、top_p）」。前兩個做好了；
**第三個做不到，所以刻意沒做**——理由在下面第一段。

### ⚠️ `top_p` 不在 DSH 的介面裡（而且那是**刻意**的）

讀 `dsh-llm/lib/types/call-config.d.ts`：`LlmCallConfig` 的欄位是
`provider`／`model`／`reasoningEffort`／`temperature`／`maxTokens`／`stop`——
**沒有 `top_p`**，底層的 `GenerateOptions` 也沒有。

而且那不是「DSH 還沒做」，是**它刻意拿掉的**。DSH 自己的 README 把它寫在
「Known limitations and deferred work」那一節（`dsh-llm/README.md:154`，
中文版在 `README.zh.md:154`）：

> **`GenerateOptions` sampling is `temperature`/`maxTokens`/`stop` only**
> — no `tool_choice`, `top_p`, or penalty fields

後面還掛著一篇設計註記叫 **`drop-inert-request-knobs`**（拿掉沒有作用的旋鈕）
——「做一個存得起來但不會生效的參數」正是 DSH 自己判定要避免的事。

所以我們跟它同一條理由：做一個「存得起來、但送不出去」的欄位**比沒有這個欄位更糟**
——使用者會調它、存它、看到它留在檔案裡，然後以為它生效了。

（`stop` 是 DSH 支援的第三個欄位，角色扮演其實用得到——擋住模型替你說話。
但那不在這一輪的要求裡，沒有做。要的話說一聲。）

畫面上沒有 `top_p`，而理由留在**四個地方**（`lib/samplers.js` 的檔頭、
`test-samplers.mjs` 第 6 節、`test-client.mjs` 4m⑥、以及這裡）——那是給
「下一輪想順手補上 top_p」的人看的。

### 兩層設定，房間蓋過酒館

| | 存哪裡 | 「留空」的意思 |
|---|---|---|
| `temperature` | `tavern.json` | **不要碰 DSH 的決定**（`null`，不是 0） |
| `maxTokens` | `room.json` | **聽酒館的**（`null`，逐欄位蓋） |

⚠️ **兩層的預設都是「沒有設定」**，所以這一版上線時**既有對話的行為一個字都不變**。
這一條很重要：我們沒設定的時候，那些值應該由 DSH 與提供方決定，塞一個自以為是的
預設值會**改變既有對話的行為**，也會在 `request/header` 留下一次沒人要求過的
`change`（`call-config.d.ts` 對快取復用的說明）。測試直接釘住「沒設定時回傳的物件
**identity 不變**」。

### 實作要點

- **`lib/samplers.js`（新）**：純函式——驗證、正規化、「誰蓋過誰」。抽出來是因為
  同一條規則有三個呼叫端（宿主半寫入時驗、agent 面每一輪算、客戶端顯示），
  抄三份的結果是「面板顯示 0.8、實際送 0.7」。
- **agent 面掛 `agent/request`**（形狀照 `dsh-agent/lib/index.js` 的
  `installModelSelection` 抄）：waterfall、`next()` 回傳已經解析好的 `LlmCallConfig`。
  ⚠️ **一定要呼叫 `next()` 而且只呼叫一次**——跳過它等於把 DSH 自己的模型選擇
  吃掉，症狀是「選了模型卻沒生效」，看起來像 DSH 壞了。測試釘住
  「provider／model／reasoningEffort 要留著」與「`next()` 剛好被呼叫一次」。
- ⚠️ **不合法 ≠ 靜靜吞掉。** `allowTools` 打錯字落回 `none` 是 fail closed
  （安全的），但 `temperature: 5` 落回「沒有設定」是**看起來有設、其實沒設**。
  所以不合法時：值**不寫入**、**保留原本的值**、`settings.write`／`room.write`
  回一個 `dropped` 陣列，而**畫面把它顯示出來**（不回報就等於沒驗）。
- ⚠️ **`tavern.json`／`room.json` 刻意不快取**（跟卡片、世界書不一樣）。
  快取鍵只能是「路徑 ＋ mtime」，而 **mtime 的解析度比「使用者按兩次儲存」還粗**
  ——同一毫秒內寫兩次會拿到舊內容，症狀是「改了設定，這一輪沒生效、下一輪才生效」。
  那兩個檔案 < 1KB，這個取捨不值得。（這一條是**測試抓到的**：`test-agent.mjs`
  第 11 節連續寫兩次 `tavern.json`，第一次實作就是這樣紅的。）
- ⚠️ 客戶端 bundle 沒有 ESM import，所以範圍常數是**鏡射**的一份
  （`SAMPLER_RANGES`，`plan.md` §7.9 的色票同一條規矩）。`test-client.mjs` 4m②
  拿兩邊對照——改一邊就會紅。

測試：`test-samplers.mjs`（**新的一支**，6 節：範圍、數字字串、不合法、誰蓋過誰、
展開成請求欄位、以及「沒有 top_p」的契約）、`test-agent.mjs` **12**（`agent/request`
真的接上了）、`test-workspace.mjs` **9b**（白名單 ＋ `dropped` ＋ 清單投影）、
`test-client.mjs` **4m**（兩個欄位、`null` ⇒ 空字串、清空送 `null`、`dropped` 會顯示、
範圍與宿主一致）、`smoke.mjs` **11f**（走真的 HTTP：數字／字串都收、`null` 來回、
壞值回報且**不覆蓋原本的值**）。共 **10 套**。

> ⚠️ **三面都改了**（`samplers.js` ＋ `agent.js` ＋ `workspace.js` ＋ `client.js`），
> 所以**要重啟 `dsh web`**；Agent 面那一半另外受 ESM 路徑快取影響（§6.4）。

## 2.6.47 — persona 其實**從來沒有生效過**（`dirname` 沒有 import）

使用者要的是「使用者人設 persona（`{{user}}` 由使用者自己填）」。查下去發現
**這一條功能一個版本前就寫好了**（2.6.5：`tavern.json` 的三個欄位、agent 面的
讀取、⚙️ 設定那一區的輸入框全部都在），`plan.md` §8 甚至還寫著「persona：沒做」。

但**它一直是死的**。原因只有一行：

```js
import { join } from 'node:path'                       // ← 少了 dirname
const raw = JSON.parse(readFileSync(join(dirname(cardFile), '..', 'tavern.json'), 'utf8'))
```

`tavernField()` 整包包在 `try/catch` 裡（刻意的：設定讀不到不該讓一輪對話失敗），
所以 `ReferenceError` 被靜靜吃掉、永遠回空字串。**整條 `tavern.json` 的讀取路徑
都是死的**：

| 欄位 | 症狀 |
|---|---|
| `userName` | `{{user}}` 永遠是預設的「你」——設了名字也沒用 |
| `userPersona` | 「你是誰」**永遠不會**進提示詞 |
| `tavernPrompt` | 「這間店的規則」同上 |
| `allowTools` | 永遠讀成 `none`（fail closed，所以症狀是「設了全開，工具還是全關」） |

為什麼拖了兩個版本沒被發現：`node --check` 只看語法（`dirname` 是**執行期**才爆），
而 `test-agent.mjs` 對 persona **一行斷言都沒有**——純函式測試全綠、畫面也正常。
這與 2.6.44 的 `ensureTheme()` 是同一型的：**功能在，只是沒有人知道它還在不在。**

修好之後**又抓到三個真的壞掉的地方**（都是同一個功能的下一層）：

1. **persona／店規／房間指示沒有換巨集。** `renderCard` 會換 `{{char}}`／`{{user}}`，
   而這三段是**接在它後面**的原文——最明顯的就是標題本身：`# 關於 {{user}}`
   原樣送到模型；使用者在 persona 裡寫 `{{char}}` 也不會被換。現在三段都跑
   `substitute`（不認識的巨集照樣原樣留著，與卡片同一條規矩）。
2. **`readCard` 的快取鍵沒有名字。** `{{user}}` 是**渲染出來的內容**，所以名字是
   這份快取的一部分；只比 `mtime` 的話，在 ⚙️ 設定改了自己的名字之後卡片**不會
   重畫**——症狀是「改了名字，提示詞裡還是舊的」，而且只有去動卡片檔才會好。
3. **`{{char}}` 有兩個算法。** 把「`nickname` 優先」抽成 `charNameOf()`／
   `userNameOf()`，`renderCard` 與 `tavernExtras` 共用——三段文字各自算一次的話，
   同一份提示詞裡就會出現兩個不同的名字。

測試（這一輪的重點就是**把「接線」釘住**）：

- `test-agent.mjs` 新增 **10**：從真正的接線點驗——抓 `ctx.systemPrompt.variable()`
  註冊的解析器，餵真的 `assembly` 進去，看它吐出來的**整份系統提示**。
  九條：留空時與以前一字不差／`userName` 生效／`settings.user` 蓋過它／
  persona＋店規接在卡片**後面**／三段的巨集都會換／房間指示也會／
  **換名字要重畫**（快取鍵那條）／`tavern.json` 壞掉不丟錯／卡片檔消失時
  persona 還是要送出去。
- `test-agent.mjs` 新增 **11**：`tavern.json` 的 `allowTools` **真的讀得到**，
  五個等級對到 `TOOL_LEVELS`、房間蓋過酒館、`inherit` 聽酒館的、
  不明的值 fail closed 成 `none`。
- `test-client.mjs` 新增 **4l**：三個欄位顯示得出值、「儲存名字」只送 `userName`、
  「儲存這兩項」兩個一起送、五個工具等級的值與宿主半白名單一字不差。

> ⚠️ **Agent 面改了**（`lib/agent.js`）。它只在 preset 裡跑，所以
> **換一個檔名或重啟**才會生效（§6.4 的 ESM 路徑快取）。
> 好消息：修好之後 `{{user}}`／persona／工具等級**不必重啟**就會跟著
> `tavern.json` 走——`tavernField` 每次組裝都重讀。

## 2.6.46 — 6b 收尾：`chat.*` 那六個相容 op 拆掉了

`plan.md` §2b 那張表上**唯一還標著 ⏳ 的一項**。原文自己寫著：「規模量過了：約 70 處
（`lib/client.js` 15 ＋ `test-client.mjs` 43 ＋ `smoke.mjs` 12）」、「**它已經不是
正確性問題**……剩下的兩組 op 是**等價的別名**，所以這是**命名衛生**，不是縫。」
這一版就是把它做掉。

| | 以前 | 現在 |
|---|---|---|
| 宿主半的 op | `chat.*` 六個 ＋ `room.*` 八個（同一件事兩組名字） | **只有 `room.*`**（`chat.list`／`create`／`delete`／`rename`／`append`／`messages` 不存在了） |
| 客戶端送的字 | `chat.rename`，參數叫 `chat:` | `room.rename`，參數叫 **`room:`** |

實作要點：

- **`room.messages` 與 `room.append` 現在會先 `resolveRoom`。** 這不是順手加的功能，
  是**把舊行為帶過來**：`readRoomMessages` 對不存在的房間回**空陣列**，所以直接接它
  會讓「房間被刪掉了」安靜地畫成一份空對話；舊的 `chat.messages` 是先解析再讀
  （送錯 id 會**明確報錯**）。少了這一步，6b 就不是純改名，而是順手改了一個錯誤路徑的
  語意——而那正是這種「大掃除」最容易夾帶的壞掉方式。
- **拆的順序是「客戶端先切、op 後拆」**（`room.*` 從 2.6.6 就在，客戶端一路慢慢切過來）。
  反過來做的話，中間那段時間介面是壞的。
- ⚠️ **`session.bind` 的 `chat` 參數刻意沒動。** 綁定檔裡的 `room`（房間 id）與
  `chat`（顯示名稱）是**磁碟上的兩個欄位**，不是 op 的別名；動它會改到使用者既有
  `chats/.sessions/*.json` 的形狀。`agent.js` 的 `roomField()` 本來就兩種都認。

測試：

- `smoke.mjs` 新增 **12b**，三個方向都釘住：(1) 六個 `chat.*` 回 `unknown op`；
  (2) **掃 `lib/client.js` 的原始碼**，確認客戶端沒有任何人還在送舊名字
  ——這一半才是真正的安全網，因為「宿主半拆了、客戶端還在送」的症狀是
  **按了沒反應**，不是紅字；(3) 反過來確認 `room.*` 八個都還在（拆掉的是名字，不是功能）。
- `test-client.mjs` 13a／13b 多一條 `assert.equal('chat' in call.args, false)`
  ——舊參數名回來就會紅。

> ⚠️ **宿主半改了**（`lib/index.js` 的 op 表 ＋ `lib/client.js`），要重啟 `dsh web`。

## 2.6.45 — PNG 卡直接就是卡（讀得到、寫得回去）

使用者：「提示詞住在 PNG 裡，我這裡指的是**酒館角色卡的寫法**」→
「PNG 卡直接就是卡（讀得到、寫得回去）」。

以前 `characters/` **只讀 `.json`**：把 SillyTavern 的卡（一張 `.png`）丟進去，
面板完全看不到它；而「📥 匯入 PNG 卡」會**轉檔**成 `.json` ＋ 留一份 `originals/`
＋ 再複製一份到 `art/`（同一張圖三個地方，而提示詞從此住在 JSON 裡）。

現在 PNG 卡是第一級的卡：

| | 以前 | 現在 |
|---|---|---|
| `characters/` 裡的 `.png` | **看不到** | 直接就是這張卡（讀 `ccv3`／`chara`），出現在卡司／海報牆／新對話 |
| 在面板上改卡片 | 寫 `.json` | **寫回同一張 PNG**（換掉裡面的卡片區塊，`IDAT` 一個位元組都不動） |
| 卡片的那張圖 | 另外複製到 `art/` | **卡片本體就是立繪**（沒有插圖時，頭像／海報牆用它；走新的 `/api/dsh-tavern/card/<id>`） |
| 匯入 PNG 卡 | `.json` ＋ `originals/` ＋ `art/`（三份） | **位元組原封不動存成 `characters/<id>.png`**（一份） |
| 新建酒館的預設老闆娘 | `.json`（沒有臉） | **`characters/老闆娘.png`**（出貨那張 V3 卡，提示詞就在裡面） |
| 匯入撞名 | 覆蓋同名卡 | **自動編號**（`名字-2.png`，照 ST 的規矩；那是使用者的檔案） |

實作要點：

- `lib/pngcard.js` 新增 **`replaceCardInPng()`**（寫回用的那一支）。
  ⚠️ 這裡有一個**真實的陷阱**：`writeCardIntoPng` 是「接上去」而讀取端 `ccv3` 優先，
  所以對一張已經有 `ccv3` 的圖再寫 `chara`，**讀回來的還是舊的 ccv3**——改了卡、
  存檔看起來成功，其實沒生效。`replaceCardInPng` 會先把舊的卡片區塊拿掉。
- `workspace.js` 的 `cardFileOf()`：**`.json` 與 `.png` 都是卡**，同名時 `.json` 優先
  （那是酒館自己編的那一份）。`listCharacters`／`readCharacter`／`writeCharacter`／
  `deleteCharacter` **全部走它**，所以「寫回同一種形式」是一條規則而不是四個地方各自判斷。
- `describeEntityAssets('character', …)` 會把卡片本體當成一個 `source: 'card'` 的項目
  加進清單（**加在最後**，所以既有插圖永遠優先），客戶端因此不必為 PNG 卡多寫一條路徑；
  而它在插圖管理器裡**不給刪**（那不是 `art/` 底下的東西）。
- 新的讀取路由 `/api/dsh-tavern/card/<角色 id>`（跟插圖、附件同一套圍籬與 etag）。
- 卡片區塊只有一個（測試釘住）：寫回是**換掉**，不是再接一個。

> ⚠️ **宿主半改了**（`workspace.js` ＋ 新路由），要重啟 `dsh web`。
> 既有的酒館不受影響：`.json` 卡照舊讀寫；`originals/` 只留著舊資料，新匯入不再寫它。

## 2.6.44 — 新酒館／新房間的預設（裝修接回來、預設卡片連圖、預設房間）

使用者：「我們不是應該有一個新房間預設的嗎？還有就是酒館老闆娘應該也有一個預設，
他連同圖片也一起是預設的，留意他的提示詞要寫進 PNG 卡片當中」
＋「我的意思是新酒館和新房間都應該要有一個預設，預設 css、預設卡片」。

### ① 預設的老闆娘：**從出貨的 PNG 卡讀出來**，而且那張 PNG 就是她的立繪

以前 `seed()` 只寫一份 `characters/老闆娘.json`（來自 `defaultCharacter()`），
而出貨那張 `samples/characters/老闆娘.png`（4.27 MB、1600×2149、V3 卡）**只是躺在
repo 裡，新酒館拿不到**——所以預設角色**沒有臉**（畫面永遠是字母頭像）。

現在改成：

- **提示詞住在卡片裡**：`seed()` 讀 `samples/characters/老闆娘.png` 的 `ccv3` 區塊，
  用它產生 `characters/老闆娘.json`。也就是說「卡片是唯一真相」——改卡片不必改程式。
- **同一張 PNG 就是她的立繪**：複製到 `art/characters/老闆娘/老闆娘.png` 並指定為主圖
  （海報牆、訊息頭像、卡司清單都用它）。
- ⚠️ **出貨檔不在時要能退回純資料**（例如 `npm publish` 少了 `samples/`）：
  沒有圖的預設角色仍然可用，不可以讓「新增酒館」失敗。
  `package.json` 的 `files` 補上 `samples/characters/老闆娘.png`，`verify.mjs` 也加一條
  盯著它——**漏掉它在 `link:` 安裝時完全看不出來**（跟先前漏 `lib/*.js` 同一個症狀）。

### ② 新酒館附**一間可以直接聊的房間**

以前新酒館的「💬 包廂」是空的，要自己按 ＋ 新對話。現在 `seed()` 會順手開一間：
房名 `老闆娘-xxxx`（`createRoom` 的隨機尾巴），而且 `chat.jsonl` 裡**已經有開場白**
（卡片的 `first_mes`）——打開就能開始。

⚠️ **只有「這一輪真的建了老闆娘」才建房間**：既有的資料夾（使用者自己的角色）
不會被塞一間莫名其妙的房。測試從 `seed()` 的回報清單直接驗。

### ③ 「裝修」那條鏈**從來沒有接上**（theme.json／custom.css 一直是死的）

使用者：「注意一下我們的客戶訂製 css 的功能」。查下去不是「不夠好」，是**沒接**：
`ensureTheme()` → `rpc('theme.read')` → `applyTheme()` → `applyCustomCss()` 整條鏈
**沒有任何呼叫者**（`git show 2.6.9:lib/client.js` 也一樣）。所以畫面用的永遠是
client 內建的 fallback 色票，`custom.css` 那一層 `<style>` 一直是空的。

為什麼一直沒被發現：純函式（`scopeCustomCss`／`themeToCss`／`normalizeTheme`）都有測試、
宿主 op 也在（用 RPC 手打得到內容），**只有「有沒有人呼叫」這件事沒有任何測試釘住**；
而當時的驗證是「在 devtools 手改 token 那一層」——那證明的是 CSS 變數會生效。

修法：在**兩個讀得到 `activeId` 的地方**各呼叫一次（`ensureTheme` 自己按酒館 id 去重）：

1. 側邊欄酒館街的清單讀完之後（比主面板早，展開就看得到正確外觀）
2. 主面板／對話頁的 `loadTavernData`（`tavern.list` 回來就套）

### ④ 新酒館附一份 `custom.css` 範本（預設 CSS）

`seed()` 會附一份**整份註解掉**的 `custom.css`（`CUSTOM_CSS_TEMPLATE`，住在
`lib/theme.js`）：代價是零（沒有一條生效的規則，實測外觀不變），但功能看得見，
而且範本裡**列了常用類別**（含這一輪新增的 `.dsh-tv-modelRoot`／`.dsh-tv-modelCell`／
`.dsh-tv-attachBtn`…）。**只在新建時給**，既有酒館不補。

### ⑤ 酒館資料夾裡的 `README.txt` 也過期了

它是使用者打開資料夾時**唯一會看到**的說明，可是寫的還是舊佈局
（`chats/<角色>/<對話名>.jsonl`）。現在改成房間＝資料夾的現況
（`room.json`／`chat.jsonl`／`art/`／`files/`）＋ 裝修那兩層 ＋ 「資料夾名是房間 id，
改名只動 `room.json`」。測試直接從 README 斷言。

### 驗證

- **離線端到端**（`node` 直接開一間 temp 酒館）：回報清單 ＝
  `characters/老闆娘.json`、`worldbooks/酒館.json`、`worldbooks/輸出格式.json`、
  `chats/老闆娘/<id>/chat.jsonl`、`custom.css`；立繪 4.27 MB 且是主圖；
  房間裡 1 則訊息（開場白，開頭「門上的銅鈴響了一聲」）；`counts` ＝
  `{characters:1, worldbooks:2, chats:1, art:1}`。
- **裝修實測**（用暫時的酒館，不碰使用者的）：`custom.css` 的
  `.dsh-tv-bubble{border-radius:3px}` 讓兩顆氣泡都變 **3px**；`theme.json` 的
  `radius-md:18px`／`accent:#3ec46d`／`style.bubble:"tail"` 分別量到
  **18px／#3ec46d／`--dsh-tv-bubble-tail: block`**。
- `npm test` 九套全綠（新增：`verify` 盯著出貨卡在 `files` 裡；`test-workspace` 12 驗
  「種子卡 ＝ PNG 裡的卡」「立繪是那張 PNG 且是主圖」「房間有開場白」；
  `test-client` 14k 驗「`ensureTheme` 至少兩個呼叫點」）。

> ⚠️ **宿主半（`lib/workspace.js`）改了，要重啟 `dsh web`** 才會生效。
> 客戶端那一半（`ensureTheme`）重新載入頁面就生效。

## 2.6.43 — 對話框的模型與思考強度（使用者：「這些還未做好」）

使用者說「我們先完成了對話框吧，現在的選擇模型、思考強度這些還未做好」。
下去量之後確認：**選單點開會讓整個 `main` 面板消失**，而且**全新的房根本沒有思考強度可選**。

### ① ⚠️ 點開模型選單 → 整個面板消失（第三次空白頁）

在真頁面上重現，console 只有一行：

```
TypeError: Cannot read properties of null (reading 'provider')
slot entry crashed in 'main'
```

原因：chip 的 `title` 寫成「有 `chat.modelCurrent` 就讀 `route.provider`」，而
**`modelCurrent` 有值、`route` 是 `null`** 是常態（全新的房、還沒讀到用量），
於是 render 直接丟錯。而 `modelCurrent` 會在**點開選單**時被寫入（`loadModels()`
把目錄的 default 寫進去）——所以「點開選單」正好是觸發那條路徑的動作。

修法有兩層（都做了，因為兩層都是同一個設計味道）：

- chip 的 `title` **只從 `selection` 取值**，不再從 `route` 讀欄位；`selection`
  由 `currentSelection()` 統一組出來（`modelCurrent` → `usage.route` → 目錄 default）。
- 目錄的 default **不再寫進 `modelCurrent`**，改成獨立的一格 `chat.modelDefault`，
  只當**最低優先的後備**。先前它會蓋掉 `loadMessages()` 從訊息裡讀到的真實路由。

### ② 思考強度（推理等級）在全新的房永遠不出現

等級那一層原本掛在「用量列讀到的路由」上（`if (current)`，而 `current` 只認
`chat.usage.route`）。全新的房沒有 session、沒有用量 → **一列都不打勾 → 等級那層
永遠不展開**。現在「選中與否」用 **provider ＋ model 兩個欄位**比對，來源是
`currentSelection()`（含目錄 default），所以一進房、一開選單就看得到。

### ③ chip 上看不到「現在用什麼」

- chip 現在是 **模型顯示名稱 ＋ 思考強度**（DSH 的 `triggerLabel` ＋ `triggerEffort`）：
  `DeepSeek-V41-Flash Max`。先前只寫模型 **id**、而且完全沒有等級那一格。
- 「現在選什麼」改成讀 **session 的 `modelSelection` 投影**（DSH 自己的 chip 讀的是
  同一份：`binding(sessionId).session.projections.faceOf('modelSelection')` →
  `getSnapshot()` → `next ?? lastUsed`）。好處是**重新整理之後仍然正確**，
  而且與 DSH 原生介面共用同一份狀態。整個讀取包在 try/catch 裡——它是選配的
  資訊來源，讀不到就退回訊息裡的 `extra.route`，**不可以把對話頁弄倒**。
  因此在 `loadUsage` 順手把目錄讀起來（只讀一次、快取），chip 才有名字與等級可顯示。

### ④ 全新還沒聊過的房也可以先選模型

房間 ↔ session 是一對一，而模型選擇是**記在 session 上**的，所以先前在全新的房
按下去只會得到「這一間房還沒有 DSH 對話——先送一句話再換模型」。現在挑模型會
**順手把 session 開起來**（走 `ensureChatSession` 這一條既有入口，不另寫一套）。

### ⑤ 換模型時等級會**收斂**（不然就是「選了卻沒生效」）

照 DSH 的規則重寫（`choices` / `currentChoice` / `effectiveEffort` / `effortChoices`）：

- 只挑模型 → **保留目前那一級**，但要在新模型上合法，否則用新模型的 `defaultEffort`。
- 「提供方預設」那一列**只在模型沒有 `defaultEffort` 時**出現。
- **完全沒有 `reasoning` 這一層的模型** → 沒有等級可選，chip 上也不顯示那一格。
- 選單右緣**對齊 chip**：用「卡片右緣 − chip 右緣」算，不必 portal、不必算視窗座標
  （實測 `anchorDelta = 0`；先前那兩招都會把面板丟到畫面外）。

### 測試與實測

- `test-client.mjs` **14k**：9 組純函式斷言（含「同一個 model id 在兩個提供方底下」、
  形狀壞掉不能丟錯）＋ 6 條原始碼斷言（那條 null 讀取不可以回來、等級要走
  `effortOptionsOf`、死掉的 `chat.modelRect` 不該還在）。**測試抓到自己實作跟 DSH
  不一致的地方**：`reasoning: {}`（有這一層但空的）該顯示「提供方預設」而不是不顯示。
- 這一段全部抽成**模組層級的純函式**（`modelKeyOf`／`effortOptionsOf`／`resolveEffortFor`…）
  ——它原本住在 render 裡，而那裡出錯的代價是**整頁消失**。
- 真頁面實測：全新的房開選單（打完勾、4 個等級列出來、`slots` 沒有掉、console 零錯誤）；
  選 `Max` → chip 變 `DeepSeek-V41-Flash Max`、notice 正確；**重新整理之後 chip 仍是
  `DeepSeek-V41-Flash Max`**（讀回 session 投影）；換到 `DeepSeek-V4-Pro` 等級保留（合法）；
  換房間看到**各自**的模型（另一間 `DeepSeek-V41-Flash High`，這一間 `DeepSeek-V4-Pro Max`）；
  送一輪之後 `chat.jsonl` 的 `extra.route` 是
  `{"provider":"deepseek-official","model":"deepseek-v4-pro","effort":"max"}`
  ——**思考強度真的進了那一輪請求**。

> 這一版**只動瀏覽器半**：重新載入頁面就生效，不必重啟 `dsh web`。

### 追加（同一天，使用者貼了 DSH 那顆 chip 的 DOM：「他的 ui ux 做得比較流暢」）

照 DSH 的 `ui-model-selection` **逐項對齊**（讀它的 `client.js` 與
`ModelSelect.module.css`）：先前那一版是自己刻的，功能對但**結構與互動都不像**。

| 地方 | 先前 | 現在（照 DSH） |
|---|---|---|
| chip 結構 | 只有文字 ＋ chevron | `root` 包住 trigger：**圖示**（`IconDataOutline16`）＋ `triggerLabel` ＋ `triggerEffort` ＋ chevron |
| chip 的 `title` | 一整句中文 | **`模型名 · 等級`**（DSH 的 `triggerLabel`，中間是 `·`） |
| 無障礙 | 沒有 | `aria-label`＝「選擇模型，目前 X，推理等級 Y」（DSH 的 `triggerAria`）＋ `aria-haspopup`／`aria-expanded` |
| 選單 | **一層**：等級縮排掛在選中的模型底下 | **兩層**：第一層兩列 `cell`（模型／推理等級，右邊各一個 `›`）→ 點進去才是清單 |
| 選項 | 只是按鈕 | `role="menuitemradio"` ＋ `aria-checked`（模型與等級同一種列） |
| 選單寬度 | 固定 320px | `width:max-content`、`min-width:min(240px,…)`、`max-width:min(320px,…)`（DSH 的 `.menu`） |
| 位置 | 量「卡片右緣 − chip 右緣」再設 `right:Npx` | **不必量了**：選單住進 `.dsh-tv-modelRoot`，`right:0` 就貼齊 chip（實測右緣差 **0px**） |
| 已經選的那一個 | 還是送一次請求 ＋ 跳通知 | **只把選單關掉**（DSH 的 `choose`：不送多餘的請求） |
| 用詞 | 「思考強度」 | **「推理等級」**（DSH 的 `menu.effort`） |
| chip 寬度 | `max-width:180px` | `min(320px,45vw)`——180px 會把等級擠成一個字（實測 `Max` → `M`） |

死碼也一起清掉：`measureModelAnchor()` 與 `chat.modelAnchor`（有了 root 就不必量座標）。

真頁面實測（`slots` 沒有掉、console 零錯誤）：chip 子節點＝圖示(16px) ＋
`DeepSeek-V4-Flash`(114px) ＋ `Max`(24px) ＋ chevron(14px)，`title`＝
`DeepSeek-V4-Flash · Max`、`aria-label`＝「選擇模型，目前 DeepSeek-V4-Flash，推理等級 Max」；
第一層選單＝「模型 DeepSeek-V4-Flash ›」「推理等級 Max ›」、`role=menu`、
`aria-label=模型與推理等級`；點「模型」→ 4 列（目前那列 `aria-checked=true`）；
點「推理等級」→ Off/Low/High/Max（Max 打勾）→ 選 Low → chip 變
`DeepSeek-V4-Flash Low`；**點已經選中的那一個 → 只關閉、不跳通知**。

## 2.6.42 — 附件（上傳檔案與圖片）

使用者回報「沒法選擇模型和上傳檔案」。模型那一半 2.6.22–2.6.41 已經做完，**這一版補上
附件**：對話頁輸入框左邊多一顆 📎，可以夾帶圖片與檔案。

**兩條路，照 DSH 自己的 composer 分**（讀 `dsh-client-ui-conversation` 的 `sendSession`
得到的，不是猜的）：

- **圖片** → `{type:'image', mediaType, data(base64), name}` 直接跟著 prompt 送，
  宿主把它變成耐用附件。**只有這樣模型才真的看得到那張圖。**
- **其他檔案** → 先 `ctx.get('fileUpload').upload(sessionId, file, name, …)` 拿
  `receiptId`，prompt 裡放 `{type:'file', receiptId}`（那是一次性憑證，綁在那個 session 上）。
- 附件在**前面**、文字在後面（DSH 的順序）；只有附件沒有文字是合法的。
- 三件事都在真瀏覽器上量過：檔案附件——模型回覆裡寫著
  「The user attached a file "筆記.txt" (12 bytes)」；圖片附件——模型看得出
  「primarily red/crimson with a yellow/gold block in the upper-left corner」。

**房間裡再存一份普通檔案**（`chats/<角色>/<房間id>/files/`）：DSH 那一份住在它的內部
儲存裡（使用者看不到、帶不走），而酒館的立場是「這個資料夾帶走就好」。訊息用
`extra.media` 指向房間那一份（**SillyTavern 的欄位**），所以重新整理之後還畫得出來。

- 新的宿主半 op：`file.write`（二進位 body，跟插圖上傳同一條路）／`file.list`／`file.delete`，
  加上第三條 HTTP 路由 `/api/dsh-tavern/files`（跟插圖同一組來源圍籬與 etag）。
- 附件資料夾**不跟插圖共用 `art/`**：插圖是「這個東西長什麼樣」（海報牆、主圖、表情圖挑選器
  都在讀它），附件是「這一則訊息夾帶了什麼」。混在一起會讓主圖挑到一個 PDF。
- 讀取路由：非圖片一律 `content-disposition: attachment` ＋ `nosniff`——丟進來的
  HTML／SVG 不可以被當成文件執行。
- `chat.jsonl` 的訊息多一個 `extra.media`（`[{type,url,name,bytes}]`）；**沒有附件就不寫**
  那個欄位（既有檔案的形狀不變）。空正文＋有附件**寫得進去**（丟一張圖不說話是合法的）
  ——以前空正文整則被丟掉。

**同場修掉兩個真的壞掉的地方**（都是這一輪在真瀏覽器上量到的）：

1. ⚠️ **按下送出的同一瞬間，自己那則訊息（連同附件）會從畫面消失。**
   `setChatRunning()` 會 bump `refreshChannel`（側邊欄那一列的跑馬燈要重畫），而對話頁
   訂閱了它並在裡面 `loadMessages()`——磁碟上還沒有剛送出的那一則（要等跑完才寫回），
   所以重讀等於把它蓋掉。而且那一輪失敗時的錯誤訊息會被 `loadMessages` 的成功分支
   （`chat.error = ''`）一起蓋掉，症狀變成「按了送出，什麼都沒發生」。
   修法：這一輪還在跑（`chat.busy`）或還在寫回紀錄（`chat.writing`）時不要重讀。
2. **附件 chip 在送出時整顆不見**：`media` 原本只收「已經有 URL」的，而 URL 要等存進
   房間才有（送出之後的事）。改成**名字在就留著**——還沒存到時畫一顆**不能點**的 chip
   （虛線框），比什麼都不畫誠實。

> ⚠️ **宿主半改了，要重啟 `dsh web`** 才會生效。在那之前：附件**送得出去、模型也看得到**，
> 但房間那一份存不下來（`file.write` 還是 `unknown op`），所以重新整理之後訊息上不會有附件。
> 瀏覽器半（選單、chip、訊息上的圖）重新載入頁面就生效。

## 2.6.41 — 撤回「進房就讀目錄」（畫面會整個不見）

2.6.40 加了「換房間時順便讀模型目錄」，想讓 chip 一進房就有模型名。結果在瀏覽器上量到：
**整個 app 都不再渲染**——`[data-slot="main"]` 是 0、連側邊欄的房間列都不見，
而前一版一模一樣的操作還好好的。嫌疑最大的就是那一行（它在 render 的同一輪裡觸發
另一個非同步流程＋`render()`）。

已撤回：目錄**回到「點開選單才讀」**（原本已驗過的行為）。代價是 chip 要點一次才會從
「模型」變成模型名——**這個代價比整個畫面不見小得多**。

⚠️ 這裡也記一條規矩：**進房那條 effect 裡不要再塞新的非同步讀取**。它已經有
`loadMessages()`／`loadUsage()` 兩個，加第三個就出事——要加就先單獨驗那一項。
## 2.6.40 — 進房就讀模型目錄（chip 立刻有名字）

使用者：「進入不會先顯示」。2.6.39 已經會用目錄的 `default` 補「目前是哪個模型」，
但**目錄是點開選單才讀的**——所以一進房 chip 還是「模型」，要點一次才會變。
現在換房間時就跟訊息、用量一起讀（`loadModels()` 有快取，只讀一次）。

DSH 的 chip 一進畫面就有名字，靠的就是同一份目錄——差別只在它一開始就讀。
## 2.6.39 — 兩件「餘下的」收尾

### ① 靠右對齊為什麼沒生效（同權重靠順序贏）

`left:auto;right:8px` 寫在我的 `.dsh-tv-modelPanel`，而 `.dsh-tv-usagePanel`（`left:50%`）
在 CSS 陣列裡**排在後面**——同權重時後面的贏，所以我那兩行被蓋掉，面板因此偏掉
（量到 `rightEdgeNearChip: false`）。改成 `.dsh-tv-usagePanel.dsh-tv-modelPanel`（兩個 class，
權重比較高）**不靠順序**——順序是會隨檔案編輯改變的東西，靠它會再壞一次。

### ② 一進房就有模型名：用目錄自己的 default

使用者說「進入不會先顯示」。先前只有兩個來源（自己換過的、訊息裡的 `extra.route`），
兩個都要「有動作」才有值。DSH 的答案在目錄裡：**`ModelCatalog.default`**（未設定的 session
用它）。所以選單一讀到目錄、而手上還沒有任何選擇時，就用 `default` 填上——chip 立刻有模型名，
選單裡那一列也才會展開推理等級（`effortRows` 先前是 0 就是因為「目前是哪個」是空的）。

### 還沒做：共用 `Button`（第三次說明，這次講清楚為什麼不是「不想做」）

`Button` 有自己的高度／內距／`variant` 樣式。我這邊已經**逐項量過**並對齊好的位置是：
送出鍵 34×34 圓形、模型 chip 28px、上下文環 28×28、pill 兩顆 13px。
換成 `Button` 會在**同一次改動裡同時動到四組數字**，而驗證方式是「一眼看不出差別」的目視比對
——那正是這一輪已經出過三次錯的地方（改完沒當場量）。要做的話應該是**一次只換一顆、
換完就在頁面上量那一顆的尺寸**，而不是一次全換。這是我建議的下一輪第一步。
## 2.6.38 — 等級跟著路由一起存（重啟後生效）＋ 選單靠右對齊 chip

使用者：「請繼續」。

### ① 等級（effort）也存進訊息裡

2.6.20 只存了 `extra.route = { provider, model }`，所以**一進房看得到模型名、看不到等級**
（等級只有「自己剛換過」那一次才有）。現在 `extra.route` 多一個 `effort`：
`appendRoomMessages` 寫、`readRoomMessages` 讀，進房時一起還原到 chip 上
（DSH 的 `_7KE1Ra_triggerEffort`，例如 `Max`）。

⚠️ **這一項動到宿主半 → 要重啟 `dsh web`**（跟 2.6.19 的 `extra.usage`／`extra.ms` 同一批）。
重啟之後**新的回合**才會把 effort 寫進檔案；在那之前的訊息沒有那格。

### ② 選單改成靠右對齊（不再 portal）

chip 就在卡片的右緣，所以面板**靠右對齊**就會視覺上貼著它——不必 portal、不必算座標，
也就不會再出現「座標算錯 → 看不見」（那是我前兩輪讓使用者看不到的原因）。
`left:auto;right:8px;transform:none` 蓋掉 `.dsh-tv-usagePanel` 的置中那兩行。

**看得見優先**這條規矩現在寫進 CSS 的註解裡：任何「錨定」的巧思，只要可能讓東西消失，
就不採用——除非有餘裕當場在頁面上驗過。

### 還沒做：`Button`

`@deepseek-ai/dsh-client-ui-primitives` 的 `Button` **有它自己的高度與內距**，換上去會讓我
已經實測對齊的位置（送出鍵 34×34 圓形、chip 28px、環 28×28）全部位移——那需要一次完整的
目視比對。這一輪仍然**刻意不動**：與其把已經對齊好的東西弄歪，不如等有餘裕時一次換完再驗。
## 2.6.37 — 一進房就顯示目前用哪個模型（DSH 的做法）

使用者：「現在進入不會先顯示，而是我選擇了後才顯示」——這是對的，因為 chip 的標籤只有兩個來源：
我自己換過的（記憶體，重新整理就沒了）、或用量列讀到的 `request/context`（要等下一次請求）。
所以剛進房時它顯示「模型」。

DSH 不是這樣：它的 `ModelDirectory` **一進 session 就從 `modelSelection` 投影**讀目前選什麼
（`binding.session.projections.faceOf('modelSelection')` → `{lastUsed, next}`）。

這裡用**不需要新 API** 的方式做到同一件事：酒館自己把每一輪的路由記在訊息的
`extra.route` 裡（2.6.20 就做了），所以**往前掃最後一則有記錄的訊息**就是「目前用什麼」。
已經自己換過（`chat.modelCurrent` 有值）就不覆蓋。

（等級那一格還是只有「自己換過」之後才有——`extra.route` 目前只存 provider／model，
要一起存 effort 得動宿主半，留給下一輪。）
## 2.6.36 — 選單改回「看得見優先」（portal 先關掉）

使用者：「更新進去好像沒有分別完全看不見」「選單也看不見模型的 id」。

我在自己的瀏覽器上量到**確切的數字**：選單內容完全正確——每一列兩行，
`DeepSeek-V41-Flash` ／ `deepseek-official/deepseek-flash`（**id 出來了**，使用者要的）；
portal 也成功（`parentIsBody: true`、`zIndex: 1100`、四個模型）——
**但座標是 `top: -248, left: 8`**：面板被丟到畫面外，所以「完全看不見」。

portal 之後座標要自己算，而它需要的是一次有餘裕的定位實作（量測 ＋ 邊界碰撞 ＋ 捲動時重算）。
這一輪的 context 已經見底，所以**先把 portal 關掉**，回到跟其他面板同一套的絕對定位
——那一版我在頁面上實測看得見。**看得見優先**：位置差一點可以忍，看不見不能。

### 順便（給使用者的檢查法）

客戶端 bundle 是宿主半從磁碟送的，**改了原始碼瀏覽器仍可能拿快取**。滑到側邊欄「酒館街」
上面，提示會寫 `dsh-tavern tavern-client-2.6.36`；看到舊號碼就是快取，請 **Ctrl+Shift+R**。
## 2.6.35 — 選單顯示路由 id（兩行），以及「請確認你跑的是新版本」

使用者：「你是不是沒有幫我安裝，更新進去好像沒有分別」「選單也看不見模型的 id」
「我預期我是能夠看見 `_7KE1Ra_triggerLabel`（模型名）與 `_7KE1Ra_triggerEffort`（Max）」。

### ① 先確認在跑哪一版（這一條比什麼都重要）

客戶端 bundle 是宿主半從磁碟送的——**改了原始碼，瀏覽器還可能拿快取**。滑到側邊欄
「酒館街」上面，提示會寫 `dsh-tavern tavern-client-2.6.35`；看到舊號碼就 **Ctrl+Shift+R**。
（我這邊量的 build 是新版，所以檔案有送出去；看不到差別通常是快取。）

### ② 選單每一列改成兩行：模型名 ＋ 路由 id

DSH 的選項是兩行（`._7KE1Ra_optionCopy` 是 `flex-direction:column`），第一行
`_7KE1Ra_modelName`（14px／500），第二行是路由本身。照它做：第一行模型名、第二行
`provider/model-id`——使用者要看得見 id。

### ③ chip 的模型名與等級

換過模型之後 chip 會顯示**模型名 ＋ 等級**（`_7KE1Ra_triggerLabel`／`_7KE1Ra_triggerEffort`）。
沒換過之前顯示用量列讀到的路由；兩者都沒有才顯示「模型」——那是因為**還沒問到**
這一間房目前用什麼（要靠下一次請求的 `request/context`）。
## 2.6.34 — 座標不合法就不要 portal（退回看得見的那一版）

使用者：「首先現在選擇方法已經消失了」。

我在自己的瀏覽器上量到的是：`menuOpen: true`、`parentIsBody: true`（portal 成功）、
`zIndex: 1100`、四個模型都在——**但 `visible: false`**，也就是面板被丟到畫面外。

原因：座標只要有任何一個不是有限數（量到 `NaN`），`bottom` 就會寫成 `NaNpx`，
那個 CSS 無效 → 面板回到「自動」位置 → 跑到畫面外。這種「壞資料換來一個看不見的面板」
比原本的畫法更糟。

所以現在**先驗四個數字**（`left`／`top`／`viewport` 是有限數、`viewport > 0`），
全部合法才 portal；否則 `panelStyle` 保持 `undefined`，**退回原本那一版**（絕對定位，
看得見優先——那一版是我在頁面上實測過的）。
## 2.6.33 — portal 之後 z-index 要跟上（不然選單被蓋住）

使用者：「首先現在選擇方法已經消失了」。

我在自己的瀏覽器上量過：chip／環／送出／pill **全部都在**（build 2.6.32、`errors: []`），
所以不見的不是 chip，是**點開之後的選單**。

原因：面板 portal 到 `document.body` 之後，它要跟**整個 app 的圖層**競爭，而 `z-index` 只有
100（那是它還待在卡片裡時夠用的值）——DSH 自己的選單用 **1100**。太低就被別的層蓋住，
看起來就是「選單不見了」。現在 portal 出去的面板帶 `zIndex: 1100`。

教訓（跟這幾輪同一條）：**改動畫面的「所在位置」時，所有跟著位置而來的屬性都要一起想**
——containing block、z-index、座標系，一個沒跟上就是「不見了」。
## 2.6.32 — 選單 portal 到 document.body（這才是錨在 chip 上的正確做法）

使用者：「一次過做曬先讓我驗證」。

`position:fixed` 的 containing block 不是視窗——只要**任何祖先**有 `transform`／`filter`／
`contain` 就會變成那個祖先。這個面板住在對話卡片裡，所以上次整個跑到畫面外。

現在照**這個 repo 已經有先例**的做法（側邊欄 ⋯ 的入口選單 `paintChatMenu`）：用
`ReactDOM.createPortal` 把面板掛到 `document.body`，在那裡 fixed 的基準才是視窗，座標
（量 chip 的 `getBoundingClientRect()`）才算得對——貼在 chip 上方 8px、靠右緣會推回畫面內。

**兩層保險**（因為已經讓使用者看過三次空白／看不見）：
1. 拿不到 `react-dom`／`createPortal` → `CREATE_PORTAL` 是 `null`，選單照原本的畫法畫（看得見）。
2. 量不到 chip（離線測試沒有真的 DOM）→ `panelStyle` 是 `undefined`，同樣退回原本的畫法。

### 沒有做的一件：`Button` 換成共用元件

`@deepseek-ai/dsh-client-ui-primitives` 裡確實有 `Button`（用 `variant`／`disabled`／`onClick`），
但**它有自己的高度與內距**——換上去我驗過的那些位置（送出鍵 34×34 圓形、模型 chip 28px、
環 28×28）都會跟著位移，而那需要一次完整的目視比對。這一輪的 context 已經見底，
所以**刻意不動**：與其換一半、把已經對齊好的東西弄歪，不如留給下一輪有餘裕時做。
## 2.6.31 — 換完要記得「現在用什麼」＋ 推理等級那層做出來了

使用者：「已把這一間房的模型換成 deepseek-official/deepseek-flash」（換成功了 ✓）
＋「現在用什麼他已經沒有顯示了」「思考深度也未能設定」。

### ① 換完沒記下來，所以 chip 還在顯示預設字

`pickModel` 成功只寫了通知，**沒有把選到的東西記下來**——chip 的標籤還是靠用量列讀到的
`request/context`，而那個要等下一次請求才更新，所以換完當下（以及重啟後）它一直顯示「模型」。

現在優先序是：**我自己換過的**（最準，含等級）→ 用量列讀到的路由 → 預設字。

### ② 推理等級（使用者說的「深度選擇」）

選單裡**選中的那個模型底下**會展開它的等級（`ModelCatalogModel.reasoning.efforts`），
最後一列是「提供方預設」；挑了就連 `reasoningEffort` 一起送給 `selectModel`
（那條路本來就吃這個欄位）。chip 上也會跟著顯示等級（DSH 的 `_7KE1Ra_triggerEffort`，例如 `Max`）。

CSS 照 DSH 的層級：等級比模型小一級、縮排（左邊留出圖示寬度）、`min-height:30px`。
## 2.6.30 — 讓錯誤自己說出「它到底有什麼」

使用者：「好像仍然設定不了…仍然是哪一句，麻煩看一看你自己的代碼」。

我自己看了：`selectModel` 在型別裡跟**能用的** `modelCatalog` 相鄰（同一份
`typert.remote-client.d.ts`，第 23 行與第 29 行），所以命名空間的判斷沒錯——問題是
**執行時那個物件上實際有什麼**。這種事猜不出來，只能列出來（跟查 primitives 同一招）。

所以那一句錯誤訊息現在會把 `Object.keys(remote.session)` **整串印出來**：

```
這台 DSH 的 remote.session 沒有 selectModel；它有的是：…（一串方法名）
```

下次貼那一行，就能直接看出正確的方法名（或看出它是 Proxy、要用別的方式取）。
## 2.6.29 — 先把「看不見」修回來（fixed 定位的陷阱）

使用者：「完全看不見」。

我把模型選單改成 `position:fixed` 並用 chip 的 rect 算座標——**它在我的瀏覽器上驗過是好的**
（`panelAboveChip: true`），但在使用者的畫面上整個不見。原因是我漏掉的 CSS 事實：
**`position:fixed` 的基準不是視窗，只要任何祖先有 `transform`／`filter`／`contain`，
基準就變成那個祖先**——面板於是算到畫面外。

現在回到原本的絕對定位（跟其他面板同一套，**看得見優先**）。要真的錨在 chip 上的正確做法是
**portal 到 `document.body`**——這個 repo 已經有先例：側邊欄那顆 ⋯ 的選單就是 portal
（`paintChatMenu`），照它做就不會踩到 containing block 的陷阱。下一輪照這個做。
## 2.6.28 — 選單錨在 chip 上（真的通了）

使用者：「浮動的方格也不是在選單上面…請你認真查看這部分的代碼」。

DSH 的 `._7KE1Ra_menu` 是 **`position:fixed` ＋ 用觸發鈕的 `getBoundingClientRect()` 算座標**，
我卻把面板 `position:absolute` 掛在 pill 那一排的容器上——所以位置一定偏。現在：

- 點 chip 時量它的 rect（`measureChip`，量不到就回 `null`，那時退回原本的絕對定位，**不會消失**）；
- 面板 `position:fixed`：`left` 對齊 chip 的左緣、`bottom` 讓它貼在 chip **上方**，並在靠右緣時推回畫面內。

**真的頁面上驗過**：`menuOpen: true`、`panelAboveChip: true`、分組標題「DeepSeek」、
四個真實模型名（`DeepSeek-V41-Flash`／`DeepSeek-V4-Flash`／`DeepSeek-V4-Pro`／`DeepSeek-V4-Flash-Vision-Exp`）。
（先前那個 undefined 的 bug 修掉之後就沒有再空白了。）

### 還沒做的：推理等級（「沒有深度選擇」）

`ModelCatalogModel.reasoning = { efforts: [{id, name, description?}], defaultEffort? }` 已經查到，
`pickModel` 也早就吃 `reasoningEffort`；還差的是把那一層畫出來（選中的模型底下展開等級，
外加「提供方預設」），以及 chip 上的 `_7KE1Ra_triggerEffort`（例如 `Max`）——
chip 那邊我已經留好 `chat.modelEffort` 的顯示位置，接上去就有。
## 2.6.27 — selectModel 掛錯命名空間＋選單照 DSH 的真實度量重做

使用者回報兩件：「這台 DSH 沒有提供模型切換（sessions.selectModel）」＋「你的方格設計得不夠 dsh」。

### ① 命名空間掛錯了

`selectModel` 跟**能用的** `modelCatalog` 是**同一個命名空間**（`remote.session`），我卻把它掛在
`ctx.get('sessions')` 上——所以永遠是 `undefined`，訊息就是使用者看到的那一句。修成同一個服務。

（證據不是我猜的：能跑的那個呼叫就是 `remote.session.modelCatalog()`，兩個方法在同一層。）

### ② 選單重做（讀 `._7KE1Ra_*` 的真實 CSS，不是憑感覺）

| | 我先前 | DSH 真實的 | 現在 |
|---|---|---|---|
| 選單本體 | `padding:10px 12px`、圓角 10 | `padding:4px`、圓角 20px、`max-height:min(360px,100vh-96px)` | 照它 |
| 分組標題 | 11px、靜態 | **`position:sticky;top:0`**、`padding:5px 8px 3px`、12px／500 | 照它 |
| 選項 | 12px、`padding:6px 8px` | **`min-height:38px`**、圓角 10px、gap 8 | 照它 |
| 模型名 | 12px | **14px／500／行高 20** | 照它 |
| 「目前」 | 文字「目前」 | **打勾圖示**（`_7KE1Ra_check`：18px、`flex:0 0 18px`） | 共用圖示 `IconCheckOutline16`，拿不到才退回 ✓ |
| 空狀態 | `.dsh-tv-note` | `padding:10px`、13px／20 | 照它 |

教訓：**「照 DSH」要照到度量**。我先前只抄了「小字、灰階」這種形容詞，實際數字（38px 高、
14px 名、sticky 標題、4px 內距、打勾而不是文字）一個都沒對——那不叫模仿，只是看起來像。
## 2.6.26 — 選單那個錯誤的真正原因：undefined 穿過了 !== null 的守衛

使用者貼回我加的診斷（「模型目錄的形狀看不懂：Cannot read properties of undefined (reading 'model')」）
——那一行就是我需要的答案。

`modelMenu()` 讀目前選的是哪個模型時寫的是：

```js
chat.usage.route !== null ? String(chat.usage.route.model) : ''
```

**`undefined !== null` 是 true**，所以當 `route` 是 `undefined`（不是 `null`）時它會過關，
接著在 `undefined` 上讀 `.model` → 整個選單的 render 丟錯 → 被我的 try/catch 接住、顯示那一行。
（上一次「整頁空白」是同一個錯在沒有 try/catch 時的長相。）

修法：**兩個都要擋**（`!== null && !== undefined`），而且**在源頭就不要指派 `undefined`**
（`routeOfRecords` 的結果寫進 `value.route` 時也一起擋）。所有讀 `.route` 的地方都掃過一遍。

教訓（跟這幾輪同一條，但這次更細）：**「有守衛」不等於「守衛對」**——`!== null` 擋不住
`undefined`，而 JS 裡最容易漏的就是這個。
## 2.6.25 — 模型選單修好並重新打開（這次是讀原始碼，不是猜）

使用者：「直接一部收好順便連 css 風格這些都收好」。

### 上次為什麼會整頁空白

`modelMenu()` 讀目錄的形狀是**我照型別推的**，而推錯了：我寫 `group.provider`，
真實的 `ModelProviderGroup` 是 **`{ id, name, models }`**（模型則是 `{ id, name, description?, reasoning? }`）。
形狀一錯就在 render 裡丟錯，整棵樹跟著不見——就是「空白的一整頁」。

這次是**把型別宣告讀出來**才動手（`dsh-api-session-controller` 的 `ModelCatalog`／
`ModelProviderGroup`／`ModelCatalogModel`）：目錄是
`{ default, routableProviders, groups, failures }`。

### 除了修，還加了兩層

1. **整段選單內容包 `try/catch`**：以後形狀再怎麼意外，最壞是顯示一行錯誤，**不會整頁空白**。
2. **錯誤照實顯示**：目錄讀不到、切換失敗、形狀看不懂——都印出來，不靜默。

### CSS 一起收

選單的度量對齊 DSH 自己的 `._7KE1Ra_menu` 與 `.JObwrW_panel`：`max-height:min(360px,calc(100vh - 96px))`、
`padding:10px 12px`、字級 12／行高 20、項目 `padding:6px 8px`；讀取中／錯誤那兩行不再被撐開。
## 2.6.24 — 先把模型選單關掉（點開會整頁空白）

使用者：「選單點開是空白的一整頁」。

那是我寫的選單炸掉（整棵樹跟著不見），不是樣式問題。**修好之前先關掉**：那一顆 chip 現在只負責
**顯示**（這一間房目前用哪個模型），點它會出一行說明而不是開選單——不留一個按鈕在畫面上讓它炸。

下一輪要查的（照這幾輪的規矩：先讀、再在真頁面上量）：

1. `modelChip` 的 `onClick` → `loadModels()` → `chat.models` 這條路上的**形狀**：
   目錄回來的 `value.groups[].models[]` 我沒有看過真實回應（只從型別推），
   而 `modelMenu()` 直接讀它——**推的形狀錯了就會在 render 裡丟錯**。
2. `ModelChevron` 剛加、還沒接；`IconAlarmClockOutline16` 那三個共用圖示是驗過的。
3. 修好之後要當場驗「點開→看到清單→選一個→切換成功」四步，再打開它。
## 2.6.23 — 開始共用 DSH 自己的 UI 元件（第一步：圖示）

使用者：「麻煩依然根據 dsh 風格模仿，應該有很多共用資源的」＋「假裝是自用就可以了…做了一步先」。

### 查證（這一步就是為了確認它行不行）

- 酒館的 bundle 本來就拿得到 `require`（檔頭 `factory: (require) => { … require('react') }`），
  所以 `require('@deepseek-ai/dsh-client-ui-primitives')` 這條路一開始就是通的。
- 那個套件在磁碟上**沒有獨立目錄**（包在預建的 app bundle 裡、由 `__ModuleLoader__` 註冊），
  所以我沒有用猜的——**在真瀏覽器裡把它列出來**：**123 個匯出**，包含
  `Button`／`Modal`／`IconChevronDownOutline14`／`IconClockOutline16`／
  `IconDatabaseOutline16`／`IconAlarmClockOutline16`／`HoverCard`… 正好都是我手刻過的東西。
- `verify.mjs` 對 client 半只檢查檔案存在／語法／loader id 一致，**沒有 import 白名單**——
  所以在 client bundle 裡 require DSH 的 id 不會讓 repo 變紅。

### 這一步換了什麼

檔頭加一個**有守衛**的 require（拿不到就 `null`，全部回退到酒館自己那一份，不會壞），
然後把三個手刻圖示改成優先使用共用元件：碼錶 → `IconAlarmClockOutline16`、
資料庫 → `IconDatabaseOutline16`、時鐘 → `IconClockOutline16`。

真的頁面上驗過：那一排 pill 的 svg 已經是共用元件（六個圖形路徑的那一顆＝它的鬧鐘，
不是我自己畫的三個），`errors: []`，`primitivesAvailable: true`。

### 還沒做的（下一步）

- `ModelChevron` 已經寫好（優先用 `IconChevronDownOutline14`）但**還沒接上**模型 chip——留著，
  下一輪接。
- 接著換 `Button`（送出鍵與各顆按鈕）、`Modal`（面板／選單，連定位與關閉行為一起）。
## 2.6.22 — 模型 chip（DSH 那顆的位置與做法）

使用者：「一樣要盡量複製 dsh 的操作」＋「首先從選擇模型開始」。

### 位置與外觀

DSH 的 composer 那一列（`uV2eYG_trailing`）順序是 **model → 上下文環 → 送出**，所以 chip 放在
環的左邊（真的頁面上驗過：`chipBeforeRing: true`、`chipBeforeSend: true`）。外觀照
`_7KE1Ra_trigger`：28px 高、膠囊圓角、`padding:0 4px 0 8px`、字級 13／500、`gap:4px`，
右邊一個開啟時轉 180 度的 chevron（路徑也是抄它的）。選單往上開（跟其他面板同一條理由）。

### 做法（全部走公開的客戶端服務）

| 要什麼 | 用什麼 |
|---|---|
| 模型目錄 | `remote.session.modelCatalog()`——DSH 的 `ModelCatalogDirectory.load()` 就是這一個呼叫 |
| 換模型 | `sessions.selectModel({sessionId, provider, model, reasoningEffort?})` → `{ok}`／`{ok:false,error}` |
| 目前是哪個 | 開場快照的 `request/context`（`chat.usage.route`），跟畫面上其他數字同一個來源 |
| sessionId | 酒館自己的綁定表（`session.list`） |

**只讀公開服務、沒有 import 任何 DSH 的類別**——所以酒館的手寫 bundle 也做得到。

### 誠實說明

chip 本身在真的頁面上驗過了（位置、標籤、順序都對）；但**我這邊那間房的 session 沒有歷史**，
所以「點開選單」我**沒能在瀏覽器上驗成功**（`menuOpen: false`）。請你點一下看看：
目錄讀不到時它會照實顯示錯誤（不會靜默無反應）。若有問題，下一輪我會從 console 追。
## 2.6.21 — 一次只開一個面板（DSH 的操作也是這樣）

使用者：「一樣要盡量複製 dsh 的操作，現在一次我解開兩個摺疊就有點不像」。

輸入框那排（環／碼錶／資料庫）與訊息上的「用量」各自開了面板之後**可以同時開著** ✗。
DSH 不是這樣：它的 popupSelect／面板一次只會有一個。現在任一個打開時會把另一個收掉
（環／pill → 收訊息面板；訊息用量 → 收輸入框那排）。

（這一版是純客戶端，重新整理就生效。）
## 2.6.20 — 「本輪用量」搬到訊息上（真的位置），並記下提供方／模型

使用者貼了完整的「本輪用量」區塊，並說「還有這些資訊你剛才放錯位置了」。

上一版我把**用量／用时**放上訊息了，但**細節**（合計／提供方 · 模型／快取命中／未快取輸入／
快取讀取／輸出（其中推理）／本輪用時和速度）還留在輸入框那個面板裡 ✗。DSH 這一整組 locale
key 都是 `message.` 開頭（`message.turnUsage.*`、`message.ranFor`），所以**它們全屬於訊息**。

現在：點訊息上那一顆「**用量 … tok**」就展開那一輪的細節（再點一次收起，點畫面其他地方也收）。
輸入框那一排的面板只剩它的三份（上下文／會話統計／Token 用量累計）——不再混進「本輪」。

### 提供方 / 模型 也跟著訊息存

那一列的值是 `{provider, model}`：顯示時取自用量列的開場快照（`request/context` 事件），
發送時**一起記在訊息裡**（`chat.jsonl` 的 `extra.route`）——不然重新整理之後那一列就沒了。
宿主半的 `appendRoomMessages`／`readRoomMessages` 同步支援（跟 `extra.usage`／`extra.ms` 同一組）。

⚠️ 這一版動到**宿主半**（`extra.route`），所以要重啟 `dsh web`；重啟之後**新收到**的回覆才會
有「提供方 / 模型」。客戶端那半重新整理就生效。

### 另外回報的「沒法選擇模型和上傳檔案」

查過了：**酒館這一頁本來就沒有**那兩個東西（整份客戶端只有插圖／卡司那幾個 `type="file"`，
沒有附件鈕、也沒有模型鈕）——不是我改壞的，是還沒做。要做等於兩件新功能（見 `docs/plan.md`）。
## 2.6.19 — 訊息上那兩個標籤（用量／用时）＋ 跟著訊息存

使用者貼了 DSH 訊息上那兩個元素（`用量 22.6M tok`、`用时 3分28秒`）說「我是指這兩個位置」。

我先前把那兩件事放進**用量面板**（環／pill 點開的那個）✗——DSH 是把它們掛在**訊息上**
（locale key 是 `message.turnUsage.consumed` 與 `message.ranFor`，就在複製／讚／分支那一排
按鈕旁邊）。所以改成助理訊息氣泡**下面**那一行：`[資料庫] 用量 14.4K tok`、`[時鐘] 用时 3分18秒`
（兩個圖示也是照抄它的 path）。

### 要活得過重新整理，就得存進訊息裡

用量／用時是**那一輪**的事，所以跟著那一則訊息走：`chat.jsonl` 的 `extra.usage`／`extra.ms`
（SillyTavern 的 `extra` 本來就是自由欄位，酒館的 `reasoning` 已經住在那裡）。所以：

- **宿主半**（`workspace.js`）：`appendRoomMessages` 把 `usage`／`ms` 寫進 `extra`；
  `readRoomMessages` 讀回來。沒有東西時**不寫** `extra`（既有檔案的最小形狀不變）。
- **客戶端**：那一輪結束時把供應方回報的用量與實測用時一起附在訊息上（記憶體那份現在畫、
  檔案那份活下去）。
- ⚠️ 舊訊息沒有那兩個欄位——**不畫**，不是畫一個 0。

⚠️ 這一版動到**宿主半**，所以要重啟 `dsh web`：重啟之後**新收到**的回覆才會帶那兩個標籤
（在那之前的訊息沒有資料可畫）。客戶端那一半重新整理就生效。
## 2.6.18 — 點外面就收起、本輪的「提供方 / 模型」與速度

使用者：「現在要重複點擊才會縮回去，我應該點擊外面就會縮回去」，並把「本輪用量／本輪用時和速度」
那兩段貼過來說「這兩個參數順便」。

### 點面板外面就收起

那三顆按鈕自己的 `onClick` 只管切換；關閉改由一個 `mousedown` listener 負責（只在有面板開著時
掛、收起或卸載一定拆掉）。點在**面板／pill／環**上面不算外面——它們自己有 onClick，這裡再關
一次會變成「點一下開了又立刻關」。實際在頁面上驗過：點訊息區→收起 ✓、點面板裡面→不關 ✓。

### 本輪用量多一列「提供方 / 模型」

DSH 的 locale 寫著 `message.turnUsage.model`＝「提供方 / 模型」，值來自助理訊息的 `source`。
酒館的 `.jsonl` 沒那個欄位，但**開場快照的 `records` 是完整事件**——最後一則 `request/context`
就帶著 `provider` 與 `model`，順手撈下來（`routeOfRecords`，純函式、有測試）。沒有就不列。

### 「本輪用時」改名「本輪用時和速度」，並加上本輪輸出速度

DSH 那一節叫「本轮用时和速度」（`message.ranFor` ＋ `message.tokensPerSecond`），所以速度也
放進來：**本輪輸出 token ÷ 本輪秒數**。跟 DSH 同一條公式，差別只在分母——它用解碼時間，
酒館用整輪的牆上時間（串流沒有把解碼時間單獨報給客戶端），所以數字比 DSH 略低。
**寧可低估也不要假裝精確**，這件事寫在函式的註解裡。
## 2.6.17 — 每一顆按鈕開自己那一份（不是全部塞進同一個面板）

使用者：「我剛才是說顯示資料他會分多個按鈕分開顯示」。

我把四段（上下文／會話統計／Token 用量／本輪）全部畫進**同一個**面板 ✗——不管點哪一顆，
打開的都是那一份大雜燴。DSH 是**每顆按鈕一份**：點哪一顆就只看到那一顆的資料。

現在（真的頁面上點過、抄下來的）：

| 點什麼 | 打開什麼 |
|---|---|
| **環**（輸入框那一列，送出鍵左邊） | `上下文`：提示詞 1,065 tok／模型上限 1,000,000 tok／緩衝 998,935 tok／系統 141／工具 0／訊息 546 |
| **碼錶**（卡片外第一顆） | `會話統計`：輪 · 步 1 · 1／模型用時 3.1秒／首 token 平均（TTFT）0.5秒／輸出速度（TPS）200 tok/s（＋跑過一輪後的「本輪用時」） |
| **資料庫**（卡片外第二顆） | `Token 用量（累計）`：合計 1,180 tok／快取命中 78%／未快取輸入 143 tok／快取讀取 512 tok／輸出 525 tok（＋跑過一輪後的「本輪用量」） |

狀態從 `usageOpen`（布林）改成 `usagePanel`（`''`／`'ctx'`／`'stats'`／`'tokens'`）：點同一顆＝
收起來、點別顆＝換過去。**測試也跟著改**：三段各自驗「有自己那一份、而且沒有別人那一份」，
所以「不小心又全部混在一起」會紅。

⚠️ 順手記一個踩到的坑：pill 的 key 必須跟判斷式**一字不差**（我一度寫成 `'tok'` 對
`'tokens'`），症狀是「那顆按鈕點開只有一顆『重新讀取』」——空的。
## 2.6.16 — 環與統計分開（DSH 是兩件事，我擠成一排）

使用者：「你自己是分開顯示的」。

我把上下文、統計、token 擠成**三顆 pill 一排**、還整排塞進卡片裡 ✗。DSH 不是這樣分的，
它的前端就在磁碟上，這次直接讀它的 locale 與 CSS 對照：

| | DSH 自己的 | 這一版 |
|---|---|---|
| 上下文 | **`JObwrW_trigger` 圓環**：28×28、`border-radius:999px`、`display:grid`，在 composer 那一列的 `trailing` 裡、**緊貼送出鍵前面**（`aria-label="上下文已用 43%"`） | 一樣（環在卡片那一列，送出鍵左邊） |
| 統計 | **`.bOPqQW_root` 兩顆 pill**，在**卡片外面**、整排置中（`gap:12px`、`justify-content:center`） | 一樣（兩顆：碼錶／資料庫） |
| 面板 | 一個對話框（locale：`stats.dialog.title`＝会话统计、`stats.dialog.usageTitle`＝Token 用量、`stats.dialog.llmTime`＝模型用时、`stats.dialog.ttft`＝首 token 平均（TTFT）、`stats.dialog.speed`＝输出速度（TPS）） | 一樣（四段，點環或點 pill 都開同一份） |

所以那一排現在是：卡片裡 **`◯` ＋ 送出鍵**；卡片外面 **`⏱ 1 輪 1 步 · 200 tok/s`**、
**`🛢 1.2K tok · 快取命中 78%`**（真的頁面上量的）。

教訓跟上一輪同一條：**能讀原始碼就不要看畫面猜**——locale 檔直接把「哪一段叫什麼、
放在哪個對話框」寫清楚了。
## 2.6.15 — 連佈局也照 DSH：送出鍵挪到右下、面板四段（含「本輪用量」）

使用者：「盡量模仿甚至連同佈局也要，發送按鈕位置」，並把 DSH 那個統計對話框的內容整份貼過來。

### 送出鍵：右下角、34×34 圓形

DSH 的 `.uV2eYG_row` 是 `justify-content:space-between`：左邊一組工具鈕、右邊
（`.uV2eYG_trailing`）是模型鈕、計量環、然後**送出**——`border-radius:999px`、34×34、
往上箭頭、`transform:translateY(-2px)`，忙碌時同一顆變成停止。

酒館照做：檔案路徑移到**左邊**，右邊是圓形送出鍵（同一顆按鈕在忙碌時切換成「停下來」），
圖示就是 DSH 那一顆的 path。送出鍵的名字因此移到 `aria-label`（測試也改成找那個按鈕）。

### 面板：四段，照 DSH 那個對話框

| DSH 那段 | 酒館這版 | 來源 |
|---|---|---|
| 會話統計（模型用時／工具呼叫用時／首 token 平均 TTFT／輸出速度 TPS） | 一樣，再加「輪 · 步」 | `sessionStats` 投影 |
| Token 用量（合計／快取命中／未快取輸入／快取讀取／輸出） | 一樣（快取寫入不為零時才多一列） | `tokenUsage` 投影 |
| 本輪用量（合計／快取命中／未快取輸入／快取讀取／輸出（其中推理）） | 一樣 | **串流裡的 `{type:'usage'}` chunk** |
| 本輪用時和速度（本輪總用時） | 本輪總用時 | 按下送出→收到完整回覆 |

- 每一列都是「標籤靠左、數字靠右」（DSH 那顆環的面板用的也是 `margin-left:auto` 的數字）；
  面板裡的數字是**精確值加千分位**（它寫 `775,465 tok`），`12.3K` 那種精簡版只留在 pill 上。
- 時間格式照 DSH：不到一分鐘寫 `2.4秒`，超過寫 `152分41秒`／`2分01秒`。
- 「本輪」那兩段**只有跑過一輪之後才出現**——沒有的東西不編數字。

### 兩個在真頁面上才看到的問題（都已修）

1. **面板往下長會被切掉**：輸入框貼在對話頁底部，面板往下開一定被裁掉。DSH 的面板是
   `position:absolute;bottom:calc(100% + 8px)`——**往上開**。照做，並加上
   `max-height:52vh;overflow-y:auto`。
2. **「本輪用量」串流裡就有**：`StreamChunk` 的 `usage` 變體（`{type:'usage'}`）帶著供應方
   回報的這一輪用量；`tokenUsage` 投影是整份日誌的累計，回答不了這一輪。
## 2.6.14 — 輸入框變成一張卡（不再是四件分開的東西）

使用者：

> 當中有一些欺騙性的 UI，例如假裝是在同一個對話框，現在所有東西都是分開的。

問題不是哪一個元件不好看，而是**它們各自成一個單位**：textarea 自己一圈框、按鈕一列、
檔案路徑一行、用量 pill 又一列——四件東西疊在一起，看起來不像同一個輸入框。

DSH 的 composer 是**一張卡**（`.uV2eYG_card`，從磁碟上的前端讀出來的）：

- `border:0`——**沒有邊框**，靠 `background:var(--dsw-specific-input-major)` ＋ 柔和陰影
  ＋ `border-radius:22px` 圍出一張卡；
- 輸入區在卡片裡**沒有自己那一圈框**（`.uV2eYG_input`：`outline:none`、`min-height:52px`、
  `padding:4px 8px 0 14px`）；
- 按鈕列也在同一張卡裡（`.uV2eYG_row`：`padding:2px 8px 6px`、
  `justify-content:space-between`）；
- 送出是**圓形**主色按鈕（34×34、`border-radius:999px`）。

酒館照做（圓角走自己的 `--dsh-tv-radius-lg`；DSH 那邊是寫死的 22px）：`.dsh-tv-chatInput`
現在是一張沒有邊框、有底色、有圓角的卡；textarea 在裡面沒有框；按鈕列與檔案路徑在同一張
卡裡；**用量 pill 也放進同一張卡**——DSH 是把它放在卡片下方、靠寬度對齊「假裝」同一體，
這裡直接放進去，不必假裝。
## 2.6.13 — 那一列改成 DSH 真正的 pill（連度量一起抄）

使用者貼了 DSH 自己那排統計的**真實 DOM**，並說「還有很多微調工作要做」。

上一版只抄到「小字、灰階、不要框」，這一版把**度量**也抄了——`dsh-client-ui-chat` 的
`.bOPqQW_*` 與 `dsh-client-ui-conversation` 的 `.JObwrW_*` 就在磁碟上，直接讀出來：

| | DSH 自己的 | 這一版 |
|---|---|---|
| pill | `button`：`background:0 0`、`border:none`、`padding:1px 8px`、圖示與文字 `gap:6px` | 一樣（圓角走酒館的 `--dsh-tv-radius-pill`） |
| 一列 | `gap:12px`、**`justify-content:center`（置中）**、字級 13px／行高 20px | 一樣 |
| `·` | 自己的 span，左右各 6px | 一樣 |
| 圖示 | 16×16、`stroke:currentColor`、`stroke-width:1.25`（碼錶／資料庫） | **同一組 path**，直接抄 |
| 上下文環 | 14×14、半徑 5.5、`stroke-dasharray = 佔用 × 2πr`、`rotate(-90 7 7)` | 一樣（80%／95% 換黃紅是酒館加的） |

所以現在是三顆 pill：

```
[環]     上下文 1.1K / 1.00M（0%） · 緩衝 998.9K
[碼錶]   1 輪 1 步 · 200 tok/s
[資料庫] 1.2K tok · 快取命中 78%
```

點任何一顆展開面板：分段條（系統／工具／訊息）＋ 快取讀寫 ＋ 精確值 ＋「重新讀取」。

⚠️ **這一版的教訓**：能讀原始碼就不要看 DOM 猜度量。第一版是猜的（小字＋灰階），
第二版才是抄的——而且抄到才發現它**整排是置中的**、字級是 13px（不是 11.5）、
`·` 自己帶 6px 邊距、pill 其實是**按鈕**（`aria-haspopup="dialog"`）。
## 2.6.12 — 那一列照 DSH 自己的設計重做

使用者：

> 有顯示訊息但不夠好看，你可以參考一下 dsh 自己的 ui 是怎樣設計的。

第一版是**一排框起來的膠囊**（標籤一格、數字一格）——資訊量對，長相不對。DSH 自己那排
統計的規矩是：**小字、灰階、沒有框也沒有底色**；同一組的數字用 `·` 連起來
（`125 輪 1396 步 · 253 tok/s`），**組與組之間只留空白**；一眼看不完的細節收進**點開的
面板**（它那顆計量環就是這樣）。

所以現在是：

- 一行小字、四個「組」：`[條] 上下文 1.1K / 1.00M（0%）` ／ `緩衝 998.9K` ／
  `1 輪 1 步 · 200 tok/s` ／ `輸入 655 · 快取命中 78% · 輸出 525`
- 位置改到**輸入框下面**——DSH 那排也是掛在輸入框底下當註腳（輸入框是主角），
  而且要在 `.dsh-tv-chatInput` **外面**（那一塊有自己的上框線）
- 點一下展開細節：構成（系統／工具／訊息）、快取讀／寫各多少、精確 token 數，
  外加一顆「重新讀取」
- **「幾輪幾步、多快」是這一版新加的**，來源跟 DSH 自己那排一模一樣（`sessionStats`
  投影；速度＝解碼 token ÷ 解碼秒數）

測試也跟著改（`test-client.mjs` 14h）：現在釘「**不要膠囊／框**」、「摘要那一行不塞
細節」、「點開才看得到構成」，以及三個新數字。順手修掉一個測試自身的盲點：
`flatten()` 會用空白接起子節點，所以「`253 tok/s`」這種多節點拼出來的句子要先把連續
空白收成一個再比對。

## 2.6.11 — 對話頁的用量列，權限說明改成人話

使用者：

> 現在的對話框太簡陋了，並且權限描述都非常差。
> （要）上下文大小、使用、token、緩衝、命中這些，你照自己這個 webui 抄就好了。

兩件事都只動酒館自己的畫面，而且**純客戶端**（重新整理就有，不必重啟）。

### 輸入框上面多一列：這一間房到底用了多少

實際跑起來的樣子（真的房間、真的數字）：

```
上下文 1.1K / 1.00M（0%）  緩衝 998.9K  快取命中 78%
輸入 655（快取讀 512 · 寫 0）· 輸出 525  構成 系統 141 · 工具 0 · 訊息 546
```

| 那一格 | 意思 | 來源 |
|---|---|---|
| 上下文 | 下一個請求的提示詞規模／路由上限＋一條細進度條（80% 轉黃、95% 轉紅） | `contextPressure` |
| 緩衝 | 距離上限還剩多少 | 上限 − 用量 |
| 快取命中 | 提示詞有多少比例直接命中快取 | 快取讀 ÷ 輸入（**跟 DSH 自己那顆統計同一條公式**） |
| 輸入／輸出 | 整份對話的累計 token（含快取讀、寫） | `tokenUsage` 的三個互不重疊的桶 |
| 構成 | 系統／工具／訊息（啟發式，標「近似」） | `contextBreakdown` |

**三個鍵都是宿主算好、給瀏覽器讀的同一份投影**（DSH 自己那顆計量環讀它），酒館只是跟著
讀，所以不會出現「同一份日誌的第二個答案」。

### 中間走錯的一步（值得記下來）

第一版是**叫宿主半算**（`room.usage` op ＋ `ctx.tokenMeter` ＋ `ctx.sessions.get()`）。
它上線後那一列**一直是空的**——兩個原因都只在真實環境裡才看得到：

1. **`ctx.sessions.get()` 只看得到「現在活著的」session**。重啟之後那個對話不在記憶體裡，
   於是永遠量不到。→ 改成讀 session **串流的開場快照**（來自持久日誌，重啟照樣有）。
2. **舊綁定的 `chat` 欄位放的是顯示名稱**（新綁定才有 `room`）。用房間 id 比對永遠找不到
   → 現在兩種都比對。

順手把那一版的宿主半（`room.usage` ＋ `workspace.sessionIdOfRoom()`）**收回來了**：
純客戶端就做得到，不該讓它變成「要重啟才有」的功能。

### 兩個實測出來的 API 細節（照型別推會錯）

- `service.follow(...)` **不可以送 `assistantStream: false`**：宿主會用
  `session/follow rejected "request"` 把請求打回，而我們是靜靜吞掉的。
- 開場快照的 `projections` 在 **frame 自己身上**（`type: 'snapshot'`），**不是**包在
  `page` 底下。→ 測試原本照著錯的假設寫，所以**測試全綠、畫面全空**；現在測試釘的是
  真實形狀。

### 權限說明：寫「它拿到什麼」，不是工具名稱

以前是「只讀——read、glob、grep」——那是**實作**，不是使用者要決定的事。現在兩處
（⚙️ 設定 的酒館層、對話頁的「⚙️ 房間」分頁）都改成：

- 全關——它看不到你的檔案，也不能跑指令
- 只讀——它可以自己翻角色卡、世界書與對話紀錄，但不會改任何檔案
- 讀＋寫——加上可以新增或修改檔案（例如幫你寫世界書條目）
- 只讀＋上網——加上可以上網查資料
- 全部——跟一般 agent 一樣，能用的工具全開

## 2.6.9 — ＋ 變成來回鍵，房間裡就能改名

兩個都是**客戶端**的修正（重新整理頁面就生效，不必重啟 `dsh web`）。

### ＋ 原本是單程票

使用者：

> ＋ 這個按鈕會幫我跳轉到創建頁面，但有時我手多就係點想快速回去，重新點擊 ＋ 不會跳回去。

按下去會切到那間酒館的「💬 包廂」，但**人已經在包廂裡的時候再按一次什麼都不會發生**。

兩件事一起修：

1. **分區切換要通知主面板重畫。** 分區（`currentZone`）是模組層級的狀態，而重畫側邊欄
   **不會**重畫主面板——所以「已經停在這一頁」時按 ＋ 看起來像壞了。現在切分區之後
   借 `refreshChannel` 通知設定頁重畫（只重畫，不重讀：它的資料沒變），設定頁則用
   `useRefreshChannelRerender(renderPage)` 訂閱。這同時修好另一種情境：人停在
   「🎭 卡司」分區時按 ＋，以前畫面不一定會跟著切到包廂。
2. **再按一次＝沿原路回去。** 已經在包廂（同一個主面板、同一個分區、同一間酒館）而且
   有正在看的對話時，＋ 會把你送回那份對話。

判斷用「現在在哪裡」而不是「上次按了什麼」——後者要維護一堆清除點（換分區、點別的面板…），
漏一個就會把人送去奇怪的地方。為此多記一格 `shownPanel`：`layout.selectPanel()` 只有
setter，沒有 getter，側邊欄沒辦法問「現在主面板是哪一個」。

### 房間裡就能改名

使用者：「改名應該房間內都可以改，不一定要在出面」。以前只有側邊欄那一列的 ⋯ 選單能改，
人已經在房間裡卻要退出去才改得動名字。現在「⚙️ 房間」分頁第一格就是名字 ＋「儲存名字」
（Enter 也可以）。

順手修掉兩個同型的 bug：

- **`room.rename` 的回傳值是薄的**（`{character, room, name}`），而兩處都直接用它**取代**
  手上的座標——`roomPrompt`／`allowTools`／`file` 當場消失，那一頁的欄位就空了。
  改成合併（`Object.assign({}, 舊的, 回傳的)`）：改名不是重讀，其他欄位沒有理由被清掉。
- **對話頁的身分原本用「角色/名字」**，所以在房間裡改個名會把這一頁整個重置
  （訊息、草稿、通知全部清掉）。改成用**房間 id**——改名前後還是同一間房。

## 2.6.8 — 房間的圖真的住進房間，縫也封完了

### 房間的插圖搬進 `<room>/art/`

```
chats/<角色>/<roomId>/
├── room.json
├── chat.jsonl
└── art/          ← 圖現在真的落在這裡
```

**只改了一個地方**：`lib/assets.js` 的 `assetDir()`。因為讀圖路由（`resolveAssetPath`）、
列出（`listAssets`）、上傳（`writeAsset`）、刪除（`deleteAsset`）**最後都呼叫它**
——所以 URL 的形狀完全不變（`/api/dsh-tavern/assets/chats/<角色>/<房間id>/<檔名>`），
客戶端只有一個地方要改（對話頁的 `AssetManager` owner 從名字改成**房間 id**）。

特例只在 owner **有兩層**時生效（`角色/房間id`）；只有一層時走原本那條路，所以既有的
`art/chats/<角色>/…` 不會被指到不存在的地方。**舊圖不搬**（動使用者的圖檔風險比較大），
它們還在磁碟上，只是不會顯示。

### 直接後果：`counts.art` 曾經少算

房間的圖離開 `art/` 之後，只掃 `art/` 子樹的計數**數不到它們**——大廳那個「插圖」數字
從 4 掉到 3。測試先紅了才發現。現在**兩邊都數**（`countArt` ＋ 新的 `countRoomArt`）。

### 縫封完了：`resolveRoom` **只認 id**

2.6.6 的 `resolveRoom` 收「房間 id **或**顯示名稱」——那條 fallback 就是三個 bug 的源頭
（同名可以有兩間房，依名字解析會命中第一間）。現在**只認 id**：送名字會**明確報錯**，
不會默默寫進別的房間。

`room.list` 的角色參數也改成**可省略**（不帶＝列整間酒館的房間）——那正是客戶端要的形狀，
也是拿掉 `chat.*` 相容層的前提。

### 改名：`listChats` → `listAllRooms`

那個名字從 2.6.6 起就名不副實（它列的是**房間**）。10 處一次改完（定義 1、呼叫 5、
註解 2、文件 1）。純改名，行為不變。

### 已知、刻意留著的

`lib/index.js` 裡還有 6 個 `chat.*` 的別名（與 `room.*` 等價）。要收掉得改**約 70 處**
（`lib/client.js` 15 ＋ `test-client.mjs` 43 ＋ `smoke.mjs` 12），而它**已經不是正確性問題**
——危險的那一半就是上面那個 `resolveRoom`。所以這是**命名衛生**，留給一次專門的掃描。

## 2.6.7 — 封掉新舊形狀的縫，然後打掃

2.6.6 的房間佈局上線之後，使用者連續回了三個 bug，**三個都是同一個決定造成的**：
為了「客戶端一行都不用改」而做的 `chat.*` 相容層（收 id **或**顯示名稱）。
那個決定救了 19 個呼叫點的改動，代價就是新舊形狀交界處的縫。

### 修掉的三個

| 症狀 | 原因 |
|---|---|
| 進房就報「讀取對話失敗：**房間 不可為空**」 | 包廂建立後直接進去時，手工拼的物件**漏了 `room`** |
| **每間新房的訊息都跑進同一個對話框** | 客戶端送的是**顯示名稱**，而 `resolveRoom` 依名字會命中**第一間**同名房。預設名稱就是角色名，所以同名是常態 |
| 建完房要**重新整理**才看得到 | 側邊欄訂閱的是「只重畫、不重讀」那個版本——它的前提是「這個通道只承載狀態變了」，但同一個通道也承載「內容變了」 |

**修法**：客戶端所有訊息／刪除／改名／綁定**一律送房間 id**（七處 ＋ 分支那兩處）、
`openChat` 帶 `room`、側邊欄收到通知後**重讀展開中的酒館**。

### 新：📂 打開資料夾

📄 檔案 分頁的主鍵從「複製路徑」換成「**帶你去**」——走 DSH 原生的
`GET /open-in-app/apps` → `POST /open-in-app/open`（`{app, path}`），**純客戶端、不用重啟**。
優先挑檔案管理器（`explorer`／`finder`／…），認不得才退回清單第一筆——拿第一筆去開資料夾
可能開成編輯器。

### 預設名稱加上隨機尾巴

`createRoom` 沒給名字（或只給角色名）時，顯示名稱變成 **`老闆娘-a7f2`**（後綴就是 id 的
隨機碼）。以前每一間都叫「老闆娘」，清單上完全分不出誰是誰——使用者：「預設+隨機這些基本」。
自己取的名字原樣保留。

### 打掃：249 行死碼

- 五段測試（約 300 行）全部搬到房間 API。**斷言一條都沒少**，而且兩處**語意反轉**之後
  換成更強的斷言：改名從「四處都搬對了」變成「**四處都沒動**」（`room.json` 改了、
  資料夾／對話檔／插圖／綁定全部留在原地），撞名從「自動編號」變成「**同名不衝突**」。
- 舊的 `createChat`／`readChatMessages`／`appendChatMessages`／`renameChat`／`deleteChat`
  （**249 行**）刪除。刪法是先 grep 確認全 repo 零命中，再用一次性腳本按縮排慣例移除
  ——安全性由測試保證（跑前跑後都全綠）。
- ⚠️ 那支腳本第一次跑**失敗得很有教育意義**：它回報「找不到收尾、移除 0 個」，因為
  `lib/workspace.js` 是 **CRLF**，按 `\n` 切之後每行尾端還留著 `\r`，`'  }'` 永遠比不中。
  修好行尾比較才重跑。

### 順手抓到的一個真缺口

`renameRoom` 原本直接呼叫 `writeRoom`，而那一支會**順手 `mkdir`**（給 ⚙️ 房間 分頁的防禦）
——於是「對不存在的房間改名」會**默默把它建出來**。改名的前提是它存在：現在先 `resolveRoom`。

## 2.6.6 — 一間房＝一個資料夾

使用者：「房間自己也有資源所以不能用一個檔案放，應該用文件夾，所以建立的時候最好直接用 id，
這樣方便修改也要給我修改位置」「有些設定應該是在房間中設定而不是在酒館中設定」
「可以刪除重新來」。

### 佈局

```
chats/<角色>/<roomId>/
├── room.json      這一間房的設定（人看得懂、可以手改）
├── chat.jsonl     對話本身（SillyTavern 格式不變）
└── art/           這一間房的插圖，跟著房間走
```

**身分是 `roomId`（建立時固定，之後永不變），不是名字。** 這一條解掉的是舊佈局最痛的地方：
房間的資源散在 `chats/<角色>/<名>.jsonl` 與 `art/chats/<角色>/<名>/` 兩棵樹上，兩邊都用
**名字**當路徑——所以改個名字要同時搬四處（檔名、`.sessions` 對照表、插圖資料夾、
`tavern.json` 的主圖 key）。現在**改名只改 `room.json` 裡的一行，不動任何路徑**。

id 的形狀是 `時間 base36-隨機 4 碼`（例：`m1k3x9-a7f2`），用 `mkdir`（**不帶** `recursive`）
當獨佔鎖——目錄已存在會丟 `EEXIST`，撞到就換一個。可排序、刪掉不會有空號、不必查表。

### 每間房自己的設定

| 設定 | 放哪 | 為什麼 |
|---|---|---|
| `roomPrompt`（這一場的指示） | **房間** | 「這一場下著雨」不該是全域 |
| `allowTools`（工具權限） | **房間**，`inherit`＝聽酒館的 | `tools.restrict()` 本來就是 per-agent＝per-session |
| `userPersona` / `tavernPrompt` | 酒館 | 「你是誰」與「這間店」跨房間不該變 |

agent 面在每一輪讀 `room.json`（`roomField`）並**蓋過**酒館那一層。**全部留空時提示詞與
以前一字不差**——每一層都保留「沒設＝沿用」那條路。

### 為什麼有一個 `chat.*` 相容層

客戶端有 **19 個呼叫點**（包廂／卡司／側邊欄／對話頁）。把 op 直接換成 `room.*` 再改客戶端，
**改一半就是「新建的房間打不開」——那不是紅的測試，是壞掉的介面**。所以改成：

- `chat.list` 回傳**房間**（形狀與舊的對話一致，多一個 `room` 欄位）
- 其餘的 op 用 `resolveRoom` 收「房間 id **或** 顯示名稱」

客戶端一行都不用改，全程可用。這是暫時的：客戶端切完就只剩 id 那條路。

### 語意有兩處**刻意改變**

| | 舊 | 新 |
|---|---|---|
| 同名 | 自動編號 `初次見面-2` | **同名不衝突**（身分是 id，兩間房各自存在）|
| 刪除 | 只刪 `.jsonl`，插圖留在 `art/chats/` 變孤兒圖 | **整個資料夾刪掉**（房間的資源跟著房間走）|

兩條測試因此被改寫——而新的斷言**更強**（釘 id 唯一、資料夾佈局、fail-closed），
不是把斷言拿掉讓它變綠。

### 對話頁四個分頁

💬 對話 / 🖼️ 插圖 / **⚙️ 房間** / **📄 檔案**。

- **⚙️ 房間**：這一場的指示 ＋ 這一間房的工具權限（權限選了就寫檔，因為它是安全開關）
- **📄 檔案**：**房間資料夾的絕對路徑**＋「複製路徑」（使用者：「也要給我修改位置」）
  ——沒有剪貼簿就照實說，不假裝複製成功

### 踩到的坑

- **`deleteRoom` 先 `rm` 資料夾、才讀 `room.json` 拿顯示名稱** → 讀到預設值 → 名稱那條比對
  永遠不成立。症狀是「刪掉了，但說沒有解掉任何 session」，看起來像綁定比對寫錯。
  **先讀、再刪。**
- **`bindSession` 是明確列出欄位的**（不是白名單函式，但同一種後果）→ `room` 被丟掉 →
  連帶讓每房設定永遠讀不到。新增欄位一定要回來加。
- **`chat.list` 不帶角色**，一開始接到 `listRooms(character)` 就直接丟錯——它要的是
  「列出所有角色的房間」。

### 不做遷移

使用者同意「刪除重新來」，所以**不做遷移層**：新的程式只認房間資料夾這一種形狀，
舊的 `<名>.jsonl` 留在磁碟上不動（不刪、不搬、不讀）。這樣少了「兩種形狀並存」的分支
——那正是這類改動最容易長 bug 的地方。設計文件：`docs/room-layout.md`。

## 2.6.5 — 大廳變成大廳、設定自成一個分區、工具權限分級

使用者：「我實際上想模擬的視覺是一個真的酒館大廳，而不是一堆設定集」
「大廳要讓用戶看見有什麼房間和什麼角色」「其他東西應該進進階設定」
「還有他會不會有讀取文件的能力？我是不是能夠設定權限？」

### 分區：五個，設定自己一個

- **⚙️ 設定**是新的第五區：改名、圖示、你的名字、persona、這間店的規則、備註、
  店面圖、資料夾說明、（收合的）移除酒館。**大廳不再放任何設定。**
- **🏠 大廳**只剩「這間店有什麼」：四個數字 → 一行指路 → 這裡有誰（角色卡片）
  → **房間**（真的對話清單，點一張卡直接進去）。
- 那三個入口按鈕（包廂／卡司／藏書）拿掉了——分區列就在上面，不需要再放一次。

### 房間是卡片，不是一行文字

房間用 **16:10 橫式**卡面（角色是「人」用 3:4 直式，房間是「地方」用橫式），
格線與名稱列跟卡司的海報牆同一組。沒有房間插圖時退而用**那個角色的主圖**，
都沒有才畫一個**自己畫的 SVG 門**——不是 emoji：emoji 在不同平台的形狀、大小、
基線都不同，塞進固定比例的卡面就會忽大忽小（使用者：「🚪根本就不貼合」）。

### 工具權限：每一間酒館自己選，預設全關

`tavern.json` 的 `allowTools`：`none`（預設）／`read`／`write`／`web`／`all`。

- DSH 的 `tools.restrict()` 是 **per-agent** 的——它要求 `agent.ctx`，在全域 context
  會直接丟錯（DSH 自己的註解：「要擋就擋那個 agent，不要擋全部」）。所以
  「這一間店的角色能不能讀檔」做得到，而且每個 session 各自算。
- 載入當下還不知道這個 agent 屬於哪間酒館，而 `agent/pre-step` 的 payload 每一輪
  都帶著 `agent`。但**不能多掛一個 hook**：`test-agent.mjs` 的 R5 是
  `deepEqual(seen.events, ['agent/pre-step'])`——完整清單。所以套用等級走那個
  本來就每輪都跑的 `systemPrompt.variable` 回呼，**一個 hook 都沒多**。
- 預設那一級走**原本那條** `denyInheritedTools()`：它自己會排除保留的 `run_code`
  （`restrict()` 拒收那個名字，另一條測試就在釘這件事）。其餘等級用白名單
  `{ allow: [...] }`——不必知道 DSH 現在有哪些工具，而且**漏列＝關著**。
- `restrict()` 的限制是**交集**，重複套用只會越縮越緊，所以記住 `applied`，
  等級變了才換，換之前先解除舊的。
- 套用器宣告在 `apply()` **裡面**，不是模組層級：這個面是每個 agent 各掛一次，
  放模組層級的話 A 店選「只讀」會蓋掉 B 店的「全關」。

### 輸入：persona 與「這間店的規則」

⚙️ 設定 多了兩欄，agent 面把它們**接在角色卡後面**（不是取代）：`{{user}}` 的
persona 與這間店的通用規則。**兩欄留空時提示詞與以前一字不差**——「按預設來就可以」。

⚠️ `writeSettings` 是**白名單**：沒列到的欄位會被默默丟掉（`assets` 就是這樣壞過一次）。
`userName`／`userPersona`／`tavernPrompt`／`allowTools` 四個新欄位都補進去了。

## 2.6.4 — 對話頁、匯出、以及「變數真的有用」

起點是使用者的一句：「我們目的是要有一個好看的 UI，並且還有很多設定要在包廂內設定」，
以及後來的「變量應該是也要有用的，例如用戶名稱我在哪裏設定」。

### 對話頁：像通訊軟體

- **每一則訊息＝頭像 ＋ 氣泡。** 角色的頭像就是那張卡的**主圖**（`useTavernData` 已經把
  `character.list` 讀進來了，所以沒有多打任何一次 RPC）；你這邊沒有個人圖，用名字的
  第一個字。頭像是**圓的**——設計語言的圓角檢查裡 `border-radius:50%` 是唯一允許的例外。
- **名稱在氣泡外面、上面**，氣泡裡只放內容。
- 順手修掉：`.jsonl` 裡沒名字時宿主半寫的佔位字串 `unused` 以前會**直接顯示在畫面上**，
  現在顯示「你」。
- **分頁**：💬 對話／🖼️ 插圖／📄 檔案，跟四個分區同一組樣式。以前插圖管理器與檔案路徑
  全部疊在訊息下面，對話一長就被推到看不見。
- 分頁內容是**同一層的兄弟節點**，不是再包一層：`.dsh-tv-chatLog` 的高度靠父層 flex
  撐出來，多包一層會讓捲動高度算錯。

### 匯出：一個檔案就是一張卡

卡司的編輯器多了「📤 匯出 PNG 卡」與「📤 匯出 JSON」。

- **完全在瀏覽器半做完**，沒有新增任何宿主路由或 RPC。圖已經在瀏覽器裡、卡片資料也讀過了，
  繞去 Node 再回來等於把好幾 MB 搬兩趟；而且宿主半的新路由要重啟 `dsh web` 才生效
  ——那正是插圖折騰兩輪的原因。
- PNG 卡＝主圖 ＋ `ccv3` 區塊，**接區塊不是重新編碼**（`IDAT` 一格都不動）。
- 同一套格式知識現在有兩份（客戶端與宿主半），用**跨面契約測試**釘住：拿客戶端產生的
  位元組交給宿主半的讀取端讀，只有 base64、CRC、chunk 佈局全對才會一致。

### 卡片編輯器：補齊 v2／v3 的欄位

原本 8 個欄位，**缺 7 個**。補上 `nickname`、`creator_notes`、`tags`、
`alternate_greetings`、`group_only_greetings`、`creator`、`character_version`。

- 最嚴重的是 **`alternate_greetings`**：「＋ 新對話」的開場白選單**就是讀它**，
  而編輯器編不了它——那個功能等於只能靠外面的檔案餵。
- `group_only_greetings` 是規格裡**寫死 MUST** 的欄位，開出來才進得了檔案。
- 陣列欄位在畫面上是「一行一個」，存檔時切成**陣列**（存成字串的話別的前端讀到的是
  字串而不是清單，我們自己的開場白選單也會讀不到）。
- **刻意不開**：`source`、`creation_date`／`modification_date`（規格說 SHOULD NOT 由
  使用者編輯）、`assets`（插圖管理器負責）、`character_book`、`extensions`。

### 變數真的有用：`{{user}}` 與 `{{char}}`

替換引擎（`substitute`）本來就在，只是 `{{user}}` **永遠是預設的「你」**——沒有任何地方
可以設它。現在：

- 大廳多了「你的名字（`{{user}}`，存在 `tavern.json`）」。放酒館層級而不是每個對話，
  因為那是「你是誰」。
- 讀取優先序：agent 面的 `settings.user` → `tavern.json` 的 `userName` → 預設「你」。
  讀不到一律回空字串，**使用者名稱不該有辦法讓一整輪對話失敗**。
- `{{char}}` 改用 v3 的 `nickname`（規格說 SHOULD 用它而不是 `name`；留空就退回 `name`，
  所以 v2 的卡片行為不變）。

⚠️ `writeSettings` 是**白名單**：沒列到的欄位會被默默丟掉（`assets` 就是這樣壞過一次）。
新欄位一定要記得加進去。

### 建立對話之後直接進去

以前包廂那一列**只有「刪除」、沒有任何進去的方法**，而建立完也只是回到列表。
現在建立完直接跳到那間房，列表每一列也都可以點。

- 導覽刻意**就地寫**、不抽成共用小工具：`currentChat` 宣告在外層，而 `chatKeyOf`／
  `bumpActiveVersion`／`selectPanel` 都在內層，放外層的小工具會看不到它們
  （實際下場：`chatKeyOf is not defined`，被 `.catch` 吞掉、變成一個錯誤框，
  看起來就只是「沒有跳過去」）。**這個作用域陷阱絆倒過兩次**，所以純函式一律放外層。
- 建立完的斷言會把**錯誤框的內容**放進訊息裡，所以「被 catch 吞掉」不會再裝成「沒反應」。

### 範例卡只有一個檔案

`samples/characters/` 以前同時放 `.png` 與 `.json`，看起來像「分開儲存」——而這個插件的
立場正好相反：**PNG 是交換格式，`characters/<id>.json` 才是儲存格式**（見
`docs/design-comparison.md`）。那份 `.json` 只對人類有用，所以拿掉了；驗證改成直接跟
唯一來源 `defaults.js` 的 `sampleCard()` 比對。

## 2.6.3 — 包廂的「新對話」變成一張設定卡

使用者：「也要讓我選擇卡片，我們目的是要有一個好看的 UI，並且還有很多設定要在包廂內設定」。

以前包廂的「＋ 新對話」只是一串**名字**，點下去就建檔。但「開一份對話」其實要決定
三件事，而且第三件之前完全沒有被用到：

| 欄位 | 以前 | 現在 |
|---|---|---|
| 跟誰 | 純文字清單 | **海報牆式的選卡**（有主圖用主圖、沒圖用佔位符，選取狀態是 accent 外框） |
| 對話名稱 | 不能填（就是角色名的檔名） | 可以填，撞名自動變 `-2` |
| 開場白 | **完全沒用到** | 可以選卡片的第一則／`alternate_greetings`／不要，並即時預覽 |

### 幾個刻意的決定

- **開場白是卡片裡本來就有的資料。** `first_mes` 與 `alternate_greetings` 從第一版就
  存在於每張卡裡，卻沒有任何地方讀它們——開了對話就是一片空白。現在選定的那一則會用
  `chat.append` 寫成這份對話的**第一則訊息**（`isUser:false`），所以模型與歷史都看得到。
- **名稱跟著卡走，但不蓋掉手改過的。** 換卡時若名稱還是上一張卡的預設值就一起換；
  使用者打過字之後就不再覆寫——改名是使用者的決定，不該被下一次點選吃掉。
- **`append` 用的是 `chat.create` 回傳的名字**，不是自己送進去的：撞名時 `createUnique`
  會換編號（`初次見面-2`），用自己那個名字會 append 到一個不存在的檔案。
- **不做「你的名字」。** 標頭裡的 `user_name` 全 repo 只有一個寫入點、**沒有任何讀取點**
  ——做一個改了也沒作用的欄位，比沒有這個欄位更糟。
- **沿用既有的樣式與元件**（`.dsh-tv-field`／`.dsh-tv-in`／海報的 `.dsh-tv-poster`），
  只新增兩條 CSS：選卡用的密度（`minmax(96px,1fr)`）與選取狀態（負 `outline-offset`
  畫在內側，所以不會推動版面）。顏色一律走 `--dsh-tv-*` token。

### 測試

`test-client.mjs` 新增 4k：八個情境，涵蓋「有圖用圖」、預設選第一張、名稱跟著卡、
手改過不被蓋、換卡要把開場白退回第一則、沒有 `alternate_greetings` 就不該有「其他 1」、
`append` 用的是 `create` 回傳的名字、以及「不要開場白」時**不該有任何 append**。

順帶記一個踩到的坑：這個測試的重繪**不可以** `resetHooks()`。`MapChatFiles` 的狀態住在
`React.useRef` 裡，重置 hook 槽等於把那個 ref 清掉，`picking` 跟著歸零、表單永遠打不開
（症狀是斷言拿到空陣列，看起來像按鈕沒 render，其實是狀態被測試自己清掉了）。

## 2.6.2 — 圖真的送出來了（修正做在對的那一半）

2.6.1 修掉了宿主半的註冊路徑，但**已經在跑的那台 `dsh web` 是舊的**：宿主半只在
行程啟動時載入一次，改檔案對它沒有用。使用者的回報因此是「圖還是不顯示」。
當時那份宿主半回報的版本是 `tavern-2.5.1`——比這一輪的四分區介面還舊。

真正的修正必須在**瀏覽器半**（那一半靠重新整理就生效）：

- 新增 `assetSrc()`，把宿主半給的資產 URL 改成 `…/assets//…` 的形狀。
  DSH 的 prefix 比對是 `pathname === prefix || pathname.startsWith(prefix + '/')`
  ——**它自己會補一個斜線**，所以註冊成 `…/assets/` 的舊宿主只吃得進雙斜線。
  而這個形狀**新舊宿主都吃**：
  - 舊（註冊 `…/assets/`）→ `startsWith('…/assets//')` ✓
  - 新（註冊 `…/assets`，2.6.1 起）→ `startsWith('…/assets/')` ✓

  它是**唯一同時相容兩者的 URL 形狀**，所以這個修正不會在宿主升級後反過來壞掉。
- 套用點是 URL 進入 `<img src>` 的邊界：`findAssetUrl()`（海報牆、世界書、對話列）
  與插圖清單的兩個 `<img>`。
- 等沒有舊宿主在外面跑之後，`assetSrc()` 可以整支拿掉。

### 驗證

從真瀏覽器頁面打同一個檔案的兩種形狀（就是使用者抱怨的那張圖）：

| URL | 結果 |
|---|---|
| `/api/dsh-tavern/assets/characters/…/….png` | **404** |
| `/api/dsh-tavern/assets//characters/…/….png` | **200，4,227,380 位元組** |

教訓：**「檔案在不在」跟「送不送得出去」是兩件事。** 先前兩輪都在查路徑與權限
（檔案確實在、權限也對），但請求根本沒進到我們的路由；而 DSH 的 fallback 對
curl 回 401、對瀏覽器回 `text/plain` 的 404，兩個都不是我們的回應，
所以「錯誤訊息」從頭到尾沒指向真正的原因。診斷的關鍵是**註冊路徑與「DSH 怎麼比對」
放在一起看**，而不是只看自己那一端。

`test-client.mjs` 的 4h 也從「比字串」改成「看海報牆真的畫出來的 `<img src>`」。

## 2.6.1 — 插圖從來沒有被送出去過（一個字元的 bug）

### 修：所有插圖靜默 404

`webServer` 的 prefix 比對是

```js
pathname === prefix || pathname.startsWith(prefix + '/')
```

它**自己會補一個斜線**。而我們註冊的是 `/api/dsh-tavern/assets/`（結尾帶斜線），
比對就變成 `startsWith('/api/dsh-tavern/assets//')`——永遠不成立。

於是：路由註冊成功（`smoke.mjs` 也檢查了「有註冊」）、沒有錯誤訊息、
但**一張圖都送不出去**。請求落到 DSH 自己的 fallback：從瀏覽器看是 `text/plain` 的
404，從命令列看是 401（未知的 `/api/*` GET 會先被擋 auth）。
症狀看起來完全是「圖不存在」，所以先前一直在查檔案路徑與權限，方向錯了。

- `index.js` 的 `TAVERN_ASSET_PATH` 拿掉結尾斜線。
- `assets.js` 的 `ASSET_ROUTE_PREFIX` **保留**結尾斜線——它是拿來串 `<img src>` 的，
  兩個常數刻意不同，兩邊都加了「不要合併」的註解。
- `smoke.mjs` 加的守衛不是比字串，而是**用真實的資產 URL 形狀跑一次那條比對規則**：
  註冊路徑必須能被 `/api/dsh-tavern/assets/characters/角色/立繪.png` 比對到。

### 新：PNG 角色卡可以寫了（`writeCardIntoPng`）

`lib/pngcard.js` 原本只讀不寫。現在多了寫入端，用途是「把自己的人物卡匯出成一份
可以分享的檔案」。

- **接區塊，不是重新編碼**：`tEXt` 插在 `IEND` 之前，`IDAT` 的像素資料一格都不動。
  畫質零損失，而且不需要任何影像函式庫（JPEG 做不到這件事，這也是要求來源圖必須是 PNG 的原因）。
- 區塊內容是 **base64(UTF-8 JSON)**，不是原始 JSON。踩過：直接塞 JSON 不會在寫入時報錯，
  只會在**讀**的時候變成亂碼，錯誤訊息完全指不到原因。
- 原本就有的卡片區塊會**留著**：`ccv3` 優先的規則由讀取端決定，寫入端不該改寫別人的資料。

### 新：`test-pngcard.mjs`

`lib/pngcard.js` 是匯入人物卡那條路上唯一**完全沒有測試**的檔案，而它踩的坑
（base64）只有在真的拿一張卡去匯入時才會炸。這個套件自己造 PNG，不依賴 fixture，
八個區塊涵蓋：檔頭、走 chunk、`ccv3` 優先與大小寫、base64、寫入不重編碼、
CRC 正確性、長度謊言與截斷檔、缺卡時的錯誤訊息。

## 2.6.0 — 四分區：一間酒館＝一張面板，四個分區在裡面

使用者：「UI 都非常簡陋，給（缺）一點現代化以及為了這個項目專門設計的味道」。
這一版是那個要求的**資訊架構**那一半（視覺契約在 `docs/design-language.md`）。

### 主面板變成四個分區（`redesign.md` §3.2）

一間酒館仍然是**一張** DSH panel（`main:tavern`）——DSH 不需要知道酒館裡有幾個
分區；分區切換、清單、編輯器全部是我們自己的程式：

| 分區 | 做什麼 |
|---|---|
| 🏠 大廳 | 概況、**快速入口**（帶著數量跳去其他三區）、店面圖、名稱／圖示／備註 |
| 💬 包廂 | 對話清單、開新對話、刪除 |
| 🎭 卡司 | **海報牆**（找卡）→ 編輯器（改卡） |
| 📖 藏書 | **條目清單**（改一本書的條目）＋ 原始 JSON 模式 |

### 幾個刻意的決定

- **`currentZone` 用模組層級的變數，不是 `useState`**：這個面板是常駐的
  （切去別的 panel 再回來、或換酒館，不該被重置回大廳）；而且離線測試的假 React
  把 `useState` 的 setter 做成空的，靠它的狀態轉移在那裡驗不到。
- **「移除」收進收合的「進階」**：它以前就貼在「重新命名」右邊，而那句
  「只會從清單拿掉、不會刪檔」在頁尾——兩者隔了整個畫面。現在收合時
  按鈕**根本不在 DOM 裡**。
- **卡司的「找卡」與「改卡」分開**：還沒選卡時是海報牆（主圖＋名字），選了才進
  編輯器，而且有返回鍵。以前是 230px 的窄清單貼著編輯器，主圖根本看不出來是誰。
- **藏書的條目編輯器只做常用欄位**（標題／關鍵字／常駐／內容），而
  `uid`／`order`／`selective`／還不認識的欄位**原樣保留**；V2 的 `keys` 也不會被
  我們擅自改成 `key`（那是別人檔案的格式）。要精確控制排版時走原始模式。
- **`.dsh-tv-sec` / `.dsh-tv-secTitle` 以前根本沒有 CSS**，分區標題長得跟瀏覽器
  預設的 `h3` 一樣——那是「簡陋感」的具體來源之一。

### 裝修：`style.bubble` 與 `custom.css`

使用者原話：「我記得叫你設計一種格式讓我能夠透過目錄來修改，例如背景顏色、
對話框風格之類的」。**顏色那一半早就有**（`theme.json` 的 token），
**形狀那一半沒有**——token 只能換數值，換不動形狀。所以補了兩層：

- **`style.bubble`**：`bubble`（預設）／`plain`（沒有氣泡，像小說排版）／
  `tail`（帶尾巴）／`paper`（紙張感）。四個值是**列舉**，打錯會落回預設
  **而且回報**在 `dropped` 裡——默默用預設會讓使用者以為自己改了。
- **`custom.css`**：token 與樣式都改不到的（背景圖、材質、動畫）走這一層。
  它**排在元件樣式後面**才注入，所以蓋得過去；而且**包在
  `@scope (.dsh-tv-view)` 裡**——SillyTavern 的 `* { text-shadow }` 污染整個宿主
  是前例，不能讓使用者的 CSS 直接進 `<head>`。

實作上的一個關鍵取捨：**氣泡樣式走 CSS 變數，不是 class**。元件樣式是靜態的一層，
而主題是「換一間酒館才換一次」；用變數就只要換那一層，不必讓每一顆氣泡知道自己是
哪一種樣式，也不必在畫面上掛多餘的 class。

⚠️ `style` 與 `custom.css` 都要**宿主半**（`theme.read`）回傳，所以
**要重啟 `dsh web` 才生效**——`theme.json` 的 token 本來就是這個規矩。

文件補在 `README.md` 的「裝修」一節：兩層的分工、最常改的 token 對照表、
四種氣泡樣式、以及 `@scope` 的規矩。**那裡以前只有一行**——機制做好了
卻沒人知道怎麼用，這是同一件事的另一半。

### 順手清掉 223 行死碼

`lib/client.js` 裡有三處同名的頂層宣告，而 JS 的規則是「同一個作用域裡**最後一個
宣告勝出**」——所以前面那一份永遠不會被呼叫，**改它不會有任何反應**。
刪掉的是 `reasoningDeltaOf`、`ASSET_LABELS`／`ASSET_LABELS_BY_DIR`、以及一整塊
圖示（`IconEdit`／`IconBranch`／`IconTrash`／`IconThink`／`RunningDot`／
`ThinkingRow` ＋ `RUNNING_RING`）——那幾個正是 ⋯ 選單在用的。
（另外兩組「重複」是 PowerShell 雜湊表**不分大小寫**造成的誤判。）

> 判斷方法要可靠：第一版掃描腳本沒遮掉 template literal，給出「只有一組重複」的
> 錯誤結論。可靠的做法是直接列 `^    (function|var|const|let) NAME` 再按名字數重複
> ——4 空格縮排就是同一個作用域。

### 測試

- `test-client.mjs` **4f**：四個分區的名稱、分區列、**一次只畫一區**。
- **4g**：大廳的快速入口會跳區、**破壞性動作收在「進階」裡**（收合時不在 DOM）。
- **4h**：海報牆（有主圖用 `<img>`、沒主圖給佔位符）、點進編輯器、返回鍵回得去。
- **4i**：藏書的條目——兩種格式（uid 物件／陣列）、只改那一條、`keys` 不會被改名、
  壞掉的 JSON 回 `null` 而不是丟錯（`worldbookParse` 現在也擋頂層陣列）。
- ⚠️ 這幾條**修掉了一個空跑的斷言**：以前「設定頁要有四個分區」那條，測試從沒餵
  酒館進去，畫面只渲染「還沒有選定酒館」，而那段說明文字剛好含「對話紀錄」——
  所以它一直是綠的，卻什麼都沒驗到。`__testSeed` 現在可以逐欄餵資料。
- **4c** 從「掃原始碼字串」改成**驗行為**（檢查 id 真的傳進子元件的 props）：
  舊寫法驗的是寫法，純重構就會讓它變紅，而行為其實一樣。
- `test-agent.mjs` 的版本斷言**不再寫死**：以前是 `'tavern-agent-' + '2.5.1'`，
  而訊息卻寫著「要對得上 package.json」——它根本沒讀 manifest。這次升版就是被它
  擋下來的。現在直接讀 `package.json`，版本只有一個來源。

### 介面變動

- 版本標記升為 `tavern-2.6.0` / `tavern-client-2.6.0` / `tavern-agent-2.6.0`。
- **沒有 API、RPC 或檔案格式變動**——使用者的檔案一個字都沒改。

## 2.5.1 — 刪除對話的入口，以及 macOS 上的開發迴圈

### 三個介面修正（都照 DSH 原生的做法）

**1. 區塊標題列整列可點。** 使用者：「這好像是一個按鍵點擊摺疊，但下面的一層卻是整行
都能夠點擊摺疊。這裏風格不一致我希望遵從下面一層的做法」——酒館列本來就是「點列本體
＝展開／收合」，所以標題列照同一個規矩：**點那一列的任何地方都切換**（`cursor:pointer`），
只有右邊那顆「＋ 新增酒館」`stopPropagation`（不然按新增會順手把區塊收掉）。
摺疊按鈕留著（鍵盤與報讀器靠它），它自己切換 ＋ 擋冒泡。

**2. 聊天室貼底。** 使用者：「他應該要保持貼底，因為現在思考的時候我看不見思考要自己
手動滾下去」。我們的重繪是**指令式**的（自己叫 `render()`），所以不能在 render 裡無腦
`scrollTop = scrollHeight`——那會把正在往上翻紀錄的人硬拉回底部。規矩照原生聊天：

| 情況 | 行為 |
|---|---|
| 內容長高（思考、串流文字）＋ 使用者**貼著底** | 自動捲到底 |
| 使用者自己往上滑（離底超過 40px） | **不動他**（尊重閱讀） |
| 他再滑回底部附近 | 恢復自動 |
| 他自己**送出訊息** | 無條件貼底（剛說的話一定看得到） |

用 `scrollTop = scrollHeight`（不用 `smooth`：串流每一段都要跟得上，`smooth` 會排隊）
＋ 一次 `requestAnimationFrame` 補正（內容高度常常在這一輪之後才定下來）。

**3. 分隔線的動態感**（使用者貼了原生的 `widthHandle` 說「這裏能夠動態調整至中」）。
原生**不是畫一條固定的線**，而是：

```js
// .wSkVaW_widthHandle 的 onPointerMove —— 只改一個 CSS 變數，所以沒有重繪開銷
const box = e.currentTarget.getBoundingClientRect()
e.currentTarget.style.setProperty('--dsh-width-handle-pointer-y', `${e.clientY - box.top}px`)
```

```css
.widthHandle:after {
  background: linear-gradient(to bottom,
    transparent calc(var(--dsh-width-handle-pointer-y, 50%) - 52px),
    var(--dsw-alias-scrollbar-hover-l1) calc(var(--dsh-width-handle-pointer-y, 50%) - 12px),
    var(--dsw-alias-scrollbar-hover-l1) calc(var(--dsh-width-handle-pointer-y, 50%) + 12px),
    transparent calc(var(--dsh-width-handle-pointer-y, 50%) + 52px));
  opacity: 0; width: 3px;
}
.widthHandle:hover:after, .widthHandle[data-dragging]:after { opacity: 1 }
```

**游標在哪裡，那道光就在哪裡**（以它為中心 ±52px 淡出）。我們照抄成
`--dsh-tv-pointer-y` ＋ `onMouseMove: trackPointer`，並在拖曳中標記 `data-dragging`
（跟原生一樣持續亮著）。

### 測試（`test-client.mjs` 第 3、12 項）

- 標題列本身接得上點擊、**按鈕只擋冒泡不重複切換**、**按「＋」不會把區塊收掉**。
- 分隔線：`--dsh-tv-pointer-y` 的寫入、`onMouseMove` 有接、`:after` 的漸層以它為中心、
  `data-dragging`。
- 貼底：`stickToBottom` 的守衛（**翻紀錄時不搶**）、40px 的判定、`ref`／`onScroll` 有接、
  送出時無條件貼底。

**真瀏覽器實測**：標題列點列就展開（`aria-expanded` false → true）、
分隔線 `--dsh-tv-pointer-y` 跟著游標（`2px` → `7px`）、
對話紀錄 `distanceFromBottom: 1` 且最後一則**完全可見**、
往上滑之後 `scrollTop` 停在 `0`（新內容進來也不搶）、滑回底部恢復自動。


### 「思考」那一列（使用者：「思考的時候應該是有些圖標的，我看 dsh 也有」）

以前 `reasoning-delta` 被當成「不認識的東西」**整段丟掉**——於是模型在思考的那幾秒
畫面上**什麼都沒有**，看起來像卡住。DSH 原生在那段時間會顯示一列會流動的「思考」，
所以照它的形狀補上：

| 原生（`ReasoningRow`） | 酒館 |
|---|---|
| `IconThinkOutline14`（燈泡、14px） | 自己畫一顆同形的（原生那顆在 primitives，bundle 只拿得到 `react`） |
| 標題「思考」（`message.think`） | 一樣 |
| 可折疊、**整列可點**（`expandOnRowClick`） | 一樣（`role=button` ＋ Enter/Space） |
| 收合時顯示一段預覽（`collapsedContent`） | 一樣 |
| 串流時疊一層流動的高光（`:after` 的 `dsh-reasoning-row-sweep`） | 一樣（`@keyframes dsh-tv-sweep`，2.6s；`prefers-reduced-motion` 時關掉） |
| 放在回覆的**前面** | 一樣 |

- **預設展開、串流結束後可收合**；使用者自己點過就尊重他的選擇（`touched`）。
- **思考會寫進 `.jsonl` 的 `extra.reasoning`**——那是 SillyTavern 本來就有的自由欄位，
  所以帶著走的檔案裡思考不會丟，別的軟體也讀得懂那一則訊息。**不會混進正文**，
  沒有思考的訊息也不會長出空的 `extra`。
- 寬度上限跟氣泡一致（`max-width:78%`）：思考可能很長，鋪滿整個對話寬度會把正文擠掉。

### 「進行中」的矩陣跑馬燈：放在**側邊欄的對話列**，不是思考列

使用者：「check Room 外面的列表 check Room 列表…運作中的時候會換一個思考中的圖表的動圖」
——指的是**側邊欄包廂列表那一列的圖示欄**（`dsh-tv-slot`），不是對話頁的思考列。
第一版做到思考列上了，**已還原**。

DSH 原生的判定是 `node.session.running`（`sessionStatuses()`：有 pending interaction
優先，否則 `running` → `state: 'ongoing'`）。**我們拿不到那個欄位**——`session.list`
只回「哪個 session 綁到哪份對話」。所以改成我們自己知道的那件事：

> 對話頁**送出訊息到收到結果之間**，這一份對話就是「進行中」。

實作：模組層級的 `runningChats`（key 是 `角色/對話名`）＋ `setChatRunning()`；對話頁在
送出時標記、完成／失敗／取消時清掉，並走 `refreshChannel` 通知側邊欄。側邊欄用新的
`useRefreshChannelRerender()` 訂閱——**只重畫、不重讀**（為了一顆圖示重讀六份
`.jsonl` 是浪費）。跑完就換回原本的圖示（對話圖示或該對話的主圖插圖）。

#### 那顆動畫的精確規格（`StatusDot` 的 `ongoing`）

原型是 DSH 的 `StatusDot`（`dsh-web-frontend` 的 bundle，`state === "ongoing"`）：

```js
const RING = [[0,0],[4,0],[8,0],[8,4],[8,8],[4,8],[0,8],[0,4]]
<svg width={10} height={10} viewBox="0 0 10 10" shapeRendering="crispEdges">
  {RING.map(([x, y], i) => (
    <rect x={x} y={y} width="2" height="2"
          style={{ animationDelay: `${(i - RING.length) * 125}ms` }} />
  ))}
</svg>
```

CSS（同一份 bundle 的樣式表）：

```css
.matrix { --dsh-state-ongoing: var(--dsw-static-deepseek-450); color: var(--dsh-state-ongoing) }
.cell { fill: currentColor; opacity: .15; animation: dot-chase 1s infinite }
@keyframes dot-chase {
  0%,12.4%   { opacity: 1 }
  12.5%,24.9%{ opacity: .6 }
  25%,37.4%  { opacity: .35 }
  37.5%,to   { opacity: .15 }
}
```

**關鍵是負的 `animation-delay`**（-1000ms 起、每顆 +125ms）：同一條 1s 的動畫
依序跑過八顆方格，看起來就是一顆光點繞著方框跑。顏色是 `--dsw-static-deepseek-450`
（這台解析成 `#5686fe`）。我們把它複製成 `RunningDot` ＋ `dsh-tv-chase`，
四段透明度寫成自訂屬性（`--dsh-tv-chase-1..4`）避免數字重複兩份。

**實測驗證**（真的在瀏覽器裡量）：8 顆方格、延遲 `-1s / -0.875s / … / -0.125s`、
`fill: rgb(86, 134, 254)`、`animation: dsh-tv-chase 1s`、
當下透明度 `1.00 / .35 / .60 / .15 …`（＝真的在跑）。

> ⚠️ **寫回紀錄那一半要重啟宿主半**（`chat.messages` 是宿主半的 op）。
> 串流時的思考列不需要——那條路完全在客戶端半。

### 測試

- `test-client.mjs` 第 9 項：串流的 `reasoning-delta` 要**即時**回報、順序在正文之前、
  而且**不混進正文**（`result.text` 只有正文、`result.reasoning` 只有思考）。
- `test-client.mjs` 第 14 項（新）：思考列的**渲染**——標題「思考」／運作中是
  「思考中」、**運作中要畫出 8 顆方格與正確的負延遲**（`-1000ms` 起、每顆 +125ms）、
  **停下來就不該還有跑馬燈**、`10×10` ＋ `crispEdges`、收合時有預覽。

- 側邊欄的「進行中」：`chatIsRunning` / `setChatRunning` 的狀態機（送出→跑、
  完成→停、**別的對話不受影響**、**狀態變了要通知側邊欄重畫**），以及原始碼層級的
  契約（那一列在進行中時改用 `RunningDot`）。

  > 「點一下會展開」的**狀態轉移**沒有寫進離線測試：假的 React 不會因為 setState
  > 重繪，而我們是靠「再渲染一次」去觀察那個 `useRef` 的變化——中間只要有任何一次
  > `collect`／`flatten` 走進元件就會多跑一次、把狀態攪亂。**這一段反覆試了四次
  > 都不穩，所以停手**，改成驗可靠的部分（整列接得上點擊、預設收合、外觀），
  > 真實的點擊照 §7.4b 的規矩在瀏覽器裡走一遍。
- `test-workspace.mjs` 第 17 項（新）：思考**無損往返**——`extra.reasoning` 原樣讀回
  （含換行）、不混進正文、沒有思考的訊息不長出空的 `extra`、壞行與缺欄位照舊可讀。


### ⚠️ 修掉一個「CSS 同名 class」造成的排版災難（使用者：「打直顯示，一行根本顯示不全」）

使用者回報側邊欄的對話列變成**直的**、一行顯示不全。查下去是三個坑疊在一起：

**坑 1：同一個 class 名被定義兩次，而 `flex-direction` 只寫在其中一條。**
`.dsh-tv-chat` 既是 v1 的「對話頁訊息容器」（`display:flex; flex-direction:column;
gap:10px`）又是新加的「側邊欄對話列」（`display:flex; align-items:center; gap:0`）。
兩條同分特異度、後者勝出——**但 `flex-direction:column` 只在前者裡，不在後者的
`display:flex` shorthand 裡，所以它留了下來**，對話列就被壓成直的：圖示、標題、
時間疊在一起，`elementFromPoint` 在標題中心打到的是「時間」。
現在拆成 `.dsh-tv-chatBody`（容器）與 `.dsh-tv-chatRow`（列），並且
**列自己明寫 `flex-direction:row`**。

> 順手抓到同型的另外兩組：`.dsh-tv-split`（設定頁兩欄 grid ↔ 側邊欄拖曳分隔線）
> 與 `.dsh-tv-tag`（檔案標籤 ↔ 舊版殘留標記）。四組全部拆開。
> `test-client.mjs` 第 12 項現在**掃出「同一個 dsh-tv class 被定義兩次」**——
> 同名 CSS 規則幾乎一定是 bug。

**坑 2：portal 到 `document.body` 的選單拿不到主題變數。**
選單本來寫 `background: var(--dsw-alias-bg-elevated, #161a22)`——而
**`--dsw-alias-bg-elevated` 在 DSH 的主題裡根本不存在**，於是它落到深色 fallback，
淺色主題下變成「深色字壓深色底」，**三個標籤全部看不見**（只有圖示看得到）。
現在 `inheritTheme()` 從側邊欄當下的 computed style 取真正的底色與文字色，
直接寫在**選單框**上（寫在容器上不夠——容器的底色不一定透上來）。

**坑 3：`event.currentTarget` 在繪製選單時已經是 `null`。**
React 的合成事件會在處理器跑完之後清掉它，所以「從按鈕往上找側邊欄底色」那條路
根本沒跑。現在另外用 `document.querySelector('.dsh-tv-region, …')` 當錨點。

**同時照原生補齊的寬度約束**（原生 `.title` 那一條的精髓是 `min-width:0`）：
`.dsh-tv-title` 逐字照原生（`text-overflow:ellipsis; white-space:nowrap;
min-width:0; overflow:hidden`，**不寫 `width`**——實測寫 `width:0` 會讓它變成 0 寬），
`.dsh-tv-group` / `.dsh-tv-streetInner` / `.dsh-tv-projectText` 補上 `min-width:0`。

**驗證方式（真的在瀏覽器裡量的）**：列 260×32、`flex-direction:row`；
四個部分 `(20,16) (40,178) (224,40)` 同一條水平線、不重疊；
hover 時時間 `display:none`、⋯ `display:flex`（16px）；
選單 140×94、三項齊全、`insideViewport: true`、底色 `rgb(242,245,250)`、文字 `rgb(29,37,57)`；
改名行內輸入 202×20、有 focus、Enter 後收掉。


### 對話列照原生會話列（使用者：「check Room 應該和現在 DSH 靠近甚至一樣」）

使用者貼了兩段 HTML 來比對，問題一眼就看得出來：原生的會話列是
`slot → title → time → rowActions`，**酒館的對話列沒有最後那一塊**
——CSS 早就為 ⋯ 寫好了（`hover 時時間讓位`、`hover 時動作出現`），
但**沒有任何程式碼渲染那個 span**，所以那個原生行為永遠不會發生。

現在四個部分齊全，而且行為照原生：

- **hover 時時間讓位給 ⋯**、選單開著時也一樣（純 CSS，跟原生同一組選擇器）。
- **⋯ 開「改名／分支／刪除」**（原生是「改名／分支／封存」；封存沒有對應的酒館概念）。
- **改名是行內輸入框**，不是彈窗：Enter 送出、Esc／失焦取消，樣式照原生
  `.renameInput`（14px/20px、4px 圓角）。
- **選單 portal 到 `document.body`**，所以不會被側邊欄的 overflow 裁掉
  ——原生也是 `createPortal(…, document.body)`。客戶端 bundle 的 `require`
  只拿得到 `react`（沒有 react-dom），所以自己建容器 + 固定座標。
- 點外面或 Esc 關閉；選單開著時那一列維持 `menuOpen` 的底色（原生一樣）。
- `gap:12px`（原生 `.rowActions{gap:12px}`）、標題邊距 `0 6px 0 4px`（原生一樣）。

### 新 op：`chat.rename`

改一份對話的名字＝改那個 `.jsonl` 的檔名，但一份對話的**身分**四處都記著同一個名字，
所以四處一起搬：

| 哪裡 | 怎麼搬 |
|---|---|
| `chats/<角色>/<名>.jsonl` | 內容原樣搬到新檔名（**獨佔建立，撞名自動編號、不覆蓋**） |
| `.sessions/<id>.json` | 綁定裡記的對話名一起改（不然那份對話會失去它的 session） |
| `art/chats/<角色>/<正規化名>/` | 插圖資料夾跟著改名（目標已存在時不合併、不覆蓋） |
| `tavern.json` 的 `assets` | 主圖 key `chat:<角色>/<名>` 一起改 |

回傳的 `name` 才是**真正用的名字**（撞名時會換編號），呼叫端一定要用它。
名字沒變時當成功（呼叫端常常是「按了 Enter 但沒改」）。

### 分支：接 DSH 自己的 `remote.session.fork`

原生會話列那一顆「分支」就是 `session.fork({sessionId, atSeq?})`。酒館把它接上檔案：
`fork` → `chat.create` 開新檔 → `chat.append` 把目前看到的訊息寫過去 → `session.bind`。
兩個真實限制都**在選單上直說**，不給「按了沒反應」的按鈕：
還沒有任何綁定（這份對話還沒真的聊過）→ 明說要先開啟並說一句話；
這台 DSH 的 remote 沒有 `fork` → 那一項變灰並說明原因。

### 順手修掉的脆弱點（同型 bug 的預防）

使用者這輪讓「元件被直接呼叫」的路徑變多，於是幾個「假設宿主半一定回陣列／物件」
的地方在渲染期丟錯——那會讓整個 `main` 面板變成死格（`plan.md` §7.4b 那個型別）。
全部改成防禦式：`MapOverview` / `MapCharacters` 的 `characters`、
`summary.counts`、`MapTavernActions` 的名稱。**它們是防禦，不是這輪的功能。**

### 測試

- `test-workspace.mjs` 第 16 項（新）：改名——檔案／綁定／插圖資料夾／主圖 key
  四處一起搬、**撞名不覆蓋**（回傳的是真的名字）、不存在的對話與空名字要報錯。
- `test-client.mjs` 第 12 項（新）：對話列的 `slot／title／time／actions` 四個部分
  齊全、⋯ 有 `aria-haspopup`、按下去畫出 portal 到 body 的選單、三項名稱與順序。
- `test-client.mjs` 第 13a／13b／13c（新）：改名（按鈕只開行內輸入，Enter 才送 op，
  四個參數都對）、刪除（三個參數）、分支（`fork` → 新檔 → 寫訊息 → 綁定新 session）。


### 為什麼

兩個都是「東西已經做好了、但使用者碰不到」的問題。

1. **`chat.delete` 早就做好了**（宿主半有這個 op、`smoke.mjs` 第 14 項也驗過行為），
   但**畫面上沒有入口**——開了一份對話就永遠刪不掉，只能去檔案總管手動刪檔。
   `docs/plan.md` §7.6 因此把它列為「UI 階段的第一件事」。
2. **改了程式碼卻不會生效**：profile 是從 GitHub 的 tarball 裝的
   （`refs/heads/main.tar.gz`），所以工作區的檔案跟 DSH 實際載入的
   `node_modules/dsh-tavern` 是兩份**實體複製**，改完還要手動複製過去，
   而且 tarball 會被 pnpm 的快取騙到（裝到的還是舊版）。

### 刪除對話（新）

設定頁的「💬 對話紀錄」分區，每一列多一顆**刪除**（danger 樣式）：

- **按一下不會刪**，只會在那**一列底下就地展開確認**（「確定要刪掉
  `角色/對話.jsonl` 嗎？檔案會真的從磁碟上消失，救不回來。」＋「確定刪除」／「取消」）。
  一次只確認一份——按另一列的刪除會把上一列的確認收掉。
- 不用 `window.confirm`：這個 repo 從來沒有用過對話框，而且側邊欄在最底部、
  彈窗會被裁掉（⋯ 與 ＋ 都是為此改成不彈窗）。就地展開的確認列在離線測試裡也看得到。
- 刪除成功後：清單重讀、`summary.counts` 重算（通知兩條通道）、訊息寫出
  「已刪除 `角色/對話.jsonl`」——**並說明對話室插圖留著、session 綁定一起解掉**
  （跟刪角色同一個規矩：只刪那一份，不連帶清別的）。
- **正在看的那份對話被刪掉時**，對話頁會自己發現（訂閱「內容變了」的通知 → 重讀
  `chat.list` → 找不到就退回這間酒館的設定頁並說明原因），而不是留在一頁已經不存在的
  紀錄上、等使用者送出訊息才得到「找不到這份對話」。

### 開發迴圈：改用 `link:`（兩台都改了）

```sh
dsh plugin --profile web add "link:/path/to/dsh-tavern"
```

於是 `~/.dsh/profiles/web/node_modules/dsh-tavern` 是一條 symlink，指回工作區。
改 `lib/client.js` 之後**重新載入頁面就生效**（DSH 內建的 `dsh-client-hmr` 每 500ms
對 client bundle 重新取 hash，內容變了就透過 `/plugins/events` 推 `rebuilt`）；
動到宿主半（`lib/index.js`）仍然要重啟 `dsh web`。

> 驗證方式（不必問人）：抓 `/plugins/??dsh-tavern/client.js&rev=<rev>`，下載到的 bundle
> 應該含著你剛改的字串；`/plugins/events` 會列出每個 bundle 的 `rev`。

**另一台（2026-09-18 補上）**：它原本裝的是 `…/archive/refs/heads/main.tar.gz`，
也就是**實體複製**——改了工作區 DSH 完全不知道，而且那個 tarball 寫法會被 pnpm 快取
騙到舊版。同一條 `dsh plugin --profile web add "link:<repo>"` 就修好了。

三個實測的細節值得記下來（下次換機器會再遇到）：

- `dsh plugin` 是 **pnpm 的 passthrough**，而 profile 在沙箱外，所以要升級權限才跑得動。
  症狀是 pnpm 回 `unable to open database file`（它打不開自己的 store）——**不是 pnpm 壞掉**。
- 它印 `Packages: +4 -13` **不代表有依賴被動到**：比對 lockfile 的套件集合是 219 → 219，
  完全不變；那只是 pnpm 在 `nodeLinker: hoisted` 下把套件在 `node_modules` 根目錄與
  store 之間重擺。真正該檢查的是**其他插件的版本有沒有漂移**（這一台：零漂移）。
- 轉換**不必重啟**就已生效一半：DSH 會自己重新掃描，`/plugins/events` 的 rev 會變。

轉換後直接驗過：抓下來的 bundle **逐位元組等於工作區的 `lib/client.js`**
（只多一個 `sourceMappingURL` 包裝）；在檔案尾端加一行標記 → rev 自己從
`161ea301dddc` 變成 `1e28d3a90cb4`，bundle 就含那行——**沒有重啟**。

⚠️ 代價要知道：`link:` 之後**工作區的 `lib/client.js` 壞掉＝當場的 GUI 白屏**
（客戶端插件掛不起來就是整個 GUI 白屏）。所以改完**先跑 `npm test` 再重新載入頁面**。

### 文件更正

- `README.md` 說「五支測試」、版本標記寫 `2.4.0`——實際是**八支**、`2.5.0`
  （現在是 `2.5.1`）。
- `docs/plan.md` 的環境那節整節是 Windows 路徑與「沒有 git」的前提，
  在 macOS 這台上已經不成立。

### 介面變動

- 版本標記升為 `tavern-2.5.1` / `tavern-client-2.5.1` / `tavern-agent-2.5.1`；
  `package.json` 與 `dsh.plugin.json` 為 `2.5.1`。
- 沒有 API、RPC 或檔案格式變動：`chat.delete` 本來就在，只是多了入口。

### 測試

- `test-client.mjs` 第 11 項（新）：確認列、`chat.delete` 的三個參數
  （`id`／`character`／`chat`——這一頁踩過兩次「少了酒館 id 就被當成角色 id」的坑）、
  **列上的按鈕不可以直接刪**、沒有 `window.confirm`。
- `test-client.mjs` 第 4d／6b 項：`MapChatFiles` 的通知點從 1 個變 2 個（建立 ＋ 刪除）、
  `useRefreshVersion` 的訂閱從 4 處變 5 處（對話頁也訂閱了）。

## 2.4.0 — 新建酒館附老闆娘與世界書；補齊設定頁的入口

### 為什麼

使用者：「**預設就是，新建酒館的時候會給一個酒館老闆娘和世界書**」。
一間剛開好的酒館原本是空的（0 人物卡、0 世界書），面對一片空白很難下手。

使用者同時指出：「**設定的 gui 麻煩你重新看重新找，好像和你想的不一樣**」——
確實不一樣。我原本以為的設定頁比實際的完整，實際走一遍之後發現三個缺口。

### 新建酒館的預設內容（新）

按 ＋ 選資料夾之後，除了四個目錄與設定檔，還會附上：

```
characters/老闆娘.json    一位可以直接開始的老闆娘
worldbooks/酒館.json      一本寫著「這間店／老闆娘／店規」的世界書
```

三個刻意的約束：

- **只在新建立時給。** 不放在任何讀取路徑上——讀取寫檔曾經讓「舊版殘留」的
  標記自己消失，那個 bug 花了兩輪才修完。**既有的酒館不會被補**。
- **只補不覆蓋。** 目標檔案已存在就跳過；使用者自己改過的老闆娘不會被蓋掉。
- **寫出來的是一般的卡與世界書**，沒有任何隱藏格式，要改要刪都很容易。

內容寫在 `lib/defaults.js`。世界書用**原生形狀**（`entries` 是以字串化 uid
為 key 的物件），跟使用者從別處匯入的世界書是同一種東西、同一套編輯器。

### 設定頁（側邊欄 ⋯ 進去的那頁）補齊

實際走過一遍之後發現的問題：

- **「💬 對話紀錄」分區完全沒有動作可做**——只能從側邊欄那顆 hover 才出現的 ＋
  開新對話，設定頁這邊找不到入口。現在有「**＋ 新對話**」，會就地列出角色讓你挑
  （不彈窗：酒館街在最底部，彈窗會被裁掉，跟 ⋯ 同一個理由）。
- **世界書只能新增空白的**。現在有「**📥 匯入世界書**」，跟匯入卡片一樣走二進位
  body，**不做任何欄位轉換**（原始 JSON 原樣寫入）。接受 `{entries:…}` 與陣列兩種
  方言；不像世界書的檔案會早點拒絕並說明原因。
- 世界書的 id 由**檔名**推導，不是 `data.name`——後者是 SillyTavern **內嵌**方言
  才有的欄位，原生世界書沒有，照它走會得到 `worldbook-<時間>` 這種爛名字。

### 介面變動

- 新增 `lib/defaults.js`（`package.json` 的 `files` 要帶上）。
- 新增 RPC `worldbook.import`（二進位 body）。
- `tavern.add` 的 `skeleton` 現在會回報預設內容的兩個檔案
  （`characters/老闆娘.json`、`worldbooks/酒館.json`）。
- 版本標記升為 `tavern-2.4.0` / `tavern-client-2.4.0`。

### 測試

- `test-workspace.mjs` 第 12 項：seed 產生正確的卡與世界書、欄位不可是空的、
  第二次 seed 不建立任何東西、**不覆蓋使用者改過的版本**。
- `smoke.mjs` 第 4 項加上預設內容的斷言、新增第 5b 項（世界書匯入：原樣寫入、
  兩種方言、不像世界書就拒絕）。
- `test-registry.mjs` 第 4 項改成**相對**比對（新建附老闆娘之後基準不是 0）。

## 2.3.0 — 儲存層強化：原子寫入、來源圍籬、PNG 卡匯入

三份參考專案（SillyTavern、flizzywine/dsh-tavern、dsh-portable-tavern）研究完之後，
依 [`docs/storage-layout.md`](docs/storage-layout.md) 的定稿實作。判斷過程見
[`docs/design-comparison.md`](docs/design-comparison.md)。

### 原子寫入（最重要的資料安全修正）

以前每個寫入都是裸的 `writeFile`，而它在磁碟上是「**截斷 → 寫入 → 完成**」三步。
如果行程在截斷與完成之間死掉（斷電、被強制關閉、crash、磁碟滿），
檔案就停在「被截斷、只寫了一半」——**舊的沒了、新的也不完整**。
`tavern.json` 裝著主圖設定與酒館名稱，壞掉就是這些設定全丟。

現在全部走 `lib/write.js` 的 `atomicWrite`（寫暫存檔 → `rename`），
所以斷電時只有兩種結果：**舊的完整版本**，或**新的完整版本**。

`smoke.mjs` 第 13 項**真的在寫入途中把行程 SIGKILL**，然後檢查檔案：
新寫法留下原本的完整內容，而對照組（直接寫檔）被截斷成 0 bytes。
（寫這個測試本身踩了兩次坑：第一次「等 250ms 再殺」根本殺在寫完之後；
改用「看到暫存檔出現才殺」才真的命中寫入中。）

涵蓋範圍：`~/.dsh/taverns.json`、`tavern.json`、`characters/*.json`、
`worldbooks/*.json`、`art/**`。

### 不再覆蓋：獨佔建立與碰撞重試

- `ensure()` 建 `tavern.json`／`README.txt` 改用 `open(..., 'wx')`，
  取代「先 stat 再寫」——後者在檢查與寫入之間有空窗。
- `createChat` 改用 `createUnique`（撞名換編號重試）。
  舊寫法有兩個毛病：檢查與寫入之間有空窗，而且最後一次嘗試撞名時
  會把裸的 `EEXIST` 丟給使用者。

### 來源圍籬（安全）

研究時查出：**DSH 的 `webserver` 沒有任何來源檢查**（`origin`／`sec-fetch`／
`remoteAddress` 全部零命中），而 SillyTavern 自己有 CSRF token
——所以「本機的其他網頁可以打這個 port」是真實的威脅模型。
我們的 op 會**建立檔案**（`tavern.add`，路徑由呼叫端決定）、**寫入**（`assets.write`）、
**刪除**（`assets.delete`），所以兩條路由都套了四項檢查：

1. 連線來源必須是迴圈位址
2. `Host` 也必須是迴圈位址（擋 DNS rebinding）
3. `Sec-Fetch-Site` 不可以是 `cross-site`
4. 有 `Origin` 時，它的 host 必須與 `Host` 相符

刻意留了遠端出口：`DSH_TAVERN_ALLOW_REMOTE=1` 放行非本機來源，
但第 3、4 項仍然有效——放寬的是「只有本機」，不是「關掉防護」。
`smoke.mjs` 第 14 項對每一種繞過手法各測一條。

### PNG 卡匯入（新）

真實世界的酒館卡大多是一個 `.png`，資料藏在 tEXt chunk 裡。新增 `lib/pngcard.js`：

- 讀 `chara`（V2）與 `ccv3`（V3），**`ccv3` 優先**、關鍵字**大小寫不敏感**、
  解碼鏈是 base64 → UTF-8 → JSON（與 SillyTavern 一致）。
- **只做讀，不做寫。** 兩個參考專案也都只做單向——PNG 內嵌是「讀別人的卡」的需求。
- ⚠️ **不相信任何長度欄位**：PNG 每個 chunk 開頭是 4 bytes 的長度宣告，
  一個惡意檔可以宣告 4GB。每一步都先確認剩餘位元組夠不夠，
  超過上限就拒絕。`smoke.mjs` 第 16 項用一個宣告 `0xFFFFFFFF` 的 chunk 驗證它
  「瞬間拒絕而不是真的去讀」。
- 匯入時：資料寫成 `characters/<id>.json`、**原始 PNG 位元組**留在
  `originals/cards/<id>.png`（tEXt 以外的位元組我們重建不出來）、
  那張 PNG 同時成為這張卡的插圖。
- 原版**同名不覆蓋**：原版的意義就是「第一次匯進來的樣子」。
- 瀏覽器半：人物卡分區多了「📥 匯入卡片」按鈕（接受 `.png` 與 `.json`）。

### 把「對不起來」變成不可能

匯入與上傳都是二進位 body，op 名稱寫在程式碼裡的**字面字串**上。
`smoke.mjs` 的跨半契約檢查（第 12 項）因此也擴充成同時掃 `rpc('…')` 與
`sendFile('…')`，並且**容忍跨行呼叫**——第一版就是因為 `sendFileExpectOk(\n 'character.import'`
跨行而掃不到，還加了「必須掃到這兩個二進位 op」的自我檢查。
現在 25 個 op 全部被涵蓋。

### 無損往返的保證（取代 `.original` 備份）

討論時決定**不做**「外部改過偵測」，也不為每個檔案預留 `.original` 備份
（使用者確認「同時用編輯器開著同一個檔」不是真實情境）。改為用
**規則 + 測試**保證：`test-workspace.mjs` 第 10、11 項拿真實形狀的卡與世界書
（含未知欄位、`extensions.regex_scripts`、`character_book`、世界書的兩種方言）
寫入再讀出，**逐欄位必須相等**。

### 介面變動

- 新增 `lib/write.js`、`lib/pngcard.js`（`package.json` 的 `files` 要帶上）。
- 新增 RPC `character.import`（二進位 body）。
- 版本標記升為 `tavern-2.3.0` / `tavern-client-2.3.0`。
- 新增環境變數 `DSH_TAVERN_ALLOW_REMOTE`。
- 新增 `originals/cards/` 目錄（只有匯入 PNG 卡時才會出現）。

## 2.2.0 — 插圖變成「一組圖 + 主圖」，並修掉兩個實際踩到的 bug

### 為什麼

2.1.0 的 `art/` 只是 `mkdir` 出來的一個空目錄：宿主半有一條 `/api/dsh-tavern/files`
在服務它，但**瀏覽器半從來沒有呼叫過**，也沒有任何上傳端點。也就是說插圖一直是死路，
而且結構是孤島——人物卡是一個 `.json`，圖卻丟在一個對不上任何東西的 `art/<角色>/`。

同時使用者回報了兩件事：

1. **「按 ＋ 新增酒館，連預設酒館也一起出現」**——真相是那筆紀錄從 2026-09-16（v1）
   就躺在 `~/.dsh/taverns.json` 裡，而酒館街預設收合，所以按 ＋（新增後清單會自動展開）
   才第一次看到它。不是新增邏輯多建了一間，是舊資料沒有清理路徑。
2. **「＋ 新增角色」按了沒反應**——面板呼叫 `character.create`，宿主半沒有這個 op，
   永遠回 `unknown op`。而所有測試都是綠的，因為兩半各自被測、沒有人測它們之間的介面。

### 插圖（新）

- **模型改成「一個東西 → 一組圖 → 指定主圖」**。一個角色的微笑／生氣／動作差分
  可以幾十張，所以不是「一張立繪」。
- 掛載點（`art/` 底下，一項一個資料夾）：
  `art/characters/<卡 id>/`、`art/worldbooks/<書 id>/`、
  `art/chats/<角色>/<對話名>/`、`art/tavern/`（店面／背景圖）。
- **資料夾就是清單**：直接丟圖進去就生效，不用改設定檔。
  主圖記在 `tavern.json` 的 `assets`（`{"character:老闆娘": "微笑.png"}`）；
  沒指定＝檔名排序第一張，指定的被刪掉會自動退回第一張。
- **上傳走二進位**（`assets.write`：body 是圖片本身，種類／擁有者／檔名放 query），
  不是 base64 JSON——一張圖好幾 MB，base64 會再多 33%。
- **只信內容不信副檔名**：檢查 magic bytes（png/jpg/gif/webp/avif/bmp），
  宣告 jpg 但內容是 png 就存成 `.png`。單張上限 8MB、單一實體上限 400 張、
  同名自動編號（`微笑.png` → `微笑-2.png`，不覆蓋）。
- 讀圖路由 `GET /api/dsh-tavern/assets/...`：逐段驗證路徑（擋跳脫）、
  正確 `content-type`、`nosniff`、etag（304）。
- 面板：人物卡清單顯示主圖小臉、卡片編輯器／世界書／對話頁／酒館設定頁各有一個
  插圖管理器（縮圖格、點縮圖換主圖、✕ 刪除、整批拖放、可同時選多檔）。

### 修掉的 bug

- **`character.create` 不存在** → 宿主半補上這個 op，「＋ 新增角色」現在真的會建卡。
- **`writeSettings` 只認得 `name`/`note`** → 面板設的主圖會被**默默丟掉**
  （看起來像「設了沒生效」）。現在 `assets` 有自己的分支並逐項驗證。
- **刪掉主圖時的邏輯錯誤** → 以前會拿 `null` 去指定主圖而丟錯；
  現在改成「刪掉的正好是主圖時，才把主圖換成還存在的那一張」。
- **上傳後「第一張自動當主圖」永遠不成立** → 判斷順序寫反了（先寫檔才看「本來有沒有圖」）。
- **`art` 計數把資料夾也算進去**（`readdir().length`）→ 改成遞迴數圖片檔。
- **舊版殘留的酒館** → `summary()` 新增 `scaffolded`（有沒有 `tavern.json`），
  面板把它標成「舊版殘留」並在設定頁說明來龍去脈；移除仍然只動清單、不刪檔案。

### 介面變動

- 新增 `lib/assets.js`；`package.json` 的 `files` 要帶上它。
- 新增 RPC：`character.create`、`assets.list`、`assets.write`（二進位）、
  `assets.primary`、`assets.delete`。
- **移除** `GET /api/dsh-tavern/files`（從來沒有被用過，而且它的路徑檢查比新的鬆）。
- `character.list` / `worldbook.list` / `chat.list` 的回應多了 `assets`
  （`{ items, primary, owner }`）；`chat.list` 的每一筆多了 `assetId`。
- 對話名可能含不能當資料夾名的字元（`&`、空白、emoji），所以插圖資料夾用的是
  正規化後的 `assetId`（`assets.js` 的 `assetOwner`），主圖設定則用原始名字當 key。
- 版本標記升為 `tavern-2.2.0` / `tavern-client-2.2.0`；`package.json` 與
  `dsh.plugin.json` 為 `2.2.0`。
- **沒有舊插圖要相容**：`art/` 本來就是空的（沒有任何程式寫過它），
  所以不做舊路徑遷移。舊的 `art/<角色>/*` 檔案仍然留在磁碟上，只是不再被讀取。

### 測試

- `smoke.mjs`：新增第 7～10 項（插圖上傳／自動編號／主圖／讀取／刪除、
  非圖片與路徑跳脫與超大檔的防護、對話室與店面、移除不刪插圖）、
  第 11 項（舊版殘留辨識）、以及第 12 項
  **跨半 op 契約**——把瀏覽器半原始碼裡的每個 `rpc('...')` 掃出來，逐一確認宿主半
  真的有那個路由。這一條就是為了讓「＋ 新增角色」那類 bug 不可能再靜默通過。
- `test-workspace.mjs`：新增第 8～9 項（assetId 正規化與撞名、magic bytes、
  路徑防護、主圖寫得進 `tavern.json` 且清得掉）。
- `test-client.mjs`：新增第 7 項（插圖 UI 的標題／加入按鈕／二進位上傳／拖放區，
  並確認不再引用退役的 `/files` 路由）。

## 2.1.0 — 啟動時什麼都不做，按了才做

### 為什麼

2.0.0 雖然把核心服務都拿掉了，但側邊欄的「酒館街」一掛載就會自己去讀 `tavern.list`。
側邊欄區塊是一直掛在畫面上的，所以那等於「DSH 一開啟這個插件就在做事」——出問題時
**看不出是哪一個動作卡住**。使用者要的是：把動作交回自己手上，按了才動，
這樣壞掉時一眼知道是哪一顆按鈕壞了。

### 改了什麼

- **酒館街預設收合**：沒展開時只畫標題列（啤酒杯 + 「酒館街」+ ＋），
  **一個請求都不送**。按標題列才展開並第一次讀 `tavern.list`。
- 展開後讀取失敗會顯示 `讀取失敗：…`，不會假裝在讀取。
- 酒館列、⋯（設定）、＋（新對話）、對話列、世界書／人物卡／對話紀錄，
  全部維持「按下去才讀」。
- `test-client.mjs` 新增第 2b 項：用 fetch 監聽釘死
  **`apply()` 零請求 → 掛載零請求 → 按「顯示酒館街」剛好一個 `tavern.list`**。

### 介面變動

- 版本標記升為 `tavern-2.1.0` / `tavern-client-2.1.0`；`package.json` 與
  `dsh.plugin.json` 為 `2.1.0`。
- 沒有任何 API 或檔案格式變動：酒館資料夾結構、`tavern.json`、註冊表格式都不變，
  升級後舊資料照樣讀得到。

## 2.0.0 — 砍掉重練：只留 UI 與檔案

### 為什麼

v1 在 macOS 上安裝後 **DSH 完全卡死、開不起來**。v1 的宿主半在啟動時會跟一堆核心服務
打交道（`settings` 命名空間＋自製 schema、`agents` 接管、`agent/request` 覆寫、
`systemPrompt` 注入），彼此糾纏，任何一個卡住就等於整個 `dsh web` 起不來。

所以 v2 的目標很明確：**只留下不會出事的東西**。

### 拿掉的（整個刪除，不是關掉）

- `settings` 命名空間、自製 schema（`lib/schema.js`）與所有參數持久化
- `agent/request` waterfall 覆寫、`systemPrompt` 段落注入、`agents` 接管
- 顯示層正則引擎（`lib/regex.js`）與卡片預覽
- 舊資料遷移、自動認養 `~/.dsh/tavern/`、「預設酒館」、自動建立任何酒館
- 階段 2–5 的佔位面板（對話循環、世界書觸發、立繪、MCP）

宿主半現在**只依賴 `webServer` 一個服務**，其餘全是檔案 I/O。

### 留下的

- 側邊欄的「酒館街」區塊（度量與互動照抄原生工作區瀏覽器：34px 列、hover 才出現的
  ⋯／＋、展開其餘 N 個、可拖曳的分隔線、彩色燈籠與啤酒杯圖示、每間酒館可自訂圖示）
- 中間的設定頁：🏠 這間酒館／🎭 人物卡／📖 世界書／💬 對話紀錄
- **新增酒館＝在選定的資料夾裡建立結構**：
  `characters/`、`worldbooks/`、`chats/`、`art/`、`tavern.json`、`README.txt`
- 人物卡：SillyTavern 信封、未知欄位原樣保留、裸卡與壞卡都處理
- 世界書：原始 JSON 讀寫
- 對話：列出 `chats/<角色>/*.jsonl`，＋ 會寫出帶 SillyTavern 標頭的檔案
- 設定卡片：退避重試、失敗顯示錯誤（不再卡在「工作區讀取中…」）

### 介面變動

- 版本標記：`tavern-2.0.0` / `tavern-client-2.0.0`
- 測試從七支減為五支（`test-schema.mjs`、`test-regex.mjs` 隨功能移除）
- `docs/architecture-seams.md` 刪除（它描述的是已移除的階段 2–5 接縫）

## 1.0.0 — 第一版正式釋出

酒館模式變成獨立的 DSH 插件：側邊欄酒館街、人物卡／世界書／對話的檔案管理、
生成參數與提示詞注入（於每次模型請求生效）、顯示層正則引擎。

（該版本的生成參數／提示詞／agent 相關功能已在 2.0.0 移除。）

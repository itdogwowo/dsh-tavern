# dsh-tavern 交接與計劃書

> **這份文件的用途**：讓一個**完全沒有上下文**的人（或 agent）在隔天、換 session、
> 甚至換機器之後，能夠讀完這一篇就接著做事。
>
> 如果你只有五分鐘：讀 §1、§2、§6、§7。
> 如果你要改程式：§3（程式碼地圖）→ §5（已驗證的事實）→ `implementation-spec.md`。
> 如果你要改設計：`redesign.md`（判斷與理由）→ 這份的 §4（已定案的事）。
>
> 撰寫時間：2026-09-17 傍晚（Windows）。**2026-09-18 在 macOS 上更新過一次**：
> §2（狀態）、§6（環境與操作手冊整節重寫）、§7.6（刪除對話做完了）、§11（檢查清單）。
> 其餘章節（§3 程式碼地圖、§5 已驗證的事實、§7.1–7.4）仍然是 09-17 的內容，
> **但那些結論仍然有效**——它們講的是 DSH 的行為與設計判斷，跟作業系統無關。

---

## 1. 一句話

**dsh-tavern 是 DeepSeek Harness（DSH）上的一個「酒館模式」插件**：
一間酒館＝使用者自己選的一個普通資料夾，裡面放人物卡、世界書、對話、插圖。
它讓你在 DSH 裡用 SillyTavern 格式的角色卡**真的跟角色聊天**，
而角色卡本身就是那個對話的系統提示。

**它為什麼存在**：SillyTavern 有生態（卡、世界書、對話格式）但沒有 DSH 的能力；
DSH 有能力但沒有角色扮演的前台。這個插件是把兩邊接起來，而且**資料是使用者的**
（一個資料夾，帶走就好，可以手改、可以備份）。

---

## 2. 現在的狀態（2026-12-14 更新）

| | |
|---|---|
| 版本 | **2.33.0**（**智能分派**：`dispatch` 節點用一個小模型把玩家輸入按時間順序分給不同角色，角色收到不同提示詞、後面的角色看得到前面的公開回應；設計見 `docs/dispatch-plan.md`）。2.32.0（**新手村試玩＋名稱修正**：介面／文件統一「工作流」；`tavern.demo` 一鍵建立 NPC 村長阿福＋新手村／第一關兩幕＋物品數值＋工作流；設計見 `docs/adventure-console-plan.md` §7）。2.31.0（**文字冒險工作台**：遊玩／導演兩層、舞台 HUD、劇本層 `story.json`、角色資料與物品目錄編輯、執行紀錄 UI、角色單獨交談；設計見 `docs/adventure-console-plan.md`）。2.30.0（**機制插件＋每節點模型**：`plugin` 節點＋`<酒館>/plugins/<id>.mjs`（使用者自寫機制：讀 state／game、回傳文字與變更；契約見 `docs/plugin-plan.md`）；`cast`／`discuss`／`judge`／`system` 的 `config.model`／`config.effort`（不動 profile 預設模型）；三份審計與 P1–P5 路線圖見 `docs/rpg-simulator-plan.md`）。2.29.0（**工作流＝總控台**：🪞 狀態與 🎒 裝備併進 🕸️ 工作流右側面板，節點卡顯示心情／HP／ATK；獨立分頁移除，分頁回到 9 個）。2.28.0（**裝備與數值**：`rooms/<room>/game.json`（物品目錄＋角色 base／裝備／背包／回合效果）、派生值、穿脫守恆、`game` 節點（不呼叫模型）與 🎒 裝備分頁；設計見 `docs/game-plan.md`）。2.27.0（**群像工作流**：角色狀態 `rooms/<room>/state.json` ＋ 🪞 狀態分頁；房間圖 `[[img:檔名]]`；工作流新增 `discuss`（多輪交談）／`judge`（裁定）／`system`（系統角色）／`image`（房間圖）與 `output` 的「一張卡」；設計見 `docs/ensemble-plan.md`）。2.26.1（**酒館街的位置由使用者設定**：第一次是「路徑輸入＋瀏覽＋開始」的表單，標題列永遠有「換位置」；形狀照 `dsh-whim`。2.26.0 是**酒館街＝一個工作區**：第一次設定選一個資料夾當街，所有酒館住 `<街>/taverns/<slug>/`，所有 session 的 `cwd` 都是街——DSH 側邊欄只剩一個分組；既有酒館設定時一次搬入，舊 session 封存。設計見 `docs/street-workspace-plan.md`）。2.25.0（**神經模型可選** small／base／large，全 DSH 共用；換模型＝下載另一檔＋索引重建）。2.24.0（**向量設定層級歸位**：引擎／來源／神經下載搬到 ⚙️ 設定（酒館層），房間分頁只留索引）。2.23.0（**神經引擎改為「按才下載」**：`lib/neural.js` 下載 llama.cpp runtime＋bge-small-zh 到 `~/.dsh/cache`（不進插件包）、本機 `/v1/embeddings`；內建引擎仍是預設）。2.22.0（**向量引擎改成內建**：`builtin-hash-v1` 字元 n-gram 特徵哈希、純 JS、零依賴、免安裝／免 API；外部 OpenAI 相容仍是選項。移除 2.21.1 的 companion 插件——使用者要求單一插件自己具備）。2.21.0（**向量記憶**：`lib/vector.js`＋🔎 向量分頁；embedding 外接（OpenAI 相容）、索引只是 cache、agent 在 `pre-step` 注入檢索片段；設計見 `docs/vector-memory-plan.md`）。2.20.0（**跨房搜尋**：`lib/search.js`＋🔍 搜尋分頁；掃描優先、bigram 索引只住快取（實測見 `docs/storage-benchmark.md`、設計見 `docs/search-plan.md`）。2.19.1（整合 `origin/main` 的 **2.14.1**：模型選單可以捲了；preset 沿用 2.15.0 的 `agentPresets` 名冊註冊。2.19.0 是**世界書補完**：`scanDepth`／`probability`／遞迴掃描；2.18.0 是**回覆格式可以控制了**：標記／引號／括號編輯器＋房間層只蓋模式；2.17.0 是**記憶管理器 v1**：房間層 `memory/*.md`、來源、位置與預算、🧠 記憶分頁；2.16.0 是**每句一檔投影 `rooms/<room>/turns/`**；2.15.0 是 **preset 改成註冊進 DSH 的 `agentPresets` 名冊**。2.14.0 是酒館資料夾＝DSH 工作區。**push 一律要先問使用者** |
| 測試 | `npm test` **十八套全綠**（`verify` / `test-pngcard` / `test-worldbook` / `test-agent` / `test-preset` / `test-samplers` / `test-render` / **`test-memory`** / **`test-search`** / **`test-vector`** / **`test-neural`** / **`test-story`** / **`test-workflow`** / **`test-plugin`** / `smoke` / `test-workspace` / `test-registry` / `test-client`）|
| 架構 | **三個面全部實作完成**：宿主半、瀏覽器半、**Agent 面** |
| 規範 | 12 條（R1–R13），**每一條都有測試釘住** |
| 真聊天 | ✅ 打通了；逐字串流、寫回 `.jsonl`、思考列、換角色換卡都實測過 |
| 安裝 | ✅ `link:` 指回工作區（改工作區＝改插件）。**macOS 這台** |
| UI | **街**＝`main:tavern-street`（牌坊＋左右店面＋中間路面；街骨架 **DSH 原生配色**、店面吃該酒館 `theme.json`；可捲動）＋插件頁的 `plugins.tab` 分頁；**燈籠**（`sidebar.panellist`，id `tavern-street`）是捷徑。側邊欄**不再接管工作區**。酒館頁五個分區：🏠 大廳／💬 包廂／🎭 卡司／📖 藏書／**⚙️ 設定**；房間頁兩層：🎭 遊玩（💬 對話／🖼️ 插圖）與 🎬 導演（📜 劇本／🕸️ 工作流／⚙️ 房間／📖 藏書／🧠 記憶／🔎 向量／🔍 搜尋／📄 檔案）；工作流子視圖：流程／角色資料／執行紀錄（2.31）|
| 儲存 | **一間房＝一個資料夾**（`rooms/<roomId>/{room.json,state.json,game.json,story.json,chat.jsonl,art/,files/,runs/}`），身分是 `roomId`；`room.json` 有 `host`／`cast`／`sessions`。舊 `chats/<角色>/<roomId>/` 由 `migrateLayout()` 一次性搬過來。**2.26 起多一層街**：`<街>/street.json`、`<街>/taverns/<slug>/`、`<街>/.sessions/<id>.json`（綁定指標）。設計：`docs/room-layout.md`、`docs/street-workspace-plan.md`；資料庫／向量決策的實測：`docs/storage-benchmark.md` |
| **工作流** | ✅ **2.31.0 的形狀**：圖的資料層、執行器、畫布（拖拉／拉線／設定／存檔）、**三個子視圖（流程／角色資料／執行紀錄）**、多人房間（`cast`）、**`discuss` 多輪交談**、**`judge` 裁定**、**`game` 裝備與數值**、**`system` 系統角色**、**`image` 房間圖**、`output` 的 **`card` 一張卡**、**run.list／run.read 檢視（2.31）**。還沒做：試跑、執行高亮、工具節點、條件分支。設計：`docs/workflow-plan.md`（圖的合約）＋ **`docs/ensemble-plan.md`**（2.27 的群像層）＋ **`docs/adventure-console-plan.md`**（2.31 的 UI 重整）|
| 酒館 | 一間（使用者自己選的資料夾）|
| 對話框 | ✅ 模型 chip（顯示名稱 ＋ 思考強度）、選單、全新的房也能選（順手開 session）、等級會收斂。**2.6.43** |
| op 命名 | ✅ **只有 `room.*`**（`chat.*` 那六個相容 op 在 2.6.46 拆掉了）|
| 生成參數 | ✅ 溫度／最多 token／**`stop` 序列（有開關）**，房間蓋過酒館。⚠️ **`top_p` 做不到**（DSH 介面沒有它），見 §2.6.48 |
| 回覆格式 | ✅ 指定那一半（2.6.57）＋**編輯器與房間層只蓋模式（2.18.0）**。見 §2.6.57、§2.18.0 |
| **記憶** | ✅ **2.17.0**：房間層 `rooms/<room>/memory/*.md`、`source` 對得上 `turns/` 的 `seq`、位置三種（預設 `in-chat`）、共用預算、🧠 記憶分頁；零模型 |
| **搜尋** | ✅ **2.20.0**：🔍 搜尋分頁（這一間房／整間酒館）、命中列顯示 `seq` 與 snippet、點一下跳到那一則；索引只是 `~/.dsh/cache/dsh-tavern/<酒館>/search/bigram.json`（選用、可丟、過期退回掃描）。**沒有資料庫**。設計：`docs/search-plan.md` |
| **向量記憶** | ✅ **2.21.0／2.22.0／2.23.0**（選用）：🔎 向量分頁；**預設內建引擎**（字元 n-gram 特徵哈希、純 JS、零依賴、免安裝／免 API）；**神經引擎按才下載**（llama.cpp＋bge-small-zh 到 cache，插件不帶權重）；外部 OpenAI 相容也是選項；對話切 400 字塊、增量建索引（hash 沒變不重算）；agent 在 `agent/pre-step` 用最近幾則檢索後注入（失敗安靜跳過）。索引＝`~/.dsh/cache` 的 manifest＋Float32 檔（**不是資料庫**）。官方做法與設計：`docs/vector-memory-plan.md` |
| **DSH 工作區** | ✅ **2.26.0 改成「一個工作區」**：設定過酒館街之後，`tavern.add`／`tavern.create`／`session.bind`／`tavern.workspace` 登記的都是**街**（不是酒館資料夾），session 的 `cwd` 也是街；`street.setup`／`tavern.move` 會先封存舊 session、刪掉舊工作區登記，再搬資料夾與作廢綁定。沒有設定街的舊安裝維持 2.14.0 的行為（酒館資料夾＝工作區）。⚠️ 移除酒館**不刪**工作區，只封存 session |
| **preset** | ⚠️ **2.14.1 改路線**：新版 DSH 的 preset 只認**執行中的 `agentPresets` registry**（`~/.dsh/.agent-presets/` 那份檔案不再被掃，症狀是 `Unknown agent preset: dsh-tavern`）。`preset.ensure` 先 `register()`（冪等、只註冊自己那一個 id）再照舊寫檔案（舊版 DSH 還需要它）。`verify.mjs` 仍禁止動 `select`／`defaultId` |
| 每房設定 | ✅ **2.6.49 才真的生效**（`session.bind` 以前沒轉送 `room`），見 §2.6.49——這一條含工具權限／這一場的指示／生成參數 |
| composer | ✅ 附件鈕、**工具權限 chip**、檔案路徑、模型 chip、計量環、送出（2.6.50）|
| 世界書 | ✅ 位置三個（2.6.59）、房間那一層（2.6.62）、逐書覆寫（2.6.64）、**房間調條目優先序（2.6.71）**、**「✎ 修改」跳到藏書頁（2.6.72）**、**跨輪掃描 `scanDepth`／`probability`／遞迴（2.19.0）** |

> **2.8.0–2.11.0 已實作**（P1–P7）：街頁＋插件分頁、移除側邊欄舊街、`rooms/<roomId>/`
> 佈局與一次性遷移、`room.json` 的 `host`／`sessions`、店面卡、牌坊／左右店面／
> DSH 骨架、房間內換色 preset、每間店的 `shop.json` 招牌／店面樣式、破框與彩旗、邊框形狀與其他店面元素。設計與理由見
> `docs/street-storage-plan.md`。還沒做：舊側邊欄對話列的「分支」還沒搬到房間頁。
> 店面卡（P5）、DSH 配色＋牌坊＋房間換色（P6）與 session 狀態列（P4）都已完成。

### 2.33.0 智能分派（`dispatch`）

使用者：「我大概期待的一個小工具，就是把使用者輸入的操作智能分配到不同角色
當中；我們可以用一個小型的模型來處理，這樣就能夠處理多角色，讓他們能夠按照
時間流程，同角色能夠接收到不同的提示詞。」

- **新節點 `dispatch`（🧭 智能分派）**：`input → dispatch → output`。
  路由器先用一個小模型讀玩家輸入，輸出有 `order` 的分派清單；之後依序呼叫
  各角色的 session，每個角色只收到自己的 `directive`，後面的角色看得到前面
  角色的公開回覆。
- **小型模型**：節點 `config.model`＋`config.effort` 只控制路由器那一顆合成
  session（`__dispatch-<node id>`）；角色的回覆仍然用各自 session 的模型。
  UI 的欄位叫「分派模型」，提示建議揀便宜／細的模型。
- **設定**：`cast`（空＝房員）、`maxSteps`（1–8，預設 4）、`model`／`effort`、
  可選 `prompt` 路由規則。只有一個角色時不呼叫路由器。
- **解析容錯**：接受 `assignments`／`steps`／`tasks`、`directive`／`prompt`／
  `action`／`text`；不認得的角色、空 directive、超步數都丟棄並寫進 run log。
  解析失敗或路由模型失敗 → 退回「完整玩家輸入交給第一位角色」，整輪不中斷。
- **Run log**：`<node>:router`、`<node>:<角色>`、節點摘要三層，看得到每個
  角色實際收到的 prompt 與回應。
- **UI**：工作流「＋ 分派」；設定面板有角色／最多步數／額外分派規則；模型欄
  標成「分派模型」。畫布節點卡顯示角色與 `≤N 步`。
- **不做**：附件不經分派轉送、沒有同時並聯（依 order 序列）、沒有私密可見性
  控制、不自動猜哪個模型是小的、不是條件分支。見 `docs/dispatch-plan.md`。
- 測試：`test-workflow` 6j；`test-client` 9h2、14q；`docs/dispatch-plan.md`。

### 2.32.0 名稱修正 ＋ 新手村試玩

使用者：「工作樓，幫我改回正確的名稱流動的流，然後你嘗試建立一個簡易的遊戲，
例如新手村、一個關卡、一個 NPC、建立一個範圍。」

- **名稱**：介面（分頁、按鈕、提示）、註解、測試與文件裡的「工作樓」全部改成
  **工作流**。`workflow` 內部識別字不變。
- **示範遊戲**：`lib/demo.js`（內容）＋ `TavernWorkspace.installDemoAdventure()`
  （安裝，2.32）＋ `tavern.demo`（RPC）＋ 💬 包廂的「🎲 建立示範遊戲」按鈕。
  - NPC 卡 `村長阿福`（沒有就建；已有就沿用、不覆蓋）；
  - 房間 `新手村試玩`；
  - `story.json` 兩幕：新手村 → 第一關：迷霧林道，active＝新手村；
  - `game.json`：木劍（atk +2）／粗布衣（def +1）／新手藥水（hp +4）＋村長 base
    與背包；`state.json` 的 scene 對齊第一幕；
  - 工作流 `新手村試玩-<room>`（input→cast 村長→output，綁到房間）＋開場白。
  - 「範圍」＝場景的 `cast`／`notes` 標示：新手村有村長、第一關沒有；
    **目前是敘事／提示詞層面的範圍，不是硬性的節點鎖**（見
    `docs/adventure-console-plan.md` §7.2）。
- 建完直接進房；每次按都多一間示範房；不會改既有同名 NPC 卡或既有工作流。
- 測試：`test-workflow` 6f3、`smoke` ⑪、`test-client` 11b；`npm test` 十八套全綠。

### 2.31.0 文字冒險工作台（遊玩／導演＋劇本＋角色資料庫）

使用者要的是「像文字冒險遊戲一樣，可以寫劇本、各角色有自己的小數據庫、也能有獨立的
交互體驗」，並指出 UI 排版與工作流設計令體驗不完整。完整審查見
**`docs/adventure-console-plan.md`**。這一版的落地：

- **房間兩層**：🎭 遊玩（💬 對話／🖼️ 插圖）與 🎬 導演（📜 劇本／🕸️ 工作流／
  ⚙️ 房間／📖 藏書／🧠 記憶／🔎 向量／🔍 搜尋／📄 檔案）。模式由 `ROOM_MODES`
  控制；測試 hook `__setChatTab` 會自動對齊模式。
- **舞台 HUD**（遊玩對話頁上方）：目前章節／目標／現場欄位＋每角色心情、HP、裝備；
  點角色跳到工作流的角色資料。沒資料就不畫。角色版提示詞（`brief`）不含
  梗概／節拍／備註，舞台也不顯示。
- **劇本層**：`rooms/<room>/story.json`（`lib/story.js`）；`story.read`／
  `story.write`／`story.activate`。換幕只 patch `state.scene`（`goal` → `scene.plot`），
  不洗角色狀態。Agent 面 pre-step 依角色／系統注入不同摘要；`judge`／`system`
  另外拿到導演版。
- **工作流三分**：流程（畫布、節點設定、節點面板收在「＋ 加節點」）／角色資料／
  執行紀錄（`run.list`＋`run.read`，逐節點的 in／out／ms／failed）。
- **角色資料庫**：基礎數值（七個常見欄位，`game.write`）、物品目錄新增／修改
  （`game.write`）、從目錄發放物品到背包（`game.apply add`）。
- **角色單獨交談**：多人房輸入框上方選「對話對象」；選角色→直接用他自己的
  session，跳過工作流；兩則訊息帶 `extra.channel`（`chat.jsonl`）；氣泡標
  「· 單獨」。⚠️ 存在同一份檔案，不是加密；其他角色的 session 不會被餵到。
- **不變的硬規則**：零執行期依賴、`inject` 只有 `webServer`、讀取不建檔、寫入走
  宿主半清洗器、版本三面一起改。
- **還沒做**（不要誤讀）：P1 裁定↔數值閉環、P2 條件分支／`onError: stop`、
  P3 `rules.json`、P4 條件進場／自動換幕／關係矩陣、P5 一致性檢查／重播／
  執行高亮；物品刪除與任意自訂數值鍵的編輯 UI。下一階段見
  `docs/adventure-console-plan.md` §5。
- 測試：`test-story.mjs` 新增；`test-workflow` 6f2；`test-agent` 劇本注入；
  `smoke` story.*；`test-workspace` extra.channel；`test-client` 14c／14u／14v／
  14v2／14w／14y／14x／14z。`npm test` 十八套全綠。

### 2.29.0 工作流＝總控台（狀態與裝備併進工作流 UI）

使用者要的是「小數據庫的 UI 應該在工作流裡，而不是獨立分頁；工作流應該是
功能最豐富的反映，會看見人物的各種狀態」。落地成：

- **資料不變**：`state.json`＋`game.json` 仍是那一份「小數據庫」；動的是 UI 位置，
  不引入真正的資料庫引擎（零執行期依賴不變）。
- **工作流頁新增**：上方「本房一覽」（場景＋成員 chips）、節點卡 live chips
  （心情／HP／ATK）、右側面板＝節點設定＋角色一覽＋狀態欄＋裝備欄。
- **移除分頁**：對話頁拿掉 🪞 狀態、🎒 裝備（回到 9 個）；`RoomStatePane`／
  `RoomGamePane` 拆成工作流面板內的區塊。
- 儲存狀態走 `state.write`、穿脫／使用走 `game.apply`，用回傳值即時重繪。
- 測試：`test-client` 14c（9 分頁）、14u（總控台）；移除 14s／14t。
  16 套全綠。

### 2.28.0 裝備與數值（工作流裡的遊戲層）

使用者要的是「建立一個複雜一點的工作流，例如裝備系統，讓它觸發數值加減，
減低上下文丟失、豐富玩法」。落地成：

- **`rooms/<room>/game.json`**：物品目錄（槽位／mods／消耗品效果）＋角色
  基礎值／裝備／背包／回合效果。派生值每次由 `base ＋ 裝備 mods` 算出來，
  不落地，所以脫裝備一定還原；`hp` 夾在 `maxHp`、`gold` 不下負。
- **`game` 節點**（2.28）：`read／equip／unequip／add／use／adjust／check／turn`，
  **不呼叫模型**；複雜流程串多顆。失敗的動作會計入 failed，但下游仍拿到
  「失敗：…」文字。
- **Agent 注入**：角色每一輪讀到自己的裝備／數值摘要，不需要靠上下文記住。
- **🎒 裝備分頁**：派生值、穿脫、使用消耗品、回合效果。
- 示範房「裝備測試」＋工作流 `workflows/裝備與判定.json`：
  `turn → equip 鐵劍 → check atk DC 10 → judge → output(card)`。
- 測試：`test-workflow` 6h、`test-client` 9l／14t、`test-agent` 9a、`smoke` 11l。

### 2.27.0 群像工作流（角色狀態、多輪、裁定、房間圖、一張卡）

使用者要的是「不同角色有不同狀態與想法 → 對使用者輸入作出反應 → 中間裁定
與參數調整 → 最後統一輸出」。落地成四層：

- **狀態**：`rooms/<room>/state.json`（場景＋每個角色的心情／打算／劇情方向／
  信任／flags）。Agent 面在 `pre-step` 把「這個角色現在的狀態」接在最新訊息
  前面（不進系統提示，避免 KV 快取前綴每輪失效）；🪞 狀態分頁可以手改。
- **房間圖**：🖼️ 插圖那一份就是圖庫；模型用 `[[img:檔名]]` 放進回覆，
  渲染期才解析（原文照存）。`image` 節點可以指定或自動挑一張。
- **多輪與裁定**：`discuss` 讓 N 個角色 × R 輪輪流發言（後講的人看得到
  先講的人；內心只有裁定者看得到）。`judge` 讀所有人的內心與狀態、裁定
  實際發生什麼、寫出敘事，並把 `[[state]]` 寫回狀態檔。
- **統一輸出**：`output` 的 `card` 模式＝一則訊息、一張卡、裡面是所有人的
  最後發言；`text` 仍然是一份可讀純文字（匯出／ST／搜尋都讀得懂）。

沒加新節點的房間行為與 2.26 一字不差。測試：`test-workflow` 6e–6g、
`test-client` 9g–9k／14q–14s、`test-agent` 9b、`smoke` 11l。

### 2.26.0 酒館街＝一個工作區

使用者：「現在每一個酒館都是獨立一個工作區，我想改成一開始就設定一個工作區成為
酒館街，然後餘下的酒館全部都在同一個位置開，這樣我方便集中管理。」

- **問題的本質在 DSH 那一側**：工作區的判定是 `cwd` **完全相等**
  （`dsh-workspace`：`attachSession` 直接比字串；沒歸屬的 session 啟動時按 `cwd`
  自動長一個工作區）。所以「一個工作區」只能靠「所有 session 的 `cwd` 都一樣」，
  而酒館又必須住在不同資料夾——結論就是：**街是 `cwd`，酒館是街的子資料夾**，
  再補一份街層綁定讓 Agent 面找回酒館。
- **新佈局**：`<街>/street.json`＋`<街>/taverns/<slug>/`＋`<街>/.sessions/<id>.json`。
  名冊（`~/.dsh/taverns.json`）升到 v2：多一個 `street`，每筆酒館多了 `slug`。
- **新 op**：`street.setup`（第一次設定＋一次搬入）、`tavern.create`（街裡開店，
  只要名字）、`tavern.move`（把街外的店搬進街）。`tavern.add` 保留＝匯入既有資料夾
  （**不搬**，卡片標「街外」）。
- **搬遷**（`street.setup` 的 hooks）：先確認沒有對話在跑 → 封存舊 session →
  刪掉舊工作區登記 → `rename()` 搬進街（跨磁碟區改成複製＋驗證，原資料夾保留）→
   作廢綁定（`.sessions/`、`room.json.sessions`、`chat.jsonl` 標頭的
  `dsh_session_id`）。作廢是必要的：不清的話開房間會拿舊 session 去
  `sessions.create`，DSH 會把舊資料夾 `mkdir` 回來。
- **代價要說清楚**：session 的 `cwd` 不可變，舊對話的模型上下文帶不走。
  對話文字仍在 `chat.jsonl`，但下一次聊天是新的 session（模型不記得搬遷前）。
  街頁的設定畫面與 `docs/street-workspace-plan.md` 都寫了這件事。
- **相容**：名冊沒有 `street` 就完全走舊邏輯（`cwd`＝酒館資料夾、工作區＝酒館資料夾）。
  所以升級本身不會動任何人的資料；搬家是使用者按「設定酒館街」才發生。
- **順手修掉的一個真 bug**：`resolveCardFile()` 以前**只認 `.json`**，而預設的
  老闆娘與匯入的卡都是 **PNG 卡**（提示詞住在 `ccv3`）——於是 Agent 面讀不到提示詞，
  畫面正常但模型只拿到空的人格。現在 `.json` 不存在就退 `.png`，`readCard()`
  用 `readCardFromPng()` 解（test-agent 8b 釘住）。
- 測試：`test-registry` 10／10b（街、收養、搬入、街層綁定）、`test-workspace` 13a
  （搬家作廢）、`test-agent` 8b（街層解析＋PNG 卡）、`smoke` 21（真 HTTP：設定＋
  全部搬入＋開店＋綁定指標＋匯入後搬進街）、`test-client`（設定畫面／新增表單／
  街外卡片）。`npm test` 十六套全綠。
- ⚠️ 宿主半改了：**要重啟 `dsh web`**，再 F5。沒有重啟時街頁只會顯示「讀取失敗」，
  不會弄壞既有酒館。

### 2.19.1 這一輪（整合 `origin/main` 的 2.14.1）

遠端 2.14.1 是**同一件事的平行修法**（preset 走 registry）＋一個本地沒有的修正：

- **模型／工具權限選單不能捲**：面板改成直的 flex、清單給高度來源
  `flex:1 1 auto;min-height:0`。那一段**手動套用到 `lib/client.js`**（本地改過
  同一個檔案，Git 只合得了版本那一行）。
- preset 實作**沿用本地 2.15.0**（`file://` 子外掛、`preset.status` 回報名冊狀態）；
  另外補上 2.14.1 的 `resolve()` 檢查——`register()` 對 mount 失敗不丟錯，
  不看 `broken` 會變成「`preset.ensure` 回成功、開房才爆」。
- 2.14.1 的 `presetDefinition`／`ensureRuntimePreset` 沒有保留（兩份實作會走散），
  歷史說明留在 `CHANGELOG.md`。

### 2.19.0 這一輪（世界書：`scanDepth`／`probability`／遞迴）

照 `docs/worldbook-plan.md` 的順序一次做完前三項（三個都會動 `collectLore()` 的
輸入形狀）。**預設行為不變**：沒有那三個欄位的書照舊。

- `scanDepth`：每條條目自己掃最近 N 則訊息；歷史來自 `session.deriveMessages()`。
  沒有 depth ＝只掃這一輪。
- `probability`：0～100、`useProbability: false` 一律注入、沒有欄位＝100%；
  骰子順序照 ST（先關鍵字再骰）；亂數來源可注入。
- 遞迴：`excludeRecursion`／`preventRecursion`／`delayUntilRecursion`，深度 0～5；
  **預設不開**，只有書裡真的用了旗標才自動 2 層。

**刻意沒做**：`sticky`／`cooldown`／`delay`（要回合狀態側檔）、`depth`（KV 快取代價）。

**四個目標都完成了**（turns 投影 → 記憶管理器 → 回覆格式 → 世界書）。

### 2.18.0 這一輪（回覆格式：編輯器 ＋ 房間層只蓋模式）

使用者：「控制回覆的格式」。

- `render.json` 的三組（`markers`／`quotes`／`parens`）現在有編輯器；以前只能手改 JSON。
  編輯是**草稿**，按「儲存標記與符號」才整份寫入；本機先擋壞值（不送）。
- `room.json` 多了 `renderMode`（`''`＝聽酒館的）。**只蓋模式**，標記／引號仍然是
  整間店的定義。
- 兩邊都生效：提示詞走 `renderDirectiveFor(cardFile, roomRenderModeOf(binding))`；
  解析走 `parseConfigFromRender(..., modeOverride)`——選完**立刻**生效，不必等清單重讀。

**還沒做**（目標清單）：世界書 `scanDepth`→`probability`→遞迴。

### 2.17.0 這一輪（記憶管理器 v1）

使用者：「記憶管理器這些」。

房間頁多了 🧠 記憶：一條記憶一個 `.md`（`rooms/<room>/memory/`），
有 `kind`／`enabled`／`order`／`position`／`source`。**永遠注入**（不像世界書要等
關鍵字），位置與預算跟世界書同一組；三堆共用一個預算，按 `order` 逐條放，
放不下就整條跳過。**插件不呼叫模型**——摘要留給外面的 agent 讀 `turns/`、寫 `memory/`。

⚠️ 兩個要記住的接點：

1. `memory.write` 是整份寫入，但宿主半**先讀舊的再合併**，所以「只改開關」
   送 `{ id, enabled }` 就夠了。拿掉這個合併＝「按一下開關正文就不見」。
2. `useWorldbook: false` 不再等於「不掛 `agent/pre-step`」：記憶也走那條路。
   世界書那一段自己看開關。

**還沒做**（目標清單）：回覆格式 UI 補完（標記／引號／括號編輯、房間層覆寫）、
世界書 `scanDepth`→`probability`→遞迴。

### 2.16.0 這一輪（每句一檔：`turns/` 投影）

使用者：

> 如果需要的話可以直接每句對話變成一個具體的文件

按 📄 檔案 → 「📝 匯出每句一檔」，房間就會多一個 `turns/`：一則訊息一個 `.md`，
front matter 只有原文就有的東西（`seq`／`who`／`role`／`at`），正文一字不動。

⚠️ **它是投影，不是真相**：`chat.jsonl` 不動，`turns/` 可整包刪掉重建；
清舊檔時只認我們的檔名，使用者的筆記不動。

**這一輪的決定**（細節 `docs/turns-memory-plan.md`）：

- **不做迷你 DB**：零依賴硬規則、資料要能帶走／手改、索引不該是真相。
  慢了才做「可丟棄的索引」住 `~/.dsh/cache/`，先量再講。
- 記憶管理器 v1 的設計已經在同一份文件：一條記憶一個 `.md`、front matter 受控方言、
  `source` 對得上 `turns/` 的 `seq`、注入吃世界書同一組位置與預算、**插件不呼叫模型**。

**還沒做**（目標清單）：回覆格式 UI 補完、世界書 `scanDepth`→`probability`→遞迴。
（記憶管理器在 2.17.0 做完了，見上面那一節。）

### 2.15.0 這一輪（酒館模式開不起來的根因：preset 要註冊進名冊）

使用者（2026-11-13）：

> 酒館對話好像有點…佢亦無法啟動。那個酒館模式控制回覆的格式

**根因不是回覆格式，是 preset 根本不存在。** DSH 0.2 把 Agent preset 從
`~/.dsh/.agent-presets/<id>/` 那個資料夾改成 **`agentPresets` 服務名冊上的一列**
（bundle patch 宣告、loader 掛載）；舊資料夾**沒有任何程式在讀**。插件一直只寫舊資料夾，
於是 `session.create({ agentPreset: 'dsh-tavern' })` 找不到 preset ⇒ **開不起來**。

⚠️ 失敗是**安靜**的：舊資料夾存在、內容正確、`preset.ensure` 回 `created`。而回覆格式、
世界書、角色卡提示詞、每房設定**全部掛在那份 agent 面上**——所以使用者只看到
「酒館模式好像沒有作用」。

修法（細節看 `CHANGELOG.md` 2.15.0）：

1. `preset.ensure` 有 `agentPresets` 服務就走 **`register()`**；沒有（舊版 DSH）才退回舊資料夾。
2. 子外掛的 `name` 用 **`file://` 絕對路徑**（`pathToFileURL`）。`register()` 掛載子外掛用的是
   **它自己的 baseUrl**，相對路徑／套件名會走散（嘉立創模式踩過同一條）。
3. `preset.status` 同時回報 `via`／`registered`／`broken`；客戶端在 `ok:false` 時**停下來**
   並說清楚，而不是讓使用者去猜 `Unknown agent preset`。
4. `verify.mjs` 的「不准碰使用者的預設 preset」放寬成「`.select()`／`.defaultId`／
   `remote.settings`／`settings.yaml`」——`register()`／`list()` 是必要的。

**要重啟**：宿主半改了。重啟後第一次開房就註冊，既有對話直接恢復。

**還沒驗到的**：真 DSH 重啟之後的實際開房（這一輪是在離線 fake ctx 上驗的）。
接手的人第一件事是開一間房、送一句，確認 `preset.status.registered === true`。

### 2.6.72 這一輪（房間那一頁的兩個入口）

使用者：

> ▸ 條目，這個按鈕其實可以是跳轉去修改　然後摺疊功能改為整條都可以摺疊

- **整條列**＝展開／收起（看條目、調**這一間房**的優先序）；**「✎ 修改」**＝跳到酒館的
  「📖 藏書」打開那一本（在那裡改標題、關鍵字、`order` 與**內容**）。
- ⚠️ **「✎ 修改」是 2.6.66 做過、2.6.68 拿掉的那一條路**——實作沿用
  `pendingBookOpen` ＋ `bookOpenChannel` ＋ `jumpToBook()`（三件事缺一不可，
  少一件的症状是**什麼都沒有發生**）。⚠️ `pendingBookOpen` **一定要宣告在檔案最前面**
  （`var` 提升只提升宣告；這一型踩過三次，其中一次是整頁白屏）。
- ⚠️ 列上的控制項用 `.dsh-tv-rowCtl`（`display:contents`）**攔掉冒泡**，不然按開關
  會順手把整列展開。**鍵盤**也要能用（`role="button"` ＋ Enter／Space）。
- ⚠️ 折疊箭頭用 `transform` 旋轉，**不是換字**（換字會讓那一格寬度改變 ⇒ 整排左右跳）。

### 2.6.71 這一輪（房間調的是**條目**的優先序——2.6.70 走錯了）

使用者：

> 幫我 完善房間藏書，現在我的處理是希望，酒館有個圖書館，開房間的時候會將所有預設
> 放進去，然後房間自己可以微調修改，**不包括內容只是修改，位置以及優先序**

⚠️ **2.6.70 的第一版做錯了**，使用者在驗收時當場打回來：

> 我看見**世界書裏面有不同的項目設定次序**，我說的是那個，**你獨立給了我另一個次序了**

完整說明在 `CHANGELOG.md` 的 2.6.71。接手的人只要記這**五件**事：

1. ⚠️ **不要自己發明一個新的抽象。** 使用者講「優先序」的時候，畫面上**已經有一個
   叫「優先序」的欄位**（📖 藏書 的條目編輯器，ST 的 `order`）。2.6.70 加的是
   我自己發明的**書層**優先序（一本書一個數字）——他不要那個，整組拆了。
   **要加新的東西之前，先確認他指的是畫面上哪一格。**
2. 現在的槓桿是**條目的 `order`**：`這一間房的覆寫 → 書自己的 → ST 的預設 100`。
   房間那一頁展開「▸ 條目」之後，每一條各有一格。
3. ⚠️ **鍵是 `uid`**（沒有 `uid` 才用 `#<索引>`）。用**索引**當鍵會安靜地錯：
   書裡插一條，整份覆寫就位移到別的條目上。鍵由**宿主半算**（`entryKeyOf`），
   隨 `worldbook.roomEntries` 一起回去——客戶端**不自己推**。
4. ⚠️ **書的檔案一個字都不會被改**（使用者：「不包括內容」）。值住 `room.json` 的
   `worldbookEntryOverrides`，那是**所有房間共用同一本書**時唯一的做法。
5. ⚠️ **那一格永遠是一個數字**（使用者驗收 2.6.70 時的要求）：沒調過就顯示書自己的值、
   **灰色＝書自己的**，**打回那個數字就還原**（刪掉覆寫），**清空 ≠ 0**（清空是不改）。

**這一版還順手保住／補上的三件**（細節看 `CHANGELOG.md`）：

- `patchBook` 的**合併**（以前按一次開關會把「放在哪」一起清掉）。
- `worldbook.position` 收 `null` ＝ **把 `position` 刪掉**（＝回到跟著酒館預設）。
  在那之前畫面上寫著「請自己到原始 JSON 把 position 刪掉」。
- 「書自訂」標籤排到那一排按鈕的**最左邊**（放右端會把整排按鈕推向左邊，實測 57px）。
### 2.6.69 這一輪（房間那一頁的形狀 ＋ 位置優先序反過來）

2.6.60–2.6.68 的內容看 `CHANGELOG.md`（那裡一版一節）。接手的人只要記這**兩件會
推翻舊敘述**的事：

1. ⚠️ **世界書注入位置的優先序改了**（2.6.69）：
   **這一間房對那一本書的指定 → 書自己的 `position` → 這一間房的預設 → 酒館的預設 → `in-chat`**。
   下面 §2.6.59 第 2 點寫的「書 → 酒館」是 2.6.59 當時的樣子（那時還沒有房間層）。
   反過來的原因：房間那一層更窄也更晚決定，而「我在房間可以設定位置」要對**每一本**
   成立——不然書自己指定過的那一本，房間怎麼選都不生效（2.6.67 只好把那一格鎖起來）。
   ⚠️ 只有「這一間房真的指定了那一本書」時才不一樣；沒指定的房間行為一字不差。
2. ⚠️ **房間的 📖 藏書 分頁＝開關 ＋ 位置 ＋ 唯讀的「▸ 內容」**。書名是純文字
   （2.6.66 曾經是「跳去酒館改」的連結，2.6.68 拿掉了；連同 `jumpToBook`／
   `pendingBookOpen`／`bookOpenChannel` 一起）。`test-client.mjs` §4w 把這一頁的
   形狀寫成圍籬——**想加東西到這一頁，先看那一條為什麼紅**。

### 2.6.59 這一輪（世界書的**注入位置**）

使用者看完 `老闆娘/mudr85ml-irox` 那間房的檢查之後說：「這應該是酒館設定不同注入詞的
位置吧，**用戶可以自己設定這本書放在哪裏**」——**完全正確**，而且這一輪推翻了一份舊判斷。

完整說明在 `CHANGELOG.md` 的 2.6.59。接手的人**一定要先知道**這四件事：

1. ⚠️ **`docs/worldbook-plan.md` 原本寫「我們只有一種位置」是錯的。**
   `ctx.systemPrompt.variable()` 的取值函式**每一輪都重跑**（2.6.47 的
   live-reload 就是那個機制的證據）⇒ 系統提示**也是**一個槓桿。現在有三個位置。
2. ⚠️ **預設必須是 `in-chat`**（接在最新訊息前面）——那是 2.6.58 以前的行為，
   所以「沒設定」的既有酒館**一個字都不變**。優先序：
   **書自己的 `position` → `tavern.json` 的 `worldbookPosition` → `in-chat`**。
   ⚠️ **這一條是 2.6.59 當時的樣子**（那時還沒有房間層）。2.6.62 加了房間層、
   **2.6.69 把「房間對那一本書的指定」排到最前面**——現在的完整順序見上面
   §2.6.69。
3. ⚠️ **`system-after` 是唯一有代價的位置**：系統提示每輪變 ⇒ **KV 快取前綴失效**
   （實測 77～82% 的命中率就是靠「只動尾端」換來的）。所以它**不是預設**，
   而畫面上的說明直接寫出代價。
4. ⚠️ **`agent/pre-step` 只接 `in-chat` 那一堆**；`system-*` 走系統提示。
   兩邊都要用**同一份** `collectLore` 的結果，而系統提示那一邊靠一個
   **per-agent 的掃描文字快取**（key 是 agent id——同一份 preset 服務所有
   session，共用一格會讓 A 房的關鍵字觸發 B 房的條目）。

### 2.6.58 這一輪（世界書教的舊寫法 ＋ 探針改成唯讀）

使用者重啟後說：「重啟了這些都是預設的提示詞、世界書用的」。去讀他的酒館才發現
**他早就有一本 `輸出格式.json` 世界書在做同一件事**——`render.json` 的
`structured` 模式與它是**同一個功能的兩種做法**。順手抓到兩件事：

1. ⚠️ **`data`／`choices` 的舊寫法一律降級成旁白。** 他的世界書教的是
   `{"kind":"data","text":"時間：晚上十一點\n心情：疲倦"}`（內容在 `text` 裡、
   用 **JSON 轉義的 `\n`** 分行）。2.6.57 只認 `rows`／`items` ⇒ 永遠
   `missing-rows` ⇒ 畫面上一行**夾著看得見的 `\n`** 的文字，而不是一張表。
   修法兩處：`parseDataRows()`／`parseChoices()` 要**同時認真的換行與字面上的 `\n`**；
   `parseStructuredLine()` 要**先試 `rows`／`items`、再試 `text`**。
   > **教訓**：修格式問題之前**先看使用者手上真正的樣本**——我照著自己寫的指令修，
   > 只修了一半，而所有測試都是綠的。
2. ⚠️ **`verify-stop.mjs` 的第一版有副作用**（已改成完全唯讀）。見下面的 `fetch` 那一條。

⚠️ **還有一件還沒決定的事**（要問使用者）：**格式指令現在有兩個來源**——
他的世界書（`constant`、position 4、在**訊息**裡）與 `render.json` 的系統提示指令。
兩者同時開著時會給模型**兩份規格**（例如 `data` 一邊說用 `text`、一邊說用 `rows`）。
兩邊都吃得下，但「一個東西兩個來源」違反這個 repo 的既有規矩。

⚠️ **`fetch` 的已知現象**（寫驗證腳本前先讀）：用 **Node 的 `fetch`（或 `node:http`）
送帶 body 的請求到 `dsh web`，body 到不了宿主半的路由**——宿主收到空的，
於是 `writeSettings({})` 靜靜地更新 `updatedAt`、什麼都沒改，而**沒有任何錯誤**。
`curl` 與 PowerShell 正常。成因未查明（不是 `Content-Encoding`，undici 會自己解 gzip）。
**要寫入就用 `curl` 或 PowerShell。**

### 2.6.57 這一輪（回覆格式的**指定**那一半 ＋ stop 開關）

使用者：「回覆格式 §9…也要設定」＋「**我記得之前的要求是回覆的時候已經是指定的 json
格式，而不是我們現在靠後期解碼**」＋「剛才的設定是要成為一個開關的」。
完整說明在 `CHANGELOG.md` 的 2.6.57。接手的人**一定要先知道**這四件事：

1. ⚠️ **我們一直只有「解碼」，沒有「指定」。** `parseStructuredLine`／
   `parseMarkedRegions` 早就寫好了，但**沒有任何提示詞告訴模型要那樣寫**——
   所以永遠是「模型寫小說、我們在後面猜」，而 `choices`／`data`／`thought`／
   `panel`／`title` 這五種 kind **一次都沒有出現過**。
   這一輪補的是前半段：`<酒館>/render.json` → `lib/render.js` →
   `renderDirectiveFor()` → 系統提示。
2. ⚠️ **`plain` 是預設，而且它「一個字都不加」**。那不是保守，是「這一版上線時
   既有使用者的提示詞一個字都不變」的實作方式。**不要為了「一致性」讓 plain 也講一句。**
3. ⚠️ **只有 `marked` 模式把標記交給解析器**（`parseConfigFromRender`）：
   `structured` 模式下模型吐了 `<台詞>` 代表它**走樣了**，我們應該看見那些角括號
   （`unknown-tag` 也會回報），不是默默畫成台詞。
4. ⚠️ **`data`／`choices` 的內容不在 `text` 裡**（在 `rows`／`items`），而
   `parseStructuredLine` 以前對每一行都要求 `text`——所以**那兩個 kind 從第一天起
   就不可能解析成功**（症狀：畫面上是一整行原始 JSON）。現在它們走自己的欄位。

順手抓到的兩個實測坑（都留了註解）：
- **`var` 的提升只提升宣告、不提升值**：`PARSE_DEFAULT_CONFIG` 被搬上去用、
  宣告還在下面 → 模組執行期 `undefined.quotes` → **整個 client bundle 白屏**。
- **`includes('dsh-tv-dataBar')` 也會命中 `dsh-tv-dataBarFill`** → 一條進度條被算成兩條。

⚠️ **這一輪動到三個面 ＋ 一個新檔（`lib/render.js`）→ 要重啟 `dsh web`**（見 §11）。

### 2.6.56 這一輪（`stop` 序列：第二種**形狀**）

`plan.md` §8 上「DSH 支援它、但不在要求裡」的那一條（使用者挑的）。
完整說明在 `CHANGELOG.md` 的 2.6.56。接手的人只要記這五件事：

1. ⚠️ **它是閘門，不是旋鈕。** 模型吐出其中任何一個字串就停，而且那一串
   **不會出現在回覆裡**。角色扮演最實用的用法是**擋住模型替你說話**。
2. ⚠️ **形狀與前兩個不同（清單 vs 數字），所以「前兩個會過」不能推論它也會過。**
   三個地方各有一條只有它才會踩到的規矩：
   - 「沒有設定」**有兩種寫法**（`null` 與 `[]`）→ 存檔統一成 `null`。兩種並存
     會出現「這一間是空的、那一間是沒有」的假區別，而那個差別決定要不要退回酒館那一組。
   - `samplerRequestFields` 要**同時**檢查「不是 null」與「長度 > 0」——空陣列漏出去
     ＝一個「裡面沒有東西的 stop 欄位」。
   - 上限不是範圍而是**數量與長度**（`STOP_LIMITS`：16 個／64 字）。
3. ⚠️ **拆行是宿主半的事**（`normalizeStop()`）。客戶端把 `<textarea>` 的整段文字
   **原樣**送出去——兩邊各拆一份就會出現「面板預覽一種、實際送出另一種」。
4. ⚠️ **`stop` 也是「房間蓋過酒館」，不是兩層聯集。** 聯集在這裡其實說得通，
   但那會造出一個**只有這個欄位才有的規矩**——`resolveSamplers()` 存在的全部理由
   就是「同一條規則只有一個來源」。要改的話那是一個獨立的決定（改函式＋改測試＋改文案）。
5. ✅ **順手拆掉一個「只改一邊」的溫床**：`writeSettings` 與 `writeRoom` 原本各有一份
   一模一樣的 sampler 迴圈，現在共用 `applySamplerPatch()`。加第三個欄位時那個形狀
   就會咬人——漏掉酒館那一半的症狀是「酒館層存不進去、房間層可以」。

⚠️ **這一輪動到三個面 → 要重啟 `dsh web`**（見 §11 的重啟後驗收清單）。


### 2.6.55 這一輪（刻度寬度：**去量原版，不要自己發明**）

使用者：「還是覺得原版的比較好，你去看一看原版是怎樣做的」。

⚠️ **這一輪的方法比結論重要。** 2.6.53 我讀原版的 CSS／JS 推論；2.6.54 我**自己
發明**了一階「隔壁＝18px」（原版沒有），使用者一眼看出不對。2.6.55 改成
**直接打開使用者自己的 DSH 對話量那條刻度**（13 輪、非酒館），量到：

| 第幾輪 | 寬度 | 顏色 | class |
|---|---|---|---|
| 1–8 | **8px** | `rgba(0,0,0,.16)` opacity .6 | `markUnloaded`（內容還沒載進來） |
| 9–12 | **12px** | `rgba(0,0,0,.16)` | `mark` |
| 13 | **20px** | `rgb(15,17,21)` | `markActive` |

`--turn-natural-height=132px`、pitch `0,10,…,120` → 132 ＝ (13−1)×10+12
（**2.6.53 的算式是對的**）。使用者講的「坡度」就是 **8→12→20 的交接處**。

**酒館只有兩階（12／20）是對的**，不是漏做：第三階是「未載入」，而酒館一次讀完
整份 `.jsonl`、每一則都畫出來——**沒有那個狀態**；一份全部已載入的對話在原版裡
也正好只有兩階。要真的做出第三階，得先做「只渲染最近 N 輪、舊的點了才載」。

> ⚠️ **教訓（第二次同型）**：`plan.md` §2.6.41 的「能讀原始碼就不要猜」講的是
> 讀**原始碼**；這一輪更進一步——**能在畫面上量的就去量**。
> 原始碼只寫「有哪些 class」，實際用哪一個、長什麼樣，要**在真的介面上量**才知道。
> 我連續兩輪都是靠推論，兩輪都被使用者打回來。

### 2.6.54 這一輪（刻度的三層長度：**已於 2.6.55 移除**）

使用者：「還有一個小細節就是坡度，選中的那個和他旁邊的那個長度和最短的，有三層的」。

> ⚠️ **這一輪的做法是錯的，2.6.55 已經改掉。** 我當時只讀了原版的 CSS／JS，
> 推論「三階是狀態」，然後**自己發明**了一階「隔壁＝18px」——原版沒有那一階。
> 保留這一節是為了留下教訓：**不要發明，去量。**

⚠️ **先分清楚「原版有」與「我們加的」**——這一輪是**故意不照原版**，所以更要寫下來：

- **原版**：DSH 的四個寬度是**狀態**（`markUnloaded` 8px／`mark` 12px／
  `markPreview` 18px 滑過／`markActive` 20px）。酒館**沒有「未載入」這一種狀態**
  （訊息全部從 `chat.jsonl` 讀進來），所以 8px 那一階在酒館裡沒有誠實的意思——不做。
- **我們加的**：使用者要的是**坡度**，所以做成「離當前那一輪的距離」三階：
  0 → 20px／1 → 18px／≥2 → 12px。**三個數字都是 DSH 自己的**，
  只是把 `markPreview` 那一級借來當「隔壁」。顏色同樣三階
  （DSH 自己也是三階色梯，只是它綁狀態、我們綁距離）。

⚠️ 「隔壁」的判定是 `Math.abs(diff) === 1`：寫成 `<= 1` 或 `!== 0` 會讓整條都是
18px（坡度消失，變成兩階）。測試 4q 釘住這一條與「單調遞減」。

### 2.6.53 這一輪（刻度的間隔：**原版是固定 10px，不是迷你地圖**）

使用者：「你再檢視一下現在間隔太遠了，你自己看看原版的邏輯」。

⚠️ **這是「照著感覺做」與「讀原版」的差別，值得記住。** 2.6.52 我把刻度做成
**按內容比例縮放的迷你地圖**（`offsetTop / scrollHeight * 可見高度`）——6 輪散在
517px 上、每 87px 一個。回去讀 `dsh-client-ui-chat/lib/client.js` 才看到：

```js
const TURN_SPACING_PX = 10;   // Fixed pitch between neighbouring marks
itemPosition(index) = index * TURN_SPACING_PX
```

**固定間距**，跟內容多長無關；框高夾成 `min(自然高度, 可用-64, 420px)`，
輪數多時原版用一個同步捲動的內層 scroller 讓當前那一輪留在視野裡。
這個 repo 用等價的**位移**取代那一層。

> **教訓**：`plan.md` 早就寫著「**能讀原始碼就不要猜**」（§2.6.41 的度量表那一條），
> 我這一輪還是先用「看起來合理」的做法做了一版。**畫面上的東西都有原版可以讀**
> ——抄數字之前先抄算式。

順手抓到的第二個不一致：跳過去留 8px、但「哪一輪是當前」容差只有 4px
→ 點第 2 輪之後刻度還亮在第 1 輪。兩個數字現在共用 `TURN_JUMP_GAP_PX`。

### 2.6.52 這一輪（輸入框沉底 ＋ 右邊的輪次刻度）

使用者：「對話框區域可以沉底現在,不好看」＋（貼 DSH 的 `.eGxaPq_marks`）「還有這個工具」。
完整說明在 `CHANGELOG.md` 的 2.6.52。要記得的兩件事：

1. **`.dsh-tv-chatBody` 沒有 `flex`、`.dsh-tv-chatLog` 有 `max-height:52vh`**
   → 訊息區永遠只用到半個視窗、輸入框不貼底。修法是訊息區 `flex:1`、
   輸入框與統計 `flex:none` 收尾，而且**只加在對話分頁**
   （`dsh-tv-mapBodyFill`）——另外三個分頁是長表單，要留著外層捲動。
2. **輪次刻度（`turnRail()`）有三個純排版的坑，三個都只有真瀏覽器看得到**：

   | 版本 | 做法 | 量到的結果 |
   |---|---|---|
   | 1 | `position:absolute` 放進 `overflow:auto` 的訊息區 | 跟著內容捲：`scrollTop=900` 時跑到 `-769..-263` |
   | 2 | 照 DSH 用 `position:sticky` 插槽 | 插槽排在**最後面**→ 只有捲到底才黏得住（`1560..2077`） |
   | 3 | 外面包一層**不捲動的定位容器** | 三個 scrollTop 都是 `125..643`（釘住）✅ |

   ⚠️ **「絕對定位在捲動容器裡會跟著捲」這一條要記住**——下次任何浮層／疊層
   放進 `.dsh-tv-chatLog`（或任何 `overflow` 不為 visible 的祖先）都會踩到。
   浮層的定位祖先必須是**不捲動的那一層**。

### 2.6.51 這一輪（浮層出界：**用什麼當邊界**）

使用者：「選單框出界不在 windows 中」。2.6.50 的工具權限選單只看得到一半——原因
是**兩顆 chip 在相反的兩側，選單卻用了同一條定位規則**（左邊那顆照抄了右邊那顆的
`right:0`，於是往左長出主面板，被 `.dsh-tv-mapBody` 的 `overflow:auto` 裁掉 133px）。

> ⚠️ **這一輪真正的教訓是「量什麼」。**
>
> 我上一輪的驗證說「在視窗內 ✅」——因為我拿 `getBoundingClientRect()` 對**視窗**比。
> 但浮層真正的邊界是**最近的捲動祖先**（`.dsh-tv-mapBody`，`overflow:auto`）。
> 面板可以「在視窗內」卻同時「在容器外」，而且 `scrollWidth === clientWidth`
> 的時候連捲都捲不到——就是**永久看不到**。
>
> **驗證浮層的固定做法**（下次照抄）：從面板往上找第一個
> `getComputedStyle(node).overflow !== 'visible'` 的祖先，拿它的 rect 當邊界，
> 四個方向各算「被裁掉幾 px」，**全部 0 才算過**。這一輪用同一支把五個浮層都量過了
> （另外四個都是 0）。
>
> 這一條與 §7.7 那三個 CSS／DOM 坑同一家族：**排版的事只能量，不能推**。

### 2.6.50 這一輪（composer 的工具權限 chip）

使用者貼了 DSH composer 的 `.uV2eYG_tools`（`+指令`／`📎`／**訪問模式**）說
「這個區域還未做完」。**做的是酒館自己的工具權限，不是 DSH 的訪問模式**——
兩者是不同的軸（訪問模式＝沙箱邊界＋要不要問你；酒館的工具權限＝**模型看得到
哪些工具**），疊在一起會變成兩套看起來很像、效果不同的控制項。
完整說明在 `CHANGELOG.md` 的 2.6.50。

⚠️ **兩個在真瀏覽器上才抓到、離線測試不會抓到的东西**（下次做 UI 要記得）：

1. **`IconCheck` 根本不存在。** 這個 repo 的圖示慣例是「先找 `PRIMITIVES` 的
   共用圖示、沒有才退回字元」——**不可以憑印象 `React.createElement(IconXxx)`**。
   差一點送出一個 render 期丟錯（症狀是**整個 main 面板消失**）。
2. **「改回去」改不回去。** `setRoomTools` 拿 `selected.allowTools`（`room.list`
   的**舊快照**）當「目前的值」，所以 `A → B → 點回 A` 時 `value === previous`
   成立 → 被當成「點已經選中的那一個」→ **不送請求**。畫面顯示 A、磁碟上是 B。
   **教訓：狀態的基準要用「畫面顯示的那一個」（`chat.xxx`），不是讀取當下的快照。**

### 2.6.49 這一輪（每房設定從來沒有生效過）

**這一輪是被「真的去驗收」逼出來的。** 重啟後跑 §11 的三條，第三條只對了一半
（`maxTokens` 到了模型、`temperature` 沒有）——追下去發現根本不是生成參數的問題。

⚠️ **症狀**：每一筆 session 綁定的 `room` 都是空的、`chat` 放的是**顯示名稱**，
而房間資料夾是 **id**。所以 agent 面的 `roomJson()` 永遠找不到 `room.json`。
完整說明在 `CHANGELOG.md` 的 2.6.49。接手的人只要記這四件事：

1. ⚠️ **`room`（id）與 `chat`（顯示名稱）是兩個欄位，不是同一個東西的兩種寫法。**
   `room` 是**身分**（agent 面靠它讀 `room.json`）；`chat` 是人看的名字（清單比對用）。
   客戶端 `ensureChatSession` 現在收五個參數：`(tavernId, character, room, name, root)`。
2. ⚠️ **`session.bind` 一定要轉送 `args.room`**，而**蓋標頭要用 `record.room`**
   （`stampChatSessionId` 走 `resolveRoom`，**只認 id**——傳顯示名稱它會丟錯、
   被 `catch` 吃掉，於是 `chat.jsonl` 的 `dsh_session_id` 從來沒被寫進去過）。
3. ⚠️ **兩個生產者要送同一種形狀。** 這一輪的根因之一就是「`ensureChatSession`
   送顯示名稱、分支那一條送房間 id」——各送一種，讀的那一端只好兩種都認，
   而相容層**只寫了一邊**（`boundSessionId()` 的註解早就描述過兩種形狀）。
4. ✅ **舊綁定會自我修復**：反查到「有 `chat` 沒有 `room`」時照樣回復（不重開，
   重開會斷掉 session），但順手補一次帶 `room` 的綁定。不必寫遷移腳本。

> ⚠️ **這一輪最貴的教訓**：**測試要用「客戶端真的送出去的形狀」，不是我自己發明的形狀。**
> `smoke.mjs` 送 `chat: <房間 id>`、`test-agent.mjs` 寫 `room: <id>`——兩個都「對」，
> 但都不是真實世界那一組，所以四個功能一起壞掉而十套測試全綠。
> **修法是讓房間 id 與顯示名稱在測試裡刻意不一樣**（`m1k3x9-a7f2` vs `夜晚`）
> ——兩者相同就驗不出「有沒有送錯那一格」。
> 這是 §5 第 5 條（「照型別推會錯，而且都是無聲的」）的第二次現形。

### 2.6.48 這一輪（生成參數：溫度／最多 token）

使用者選的是「生成參數（溫度、max tokens、**top_p**）」。前兩個做好了，
**第三個做不到，所以刻意沒做**——理由與做法在 `CHANGELOG.md` 的 2.6.48。
接手的人只要記這四件事：

1. ⚠️ **DSH 沒有 `top_p`，而且是它刻意拿掉的。** `LlmCallConfig`
   （`dsh-llm/lib/types/call-config.d.ts`）只有 `provider`／`model`／
   `reasoningEffort`／`temperature`／`maxTokens`／`stop`，而 `dsh-llm/README.md:154`
   把它寫在「Known limitations and deferred work」裡：
   > **`GenerateOptions` sampling is `temperature`/`maxTokens`/`stop` only**
   > — no `tool_choice`, `top_p`, or penalty fields

   旁邊掛的設計註記叫 **`drop-inert-request-knobs`**（拿掉沒有作用的旋鈕）——
   所以「做一個存得起來、送不出去的參數」正是 DSH 自己判定要避免的事，我們同一條理由。
   理由留在四個地方（`lib/samplers.js` 檔頭、`test-samplers.mjs` 第 6 節、
   `test-client.mjs` 4m⑥、`CHANGELOG.md`）。
   **`stop` 是支援的但沒做**（不在要求裡）。
2. ⚠️ **兩層的預設都是「沒有設定」**（`null`），所以這一版上線時**既有對話的行為
   一個字都不變**。我們沒設定時就**不碰 DSH 的決定**。
3. ⚠️ **`agent/request` 是 waterfall，`next()` 一定要呼叫而且只呼叫一次**
   （形狀抄 `dsh-agent/lib/index.js` 的 `installModelSelection`）。跳過它＝把 DSH
   自己的模型選擇吃掉，症狀是「選了模型卻沒生效」。
4. ⚠️ **`tavern.json`／`room.json` 刻意不快取**。mtime 的解析度比「按兩次儲存」
   還粗，快取會產生「這一輪沒生效、下一輪才生效」——**這是測試抓到的**
   （`test-agent.mjs` 第 11 節連續寫兩次就會紅）。

### 2.6.47 這一輪（persona **從來沒有生效過**）

使用者要的是「使用者人設 persona（`{{user}}` 由使用者自己填）」。查下去發現
**這一條一個版本前就寫好了**（2.6.5），`§8` 甚至還寫著「persona：沒做」。
但**它一直是死的**：`lib/agent.js` 的 import 少了 **`dirname`**，於是
`tavernField()` 每一次都丟 `ReferenceError`、被 `try/catch` 吃掉、永遠回空字串
——**整條 `tavern.json` 的讀取路徑都是死的**（`userName`／`userPersona`／
`tavernPrompt`／`allowTools` 全部）。

修好之後又抓到三個真的壞掉的地方（persona／店規／房間指示沒換巨集、
`readCard` 的快取鍵沒把名字算進去、`{{char}}` 有兩個算法）。
完整說明在 `CHANGELOG.md` 的 2.6.47。

> ⚠️ **教訓（這一輪最貴的一條）**：`node --check` **只看語法**——`dirname` 是
> 執行期才爆，而那個 `catch` 是刻意寫的（設定讀不到不該讓一輪對話失敗）。
> 「刻意的容錯」＋「沒有測試」＝**安靜的死亡**。這與 2.6.44 的 `ensureTheme()`
> 同一型。**每一個「我們刻意不丟錯」的分支都要有一條測試餵它壞資料。**

### 2.6.46 這一輪（6b 收尾）

`plan.md` §2b 那張表上唯一還標著 ⏳ 的一項：拿掉 `chat.*` 那六個相容 op。
完整說明在 `CHANGELOG.md` 的 2.6.46。要記得的兩件事：

1. **`room.messages`／`room.append` 現在會先 `resolveRoom`**——那是把舊行為帶過來，
   不是新功能（少了它，6b 就不是純改名，而是順手改了一個錯誤路徑的語意）。
2. **`smoke.mjs` 12b 有三個方向**：`chat.*` 回 `unknown op`、**掃客戶端原始碼**
   確認沒有人還在送舊名字、`room.*` 八個都還在。第二個才是安全網——「宿主半拆了、
   客戶端還在送」的症狀是**按了沒反應**，不是紅字。

### 2.6.45 這一輪（PNG 卡直接就是卡）

使用者：「提示詞住在 PNG 裡，我這裡指的是**酒館角色卡的寫法**」→
「PNG 卡直接就是卡（讀得到、寫得回去）」。完整說明在 `CHANGELOG.md` 的 2.6.45。

1. **`characters/<id>.png` 是第一級的卡**：`cardFileOf(id)` 是唯一判斷點
   （`.json` 優先，其次 `.png`），`listCharacters`／`readCharacter`／`writeCharacter`／
   `deleteCharacter` **全部走它**——所以「寫回同一種形式」是一條規則，不是四處各自判斷。
2. ⚠️ **`replaceCardInPng()` 是必需的，不是重構**：`writeCardIntoPng` 是「接上去」，
   而讀取端 `ccv3` 優先 → 對已經有 `ccv3` 的圖再寫 `chara`，**讀回來還是舊的**
   （改了卡、看起來成功、其實沒生效）。測試同時釘「卡片區塊只有一個」與
   「非 tEXt 位元組完全相同」。
3. **卡片本體就是立繪**：`describeEntityAssets('character', …)` 把它當成
   `source: 'card'` 的項目**加在最後**（既有插圖永遠優先），走新的
   `/api/dsh-tavern/card/<id>` 路由；客戶端因此不必為 PNG 卡多寫一條路徑，
   而它在插圖管理器裡**沒有刪除鈕**（那不是 `art/` 底下的東西）。
4. **匯入不轉檔**：PNG → 位元組原封不動存成 `characters/<id>.png`（不再寫 `originals/`
   與 `art/`）；**撞名自動編號**（照 ST 的規矩，那是使用者的檔案）。
5. **新建酒館的預設老闆娘就是那張 PNG 卡**（逐位元組複製出貨檔）——「提示詞住在 PNG 裡」
   在預設角色上也是真的，不是只有匯入的卡。
6. ⚠️ 血的教訓：`README_TEXT` 這個 template literal 裡**不可以出現反引號**
   （我寫了 `` `.json` `` → 整份 `workspace.js` 語法壞掉，`verify` 的
   「host 半可 import」第一個紅）。要標記檔名就用「」或直接寫。

### 2.6.44 這一輪（新酒館／新房間的預設 ＋ 裝修接回來）

使用者：「我們不是應該有一個新房間預設的嗎？還有就是酒館老闆娘應該也有一個預設，
他連同圖片也一起是預設的，留意他的提示詞要寫進 PNG 卡片當中」
＋「我的意思是新酒館和新房間都應該要有一個預設，預設 css、預設卡片」。

**一句話**：新建酒館現在是「一位有臉的老闆娘 ＋ 兩本世界書 ＋ 一間可以直接聊的房間
＋ 一份裝修範本」，而 `theme.json`／`custom.css` 也終於真的會生效了。

1. ⚠️ **`ensureTheme()` 從來沒有被呼叫過** → `theme.read` → `applyTheme` →
   `applyCustomCss` 整條鏈是死的：`theme.json` 改了沒反應、`custom.css` 那一層
   `<style>` 永遠是空的。**純函式測試全綠、宿主 op 也在，只有「有沒有人呼叫」沒被釘住**
   （當時的驗證是「在 devtools 手改 token 那一層」，證明的是 CSS 變數會生效）。
   現在兩個地方呼叫（`ensureTheme` 自己按酒館 id 去重）：`TavernStreet` 的清單讀完
   （比主面板早）＋ `loadTavernData`（`tavern.list` 回來就套）。
   測試：`test-client.mjs` 14k 掃「`ensureTheme(` 至少兩個呼叫點」——**這一條要留著**。
2. **預設角色＝出貨的 PNG 卡**：`seedDefaultCard()` 讀
   `samples/characters/老闆娘.png` 的 `ccv3` 產生 `characters/老闆娘.json`，
   並把同一張 PNG 複製成 `art/characters/老闆娘/老闆娘.png`（主圖）。
   → **提示詞只有一份真相（卡片）**，而且預設角色有臉。
   ⚠️ 出貨檔不在時退回 `defaultCharacter()`（純資料、沒有圖），**不可以讓新增酒館失敗**。
   `package.json` 的 `files` 已補 `samples/characters/老闆娘.png`，`verify.mjs` 盯著它
   （漏掉在 `link:` 安裝時完全看不出來）。
3. **預設房間**：`seed()` 順手 `createRoom(老闆娘, '')` ＋ 把 `first_mes` 寫成第一則訊息。
   ⚠️ **只有「這一輪真的建了老闆娘」才建房間**（`seedDefaultCard()` 回 `null` 就跳過）
   ——既有的資料夾（使用者自己的角色）不會被塞一間房。
4. **`custom.css` 範本**（`CUSTOM_CSS_TEMPLATE` 住在 `lib/theme.js`）：整份註解掉、
   代價零，但把常用類別列出來（含 `.dsh-tv-modelRoot`／`.dsh-tv-modelCell`／
   `.dsh-tv-attachBtn`…）。**只在新建時給**。
5. `README.txt`（酒館資料夾裡那一份）改成房間＝資料夾的現況 ＋ `files/` ＋ 裝修。
6. ⚠️ **`theme.write` 是「整份寫入」不是 patch**（`writeTheme(patch)` 用 patch 蓋掉整個
   theme）。目前**沒有客戶端呼叫者**，但接設定頁之前要先處理，不然會把沒送的 token
   全清掉——驗證時就踩到一次（先寫 `radius-md`、再寫一個打錯的 key → token 變成 `{}`）。

**驗證方式（這一輪的做法，日後照抄）**：**不要動使用者的酒館**——用 `tavern.add` 開一間
暫時的酒館（放在 temp），量完 `tavern.remove` ＋ 刪資料夾。離線的 seed 檢查則直接用
`node` 開一間 temp 酒館（`TavernWorkspace(root).seed()`），看回報清單與 `summary.counts`。
實測：`custom.css` 的 `.dsh-tv-bubble{border-radius:3px}` → 兩顆氣泡 **3px**；
`theme.json` 的 `radius-md:18px`／`accent:#3ec46d`／`style.bubble:"tail"` →
**18px／#3ec46d／`--dsh-tv-bubble-tail: block`**。

### 2.6.43 這一輪（對話框：模型與思考強度）

使用者：「我們先完成了對話框吧，現在的選擇模型，思考強度這些還未做好」。
完整說明在 `CHANGELOG.md` 的 2.6.43；這裡只留**接手的人一定要知道的事**：

1. ⚠️ **第三次空白頁的兇手抓到了**：chip 的 `title` 從 `route.provider` 讀欄位，
   而 `modelCurrent` 有值、`route` 是 `null` 是常態 → render 丟錯 →
   `slot entry crashed in 'main'`。**點開選單就會踩到**（`loadModels()` 當時會把目錄
   default 寫進 `modelCurrent`）。兩個原因都拆了：title 只從 `selection` 取值、
   目錄 default 有自己的格子（`chat.modelDefault`，只當最後一位後備）。
   → **`plan.md` 舊版那句「進房那條 effect 裡不要再塞新的非同步讀取」是誤診**，
   真正的原因是這條 null 讀取；目錄現在可以在 `loadUsage` 順手讀（只讀一次）。
2. 「現在選什麼」**讀 session 的 `modelSelection` 投影**（跟 DSH 自己的 chip 同一份）：
   `ctxRef.get('sessions').binding(sessionId).session.projections.faceOf('modelSelection')`
   → `getSnapshot()` → `next ?? lastUsed`。**整段包 try/catch**，讀不到就退回
   `usage.route`（它是選配來源，不可以弄倒頁面）。
3. 等級的規則**照 DSH 抄**（`choices`／`currentChoice`／`effectiveEffort`／`effortChoices`）：
   只挑模型時「保留目前那一級，不合法就用新模型的 `defaultEffort`」；
   「提供方預設」只在模型**沒有** `defaultEffort` 時出現；
   **沒有 `reasoning` 這一層**的模型連 chip 上那一格都不顯示。
4. 全新的房要能選 → `sessionForModelPick()`：沒有 session 就順手 `ensureChatSession`
   （房間 ↔ session 一對一，模型選擇記在 session 上，不開就沒地方記）。
5. 選單對齊 chip 的**正確做法**：面板是卡片的子節點，用
   `right: 卡片右緣 − chip 右緣`。**不要 portal、不要 fixed**（那兩招都試過、都會看不到）。
6. 純函式全部搬到**模組層級**（`modelKeyOf`／`effortOptionsOf`／`resolveEffortFor`／`chipTextOf`…），
   測試出口是 `__model`——它們原本住在 render 裡，在那裡出錯的代價是整頁消失。
7. **UI 照 DSH 的 `ui-model-selection` 逐項對齊**（使用者貼了那顆 chip 的 DOM 說
   「他的 ui ux 做得比較流暢」）。要動這一塊之前**先讀它的 `client.js`**，重點事實：
   - chip ＝ `root`（`position:relative`）裡面包 `trigger`：**圖示 ＋ `triggerLabel` ＋
     `triggerEffort` ＋ chevron**；`title` ＝ `模型名 · 等級`；`aria-label` ＝
     「選擇模型，目前 X，推理等級 Y」。
   - 選單**兩層**（`pane`）：root 是兩列 `_cell`（模型／推理等級，值靠右、右邊 `›`），
     點進去才是清單；選項是 `_option` ＋ `role=menuitemradio` ＋ 打勾。
   - **等級那一列只在模型有 `reasoning` 時出現**；「提供方預設」只在模型**沒有**
     `defaultEffort` 時出現。
   - **點已經選中的那一個＝只關掉選單**（不送請求、不跳通知）。
   - 用詞是 DSH 的「**推理等級**」（`menu.effort`），不是「思考強度」。
   - 它用 portal 到 `document.body` ＋ `position:fixed`，是因為它的 composer 住在有
     overflow 的容器裡。**酒館不需要、也不該抄那一半**：選單掛在 `.dsh-tv-modelRoot`
     裡、`right:0` 就精準貼齊 chip（實測右緣差 0px）——portal 與 fixed 在這個 repo
     各失敗過一次（面板被丟到畫面外）。


### 2.6.42 這一輪（附件：上傳檔案與圖片）

使用者回報「沒法選擇模型和上傳檔案」。模型那一半 2.6.22–2.6.41 就做完了，**這一輪補附件**。
完整說明在 `CHANGELOG.md` 的 2.6.42；這裡只留**接手的人一定要知道的事**：

1. **兩條路，照 DSH 自己的 composer 分**（讀 `dsh-client-ui-conversation` 的 `sendSession`）：
   圖片走 `{type:'image', mediaType, data, name}`（base64 inline，**只有這樣模型才看得到圖**）；
   其他檔案先 `ctx.get('fileUpload').upload(sessionId, file, name, …)` 拿 `receiptId`，
   prompt 放 `{type:'file', receiptId}`。**附件在前面、文字在後面**（DSH 的順序）。
2. **房間裡再存一份**（`<room>/files/`）：DSH 那一份帶不走。訊息用 `extra.media` 指它
   ——那是 **SillyTavern 的欄位**，所以重新整理之後還畫得出來。
3. ⚠️ **這一輪量到兩個真的壞掉的地方（都已修、都有測試）**：
   - **送出瞬間自己那則訊息會消失**：`setChatRunning()` bump `refreshChannel`，對話頁
     訂閱了它並在裡面 `loadMessages()`，而磁碟還沒有剛送出的那一則 → 蓋掉；
     連錯誤訊息也被 `loadMessages` 的成功分支清掉（症狀：「按了送出，什麼都沒發生」）。
     修法：`chat.busy`／`chat.writing` 時不重讀。
   - **附件 chip 在送出時不見**：`media` 只收有 URL 的，而 URL 要等存進房間才有。
     改成「名字在就留著」，還沒存到時畫一顆**不能點**的 chip。
4. ⚠️ **假 PNG 會被 sharp 拒絕**：測試用的圖一定要用**真編碼器**產生
   （`canvas.toBlob('image/png')`）。隨手拼的 PNG 位元組 Chrome 解得開、sharp 回
   `Unsupported or malformed image data.`——我為此白跑了一次。
5. ⚠️ **`file.write` 是二進位 op，`args` 是 `undefined`**：身分參數只能從 **query string**
   讀（跟 `assets.write` 同一條規矩）。第一版寫 `args?.character` → 「角色 id 不可為空」。

**這一輪的驗收（真瀏覽器）**：📎 在輸入框左邊；夾帶一張圖＋一份 txt → 兩顆 chip
（圖片是縮圖、檔案是 📄＋大小）；× 拿掉、再加回來；送出 → 模型回覆裡寫著
「The user attached a file "筆記.txt" (12 bytes)」，另一輪看著 canvas 產生的圖回報
「primarily red/crimson with a yellow/gold block in the upper-left corner」。

**重啟 `dsh web` 之後要補驗的三件事**（重啟前只驗得到「送得出去」那一半）：

1. 房間裡真的多一個 `chats/<角色>/<房間id>/files/<檔名>`，而且位元組一模一樣。
2. `chat.jsonl` 的那一則多一個 `extra.media`（`[{type,url,name,bytes}]`）。
3. **重新整理頁面**之後，訊息上的附件還在（圖片畫得出來、檔案那顆 chip 點得開）。

> ⚠️ 重啟前後最容易誤判的一件事：附件送得出去、模型也看得到，**只有房間那一份存不下來**
> （`file.write` 回 `unknown op`）。這時訊息上會有一顆**虛線框、不能點**的 chip
> ——那是刻意的（`dsh-tv-fileChipFlat`），不是壞掉。


**一句話**：**引擎、油門、車殼都有了，現在連「房間」都是真的資料夾了。**

**2.6.41 這一輪（對話頁用量列 ＋ 輸入框一張卡 ＋ 權限文案）**：

- ⚠️ **整份「本輪用量」也在訊息上**（使用者：「還有這些資訊你剛才放錯位置了」）：點訊息上那顆
  「用量 … tok」展開**那一輪**的細節（合計／提供方 · 模型／快取命中／未快取輸入／快取讀取／
  輸出（其中推理）／本輪用時和速度）。DSH 這一整組 locale key 都是 `message.` 開頭
  （`message.turnUsage.*`、`message.ranFor`）——所以它們屬於**訊息**，不屬於輸入框那個面板。
  面板只剩上下文／會話統計／Token 用量（累計）三份。
- **提供方 / 模型跟著訊息存**：`chat.jsonl` 的 `extra.route`（`{provider, model}`），
  來源是開場快照的 `request/context` 事件。**動到宿主半 → 要重啟**。
- ⚠️ **「用量／用时」掛在訊息上，不是掛在面板上**（使用者貼了 DSH 那兩個元素說
  「我是指這兩個位置」）：助理訊息氣泡**下面**那一行 `[資料庫] 用量 14.4K tok`、
  `[時鐘] 用时 3分18秒`（DSH 的 `message.turnUsage.consumed`／`message.ranFor`）。
  要活得過重新整理就得跟著訊息存：`chat.jsonl` 的 **`extra.usage`／`extra.ms`**
  （SillyTavern 的 `extra` 是自由欄位，`reasoning` 已經住在那裡）。**這一項動到宿主半**
  → 要重啟；舊訊息沒有那兩個欄位就**不畫**（不是畫 0）。
- **點面板外面就收起**（使用者：「我應該點擊外面就會縮回去」）：一個 `mousedown` listener，
  只在有面板開著時掛、收起或卸載一定拆掉；點在**面板／pill／環**上面不算外面（它們自己有
  onClick，這裡再關一次會變成「開了又立刻關」）。頁面上驗過：點訊息區→收起、點面板內→不關。
- **本輪用量多一列「提供方 / 模型」**（DSH 的 `message.turnUsage.model`）：值來自**開場快照的
  `records`**——最後一則 `request/context` 帶著 `provider`／`model`（`.jsonl` 沒那個欄位）。
- **「本輪用時」→「本輪用時和速度」**（DSH 叫 `本轮用时和速度`），加上本輪輸出速度＝
  本輪輸出 token ÷ 本輪秒數。分母用**整輪牆上時間**（串流沒報解碼時間），所以比 DSH 略低——
  註解裡寫明「寧可低估也不要假裝精確」。
- ⚠️ **每一顆按鈕開自己那一份**（使用者：「顯示資料他會分多個按鈕分開顯示」）：
  環→`上下文`、碼錶→`會話統計`（＋本輪用時）、資料庫→`Token 用量（累計）`（＋本輪用量）。
  不是把四段通通塞進同一個面板 ✗。狀態是 `chat.usagePanel`（`''`／`'ctx'`／`'stats'`／
  `'tokens'`）：點同一顆＝收起來、點別顆＝換過去。
- ⚠️ **環與統計是兩件事**（使用者：「你自己是分開顯示的」）。DSH 的分法（讀它的 CSS 與
  locale 得到的事實）：
  - 上下文＝**圓環按鈕**（`.JObwrW_trigger`：28×28、`border-radius:999px`、`display:grid`），
    在 composer 那一列的 `trailing` 裡、**緊貼送出鍵前面**；
  - 統計＝**兩顆 pill**（`.bOPqQW_root`：碼錶「幾輪幾步 · tok/s」、資料庫「tok · 快取命中」），
    在**卡片外面**、整排置中；
  - 面板是一個對話框（`stats.dialog.title`＝会话统计、`stats.dialog.usageTitle`＝Token 用量…）。
  我一開始把三顆擠成一排、還塞進卡片裡 ✗——那是錯的。現在卡片裡是 `◯ ＋ 送出鍵`，卡片外面
  是那兩顆。
- **送出鍵在右下角、34×34 圓形**（DSH 的 `.uV2eYG_primary`：`border-radius:999px`、往上箭頭、
  `translateY(-2px)`）。檔案路徑在左邊；忙碌時同一顆變成「停下來」。送出鍵因此沒有文字
  （名字在 `aria-label`）。
- **面板四段照 DSH 那個對話框**（使用者把它整份貼過來）：會話統計（模型用時／工具呼叫用時／
  首 token 平均 TTFT／輸出速度 TPS）／Token 用量（合計／快取命中／未快取輸入／快取讀取／
  輸出）／本輪用量／本輪用時。每列「標籤靠左、數字靠右」；面板裡的數字是**精確值加千分位**
  （它寫 `775,465 tok`）。**本輪**那兩段來自**串流裡的 `{type:'usage'}` chunk** ＋
  送出到收到回覆的實際時間——只有跑過一輪才出現。
- ⚠️ **面板要往上開**：輸入框貼在對話頁底部，往下長一定被裁掉（截圖才看到）。
  DSH 那顆環的面板就是 `position:absolute;bottom:calc(100% + 8px)`。
- **輸入框是一張卡**（使用者：「有一些欺騙性的 UI，例如假裝是在同一個對話框，現在所有
  東西都是分開的」）：`.dsh-tv-chatInput` 改成**沒有邊框、有底色、有圓角**的卡（照 DSH 的
  `.uV2eYG_card`：`border:0` ＋ 底色 ＋ 柔和陰影 ＋ 大圓角），textarea 在裡面**沒有自己那
  一圈框**，按鈕列與檔案路徑在同一張卡裡。舊版是四件各自成單位的東西（textarea 一圈框／
  按鈕一列／檔案一行／pill 一列）——那才是「看起來分開」的原因。
- **用量 pill 在卡片裡面**（同一張卡的下緣、整排置中）：
  `[環] 上下文 1.1K / 1.00M（0%） · 緩衝 998.9K`、`[碼錶] 1 輪 1 步 · 200 tok/s`、
  `[資料庫] 1.2K tok · 快取命中 78%`。點任何一顆展開上面那個面板。
  DSH 是把那排放在卡片下方靠寬度對齊「假裝」同一體，這裡直接放進同一張卡。
- ⚠️ **度量是「讀原始碼抄的」，不是看 DOM 猜的**。這台機器上就有 DSH 自己的前端：
  `dsh-client-ui-chat/lib/client.js` 的 `.bOPqQW_*`（那排統計）與
  `dsh-client-ui-conversation/lib/client.js` 的 `.JObwrW_*`（那顆計量環）。
  抄下來才知道：pill 其實是 **`button`**（`background:0 0;border:none;padding:1px 8px`）、
  整排 **`justify-content:center`**、字級 **13px**、`·` 自己帶 6px、圖示是 16×16
  `stroke-width:1.25`、環是 14×14 半徑 5.5 且 `stroke-dasharray = 佔用 × 2πr`。
  → **能讀原始碼就不要猜**（第一版是猜的：「小字＋灰階」✗，被說不夠好看）。
  `·` **只在同一組內**用，組與組之間只留空白，細節收進點開的面板（它那顆計量環也是）。
  ⚠️ 「不要框」那一版被說不夠好看之後才去把 DSH 的 CSS 讀出來——pill **確實是 button**，
  只是 `background:0 0;border:none`（見上一條的度量表）。
- **數字從哪來**：session 串流的**開場快照**（`type: 'snapshot'` 那個 frame 自己帶著
  `projections`＝`contextPressure`／`tokenUsage`／`contextBreakdown`／`sessionStats`）。
  那是宿主算好、給瀏覽器讀的同一份值——酒館只是跟著讀，不會出現「同一份日誌的第二個答案」。
- ⚠️ **中間走錯的一步**（別再走回去）：第一版叫宿主半算（`room.usage` ＋ `ctx.tokenMeter`
  ＋ `ctx.sessions.get()`），上線後那一列**一直是空的**，因為 `ctx.sessions` 只看得到
  「現在活著的」session——重啟後那個對話不在記憶體裡就永遠量不到。改成讀持久日誌來的
  開場快照之後就好了，而且**純客戶端＝不必重啟**。那一版的宿主半已經收回來。
- ⚠️ **兩個用實測換來的 API 細節**（照型別推會錯，而且都是無聲的）：
  1. `service.follow(...)` **不可以送 `assistantStream: false`**（宿主回
     `session/follow rejected "request"`，我們靜靜吞掉）；**不送**它才會來開場快照。
  2. 快照的 `projections` 在 **frame 自己身上**，**不是** `frame.page.projections`。
     測試原本照錯的假設寫 → **測試全綠、畫面全空**；現在測試釘真形狀。
- **權限文案改成人話**：以前是「只讀——read、glob、grep」（那是實作，不是使用者要決定的
  事），現在兩處（酒館層＋「⚙️ 房間」）都寫「它拿到什麼」。
- 舊綁定的 `chat` 欄位放的是**顯示名稱**（新綁定才有 `room`）——比對時兩種都要試。
- 測試：`test-client.mjs` **14h**（純函式投影轉換、綁定表比對、串流收尾、讀不到就留空）。

**2.6.9 這一輪（純客戶端，重新整理頁面就生效、不必重啟）**：

- **＋ 從單程票變成來回鍵。** 已經在包廂裡再按一次＝回到剛剛在看的那份對話；判斷用
  「現在在哪裡」（`currentZone` ＋ 新記的一格 `shownPanel`），不是「上次按了什麼」。
  順手修好一個真的壞掉的地方：分區是模組層級狀態，而**重畫側邊欄不會重畫主面板**
  ——所以「已經停在這一頁」時按 ＋ 看起來像沒反應（設定頁現在訂閱 `refreshChannel`
  只為了重畫）。
- **房間裡就能改名**（「⚙️ 房間」分頁第一格 ＋ Enter）。順手修掉兩個同型 bug：
  `room.rename` 的回傳值是薄的（只有 `character`／`room`／`name`），兩處都拿它**取代**
  手上的座標，於是 `roomPrompt`／`allowTools`／`file` 當場消失（改成合併）；對話頁的
  身分原本是「角色/名字」，所以在房間裡改個名會把整頁重置（改成**房間 id**）。
- 測試：`test-client.mjs` **14f／14g**。

### 2b. 剩下的兩件（**兩件都完成了**）

> 使用者 2026-09-22 說「打掃」，但打掃比看起來大——所以列在這裡，不要靠記憶。
> **2026-09-23：1／2／3／4／5／6a／6b 全部完成，這張表結束了。**

| # | 項目 | 狀態 |
|---|---|---|
| 1 | 📂 打開資料夾（DSH 的 `GET /open-in-app/apps` → `POST /open-in-app/open`，body `{app, path}`；`app` 要在清單裡、`path` 要是**存在目錄**的絕對路徑。純客戶端） | ✅ |
| 2 | 分支那兩處 `chat: created.name` → `created.room`（客戶端） | ✅ |
| 3 | 打掃：五段測試搬到房間 API（斷言一條都沒少、兩處語意反轉換成更強斷言）、五個舊方法 **249 行**刪除、四份文件更新 | ✅ |
| 5 | 版本 **2.6.7** ＋ CHANGELOG | ✅ |
| 6a | `resolveRoom` **只認 id**（名稱分支拿掉——那是三個 bug 的源頭） | ✅ |
| 4 | 房間的圖搬進 `<room>/art/`。關鍵是 `lib/assets.js` 的 `assetDir()`——讀圖路由、列出、上傳、刪除**最後都呼叫它**，所以改一個地方就夠，URL 形狀完全不變。**舊的 `art/chats/` 圖不搬**（動使用者的圖檔風險大），只是不會顯示 | ✅ 2026-09-22 |
| 6b | **拿掉 `chat.*` 那 6 個相容 op**。改成 `room.*` ＋ 參數名 `chat:` → `room:`，並補上 `smoke.mjs` 12b 守住它不可以長回來 | ✅ **2026-09-23（2.6.46）** |

#### 這一輪之後，**還沒做**的是什麼（更新過的清單）

| 項目 | 狀態 |
|---|---|
| 插圖的「一大堆表情圖」瀏覽體驗 | 沒動（現在還是縮圖格子） |
| 世界書的 `position` 八種插入位置 | **不做**（我們只有一種） |
| 世界書的 `probability`／`sticky`／`cooldown`／`delay`／**遞迴** | **不做**（理由見 §9） |
| 世界書的掃描範圍 | **只掃這一輪進入的訊息**，不是 ST 的「最後 N 則」 |
| 使用者人設（persona） | ✅ **完成**（2.6.5 寫好、**2.6.47 才真的生效**——見 §2） |
| 生成參數（溫度、max tokens） | ✅ **完成**（2.6.48）。⚠️ **`top_p` 做不到**：DSH 的 `LlmCallConfig` 沒有那個欄位 |
| **`stop` 序列**（擋住模型替你說話） | ✅ **完成**（**2.6.56**，**2.6.57 加上開關**——見 §2.6.56／§2.6.57）。三層都有：`tavern.json`／`room.json`／`agent/request` |
| **回覆格式的「指定」那一半** | ✅ **完成**（**2.6.57**——見 §2.6.57）。`render.json` → 提示詞；`choices` 可點（預設關）、`rows` 表格＋進度條 |
| 匯出單卡（PNG＋JSON） | ✅ **完成**（2.6.x；`client.js` 的 `📤 匯出 PNG 卡`） |
| 匯出／備份**整間酒館** | 沒做（一個資料夾，手動複製就是備份） |
| 酒館自己的工具（擲骰、換表情圖、記筆記） | 沒做。**這是「只有 DSH 做得到」的那一塊** |
| 舊版 v2.4 的 UI | **還在**（外觀上已經不是問題，但那些程式碼沒清） |

### 2c. 這幾輪踩到的坑（值得記住）

- **新舊形狀的交界處就是 bug 的家**。為了「客戶端一行都不用改」而做的 `chat.*` 相容層
  （收 id 或名稱），救了一次 19 個呼叫點的改動，但代價是三個回報：
  進去就報「房間 不可為空」（`openChat` 漏了 `room`）、每間新房的訊息跑進同一框
  （客戶端送**名字**，同名命中第一間）、建完要 refresh（側邊欄訂閱的是「只重畫不重讀」）。
  **縫要早點封**——6a 就是把那條縫封起來（名稱分支拿掉之後，送名字會**明確報錯**，
  而不是默默寫進第一間同名房）。
- **「只重畫、不重讀」有一個前提**：那個通道只承載「狀態變了」。一旦它同時承載
  「內容變了」，就得重讀——`refreshChannel` 就是這樣。
- **測試會數程式碼裡的字串出現次數**（`source.match(/useRefreshChannelRerender\(/g)`）。
  連**註解裡寫到那串程式碼**都會被算進去——改註解的時候要留意。
- **讀取政策會過期**：改檔案前要先 `read`，而且隔幾輪要重讀。這件事意外救過一次
  （草稿引用了我還沒確認存在的 `atomicWrite`／`ROOM_FILE`）。
- **先讀再改**。這一輪所有「猜」的都失敗、所有「先讀」的都一次過。最貴的一次是
  `resolveRoom` 的註解我記錯了一句，`old_string` 對不上 → 測試先紅了一輪才補回來。
- **一次性的腳本要處理行尾**：`lib/workspace.js` 是 CRLF，按 `\n` 切之後每行尾端還留著
  `\r`，所以比對縮排前一定要先去掉（第一次跑就是漏了這件事，回報「移除 0 個」）。


---

## 3. 程式碼地圖

> 上一個版本的最後一哩（上傳 2.5.0 到 GitHub、裝完確認版本標記）**都已經完成**，
> 見 §11。所以現在唯一還沒動的是 §7.5 那張表（四分區）。
>
> ⚠️ 2026-09-22 打掃：這一節以前有**兩份一模一樣的「2.6.41 之後還沒做的兩件」**
> （貼上的時候重複了）。那兩件**都做完了**——模型 chip 在 2.6.22–2.6.41、
> 附件在 **2.6.42**（見 §2 與 `CHANGELOG.md`）。重複的那一份已刪掉。

```
lib/index.js       宿主半（Node）。89 個 rpc op ＋ **四條** HTTP 路由（rpc／插圖／PNG 卡／附件）。
                   ⚠️ 在 dsh web 的啟動路徑上——壞了整個 DSH 開不起來。inject 只有 webServer
lib/client.js      瀏覽器半。全部 UI。是手寫的 __ModuleLoader__ bundle，不是 ESM、沒有 JSX
lib/agent.js       Agent 面（新）。只在 preset 裡跑。動態系統提示 ＋ 世界書 ＋ 工具遮罩
lib/worldbook.js   世界書的觸發邏輯（純函式，好測）
lib/workspace.js   一個酒館資料夾的讀寫（結構、卡片、世界書、對話、插圖、session 對照表）
                   ⚠️ `cardFileOf()` 是「這張卡是哪個檔案」的**唯一判斷點**（.json 或 .png）
lib/registry.js    酒館街的註冊表（~/.dsh/taverns.json）
lib/assets.js      插圖（art/ 底下，一項一組圖 ＋ 主圖）＋ PNG 卡的路由前綴與 URL
lib/roomfiles.js   房間的**附件**（`<room>/files/`：訊息裡夾帶的圖片／檔案 ＋ 讀取路由）
lib/pngcard.js     PNG 角色卡：tEXt chunk 的**讀**與**寫**（寫回要用 `replaceCardInPng`）
lib/write.js       原子寫入（暫存檔 → rename）
lib/defaults.js    新建酒館的預設內容（老闆娘 ＋ 世界書；老闆娘是 PNG 卡）
lib/samplers.js    生成參數（temperature／maxTokens／**stop＋它的開關**）的**純函式**：
                   驗證、正規化、「房間蓋過酒館」。三個呼叫端共用（`workspace.js` 寫入時驗、
                   `agent.js` 每一輪算、`client.js` 顯示）——抄三份就會出現
                   「面板顯示 0.8、實際送 0.7」。⚠️ **沒有 top_p，那是刻意的**
lib/state.js       **這一場的狀態**（2.27）：`state.json` 的清洗、狀態簡述（角色／裁定者）、
                   `[[state]]` 區塊解析與套用。純函式、零 import；宿主半與 Agent 面共用
lib/game.js        **裝備與數值**（2.28）：`game.json` 的清洗、派生值、穿脫／背包守恆、
                   加減／判定／回合效果。純函式、零 import；工作流與 Agent 共用
lib/story.js       **劇本層**（2.31）：`story.json` 的清洗／上限、`sceneStatePatch`、
                   `storyBrief` 的角色版／導演版。純函式、零 import；
                   workspace（換幕）與 Agent／工作流共用
lib/demo.js        **新手村試玩**（2.32）：示範 NPC 卡、兩幕劇本、物品數值、
                   工作流的內容；`workspace.installDemoAdventure()` 把它寫成普通房間
lib/render.js      **回覆格式**（新，2.6.57）：`render.json` 的正規化、三種模式
                   （plain／marked／structured）、**格式指令的文字**（＝提示詞）、
                   以及 `choices`／`rows` 的解析小工具。純函式、零 import。
                   ⚠️ 它是「**指定**」那一半——沒有它，客戶端的解析再強也只是在猜
```

**測試**：`verify.mjs`（安裝前契約）、`test-agent.mjs`、`test-worldbook.mjs`、
`test-samplers.mjs`、**`test-render.mjs`**、**`test-story.mjs`**、`smoke.mjs`（宿主半整合）、
`test-workspace.mjs`、`test-registry.mjs`、`test-client.mjs`、`test-pngcard.mjs`、
`test-preset.mjs`。

**工具**（不是測試，是「一次性但要留著」的探針）：

| 檔案 | 做什麼 |
|---|---|
| `parse-preview.mjs` | 貼一段文字看 `parseMessage` 的結果（回覆格式） |
| `build-sample.mjs` | 把 `defaults.js` 的預設角色做成出貨的 PNG 卡 |
| `make-card.mjs` | 造一張測試用的卡 |
| **`verify-stop.mjs`** | **重啟後的驗收**：宿主半版本／`stop` 欄位活著沒／最近的 `request/header`。**只讀不寫** |

---

## 4. 已定案的決策（不要再重開）

| 決策 | 內容 | 為什麼 | 細節 |
|---|---|---|---|
| **分區** | 4 區：`🏠 大廳`／`💬 包廂`／`🎭 卡司`／`📖 藏書` | 一個分區＝一個問題 | `redesign.md` §3、§4 |
| **導航** | 側邊欄維持現狀（酒館列 ＋ ×⋯× ＋ ＋）；**分區住在主面板裡面** | 側邊欄跟原生工作區清單共用高度，塞不下四層樹（使用者原話） | `redesign.md` §3.1 |
| **角色卡＝系統提示** | 用一個 preset ＋ Agent 面的**動態 provider**，不是每個角色一個 preset 檔 | 一份檔案服務所有角色；**改卡片下一輪就生效**（跟 ST 一樣） | `implementation-spec.md` §3.2 |
| **世界書** | 每一輪掃描，接在**最新的使用者訊息**前面 | 系統提示每輪變會毀掉 KV 快取；接尾端只動尾端 | `implementation-spec.md` §9 |
| **插圖** | 只跟著它的主人，**不做全館總覽** | 一種東西只有一個家 | `redesign.md` §5 決策 4 |
| **不加自訂 session 事件** | 酒館的狀態放自己的側檔 | DSH 讀到不認得的事件型別會**拒讀整個 log**，對話就回不來了 | R3 |
| **不自己圍籬笆** | 用 DSH 的 `connection` 通道（有驗證）；裸路由仍留著當退路 | 我們的四項檢查**擋不掉本機 curl**，DSH 的連 cookie 都驗 | `redesign.md` §11.1 |

---

## 5. 已驗證的事實（**實測**，不是推論）

> 這些是這一輪最貴的產出。**不要憑印象推翻它們**——每一條都有出處或實測記錄。

| # | 事實 | 怎麼驗的 |
|---|---|---|
| 1 | 寫一份 preset 進 `~/.dsh/.agent-presets/`，**不用重啟**，模式選單就出現 | GUI 實測 |
| 2 | `complete: true` 讓系統提示**只剩角色卡**（沒有 harness 身分、沒有工具說明） | GUI 的「系统提示词」面板 |
| 3 | **改卡片檔，同一個 session 的下一輪就生效** | 在卡片裡插 `【LIVE-RELOAD-TEST-7f3a】`，下一輪被一字不漏唸出來 |
| 4 | preset 壞掉**不會**影響 `dsh web` | 放一個指名不存在套件的 preset → GUI 正常、log 零錯誤 |
| 5 | ⚠️ **全域工具會漏進 preset session** | 模型真的呼叫了其中一個第三方工具並拿到真實回傳；用 `ctx.tools.restrict` 遮蔽後變成「我沒有任何工具」，用量 **10.6K → 749 token** |
| 6 | 世界書按關鍵字正確觸發 | 訊息沒提「鳳梨」→ 只有 constant；提到 → 關鍵字條目出現（軌跡逐輪可驗） |
| 7 | KV 快取照常運作 | 第 2 輪起 **77～82%** 命中 |
| 8 | ⚠️ **ST 的 `matchWholeWords` 對中文是壞的** | JS 的 `\w` 只有 ASCII，所以「酒」會在校「**酒店**」裡命中。我們改成對中文無效 |
| 9 | ⚠️ **ESM 的模組快取用路徑當 key** | 改 `lib/agent.js` 之後同一條路徑會拿到**舊模組**，即使 preset 換了新 generation |
| 10 | 客戶端插件掛不起來＝**整個 GUI 白屏**（不是「酒館壞掉」） | 讀 DSH 出貨的啟動核心：`assertEntriesActive` 把 `pending` 跟 throw 一樣當致命 |

---

## 6. ⚠️ 環境與操作手冊（**最容易被忘掉的一節**）

### 6.1 路徑（**一律用相對的說法，不寫絕對路徑**）

> ⚠️ **這一節刻意不寫絕對路徑。** 這個 repo 會上傳到 GitHub，而絕對路徑會夾帶
> **使用者名稱**與私人目錄結構（連帶把「這個人在哪間公司、手上有哪些專案」洩出去）。
> 所以一律寫成「相對於 repo」或「相對於家目錄」——你自己機器上的實際位置，
> 用下面的方法算出來就好。
>
> 這一節原本寫死了兩台機器的完整路徑（macOS 與 Windows 各一串），已於 2026-09-18 移除。

| 東西 | 怎麼找 |
|---|---|
| **工作目錄（開發在這裡）** | 這個檔案所在的 repo 根目錄（`docs/plan.md` 往上兩層） |
| **實際安裝（DSH 載入的）** | `~/.dsh/profiles/<profile>/node_modules/dsh-tavern` |
| **preset** | `~/.dsh/.agent-presets/dsh-tavern/`（`agent.cordis.yml` ＋ `preset.yml`；**由插件自己裝**） |
| **使用者的酒館** | 使用者自己選的資料夾——查 `~/.dsh/taverns.json` |
| 酒館註冊表 | `~/.dsh/taverns.json` |
| **DSH 本體** | 看你是怎麼裝的：`npm i -g` → npm 的全域 `node_modules`；`npx` → npm 的 `_npx` 快取；Homebrew → `/opt/homebrew/lib/node_modules/` |
| DSH 的 log（**token 在這裡**） | `~/.dsh/dsh-web.log` |
| session 儲存 | `~/.dsh/sessions/` |
| GUI | **port 每次啟動不一定**（實測看過 3080 與 3085）→ 用 §6.2 從 log 拿，**不要寫死** |

`~` 是家目錄：macOS 是 `/Users/<你>`、Windows 是 `C:\Users\<你>`
（PowerShell 裡就是 `$env:USERPROFILE`）。有設 `DSH_HOME` 的話，`~/.dsh` 換成它。

**安裝方式：`link:` 最好**（2026-09-18 起）：

```sh
dsh plugin --profile web add "link:<這個 repo 的路徑>"
```

以前裝的是 `…/archive/refs/heads/main.tar.gz`，所以工作區與安裝目錄是
**兩份實體複製**——改了工作區的檔案，DSH 完全不知道。`link:` 讓「改工作區＝改插件」。

### 6.2 拿 GUI 的網址（token 每次重啟都會換）

```sh
grep "dsh web: http" ~/.dsh/dsh-web.log | tail -1
```

沒帶 token 開 `http://127.0.0.1:3085/` 會回 `dsh web authentication required`。
**這是 cookie 驗證，不是壞掉。**

### 6.3 跑測試

```sh
cd <這個 repo>
npm test
```

### 6.4 ⚠️ 怎麼驗證改動（三種改動、三種代價）

`link:` 之後**不必再複製檔案**，但三種改動的生效方式仍然不一樣：

| 改了什麼 | 怎麼讓它生效 |
|---|---|
| **瀏覽器半**（`lib/client.js`） | **重新載入頁面**（F5）就好——DSH 內建的 `dsh-client-hmr` 每 500ms 重新取 hash |
| **宿主半**（`lib/index.js`） | **必須重啟 `dsh web`**（路由表是載入時建立的常數） |
| **Agent 面**（`lib/agent.js`） | **必須重啟，或換一個檔名**（見下） |

**怎麼確認「瀏覽器半真的換新了」**（不必問人、不必看畫面）：

```sh
# 1. 從 SSE 拿到 dsh-tavern 目前的 rev
curl -sN http://127.0.0.1:3085/plugins/events | head -3
# 2. 抓那一份 bundle，grep 你剛改的字串
curl -s "http://127.0.0.1:3085/plugins/??dsh-tavern/client.js&rev=<rev>" | grep -c '<你剛改的字串>'
```

> 這一招 2026-09-18 用過：改完 `lib/client.js` 之後抓下來的 bundle 含著新字串
> （`確定要刪掉`），代表 HMR 已經把新版推上去了。注意**不要帶 `?token=`**
> （帶了反而 404），直接抓就好。

**Agent 面的陷阱**（第 9 條事實）：ESM 用**路徑**當快取 key，所以「換檔案」
**只有在這條路徑還沒被載入過的時候**才有效。第一次之後就沒用了。

三個可行的辦法：
1. **換檔名**（spike 用的辦法）：複製成 `tmp/agent-v3.js`，preset 指它。
   每改一次就 +1。可以在同一個 DSH 裡反覆驗證。
2. **重啟 `dsh web`**（最乾淨，但會結束正在跑的 session）。
3. 兩者混用：開發時用 (1)，收尾時用 (2) 確認正式路徑。

### 6.5 沙箱

工作目錄以外的地方（`~/.dsh/` 底下的 profile／preset／使用者的酒館）**寫入會被沙箱拒絕**。
拒絕時**用同一個操作重試一次**，加上 `sandbox_permissions: danger-full-access`
與一句 justification——審批提示就是使用者同意的管道。**不要繞路。**

> 真的踩過：`dsh plugin --profile web add "link:…"` 會讓 pnpm 對
> `node_modules` 裡的既有檔案 `chmod`，回 `ERR_PNPM_CMD_SHIM_CHMOD … Operation not permitted`。
> 那不是 pnpm 壞掉，是沙箱；升級權限重跑同一個指令就過了。

### 6.1b ⚠️ 這份 repo 會在**兩台機器**之間同步（2026-09-18 補）

同一個 repo 同時存在於兩台機器，而**它們的 DSH 環境不一樣**。
接手之前**先確認自己在哪一台**——但**兩台的實際路徑都不寫在這裡**（見 §6.1 的理由），
只寫「怎麼判斷」與「差在哪」。

| | **macOS** | **Windows** |
|---|---|---|
| 家目錄 | `/Users/<你>` | `C:\Users\<你>`（`$env:USERPROFILE`） |
| 使用者的酒館 | 使用者選的資料夾（查 `taverns.json`） | 同上 |
| DSH 本體 | 通常是 Homebrew 全域 | 通常是 `npx` 的 `_npx` 快取 |
| **插件安裝方式** | **`link:`** → 改工作區＝改插件 | **`link:`**（2026-09-18 修好，見 §6.1c；在那之前是 tarball 複製） |
| `git` | 有（而且有 `origin`） | **可能不在 PATH 上** |
| Node／DSH | v26 / 0.1.5-rc.2 | v24 / 0.1.5-rc.1 |

**⚠️ 如果那一台的安裝是「複製」而不是「連結」**：

- 改了工作目錄的 `lib/*.js`，**安裝目錄不會跟著變**——DSH 載入的還是舊的。
- 反過來，**重新安裝會蓋掉手動複製的檔案**。
- 要在那裡驗證改動，就得**手動把 `lib/` 複製進安裝目錄**，
  或改成 `link:`（見 §6.1c——**2026-09-18 之後兩台都是這樣了**）。

判斷「現在跑的是哪一版」最快的方法：`tavern.list` 回的 `build`，跟工作目錄的
`TAVERN_BUILD` 比。**兩台都一樣：宿主半改了就要重啟，客戶端半重新載入頁面就好。**

### 6.1c 把「複製」改成「連結」（2026-09-18 在 Windows 上做過）

```sh
dsh plugin --profile web add "link:<你 clone 的位置>"
```

`dsh plugin` 其實是 **pnpm 的 passthrough**（在 profile 目錄裡跑 pnpm），所以：

- profile 在 `~/.dsh/profiles/<profile>/`——**在沙箱外**，這條指令要升級權限才跑得動。
  症狀是 pnpm 回 `unable to open database file`：那是它打不開自己的 store，
  **不是 pnpm 壞掉**（唯讀的 `pnpm ls` 也會出現同一個症狀）。
- **動手前先備份** `package.json` 與 `pnpm-lock.yaml`（改壞了才回得去）。
- `Packages: +N -M` **不代表依賴變了**。要判斷有沒有動到別的插件，比對 lockfile 的
  **套件集合**：實測 `+4 -13` 而集合 219 → 219 完全不變——那只是 pnpm 把套件在
  `node_modules` 根目錄與 store 之間重擺（這個 profile 是 `nodeLinker: hoisted`）。
- 裝完**不必重啟就已經生效一半**：DSH 會自己重新掃描（`/plugins/events` 的 rev 會變）。

**驗收（兩條，都不必問人、不必看畫面）**：

```powershell
# 1. 連結指向 repo
(Get-Item "<profile>\node_modules\dsh-tavern" -Force).Target

# 2. DSH 吐出來的 bundle 逐位元組等於工作區那一份（只多一個 sourceMappingURL）
curl.exe -s -o probe.js "http://127.0.0.1:<port>/plugins/??dsh-tavern/client.js&rev=<rev>"
[IO.File]::ReadAllText('probe.js').Contains([IO.File]::ReadAllText('lib/client.js'))   # 要 True
```

> `rev` 從 `/plugins/events` 拿。⚠️ **只挑 `dsh-tavern` 那一筆出來**——
> 整包 graph 有幾十 KB，整份 dump 進對話很貴（用 `Select-String` 或 regex 取一筆就好）。

**「改了會不會被看到」**（2026-09-18 實測）：在 `lib/client.js` 尾端加一行 `/* probe */`
→ rev 從 `161ea301dddc` 變成 `1e28d3a90cb4`（**沒有重啟**）→ 抓下來的 bundle 含那行標記。
客戶端半就是這樣：**存檔 → HMR 自己推上去**。

**⚠️ 代價：現在工作區壞掉＝當場的 GUI 白屏。** 以前是複製，壞掉的只是副本；
`link:` 之後**客戶端插件掛不起來就是整個 GUI 白屏**（§5 第 10 條，
`assertEntriesActive` 把 `pending` 跟 throw 一樣當致命）。
所以改完 `lib/client.js` **先跑 `npm test` 再重新載入頁面**。

**還剩哪一半要手動**：`lib/index.js`（宿主半）的路由表是**載入時的常數**，
所以新增／改 op **仍然要重啟 `dsh web`**。這件事**agent 自己做不了**——
它就跑在那個 process 裡面，重啟等於自殺；要使用者自己重開。

**怎麼確認宿主半現在是哪一版**（不必翻 log）：

```powershell
curl.exe -s -X POST -H "Content-Type: application/json" -H "Origin: http://127.0.0.1:<port>" `
  --data '{}' "http://127.0.0.1:<port>/api/dsh-tavern/rpc?op=tavern.list"
```

回的 `build` 應該等於工作區 `lib/index.js` 的 `TAVERN_BUILD`。
還有一招可以驗「某個新 op 到底進去了沒」：**拿那個 op 亂呼一次**——
回**參數錯誤**（例：`角色 id 不可為空`）代表它已經註冊了；
回 `unknown op "…"` 才是還沒重啟。

### 6.6 其他坑

- **`git` 現在有**（macOS 這台），而且 repo 有 `origin`。2026-09-18 之前
  GitHub 上的 `main`（`b1b93c4`，2.5.0）比工作區新，所以工作區要先 `git pull` 才對得上。
- **裝的時候不要再用 `refs/heads/main.tar.gz`**：pnpm 的快取會讓它裝到舊版。
  要嘛用 `link:`（開發），要嘛用 commit-pinned URL
  （`…/archive/<sha>.tar.gz`）。**舊的 `main.tar.gz` 寫法在第二次裝之後就不可信了。**
- **session log 是 zstd 多 frame**：`zstdDecompressSync(readFileSync(f))` 只解得出第一 frame。
  要讀完整內容得自己處理多 frame。
- **`ps`／`Get-NetTCPConnection` 這類指令在沙箱裡被拒**；要看行程用別的方式。
- **不要自己起第二個 web server**。GUI 就是 3085 那一個。
- **換行字元在兩台機器之間會變**（2026-09-18 在 Windows 上踩到）：同一棵樹裡
  `lib/*.js` 是 **CRLF**、`smoke.mjs`／`verify.mjs` 是 **LF**。所以**測試裡要跨行比對
  原始碼時，先把 `\n` 正規化**——`test-client.mjs` 的 `source` 現在有一行
  `.replace(/\r\n/g, '\n')`，就是為此。症狀是「斷言說找不到某段程式碼，但那段程式碼
  明明就在檔案裡」，而且**只有那一條會紅**。
- **`package.json` 的 `files` 要涵蓋 `lib/` 底下每個 `.js`**。從 GitHub 的 tarball
  安裝時 `files` 沒作用，所以漏掉它**在本機完全沒有症狀**——只有 `npm publish`
  出來的套件會少檔案。實際漏過三個（`lib/preset.js`、`lib/theme.js`、
  `lib/worldbook.js`）。`verify.mjs` 現在會檢查這一條。

---

## 7. 下一個工作包：💬 包廂（真的能聊天）＋ UI 重做

> **進度（2026-09-17 晚）**：後端全部完成、客戶端接線完成、`npm test` 八套全綠。
> **剩下最後一哩：宿主半要重啟一次**（新增的 op 才會生效），然後就能在 GUI 裡真的聊天。

### 7.1 先做這個（後端還缺的兩塊）✅ 完成

| # | 做什麼 | 為什麼 | 狀態 |
|---|---|---|---|
| 1 | **`chat.delete`** | 以前開了一份對話就**永遠刪不掉** | ✅ 只刪那個 `.jsonl` ＋ 解掉綁定（插圖留著，跟刪角色同一個規矩） |
| 2 | **插件自己安裝 preset** | 以前 preset 是我手動放的 | ✅ `lib/preset.js`：`preset.ensure` / `preset.status` / `preset.remove`，**不在啟動時裝**、**不覆蓋使用者改過的** |

順手補的兩個 op（一輪對話結束後要把紀錄寫回去）：
`chat.append`（追加訊息，**不改寫既有內容**）、`chat.messages`（讀訊息，壞行跳過）。

### 7.2 再接畫面（客戶端半）✅ 完成

```
開新對話（角色 X）
  1. preset.ensure          → 裝好酒館模式的 preset（宿主）
  2. session.list           → 反查有沒有既有的綁定（宿主）
  3. session.create         → 有綁定就回復，沒有就新開（客戶端，ctx.get('remote.session')）
  4. session.bind           → 寫對照表 ＋ 蓋標頭（宿主）
送訊息
  5. session.follow         → 先開始聽（**順序不能反**）
  6. session.prompt         → 送出
  7. 逐字貼上 → committed 結束 → chat.append 寫回 .jsonl
```

**四條硬規則**（`implementation-spec.md`）：
- **R2**：`remote.session` **不可以**寫進客戶端 bundle 的 `inject` 陣列
  （等不到服務＝**整個 GUI 白屏**）。用 `ctxRef.get('remote.session')`，**按下送出時**才拿。
  `test-client.mjs` §8 有一條原始碼斷言釘住這件事。
- **R3**：不要自創 session 事件型別。
- **R4／R5**：靜態的進系統提示、動態的進訊息。
- **R8**：寫回 `.jsonl` 不覆蓋、不背景清理。

### 7.3 ⚠️ 最後一哩：重啟一次 `dsh web`

**為什麼**：這一輪新增了宿主半的 op（`chat.delete`／`chat.append`／`chat.messages`／
`preset.*`）。宿主半的路由表是**載入時建立的常數**，所以**新增 op 一定要重啟**才會生效。
（客戶端半不用——重新載入頁面就好。）

**重啟前**：已經驗證過的
- `npm test` 八套全綠（新增的 op 全部有 `smoke.mjs` 的整合測試）
- 新版的對話畫面在真的 GUI 裡渲染正常、錯誤會顯示出來

**重啟後要驗的（三分鐘）**：
1. 開一份新對話 → 送一句話 → 應該**逐字**看到回覆
2. 回覆完之後，`chats/<角色>/<房間id>/chat.jsonl` 應該多兩行（使用者 ＋ 角色）
3. 關掉頁面再打開同一份對話 → 訊息還在（從 `.jsonl` 讀回來）
4. 換一個角色開對話 → 系統提示應該是**新的那張卡**
   （在「轨迹 → 初始系统提示词」看）
5. 刪掉一份對話 → 檔案真的不見了

### 7.4 ✅ 重啟後驗收（2026-09-17 晚，**五步全過**）

| # | 驗什麼 | 結果 |
|---|---|---|
| 1 | 開一份新對話 → 送一句話 → **逐字**看到回覆 | ✅ **有逐字串流的實測數據**：文字長度每 250ms 長 35～55 字（`174 → 209 →（模型思考 2.5 秒）→ 256 → 291 → 326 → 369 → 412 → 447 → 496 → 543 → 558`）。中間那段停頓是 reasoning，我們只渲染 `text-delta`，正確忽略 |
| 2 | 回覆完之後 `.jsonl` 多兩行 | ✅ 標頭帶 `chat_metadata.dsh_session_id`，後面兩則是使用者與角色；`.sessions/<id>.json` 也寫了 |
| 3 | 關掉頁面再打開同一份對話 → 訊息還在 | ✅ 從 `.jsonl` 讀回來 |
| 4 | 換一個角色開對話 → 系統提示是**新的那張卡** | ✅ 見下 |
| 5 | 刪掉一份對話 → 檔案真的不見了 | ✅ 清單少一份、綁定一起解掉、不存在的對話回可行動的錯誤 |

**第 4 步的證據**（最漂亮的一條）：測試卡寫「沉默的酒保。**絕不自我介紹**、不稱呼對方、
**句子很短**。」，問它「你是誰？」，回覆是——

> **「看櫃檯的。」**

三個字、沒有名字、沒有敬語。對比老闆娘那段文學腔的長回覆，**系統提示確實跟著卡換了**。

**另外驗到的一件好事**：preset 現在是**插件自己裝的**（`preset.ensure` 回 `created`），
不再是手寫的。刪掉手寫的那份之後，插件第一次被叫到就自己長出來了。

### 7.4b 這一輪在 GUI 裡抓到的兩個**真 bug**（都已修，都有測試）

| bug | 症狀 | 原因 |
|---|---|---|
| **卡片編輯器三個動作全壞** | 點一張卡 → 「找不到這間酒館：老闆娘」；儲存、刪除同理 | 客戶端送 `{ id: 角色id }`，而宿主半的約定是 `{ id: 酒館id, card: 角色id }`。`create` 更隱蔽：送 `{card:{name}}` 但宿主半讀 `args.name`，所以永遠建立「新角色」 |
| **點一張卡就讓整個設定頁消失** | 四區全不見，只剩一格空白，**沒有任何錯誤訊息** | `cardAssets` 用 `card.extensions !== null` 當守衛，而 `undefined !== null` 是 **true** → 讀 `.regex_scripts` 丟錯 → React 渲染期崩潰 → 座位被退位。**大多數的卡（包含我們自己產的）都沒有 `extensions`** |

第二個的訊息藏在 `window.__dshTavern.entryErrors` 裡——這是先前為了「註冊成功卻沒畫面」
加的除錯出口，這次真的派上用場。**排查的第一步就是看那裡。**

還有一個**很有價值的操作教訓**：這兩個 bug 都是「畫面看起來正常，只有一個紅字」或
「整格消失」的型別，離線測試（假的 React）**不會**抓到——它們是點進去才出現的。
所以 UI 的每一條路徑都要在真瀏覽器裡走一遍。

### 7.5 UI：四個分區（**✅ 完成，2.6.0**）

> 2026-09-18 只補了其中最重要的一個缺口（刪除對話的入口，見 §7.6）。
> **同一天稍晚兩輪做完**：先做分區外殼與大廳（§13.1–13.2），再做卡司的海報牆與
> 藏書的條目清單（§13.3），最後把版本升到 2.6.0。

照 `redesign.md` §3.2 的形狀（一間酒館＝一張 main 面板，分區在裡面切）：

| 分區 | 內容 | 現況 |
|---|---|---|
| 🏠 大廳 | 概況、**快速入口**、店面圖、名稱／圖示／備註、**收合的進階**（移除） | ✅ 完成 |
| 💬 包廂 | 對話清單、開新對話、**對話本體**（✅）、**刪除對話**（✅ 2.5.1）、房間插圖 | ✅ 完成（房間插圖在對話頁） |
| 🎭 卡司 | 卡片清單／編輯器（✅）、插圖集（✅）、內嵌世界書（✅）、**海報牆** | ✅ 完成 |
| 📖 藏書 | 世界書清單＋原始 JSON（✅）、插圖集（✅）、**條目清單編輯器** | ✅ 完成 |

**已經定案的實作方式（不要重新發明）**：

- **一次只畫一個分區**：`TavernSettingsPage` 依 `currentZone` 只建立那一區的元素。
- **`currentZone` 是模組層級的變數，不是 `useState`**。兩個理由：這個面板是常駐的
  （切去別的 panel 再回來、或換酒館，不該被重置回大廳）；而且離線測試的假 React
  把 `useState` 的 setter 做成空的（`() => {}`），靠 `useState` 的狀態轉移在那裡
  驗不到。測試出口：`__setZone` / `__currentZone` / `__zones`。
- **`.dsh-tv-sec` / `.dsh-tv-secTitle` 以前根本沒有 CSS**，所以分區標題長得跟瀏覽器
  預設的 `h3` 一樣——那是「簡陋感」的具體來源之一。現在有樣式了。
- **「移除」收在「進階」裡**（`plan.md` 這張表的要求）：它以前就貼在「重新命名」
  右邊，而說明文字在頁尾，兩者隔了整個畫面。
- **離線測試可以逐欄餵 `__testSeed`**（`taverns` / `activeId` / `summary` / …）。
  在那之前「設定頁要有四個分區」那類斷言是**空跑**的：畫面只渲染了
  「還沒有選定酒館」，而那段說明文字剛好含「對話紀錄」。新的 `4f`／`4g`
  用真的種子，而且**比對元素而不是文字**（大廳的快速入口也寫「💬 包廂」，
  用 `includes` 會讓分區列整條不見時斷言照樣變綠）。

### 7.6 UI 之前可以先決定的小事

- ~~`sidebar.panellist` 能不能取代我們現在**包下整個側邊欄**的做法？~~
  ✅ **2.8.0 定案：兩個都要，而且不再接管側邊欄。**
  - 街＝`main:tavern-street`（真正的主面板）＋插件頁的 `plugins.tab` 分頁；
    同一份 `TavernStreetPage`。燈籠 `sidebar.panellist` 的 id 改 `tavern-street`。
  - **2.7.2 的接管整組刪掉了**：`sidebar.workspaces` @ -1、五個子座位鏡射、
    `TavernSidebarRegion`、拖曳分隔線。側邊欄回到 DSH 原生工作區。
  - 2.7.1／2.7.2 的教訓仍然有效（留給下一個碰座位的人）：
    DSH 的規則是 **`lowest renders`**（priority 小的勝出）；座位快照上的
    `active: false` 是 **abdicated**（渲染期崩掉、被退位），不是「輸了」；
    `renderSlot` 綁在勝出的那一筆註冊上，只認它自己宣告過的子座位。
  ⚠️ 這一版之後**不要再回去接管 `sidebar.workspaces`**：街已經有自己的面板，
    而接管要維護五個子座位的鏡射——那是這一版刪掉的複雜度。
- **對話列已經照原生會話列重做**（2026-09-18，2.5.1）：`slot → title → time → actions`
  四個部分齊全、hover 時時間讓位給 ⋯、⋯ 開一個 portal 到 `document.body` 的選單
  （**改名／分支／刪除**，原生是「改名／分支／封存」——封存沒有對應的酒館概念）。
  改名是行內輸入框（照原生 `.renameInput`）；分支接 DSH 自己的
  `remote.session.fork`；新增了 `chat.rename` 這個 op（檔案／綁定／插圖資料夾／
  主圖 key 四處一起搬，撞名不覆蓋）。
  > 排版與互動的對照表在 `README.md` 的「側邊欄的外觀」那一節。
- ~~**「刪除對話」還沒有按鈕。**~~ ✅ **2026-09-18 完成（2.5.1）**：
  設定頁「💬 對話紀錄」每一列多一顆「刪除」；按一下**不會刪**，只在那一列底下
  就地展開確認（「檔案會真的從磁碟上消失，救不回來」＋ 確定刪除／取消），
  確認後才送 `chat.delete`。順帶處理了「正在看的那份對話被刪掉」——對話頁會自己
  發現並退回設定頁，不會留在一頁不存在的紀錄上。

  > **還沒在真瀏覽器裡驗過**。離線測試只驗得到「確認列、參數、狀態而已」
  > （清單是非同步載入的，假 React 的 `useEffect` 不會跑，所以列在測試裡永遠是空的）。
  > 照 §7.4b 的教訓，要請使用者開著 GUI 走一遍：**列出來 → 按刪除 → 取消（不該刪）→
  > 再按刪除 → 確定刪除（檔案真的不見）**。

---

### 7.7 ⚠️ 這一輪踩到的三個 CSS／DOM 坑（**修 UI 之前先讀**）

1. **同一個 class 名被定義兩次＝排版災難。** `.dsh-tv-chat` 同時是「對話頁訊息容器」
   （`flex-direction:column`）與「側邊欄對話列」（要橫的），兩條同分特異度、後者勝出，
   但 `flex-direction` 不在後者的 `display:flex` 裡 → 對話列被壓成直的、元素互相重疊。
   現在**容器／列分名**（`chatBody` / `chatRow`），而且 `test-client.mjs` 第 12 項
   會掃「同一個 class 定義兩次」。
   > 同型的還有 `split`（兩欄 grid ↔ 拖曳分隔線）與 `tag`（檔案標籤 ↔ 舊標記），
   > 也一起拆了。
2. **portal 到 `document.body` 的元素拿不到主題變數。** 主題定義在側邊欄那棵子樹，
   而 `--dsw-alias-bg-elevated` **根本不存在**——用了它就會落到自己寫的 fallback，
   淺色主題下變成「深字壓深底」（實測：三個標籤全部看不到）。
   解法是 `inheritTheme()`：從側邊欄當下的 computed style 取底色／文字色，
   寫在**選單框**上。
   > **不要**用 `--dsw-alias-bg-base`：它在這個主題裡是
   > `rgba(255,255,255,calc(0 * .45))`，`calc` 讓它算不出顏色。
3. **`event.currentTarget` 在之後的繪製時是 `null`**（React 合成事件會清掉它）。
   需要「從被點的按鈕往上找」時，**在處理器裡就先把它存起來**，或改用
   `document.querySelector` 找一個穩定的錨點。

### 7.8 「運作中」的動畫指示器（`StatusDot`）——要抄就抄這一組數字

原生在「正在做事」時不是轉圈圈，而是**八顆 2×2 方格繞一圈跑**。實作在
`dsh-web-frontend/dist/assets/index-*.js`（`StatusDot`），樣式在同名的 `.css`：

```
RING = [[0,0],[4,0],[8,0],[8,4],[8,8],[4,8],[0,8],[0,4]]   // 繞一圈的順序
<svg width=10 height=10 viewBox="0 0 10 10" shapeRendering="crispEdges">
  RING.map(([x,y], i) => <rect x y width=2 height=2
       style={{ animationDelay: `${(i - 8) * 125}ms` }} />)   // 負延遲＝相位
```

```css
color: var(--dsw-static-deepseek-450)   /* 這台是 #5686fe；--dsh-state-ongoing 也指向它 */
.cell { fill: currentColor; opacity: .15; animation: dot-chase 1s infinite }
@keyframes dot-chase { 0%,12.4%{opacity:1} 12.5%,24.9%{opacity:.6} 25%,37.4%{opacity:.35} 37.5%,to{opacity:.15} }
```

酒館的版本：`lib/client.js` 的 `RUNNING_RING` / `RunningDot` / `.dsh-tv-runCell` /
`@keyframes dsh-tv-chase`，用在**側邊欄對話列的圖示欄**（那一列在跑的時候）。

**判定「在跑」的來源**：原生用 `node.session.running`，我們拿不到（`session.list`
只回文字綁定）——所以用本地狀態：對話頁送出 → 標記、收到結果／失敗／取消 → 清掉
（`runningChats` ＋ `setChatRunning()`），並走 `refreshChannel` 讓側邊欄只重畫
（`useRefreshChannelRerender()`，不重讀清單）。

> 同一個指示器在 DSH 的其他地方（會話列的狀態欄）也用同一組數字——所以照抄它就對了，
> 不要自己發明一顆轉圈圈的 spinner。

### 7.9 主題框架（design tokens）——UI 重新設計的地基

使用者：「UI 都非常簡陋，給（缺）一點現代化以及為了這個項目專門設計的味道」＋
「應該是可以自訂的，我們要設計個簡單的框架讓我們能夠動態注入放進酒館文件夾下」。

**改版前的實況（量出來的）**：129 處寫死的顏色（`#2a3140` ×26、`#6b7280` ×19…）、
只用了 12 個宿主變數、**7 種不一致的圓角**（4/6/7/8/9/10/12px）。每個元件自己挑色
——這就是「膠水感」的來源。

**現在的結構**：

```
lib/theme.js            權威色票：26 個 token ×（dark / light）＋ 純函式
                        （normalizeTheme / themeToCss / fullTokens / themeTable）
<酒館資料夾>/theme.json  這間酒館的覆寫（{ "base": "dark", "tokens": {…} }）
                        整包帶走時外觀跟著走
client 的 token 層       獨立的一個 <style data-dsh-tavern-theme="tokens">，
                        排在元件樣式**前面**；換主題只換這一層
client 的元件樣式        只准寫 var(--dsh-tv-*)，不准有 hex（測試會掃）
```

**token 命名**（元件只准用這些；`--dsh-tv-` 前綴）：

| 群組 | token |
|---|---|
| 底色 | `surface-0`（最底）／`surface-1`（卡片）／`surface-2`（浮起） |
| 邊框 | `line`／`line-soft` |
| 文字 | `text-1`（主要）／`text-2`（次要）／`text-3`（最弱） |
| 強調 | `accent`／`accent-soft` |
| 狀態 | `live`（進行中）／`danger`／`warn`／`ok` |
| 圓角 | `radius-sm`／`radius-md`／`radius-lg`／`radius-pill`（**只有四階**） |
| 陰影 | `shadow-1`／`shadow-2` |
| 動效 | `speed-fast`／`speed-slow`／`ease` |
| 字體 | `font`／`font-reading`／`font-mono` |

**預設色票**（「墨水與暖光」：極簡的骨架 ＋ 酒館的靈魂）：深墨底 `#0e1014`、
卡片 `#151821`、文字 `#e9ecf3`、**強調＝燈籠暖光 `#e2a45c`**。

**兩個刻意的設計決定**：

1. **色票只有一個來源（宿主）**。客戶端 bundle 沒有 ESM import、拿不到
   `lib/theme.js`，所以 `theme.read` 的回應會附上完整的 `defaults` /
   `lightDefaults`。第一版在 client 抄了一份，改色票時兩邊立刻走散（測試直接紅）
   ——那個教訓留在這裡。
2. **client 仍留一份「最小值 fallback」**：第一次開啟、還沒讀到主題之前，
   所有 `var(--dsh-tv-*)` 不能是空的（不然畫面是全裸的 HTML）。
   它跟 `lib/theme.js` 的一致性由測試釘住。

**驗證方式（不必重啟就能驗）**：在頁面裡改 token 層的字，元件的圓角／顏色立刻跟著變
（實測：`--dsh-tv-radius-md` 10px → 18px，`.dsh-tv-menu` 的 `border-radius` 變成 18px）。

> ⚠️ **`theme.read` / `theme.write` 是宿主半的 op，要重啟才會生效。**
> 在那之前 client 用 fallback 色票跑（外觀是對的，只是還讀不到 theme.json）。

**下一步（UI 重新設計）**：token 只是地基。真正的重做是「為這個框架特別定做」的
資訊架構與元件——等設計研究（現代角色扮演前端的視覺語言）回來之後，
照 `docs/design-*` 的規格逐頁重做。功能面的研究已經在
`docs/research-roleplay-features.md`。

## 8. 還沒做的 / 已知限制

> ⚠️ **這一節 2026-09-23 大修過。** 它以前同時寫著「persona 沒做」與「匯出沒做」，
> 而**那兩件都已經完成了**（persona 早在 2.6.5、單卡匯出也是）——一份說「沒做」
> 但其實做了的清單，比沒有清單更危險：接手的人會去做一次已經做完的事。
> **權威版本是 §2b 底下那張表**，這一節只留「為什麼不做」。

| 項目 | 狀態 |
|---|---|
| 插圖的「一大堆表情圖」瀏覽體驗 | 沒動（現在還是縮圖格子） |
| 世界書的 `position` 八種插入位置 | **不做**（我們只有一種） |
| 世界書的 `probability`／`sticky`／`cooldown`／`delay`／**遞迴** | **不做**（理由見 §9） |
| 世界書的掃描範圍 | **只掃這一輪進入的訊息**，不是 ST 的「最後 N 則」 |
| ~~酒館自己的工具（擲骰、換表情圖、記筆記）~~ | **沒做**。**這是「只有 DSH 做得到」的那一塊**（要做要先回答 §9 的問題 2） |
| ~~回覆格式 §9 的三條留白~~ | ✅ **2.6.57 全部定案**（`render.json` 的位置、`choices` 可點但預設關、`rows` 表格＋進度條）。見 `docs/reply-format.md` §9 |
| ~~使用者人設（persona）~~ | ✅ **已完成**（見 §2 的 2.6.47——它寫好了卻從來沒生效過） |
| ~~匯出（單卡／整間酒館）~~ | 單卡 ✅ 完成（PNG ＋ JSON，`client.js` 的 `📤 匯出 PNG 卡`）；**整間酒館**沒做（資料夾本身就是備份） |
| ~~生成參數（溫度、max tokens）~~ | ✅ **已完成**（見 §2 的 2.6.48）。⚠️ **`top_p` 是做不到的**，不是沒做 |
| ~~`stop` 序列~~ | ✅ **已完成**（**2.6.56**，見 §2.6.56）。DSH 支援它，而角色扮演最實用的用法是擋住模型替你說話 |
| 舊版 v2.4 的 UI | **還在**。外觀上已經不是問題（分區都重做了），但那些程式碼沒清 |

---

## 9. 未定案的問題（下次要問使用者的）

1. **酒館自己的工具要不要做**——使用者對「角色能動手」有興趣（他提過「叫他幫我關電腦」）。
   研究發現**全域工具會漏進 preset session**，所以任何工具都要刻意決定。
2. **世界書的掃描範圍**要不要擴大到「最近 N 則」（現在只有進入的那一則）。
   擴大需要讀 session 歷史，那是另一塊 API。

> ~~側邊欄要不要改用 `sidebar.panellist`~~：✅ 2.7.2 已定案——**兩者都要**
> （酒館街 ＋ 燈籠），原因與修法見 §7.6。

---

## 10. 文件導覽

| 文件 | 什麼時候讀 |
|---|---|
| **`docs/plan.md`**（本文件） | **第一個讀**。狀態、環境、下一步 |
| `docs/implementation-spec.md` | 要寫程式之前。12 條規範 ＋ 可以整段照抄的範例 ＋ 實測結果 |
| `docs/redesign.md` | 要動設計之前。功能盤點、分區、被推翻過的方案與理由、DSH 與 ST 的研究附錄 |
| `docs/storage-layout.md` | 要動資料格式之前 |
| **`docs/storage-benchmark.md`** | **要討論「用不用資料庫／向量」之前**。12 萬則的實測：掃描、SQLite、FTS5、bigram、向量、WAL 成本 |
| **`docs/search-plan.md`** | **要動「搜尋」之前**。`lib/search.js` 的形狀、`seq` 的定義、索引失效規則、UI 接線 |
| **`docs/vector-memory-plan.md`** | **要動「向量記憶」之前**。官方（SillyTavern／DSH）怎麼做的查證、`vector.json`、索引格式、檢索注入、成本 |
| `docs/turns-memory-plan.md` | 要動「每句一檔／記憶」之前（§1 是「不要資料庫」的原始理由） |
| **`docs/street-storage-plan.md`** | **要動「酒館街」或房間儲存之前**。街的入口與層級、`rooms/<roomId>/` 的新佈局、session 綁定、遷移步驟（**草案，尚未實作**） |
| `docs/design-comparison.md` | 想知道「為什麼不抄 SillyTavern 的某個做法」 |
| **`docs/reply-format.md`** | **要碰「訊息怎麼被讀懂」之前**。回覆格式的契約（模型可以吐什麼、kind 清單、節點形狀、容錯行為、消費者介面） |
| **`docs/plugin-plan.md`** | **要動「機制插件」或 `plugin` 節點之前**（2.30）。`<酒館>/plugins/<id>.mjs` 的契約、`run(ctx)` 回傳格式、套用語意、安全邊界 |
| **`docs/rpg-simulator-plan.md`** | **要往「RPG 模擬器」再走一步之前**。缺口檢視（三個寫入端不通、沒有條件／觸發層）＋ P1–P5 路線圖 |
| `docs/worldbook-plan.md` | **要動世界書之前**。ST 欄位的可行性盤點（已有／做得到／DSH 做不到）＋實作順序 |
| `README.md` | 給使用者看的（安裝、外觀、緊急恢復） |
| `CHANGELOG.md` | 版本與「為什麼改」 |

---

## 11. 收工前的檢查清單（**2026-09-23 更新**）

- [x] `npm test` **十套**全綠
- [x] 工作目錄沒有殘留的探針檔（`tmp/`、`.sessions/`、假的 `characters/`／`worldbooks/`）
- [x] preset 只有一個（`dsh-tavern`），**由插件自己產生**（帶 `generated-by` 標記）
- [x] 卡片檔已從探針還原成原始位元組
- [x] 新版對話畫面在真的 GUI 裡渲染正常
- [x] **重啟一次 `dsh web`** → §7.4 的五步驗收**全過**
- [x] GUI 裡抓到的兩個真 bug 都修好、都有測試
- [x] 測試產物清乾淨（`characters/酒保.json`、`chats/酒保/` 已刪）
- [x] 使用者的酒館沒有被這一輪弄壞（實測 `tavern.json`／`room.json` 的鍵一個都沒少）

**2026-09-23 這一輪（2.6.46 → 2.6.49）的狀態：**

- [x] 6b（拿掉 `chat.*`）＋ persona 修好 ＋ 生成參數，三件都完成、都有測試
- [x] 客戶端半（`lib/client.js`）**已經在真的 GUI 裡驗過**（HMR 自己推上去了）：
      沒有白屏、`__dshTavern.build = tavern-client-2.6.49`、設定頁與「⚙️ 房間」
      的新欄位都畫得出來、按下去送出的 patch **逐位元組對**（用 hook `fetch` 抓的）：
      `settings.write` → `{"patch":{"temperature":0.9,"maxTokens":768}}`（數字）、
      `room.write` → `{character, room: <房間 id>, patch:{temperature:1.3, maxTokens:null}}`
- [x] **宿主半 2.6.48 的驗收過了**：`tavern.list` 回 `build: tavern-2.6.48`；
      `chat.list`／`create`／`delete`／`rename`／`append`／`messages` **六個全部回
      `unknown op`**；生成參數走真的 HTTP 一圈（數字／字串都收、`null` 來回、
      壞值回 `dropped` 且**不覆蓋原本的值**、磁碟上的檔案真的多那兩個鍵）
- [x] **Agent 面在真的一輪對話裡驗過**：用暫時酒館 ＋ `maxTokens: 24` 送一句話，
      去解 session log（zstd 多 frame）拿 `request/header` →
      `{"provider":"deepseek-official","model":"deepseek-flash","reasoningEffort":"max","maxTokens":24}`
      ——**參數真的到了模型，而且 DSH 自己的 provider／model／effort 一個都沒被吃掉**
      （那正是我在程式碼裡標「⚠️ 一定要呼叫 `next()`」的那個風險）
- [x] **這一輪驗收抓到的第四件事**：`temperature` 沒有出現在 header 裡 → 追出
      **每房設定從來沒有生效過**（§2.6.49）。已修，測試已改成真實形狀
- [x] 暫時酒館用完已清掉（`tavern.remove` ＋ 刪資料夾），**使用中的酒館已還原**
      成使用者自己那一間，使用者的 `tavern.json`／`room.json` 鍵一個都沒少
- [x] ~~⚠️ **還要再重啟一次 `dsh web`**（2.6.49 改了 `lib/index.js`）~~：
      **已經重啟過了**（實測 `tavern.list` 回的 `build` 早就超過 2.6.49）。
- [ ] **2.6.46–2.6.56 還沒有 commit／push**（這台仍然沒有 `git`）。
      ⚠️ **push 一律要先問使用者**（全域指示）。
- [x] ~~**使用者的酒館留了一份示範對話**~~：**已經沒有了**——2026-09-18 檢查時，
      使用者那間酒館的 `chats/` 是空的，只有預設的老闆娘與世界書。
      要刪對話的話現在**有 UI 了**（§7.6）。
- [x] ~~**使用者要上傳 v2.5.0 到 GitHub**~~：**已完成**——GitHub `main` 的
      `b1b93c4` 就是 2.5.0，工作區已 `pull` 對齊。
- [x] ~~上傳之後，重新安裝並確認三個面的版本標記都是 2.5.0~~：**已完成**，
      而且安裝方式從 tarball 改成 `link:`。

**2026-09-23 這一輪（2.6.57，回覆格式的「指定」那一半）的狀態：**

- [x] `npm test` **十一套全綠**（新增 `test-render.mjs`；`test-agent` 多 14、
      `test-workspace` 多 9d、`smoke` 多 11h／11i、`test-client` 多 4s／4t 並擴充 4m／4r）
- [x] 三個面的版本標記都升到 **2.6.57**；`files` 補了 `lib/render.js`（verify 盯著）
- [x] ⚠️ **抓到一個真的壞掉的地方**：`data`／`choices` 兩個 kind
      **從第一天起就不可能解析成功**（`parseStructuredLine` 對每一行都要求 `text`）
      → 已修，`test-client.mjs` 4t 釘住
- [x] ⚠️ **抓到一個白屏級的手誤**：`PARSE_DEFAULT_CONFIG` 被搬上去用、宣告還在下面
      （`var` 的提升只提升宣告）→ `test-client.mjs` 第一個就抓到
- [ ] ⚠️ **要重啟一次 `dsh web`**（這一輪改了 `lib/index.js`／`lib/agent.js`，
      而且多了 `lib/render.js`）。現在跑的是 **`tavern-2.6.56`** 之後的版本，
      重啟後應該是 **`tavern-2.6.57`**
- [ ] ⚠️ **這一輪沒有在真的 GUI 裡走過一遍**（理由同 2.6.56：shell 要一個每次啟動
      都會換的 token）。重啟後請順手看一眼 ⚙️ 設定 的「回覆格式」那一格
      與那兩顆開關
- [ ] **2.6.46–2.6.57 還沒有 commit／push**（這台沒有 `git`）。⚠️ **push 一律要先問。**

**重啟後要驗的四件事**：

```sh
node verify-stop.mjs 3080     # ①②③ 都在這一支裡面（只讀不寫）
```

1. **宿主半換版了**：`tavern.list` 要回 `build: tavern-2.6.57`。
2. **回覆格式真的送到模型**（**這一輪的重點**）：
   ⚙️ 設定 → 回覆格式 選 **`structured`** → 開那間房**說一句話** →
   `node verify-stop.mjs 3080` 看最近的 `request/header`。
   ⚠️ **`request/header` 裡看不到系統提示**——格式指令在 messages 裡。
   要看那一份要解 session log（`verify-stop.mjs` 的註解有教怎麼解）。
   最省事的驗法：**看回覆本身**——`structured` 模式下模型應該吐
   `{"kind":"speech",…}` 而不是小說。
3. **`choices` 與 `rows` 畫得出來**：把「讓選項可以點」打開，請它給幾個選項 →
   選項應該是**按鈕**，按下去**填進輸入框但不會送出**。
4. **`stop` 開關**：打開「擋住它替你說話」→ 說一句話 → header 的 `stop`
   要有四串（`\n使用者：` 等）。⚠️ 同時確認 `provider`／`model` **還在**。

**2026-09-23 這一輪（2.6.56，`stop` 序列）的狀態：**

- [x] `npm test` **十套全綠**（`test-samplers` 多一節、`test-workspace` 多 9c、
      `test-agent` 多 13、`smoke` 多 11g、`test-client` 的 4m 擴充 ＋ 新增 4r）
- [x] 三個面的版本標記都升到 **2.6.56**
- [x] ⚠️ **發現：房間那一層的生成參數以前從來沒有測試過**（4m 只驗酒館層）
      → 補了 `test-client.mjs` **4r**
- [x] **客戶端半證實上線了**（不必問人）：`/plugins/events` 的 graph 裡
      `dsh-tavern` 的 `rev=11ef05efaeb6`，抓下來的那一份與工作區的 `lib/client.js`
      **逐位元組相同**、`node --check` 過、含 `停止序列` 與 `tavern-client-2.6.56`
- [x] **新增驗收工具 `node verify-stop.mjs [port]`**（只讀不寫）：一個指令驗
      「宿主半換版了沒／`stop` 這一格活著沒／模型真的收到什麼」。
      現在跑會**照實紅**（宿主半還是 2.6.49），那正是它應該做的
- [ ] ⚠️ **要重啟一次 `dsh web`**（這一輪改了 `lib/index.js`／`lib/agent.js`）。
      現在跑的是 **`tavern-2.6.49`**（實測：`tavern.list` 回 `build: tavern-2.6.49`），
      重啟後應該是 **`tavern-2.6.56`**
- [ ] ⚠️ **這一輪沒有在真的 GUI 裡走過一遍**：客戶端那一層 shell 要一個**每次啟動
      都會換的 token**，而 agent 手上沒有（`/` 回 `dsh web authentication required`，
      但 `/plugins/*` 與 `/api/dsh-tavern/*` 不必）。離線那一條驗的是**元素與值**
      （4m／4r），真瀏覽器那一條驗的是**排版**——所以下面第 2 步請你順手看一眼。
- [ ] **2.6.46–2.6.56 還沒有 commit／push**（這台沒有 `git`）。⚠️ **push 一律要先問。**

**重啟後要驗的三件事**：

```sh
node verify-stop.mjs 3080     # ① ② ③ 都在這一支裡面（只讀不寫）
```

1. **宿主半換版了**：`tavern.list` 要回 `build: tavern-2.6.56`。
2. **`stop` 這一格真的進去了，而且看得到**：`verify-stop.mjs` 用一個**故意的壞值**
   （17 個）問 `settings.write`——壞值**不會被寫進檔案**，所以那是唯一一個
   「證明新欄位活著、又不留痕跡」的問法。回 `dropped` 裡有 `stop（…）` 才算過；
   回 `unknown op` 或沒有 `dropped` 就是還沒重啟。
   ⚠️ **順手在畫面上看一眼**（`docs/plan.md` §2.6.56 說明了為什麼這一輪沒能自己驗）：
   ⚙️ 設定 最下面那一格**停止序列**、以及對話頁 **⚙️ 房間** 的那一格，
   兩個都應該是一行一個的輸入框（留空＝沒有）。
3. **模型真的收到了**：在酒館裡**說一句話**（要真的跑完一輪），再跑一次
   `verify-stop.mjs`。它會把最近一次的 `request/header` 印出來：
   `provider`／`model` 一定要在（被吃掉的話症狀是「選了模型卻沒生效」，
   而它看起來像 DSH 壞了，見 §2.6.48），`stop` 只在有設的時候出現。
   > ⚠️ 三個實測事實寫在 `verify-stop.mjs` 的註解裡，下次要讀 session log 別再踩：
   > log 在 `~/.dsh/sessions/<工作區編碼>/<session-id>/`（**深一層**）、
   > 一份 783KB 的 log 有 **514 個 zstd frame** 而 `zstdDecompressSync(整份)`
   > 只回 **232 bytes**、header 在 **`data.header.config`**。


**這一輪（2026-09-18）的未完成項：**

- [ ] **2.5.1 的新 UI 要在真瀏覽器裡走一遍**：對話列的 ⋯（改名／分支／刪除）
      與設定頁的刪除鈕。離線測試驗到的是「結構、參數、狀態」，**列真的畫出來、
      按了真的送對 op** 只有真瀏覽器看得到（§7.4b 的教訓）。
- [x] ~~**宿主半要重啟一次**~~：**2026-09-18 在 Windows 上驗過，已經是 2.5.1 了**——
      `tavern.list` 回 `build: tavern-2.5.1`（＝工作區的 `TAVERN_BUILD`），
      而且 `chat.rename` 回的是參數錯誤，不是 `unknown op`。
- [x] ~~Windows 那台是 tarball 複製~~：**改成 `link:` 了**（§6.1c），
      而且實測過「改工作區 → rev 自己變 → bundle 跟著變」，不必重啟。
- [ ] **2.5.1 還沒有 commit／push**（工作區改了 `lib/client.js`、四個版本標記、
      `test-client.mjs`、`CHANGELOG.md`、`README.md`，加上 `docs/plan.md`）。
      ⚠️ **Windows 這台沒有 `git`**（不在 PATH、標準路徑也沒有）——要 commit 得在
      另一台做，或先在這台裝 git。**push 一律要先問使用者**（全域指示）。
- [ ] 使用者的酒館 `tavern.json` 的 `name`：一台是**空的**（顯示資料夾 basename），
      另一台是 `tavern`。要改的話在 GUI 的「🏠 這間酒館」改名。

---

## 12. 這一輪（2026-09-17 晚）多做了什麼

§7.1 與 §7.2 都在這一輪做完了。新增的檔案與 op：

| 新增 | 內容 |
|---|---|
| `lib/preset.js` | 插件自己安裝酒館模式的 preset。**不在啟動時裝**、**不覆蓋使用者改過的** |
| `lib/worldbook.js` | （稍早）世界書的觸發邏輯 |
| op `chat.delete` | 刪一份對話（只刪那個 `.jsonl`；插圖留著；解掉綁定） |
| op `chat.append` | 追加訊息到 `.jsonl`（**不改寫既有內容**） |
| op `chat.messages` | 讀訊息（壞行跳過，不讓一行壞資料毀掉整份對話） |
| op `preset.ensure` / `preset.status` / `preset.remove` | preset 的安裝／檢查／移除 |
| op `session.bind` / `read` / `list` / `unbind` / `rebuild` | 對話 ↔ session 的對照表 |
| 客戶端 `__chat` | session 生命週期：`available` / `ensure` / `send` / `cancel` |
| `test-preset.mjs` | preset 安裝（4 段） |
| `test-client.mjs` §8／§9 | session 控制器與逐字串流 |

**這一輪抓到的兩個 bug**（都是測試抓到的，不是我想出來的）：

1. **YAML 單引號裡反斜線不用跳脫。** 我畫蛇添足地把 Windows 路徑的 `\` 寫成 `\\`，
   那會產生一條**真的不存在**的路徑。單引號 style 唯一的跳脫是「兩個單引號代表一個」。
2. **ST 的 `matchWholeWords` 對中文是壞的**（稍早）：JS 的 `\w` 只有 ASCII，
   所以「酒」會在校「**酒店**」裡命中。我們讓它對非 ASCII 無效。

---

## 13. 2026-09-18 稍晚（Windows）：分區外殼，以及清掉 223 行死碼

### 13.1 死碼清除（**動手改 UI 之前必須先做**）

`lib/client.js` 裡有 12 組同名的頂層宣告，而 JS 的規則是「同一個作用域裡
**最後一個宣告勝出**」——所以前面那一份是死碼，**改它不會有任何反應**。
真正重複的有三處（其餘兩組是 PowerShell 雜湊表**不分大小寫**造成的誤判：
`RPC`/`rpc`、`cardAssets`/`CardAssets`）：

| 位置 | 內容 |
|---|---|
| `reasoningDeltaOf` | 兩份內容相同（第二份的 JSDoc 比較完整） |
| `ASSET_LABELS` / `ASSET_LABELS_BY_DIR` | 兩份內容相同 |
| 圖示那一整塊 | `IconEdit`／`IconBranch`／`IconTrash`／`IconThink`／`RunningDot`／`ThinkingRow` ＋ `RUNNING_RING`——**7 個宣告全部**在 200 行之後又被宣告一次（SVG 路徑資料一模一樣，只差排版） |

刪掉 191 ＋ 16 ＋ 16 ＝ **223 行**：`node --check` 過、`npm test` 八套全綠、
每個名字只剩一個宣告。⚠️ **判斷方法要可靠**：第一版的掃描腳本沒遮掉
template literal，給出「只有一組重複」的錯誤結論。可靠的做法是直接列出
`^    (function|var|const|let) NAME` 再按名字數重複——**4 空格縮排就是同一個作用域**。

> 為什麼非先做不可：那六顆圖示正是 ⋯ 選單在用的，而它們有兩份。
> 改到前面那一份＝怎麼改都沒反應。

### 13.2 四分區外殼

見 §7.5。**五個分區**（2.6.5 起多了 ⚙️ 設定）在同一張 `main:tavern` 面板裡切換、一次只畫一區；
`currentZone` 走模組層級變數（理由與測試出口見 §7.5）。

真瀏覽器（ego-browser）驗過：

- **五個分區**各切一次，**每次都只亮一個分頁**、內容正確換過來。
- 大廳的快速入口帶著數量（`1 份對話／1 張卡／1 本`），按了真的跳區。
- 「進階」收合時**移除鈕根本不在 DOM 裡**（不是只有視覺上藏起來），
  展開後按鈕與說明一起出現。

> ⚠️ 兩個操作教訓（下次驗 UI 會再遇到）：
> 1. **`ego_click` 的合成點擊對那顆 ⋯ 按鈕沒有觸發**，用 DOM 的 `.click()` 才會。
> 2. **讀 DOM 要等 React flush**。在同一個 JS turn 內 `.click()` 完立刻讀，
>    會拿到舊畫面——看起來像「點了沒反應」，其實只是還沒重繪。

### 13.3 四分區完成（同一天的第二輪）

1. ~~💬 包廂的房間插圖~~：**已經有了**——對話頁（`main:tavern-chats`）本來就掛著
   `AssetManager { kind: 'chat' }`。包廂那一區列的是「有哪些對話」，而房間插圖
   屬於「那一份對話」，所以它留在對話頁是對的，不要搬進包廂。
2. ✅ 🎭 卡司的**海報牆**：沒選卡＝海報牆（找卡）、選了＝編輯器（改卡）＋返回鍵。
3. ✅ 📖 藏書的**條目清單編輯器**：只做常用欄位（標題／關鍵字／常駐／內容），
   其餘欄位原樣保留；原始 JSON 收合成「▸ 原始 JSON」，
   但**解析不了時強制展開**（不然使用者會卡在一個沒有出口的畫面）。
4. ✅ 版本標記升到 **2.6.0**（三個面 ＋ `package.json` ＋ `dsh.plugin.json`）。

**這一輪的驗收**：`npm test` 八套全綠；真瀏覽器（ego-browser）走過分區切換、
快速入口、進階收合、海報牆 → 編輯器 → 返回、藏書條目改一個欄位
（改完原始 JSON 立刻跟著變，而且**磁碟上的檔案沒有被動到**——沒按儲存就不寫檔）。

> 兩個設計上的取捨留在這裡，以後不要「順手修掉」：
> - **條目編輯器會重新格式化 JSON**（`JSON.stringify(…, null, 2)`）。這是刻意的：
>   要精確控制排版的人走原始模式。反過來說，**不可以**為了保留排版而放棄
>   「改一個欄位」的簡單模型。
> - **`worldbookPatch` 是純函式**（回新的文字，不碰 state）。抽出來是為了測得到
>   ——`MapWorldbooks` 的清單在 `useEffect` 裡非同步載入，而假 React 的
>   `useEffect` 是空函式。

### 13.4 裝修：`style.bubble` 與 `custom.css`（同一天第三輪）

使用者：「我記得叫你設計一種格式讓我能夠透過目錄來修改，例如背景顏色、
**對話框風格**之類的」。查下去發現：**顏色那一半 2.5.x 就做好了**
（`theme.json` 的 31 個 token），**形狀那一半沒有**——token 只能換數值。

補了兩層（**`lib/theme.js` 是唯一來源，驗證與文件都從 `THEME_STYLE_KEYS` 長出來**）：

| 層 | 內容 | 誰讀 |
|---|---|---|
| `theme.json` 的 `style.bubble` | `bubble`／`plain`／`tail`／`paper`（列舉） | 宿主（`theme.read` → `normalizeTheme`） |
| `<酒館>/custom.css` | token 改不到的形狀／材質／背景圖／動畫 | 宿主原樣讀出，客戶端包 `@scope` 注入 |

三個實作決定（都有測試釘住）：

1. **氣泡樣式走 CSS 變數，不是 class**：元件樣式是靜態一層，主題是「換一間酒館
   才換一次」。用變數只要換那一層，不必讓每一顆氣泡知道自己是哪一種樣式。
2. **打錯的樣式名要落回預設「而且回報」**（`dropped` 裡會有 `style.bubble`）——
   默默用預設會讓使用者以為自己改了。
3. **`custom.css` 一定包 `@scope (.dsh-tv-view)`**：SillyTavern 的
   `* { text-shadow }` 污染整個宿主是前例。不支援 `@scope` 的瀏覽器整段忽略
   （刻意的降級，不是破口）。`scopeCustomCss()` 抽成純函式才測得到
   ——假的 `document.head.appendChild` 是空的。

**已經放進使用者的酒館**：`theme.json`（31 個 token ＝目前預設值，所以外觀不變，
改哪一行就只有那行變）＋ `custom.css`（整份註解掉的範例）。
⚠️ 31 個 token 全部 pin 住是有代價的：**以後內建色票改了，這間酒館不會跟著走**
（要刪掉那一行才會回去繼承）。

> ⚠️ **這一輪的宿主半還沒生效**：`theme.read` 要回傳 `style` 與 `customCss`，
> 而路由與模組是載入時的常數 → **要重啟 `dsh web`**。
> 客戶端那一半（變數驅動外觀）已經在真瀏覽器上量過：`plain` 讓圓角／邊框／內距
> 歸零、`tail` 讓 `::after` 從 `none` 變 `block`，而且「我的訊息」有自己的變數。

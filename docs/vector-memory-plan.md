# 向量記憶（設計）：官方怎麼做，我們在「單一插件、零外部依賴」下做到哪一半

> **狀態（2.22.0，2026-11-16）**：已實作。`lib/vector.js`、宿主半 6 個 `vector.*` op、
> agent 面在 `agent/pre-step` 檢索注入、瀏覽器半「🔎 向量」分頁；測試
> `test-vector.mjs`、`test-agent` 9e、`test-client` 4z。
>
> **這一頁是「先看官方」的紀錄**：§1 是查證結果（附來源），§2 之後才是我們的實作。
> 相關：`docs/storage-benchmark.md`（為什麼不用向量資料庫）、`docs/search-plan.md`
> （另一條「找回」的路：全文搜尋）。

---

## 0. 一句話

> **預設引擎是內建的：字元 n-gram 特徵哈希向量，純 JS 在 DSH 行程裡算。**
> 免安裝、免 API、免下載、離線可用；`chat.jsonl` 是真相，索引只是
> `~/.dsh/cache/` 裡可以丟掉重建的檔案。
>
> 想要**神經 embedding** 的人按一下「下載神經引擎」：插件本身**不帶**任何權重，
> 只在你按下去之後才下載 llama.cpp prebuilt ＋ bge-small-zh 小模型（約
> 80–120 MB）到 `~/.dsh/cache/dsh-tavern/neural/`，之後由本機 llama-server
> 提供 OpenAI 相容 `/v1/embeddings`。**要下載什麼、要不要下載，都由你決定**；
> 不下載就完全用內建引擎。
>
> 誠實的限制：內建引擎抓的是字面重疊（人名、地名、約定、同一句片段），不懂
> 同義詞（「客棧」≠「旅店」）。神經引擎解決這個，但品質取決於模型。

---

## 1. 官方怎麼做（2026-11-16 查證）

### 1.1 SillyTavern（酒館生態的「官方」）

| 元件 | 官方做法 |
|---|---|
| **Vector Storage**（內建擴充） | 用 [Vectra](https://github.com/Stevenic/vectra) 管檔案向量，存在使用者資料目錄的 `/vectors`、**一份文件一個 JSON 索引檔**。自己**不算向量**，要配 provider。 |
| **embedding provider** | 本機：Local (Transformers)（Node server 跑 ONNX，預設 `jina-embeddings-v2-base-en`）、WebLLM、Ollama、llama.cpp server、vLLM；API：OpenAI、Cohere、Google、TogetherAI、SiliconFlow 等。⚠️ 換模型／換來源就要全部重算。 |
| **Chat Vectorization** | 每則訊息背景向量化；長訊息切 **400 字** chunk（自然邊界）。檢索：最近 **2 則**當查詢、相似度門檻 **25%**、取 **3 則**、最近 **5 則不參與**；用「past events」模板插入；⚠️ 官方警告它與 prompt caching 互斥。 |
| **Data Bank** | 文件 RAG：切塊大小／重疊／邊界、檢索 chunk 數、注入模板與位置（門檻建議 0.2–0.5）。 |
| **Summarize** | 自動摘要寫進聊天檔 metadata；可用 Main API（同一組模型）；每 N 則／N 字更新。 |

來源：[Chat Vectorization 文件](https://docs.sillytavern.app/extensions/chat-vectorization/)、
[Data Bank (RAG) 文件](https://docs.sillytavern.app/usage/core-concepts/data-bank/)、
[Summarize 文件](https://docs.sillytavern.app/extensions/summarize/)。

### 1.2 DeepSeek Harness（宿主本體）

查了目前安裝的 DSH（Desktop 0.2.2-rc.3／`@deepseek-ai/dsh` 2026-11 版）的套件清單與文件：

- **沒有** embedding 服務、**沒有** 向量索引、**沒有** RAG／記憶套件。
- 唯一的模型入口 `@deepseek-ai/dsh-llm` 是 provider-neutral 的**文字串流**，
  沒有 embeddings 方法；官方儲存是 `ctx.storage`／`ctx.storageDomain`（KV），
  不是向量庫。
- DSH 是插件系統，所以「寫一個 embedding 插件」技術上可行；但**使用者要求
  單一插件自己具備、不要額外安裝任何東西**——所以這一版不拆插件、不引入
  npm 依賴，把引擎直接做在 `lib/vector.js` 裡（純 JS，零依賴）。

### 1.3 我們照抄什麼、不照抄什麼

| 照抄 | 不照抄（這版不做） |
|---|---|
| 檔案型向量索引（自己的 manifest＋Float32 檔，不走 Vectra／向量資料庫） | 神經 embedding 模型（需要外部依賴；見 §0） |
| 每則訊息切 400 字塊、自然邊界 | 背景自動向量化（按按鈕才做，成本可見） |
| 查詢最近 N 則（預設 2）、門檻 0.25、取 3 塊、最近 5 則不檢索 | Vector summarization（官方自己標實驗性） |
| 「過去的片段」模板注入（接在訊息尾巴，不動系統提示前綴） | Data Bank 的文件庫（PDF／網頁／YouTube） |
| 換引擎／換模型就要重建（索引按引擎分資料夾） | 自動摘要（Summarize 那一套；見 §8） |

---

## 2. 實作形狀

### 2.0 層級（先講清楚誰共用、誰分開）

| 層級 | 東西 | 實際位置 | 共用範圍 |
|---|---|---|---|
| **DSH（全域）** | 神經引擎的 runtime（`llama-server`）＋模型權重（GGUF）＋`server.json`（pid／port） | `~/.dsh/cache/dsh-tavern/neural/` | **所有酒館、所有房間共用一份**；`neural.remove` 也是一次清全部 |
| **酒館** | 引擎選擇、embedding 來源／模型／金鑰、檢索參數（`vector.json`） | `<酒館>/vector.json` | 這間酒館的**所有房間**共用（換一次全店生效） |
| **房間** | 向量索引（`manifest.json`＋`vectors.f32`）、記憶 `memory/*.md`、`chat.jsonl` | 索引在 `~/.dsh/cache/dsh-tavern/<酒館>/vectors/<room>/<引擎>/`；資料在 `rooms/<room>/` | **每間房各自一份**（不同房間的內容不同，不能混） |

一句話：**權重是「安裝的一份」，設定是「一間酒館的一份」，索引與資料才是「一間房一份」。**

### 2.1 設定檔：`<酒館>/vector.json`

```json
{
  "version": 1,
  "enabled": false,
  "provider": {
    "engine": "local",
    "baseUrl": "",
    "model": "",
    "apiKey": "",
    "batchSize": 16
  },
  "retrieval": { "queryMessages": 2, "topK": 3, "minScore": 0.25, "retain": 5, "template": "" },
  "chunk": { "chars": 400 }
}
```

- `engine: "local"`（預設）：內建引擎，**不需要任何外部設定**；`model` 固定是
  `builtin-hash-v1`（它是索引資料夾的身分）。
- `engine: "neural"`（選用）：**按「下載神經引擎」才下載** llama.cpp runtime＋
  bge-small-zh 模型（約 80–120 MB，到 `~/.dsh/cache/dsh-tavern/neural/`），
  之後本機 llama-server 提供 OpenAI 相容 `/v1/embeddings`；不下載就沒有這條路。
- `engine: "openai"`（選用）：填入 OpenAI 相容的 `baseUrl`／`model`／`apiKey`
  （Ollama／LM Studio／vLLM／SiliconFlow／OpenAI）。不填就沒有這條路，不影響
  內建引擎。
- `enabled` 預設 **false**：要不要在每一輪生成前多花一次計算（內建＝CPU 很小；
  外部＝會花錢）由你決定。
- ⚠️ 舊設定（2.21.x 沒有 `engine`）用「有沒有 baseUrl」推斷：有＝外部，無＝內建。

### 2.2 內建引擎：字元 n-gram 特徵哈希

```
文字 → 特徵：
  拉丁字詞（≥2 字）            w:tavern
  中文連續字的 2-gram／3-gram   b:阿蘅、t:鯨落港
  單一中文段（只有一字）        c:她
→ FNV-1a 哈希到 1024 維、隨機正負號、TF = 1+log(count)
→ L2 正規化
```

- 查詢與文件用**同一個函式**，所以點積就是餘弦相似度：是一套真的向量空間模型
  （vector space model），只是特徵是字面片段。
- 1024 維、純 JS；一間房幾百到幾千塊的索引是幾 MB，查詢是線性掃描（毫秒級）。
- 中文不需要分詞器；英文以字詞為單位。
- **不懂同義詞**；同一個字詞換句話說（「客棧」vs「旅店」）不會命中。這是拿
  「零外部依賴」換來的限制，寫在這裡而不是藏起來。

### 2.2b 神經引擎（選用下載）

神經 embedding 需要「runtime ＋ 權重」，幾百 MB、有平台差異，不能也算是
「插件自帶」。所以做法是**插件帶下載器、使用者按才下載**：

| 東西 | 來源 | 大小（約） |
|---|---|---|
| llama.cpp prebuilt（`llama-server`） | GitHub Releases `ggml-org/llama.cpp`（由 GitHub API 解析最新版；macOS arm64 有釘住的保底版本） | macOS arm64 實測：壓縮 **11 MiB** → 解壓 **58 MiB**（其他平台不同） |
| **模型（可選）** | HuggingFace `CompendiumLabs/bge-*-zh-v1.5-gguf`（MIT） | small **25 MiB**（512 維）／base **105 MiB**（768 維）／large **332 MiB**（1024 維），全部 q8_0 |

**模型選擇**：全 DSH 共用一份，選擇存在
`~/.dsh/cache/dsh-tavern/neural/config.json`（`{ model: "<id>" }`）；換模型＝
下載另一個 GGUF ＋索引重建（索引目錄按模型分開，舊的不會混）。預設
`bge-small-zh-v1.5-q8_0`；UI 在 ⚙️ 設定 → 🔎 向量引擎 的下拉選單（顯示維度／大小／
是否已下載）。

- 下載到 `~/.dsh/cache/dsh-tavern/neural/`（**不進 git、不進插件包**）；UI 有
  「刪除下載」可以整個清掉。
- 下載完按「啟動」（或直接按「建立／更新向量」，宿主會自動 ensure）→
  `llama-server -m <gguf> --embeddings --host 127.0.0.1 --port <free>` →
  輪詢 `/health` → 就緒後寫 `server.json`（pid／port）。
- 之後跟外部 provider 一樣走 `POST <url>/embeddings`；agent 面讀 `server.json`
  拿端點（**不會**自己 spawn；server 沒開就安靜跳過向量注入）。
- 平台：macOS／Linux 用 `.tar.gz`＋`tar`；Windows 用 `.zip`＋PowerShell
  Expand-Archive（未在 Windows 實測，UI 會顯示「這個平台沒有 prebuilt」以外的
  錯誤）。沒有 prebuilt 的平台（例如 FreeBSD）直接不支援。
- 全部本機：不上傳文字、不需要 API key；缺點是第一次下載與啟動要等，CPU 推理。

### 2.3 索引：`~/.dsh/cache/dsh-tavern/<酒館短雜湊>/vectors/<room>/<引擎>/`

```
manifest.json
{ "schema": 1, "model": "builtin-hash-v1", "dim": 1024, "chunkChars": 400,
  "builtAt": "…", "sourceMtimeMs": 1763…, "maxSeq": 42,
  "chunks": [ { "seq": 3, "index": 0, "hash": "…", "text": "…" }, … ] }
vectors.f32        # Float32 little-endian，row-major，**已 L2 正規化**
```

- **不住酒館資料夾**：索引是可丟的快取，刪掉只是要重新算（內建引擎重算成本＝CPU）。
- `hash = sha1(引擎/模型 + chunk 原文)`：增量單位。同一份資料再按一次「建立」
  是 0 次重算；改一則只算那一則；加一則只算新的那一則。
- 引擎／模型分資料夾：換引擎（內建 ↔ 外部）或換外部模型就是另一份索引，不會混。
- `sourceMtimeMs`：對話檔的 mtime，用來標「過期」（提醒重建；不影響正確性）。

### 2.4 檢索（agent 面、每一輪生成前）

```
agent/pre-step（async）
  ├─ 最近 queryMessages 則訊息（role != system）→ 文字
  ├─ 查詢向量（內建＝直接算；外部＝打 provider）
  ├─ searchVectors：點積 → 門檻 → topK → 排除最近 retain 則（seq > maxSeq - retain）
  ├─ 套 template（預設「以下是對話中較久以前、與現在話題相關的片段…」）
  └─ prependLore(messages, text)  ← 跟記憶／世界書同一條路（接在最新使用者訊息前面）
```

- 注入在**訊息尾巴**，不動系統提示前綴 → 對 KV cache 友善（對照 ST 自己警告的
  「向量化與 prompt caching 互斥」）。
- 任何失敗（沒啟用／沒索引／外部 provider 掛掉／維度不合）都**安靜跳過**；
  `AbortSignal.timeout(12000)` 防卡住生成。
- 內建引擎沒有網路，所以「掛掉」只剩「沒有索引」這一種。

### 2.5 為什麼不是「真的向量資料庫」

見 `docs/storage-benchmark.md` §3：10 萬條 ×768 維暴力 top-10 是 79 ms。
酒館一間房是幾百到幾千塊，索引就是一個 manifest ＋ 一個 Float32 檔 ＋ 線性掃描。
ANN／向量資料庫的門檻（百萬級、毫秒級）不是酒館。

---

## 3. 宿主半的 op（RPC）

| op | args | 回傳 |
|---|---|---|
| `vector.read` | `{ id, character, room }` | `{ config（無金鑰）, status }` |
| `vector.write` | `{ id, patch }` | `{ config }`；外部金鑰省略／空＝保留，`clear: true`＝清掉 |
| `vector.build` | `{ id, character, room }` | `{ embedded, reused, chunks, dim, bytes, ms, status }` |
| `vector.purge` | `{ id, character, room }` | `{ removed, status }` |
| `vector.test` | `{ id }` | `{ engine, model, dim, ms }`（內建＝直接算；外部＝真的連一次） |
| `vector.query` | `{ id, character, room, query }` | `{ text, hits, skipped, tookMs }`（除錯用） |

## 4. 瀏覽器半：兩塊 UI（層級對齊）

| 位置 | 管什麼 | 說明 |
|---|---|---|
| **⚙️ 設定 →「🔎 向量引擎」**（酒館層） | 啟用開關、引擎／來源／模型／金鑰、檢索參數、**神經引擎下載／啟動／停止／刪除** | 這是酒館的設定（**所有房間共用**）；神經權重／server 是**全 DSH 共用** |
| **房間分頁 →「🔎 向量」**（房間層） | 這一間房的索引狀態、建立／更新、清除 | **只有每間房各自的索引**；引擎設定指向 ⚙️ 設定 |

> 2.24.0 之前，引擎／下載全部畫在房間分頁——層級對不上（在房間裡下載全 DSH 的權重）。
> 現在拆開：房間分頁不再有引擎選單／來源欄位／下載按鈕。

- **引擎**：內建（預設）／神經（按一次下載）／外部 OpenAI 相容（選用）。
  - 內建：只顯示說明與「測試向量」；沒有來源／模型／金鑰欄位。
  - 神經：**模型下拉**（small／base／large，顯示維度、大小、是否已下載）、
    下載進度（runtime／模型、% 與 MiB）、下載／啟動／停止／刪除；
    下載與啟動都要使用者按（沒有任何背景偷偷下載）。換模型後索引要重建。
  - 外部：來源、模型、API 金鑰（空白＝保留；另有清除金鑰）。
- 檢索參數：查詢用最近幾則／取回幾塊／最低相似度。
- 按鈕：儲存設定、測試（內建＝測試向量／外部＝測試連線）、建立／更新向量
  （回報新算／沿用）、清除（二段確認）。
- 狀態：`索引：N 塊 / D 維 / K KiB · 已是最新｜⚠️ 對話有更新，需要重建`。

## 5. 測試釘住的事

`test-vector.mjs`：

- 內建引擎：特徵（中文 2/3-gram、拉丁字詞）、L2 正規化、同字詞相似 > 無關、
  **把全域 fetch 藏起來照樣算得出來**（證明真的不用外部）；
- 設定：內建預設、舊設定推斷、金鑰語意、內建↔外切換不帶走外部金鑰；
- 切塊（接回去等於原文、每塊不超過上限）、增量（同資料 0 重算、改一則只算一則）、
  索引位置（只住 DSH_HOME/cache）、過期標記、purge 不碰對話；
- 外部客戶端：批次／Authorization／HTTP 錯／不是 JSON／數量不符／維度不一致；
- 檢索：模板、retain、關閉／沒索引／外部未設定都回空字串。

`test-neural.mjs`：平台→asset 對應、release asset 挑選（不會挑錯架構）、
GitHub API 掛掉的保底、路徑／`server.json`／狀態／刪除（**不真的下載**）。

`test-neural-live.mjs`（手動，會下載 ~80–120 MB）：真的下載、啟動 llama-server、
打 `/v1/embeddings`、驗「相關句子相似度 > 無關句子」、重用同一個 server、清乾淨。

`test-agent` 9e：向量真的在 `agent/pre-step` 被注入、關掉不動、外部 provider
掛掉原樣放行（內建引擎那一段連 fetch 都不需要）。

`test-client` 4z：分頁、引擎切換、內建存檔只送 `{engine}`（不覆蓋外部欄位）、
切外部才出現來源欄位、測試、建立索引、二段清除、狀態文字。

## 6. 成本與安全

- **內建引擎免費**：純 CPU，沒有網路、沒有下載。實測 6 間房共 3 萬塊：
  **482 ms 建完、索引 117 MiB（1024 維 ≈ 4 KiB/塊）、單次查詢約 21 ms**。
  索引只住 `~/.dsh/cache/`；嫌大就按「清除向量」，對話不受影響。
- **神經引擎**：不用 API 錢，但第一次要下載約 80–120 MB＋啟動模型（幾秒）；
  之後 CPU 推理（bge-small 很快，但仍比內建引擎慢）。macOS arm64 實測：下載約
  **36 MiB**、佔磁碟約 **83 MiB**；啟動後 `/v1/embeddings` 維度 **512**。
  **下載是使用者按的**，
  插件不會自己抓；下載什麼版本由下載器解析當時的 llama.cpp 最新 release。
- **外部引擎**：embedding 要錢、每一輪查詢多一次呼叫；金鑰是明碼存在
  `vector.json`（跟酒館資料夾一起走），UI 有「清除金鑰」。
- 索引可丟：清掉只失去「不用重算」的好處，不影響對話與記憶條目。
- 隱私：內建引擎完全在本機；外部引擎會把文字送到 provider（自己選的）。

## 7. 限制（這一版刻意不做）

- 內建引擎**不是神經語義向量**：同義詞不會命中。神經引擎可以，但要下載，
  而且**下載回來的 binary／模型不在版控、不在插件包裡**（那是刻意的）。
- Windows 的 `.zip` 解壓路徑**未在 Windows 實測**；macOS（arm64）是主要驗證平台。
- 只索引**對話訊息**（`chat.jsonl`），不含 `memory/*.md`、世界書、Data Bank 文件。
- 沒有 rerank、沒有 ANN、沒有跨房索引（一次一間房）。
- `vector.build` 是同步 RPC（沒有背景佇列／進度條）：幾百塊很快，三萬則要等一下。
- 查詢是「最近 N 則整段 join 成一個向量」；不是每則各查再合併。

## 8. 下一步（依序，不是許願池）

1. **檢索品質**：先量「該命中的有沒有命中」，再談改進（例如按房間 IDF 加權、
   BM25 混合、bigram 之外的詞幹）——全部都可以在零依賴的範圍內做。
2. **摘要草稿**：用 DSH 的 `ctx.llm` 產生摘要草稿，使用者按「存成記憶」才寫入
   `memory/*.md`。這會改變「插件不呼叫模型」那條邊界，要先設計。
3. 文件庫（Data Bank 式）等真的有人要餵設定集再說。

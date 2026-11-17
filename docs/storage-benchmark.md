# 儲存與檢索的實測（2026-11-16）

> **一句話**：檔案仍然是真相；**SQLite 只可能是可丟索引**；**向量不需要資料庫**。
>
> 這一頁不是推論，是 `bench/storage-bench.mjs` 跑出來的數字。要重跑：
> `npm run bench`（細節見 [`bench/README.md`](../bench/README.md)）。
> 這份結果取代了 `docs/turns-memory-plan.md` §1 原本「先用推論擋住」的寫法。

---

## 0. 六個結論

1. **酒館規模的搜尋根本不需要資料庫。** 12 萬則（23.7 MiB 文字）：
   純文字行掃描 **82 ms**、SQLite 全表掃描 **28 ms**。差 3 倍，但兩者都是
   「按下去才等一下」的量級——而 SQLite 要多一份 16 MiB 的同步檔案。
2. **中文讓 SQLite FTS5 幾乎廢掉。** `unicode61` 對中文召回率 **0**；
   `trigram` 只能查 **3 字以上**，兩字詞（人名、地名、物品）全部 miss。
   對中文酒館來說，FTS5 不是可選項。
3. **真要索引，文字索引（bigram）比 SQLite 適合。** 12 萬則：
   建 **485 ms**／索引 **24.4 MiB**／載入 78 ms／查詢 **≈0 ms**，而且兩字詞可用。
   索引是快取，住 `~/.dsh/cache/`，刪掉重建。
4. **向量不需要向量資料庫。** 10 萬條 × 768 維 Float32 ＝ **293 MiB**，
   暴力 top-10 **79 ms**；3 萬條 ＝ 88 MiB、**≈24 ms**。酒館記憶的條數遠低於此。
5. **SQLite 當索引的維運代價是真的。** WAL 未 checkpoint 時只複製 `.db`
   ＝ 2000 列只讀到 **1983** 列（雲端同步／備份的日常）；兩個連線同時寫
   直接 `database is locked`。
6. **每句一檔是給人／工具看的，不是給程式批次讀的。** 10,000 個 `.md`：
   `readdir` 6 ms、全部讀完 312 ms；同一批資料讀 `chat.jsonl`＋parse 只要 11 ms。

---

## 1. 環境與方法

| | |
|---|---|
| 機器 | Apple M1 Max／64 GB／macOS／APFS |
| 宿主 | DSH 桌面版 runtime **Node 24.21.0**（Electron as node） |
| SQLite | **3.53.4**，FTS5 已編入 |
| 資料 | 合成 6 間房、SillyTavern 格式 `chat.jsonl`（`mes`／`is_user`／`send_date`） |
| 查詢 | 2 字（阿蘅）、3 字（鯨落港）、3 字罕（油紙傘）、不存在（深海的第七個太陽） |
| 召回對帳 | 每個方案都比對「預期命中數」，不符就讓腳本失敗（不是只量時間） |
| 時間 | 暖機後 3 次取中位；純文字量「讀檔＋parse」與「行字串先掃」兩種 |
| 產物 | 全部在 `os.tmpdir()`，跑完刪除；結果寫 `bench/results/last-run.json`（gitignored） |

命中字串刻意夾在更長的中文詞串中間（`，他提起鯨落港的事。`），因為真實對話的
查詢字詞幾乎不會剛好是一個獨立 token——中文沒有空格，這才是分詞器要面對的形狀。

---

## 2. 搜尋：純文字、SQLite、文字索引

### 2.1 延遲與大小（每次查詢的中位數）

| 量級 | chat.jsonl | 純文字 讀檔＋全 parse | 純文字 行掃描→只 parse 命中 | SQLite `instr` 全表掃描 | SQLite 檔案 | FTS5 trigram 建置／索引 | bigram 建置／索引／載入 |
|---|---|---|---|---|---|---|---|
| 5,000 則 | 0.99 MiB | 5 ms | 3 ms | 1 ms | 0.68 MiB | 20 ms／1.28 MiB | 21 ms／0.81 MiB／3 ms |
| 30,000 則 | 5.91 MiB | 29 ms | 21 ms | 7 ms | 4.04 MiB | 123 ms／8.07 MiB | 131 ms／5.65 MiB／20 ms |
| 120,000 則 | 23.68 MiB | 114 ms | 82 ms | 28 ms | 16.21 MiB | 596 ms／30.44 MiB | 485 ms／24.43 MiB／78 ms |

> SQLite 一般表的檔案是文字的 **0.68×**；FTS5 trigram 索引是文字的 **1.29×**；
> bigram JSON 是 **1.03×**。三個都「不比文字小」，所以容量從來不是選 SQLite 的理由。

### 2.2 召回率（中文）

| 方案 | 2 字（阿蘅） | 3 字（鯨落港） | 3 字罕（油紙傘） | 不存在 |
|---|---|---|---|---|
| 純文字（parse／行掃描） | ✅ 100% | ✅ 100% | ✅ 100% | ✅ 0 |
| SQLite `instr(text, ?)` | ✅ 100% | ✅ 100% | ✅ 100% | ✅ 0 |
| SQLite FTS5 `unicode61` | ❌ **0** | ❌ **0** | ❌ **0** | ✅ 0 |
| SQLite FTS5 `trigram` | ❌ **0（不支援 <3 字）** | ✅ 100% | ✅ 100% | ✅ 0 |
| bigram 文字索引 | ✅ 100% | ✅ 100% | ✅ 100% | ✅ 0 |

**為什麼 `unicode61` 是 0**：它把一整串連續中文當成**一個 token**。
`他提起鯨落港的事` 是一個 token，查「鯨落港」永遠對不上。
**為什麼 `trigram` 救不了**：它以 3 字為單位，2 字查詢根本沒有 token；
而酒館最常搜的就是人名、地名、物品這種兩字詞。

> 這不是調參數可以繞過的：要中文兩字詞，就得自己切 bigram（或換 SQLite 以外的引擎）。
> 而一旦自己切 bigram，**就不需要 SQLite 了**——索引只是一個 JSON／二進位檔。

### 2.3 文字索引的形狀（真要做的話）

```
~/.dsh/cache/dsh-tavern/<tavern>/search/
  bigram.json      # { "阿蘅": [3, 17, 42, …], … }  12 萬則 ≈ 24 MiB
  meta.json        # schemaVersion、來源 chat.jsonl 的 mtime＋size、房間清單
```

- 建置 485 ms／載入 78 ms（12 萬則），查詢 ≈0 ms——可以「按下去才建、建完快取」。
- 兩字詞可用；驗證候選時讀命中那幾則的文字（本測試用記憶體中的文字驗證）。
- 壞掉、過期、換版本就整包刪掉重建；它永遠不是真相。

---

## 3. 向量：平面檔案 ＋ 暴力餘弦

| 條數 × 768 維 | Float32 檔案 | 寫入／載入 | 暴力 top-10 | Int8 檔案 | Int8 top-10 | top-10 重疊 |
|---|---|---|---|---|---|---|
| 5,000 | 14.65 MiB | 2／8 ms | **3.9 ms** | 3.68 MiB | 4.0 ms | 10/10 |
| 30,000 | 87.89 MiB | 18／23 ms | **≈24–38 ms** | 22.09 MiB | ≈24–38 ms | 10/10 |
| 100,000 | 292.97 MiB | 42／74 ms | **79 ms** | 73.62 MiB | 82 ms | 10/10 |

- 延遲大致線性：每 1 萬條約 **8 ms**。10 萬條 79 ms 對「按鈕觸發的一次檢索」完全夠用。
- **Int8 量化只省檔案（1/4），沒有比較快**：瓶頸是記憶體頻寬與 JS 的逐元素迴圈，
  不是資料型別。要更快得靠 WASM／SIMD／原生 ANN，那就破壞零依賴了。
- 這裡**沒有量 embedding 成本**——本機沒有模型。真正的門檻是「向量從哪來」：
  DeepSeek 官方 API 沒有 embeddings 端點；外接 provider 要金鑰與費用，本機模型要
  幾百 MB 依賴。這是「要不要向量」的問題，不是「用哪個向量資料庫」的問題。

---

## 4. 每句一檔投影（`turns/`）

| 項目 | 10,000 則 |
|---|---|
| 建 10,000 個 `.md` | 848 ms（85 µs／檔） |
| 目錄總大小 | 1.49 MiB（平均 156 B） |
| `readdir` 一次 | 6 ms |
| 全部讀一遍 | 312 ms |
| 同一批資料讀 `chat.jsonl`＋parse | **11 ms** |

結論不變：`turns/` 的用途是「人看得到、grep 得到、Spotlight 找得到、agent 讀得到」，
不是拿來當程式的批次讀取層。程式要讀，讀 `chat.jsonl`。

---

## 5. SQLite 當索引的運維代價

| 實測 | 結果 |
|---|---|
| WAL 模式、2000 列，**只複製 `.db`**（模擬雲端同步／naive 備份） | 讀到 **1983** 列 ← 少 17 列 |
| 連 `-wal`／`-shm` 一起複製 | 讀到 2000 列 |
| 交易期間第二個連線寫入 | `ERR_SQLITE_ERROR — database is locked`（0.1 ms 內失敗） |
| 正常關閉後 `PRAGMA integrity_check` | `ok` |
| 開啟 30,000 列的索引檔 | 0.2 ms |

也就是說：SQLite 本身很好，但「一個資料夾帶走就好」在 WAL 模式下**不是複製一個檔案**。
放進酒館資料夾＝把這個坑丟給使用者；放進 `~/.dsh/cache/` 才安全，而且它可丟、可重建。

---

## 6. `node:sqlite` 的版本矩陣

| Node | 免 flag 可用？ | 警告 |
|---|---|---|
| **22.5.0** | ❌ `ERR_UNKNOWN_BUILTIN_MODULE: No such built-in module: node:sqlite`（要 `--experimental-sqlite`） | — |
| **22.23.5** | ✅ | `ExperimentalWarning: SQLite is an experimental feature …` |
| **24.21.0**（DSH 桌面版宿主） | ✅ | 本次沒有捕捉到警告 |

- `node:sqlite` lazy import 只要 **0.13 ms**；FTS5 在宿主版本有編入。
- 但 `package.json` 的 `engines` 是 `>=22`：22.5 以前這個模組**不存在**。
  所以就算哪天要用，也**不能頂層 import**——必須 lazy ＋ `try/catch` ＋
  「沒有 SQLite 照常運作」。DSH 的 loader 是同步導入，頂層 import 失敗＝整個
  `dsh web` 起不來。

---

## 7. 決策與翻案門檻

**現在（維持原案，理由更硬）**

1. 真相永遠是檔案：`chat.jsonl`、`memory/*.md`、`worldbooks/*.json`、`characters/*`、`art/`。
2. 不做 SQLite，也不把它放進酒館資料夾。
3. 需要「跨房搜尋」時，先做**文字索引**（bigram）住 `~/.dsh/cache/dsh-tavern/<tavern>/`，
   由來源檔 mtime／size 判斷重建；沒有索引時退回掃描（114 ms／12 萬則，可接受）。
   ✅ **2.20.0 已照這個形狀實作**：`lib/search.js`、`docs/search-plan.md`。
4. 向量只在「使用者明確按鈕 ＋ 有 embedding 來源」時做；存 cache 的
   Float32 平面檔＋暴力檢索。導入 ANN／向量資料庫的門檻是 10 萬條以上，
   而且要先確認 embedding 的來源與費用。✅ **2.21.0 已照這個形狀實作**
   （`lib/vector.js`、`docs/vector-memory-plan.md`）。

**什麼時候才翻案用 SQLite**

- 單一酒館超過 **50 萬則**，且搜尋要 <10 ms、又不想預建文字索引；
- 需要**多寫者交易**或**增量更新**（不能整包重建索引）；
- 語料主要不是中文（`unicode61` 才有意義）——但這不是酒館的主要客群。

即使到那時，DB 仍然只住 cache、仍然可整包刪掉重建、仍然不能是真相。

---

## 8. 限制（不要把這頁當萬能）

- **合成資料**：文字均勻隨機；真實聊天的重複度高，bigram 的 posting list 可能更大
  （查詢更快或更慢都有可能）。絕對數字會變，方向不會。
- **頁面快取是熱的**：檔案寫完馬上讀，OS 快取幫了忙；雲端硬碟／防毒／冷開機會更慢。
- **行掃描快路徑**依賴「中文在 JSONL 裡是原樣 UTF-8」；查詢含引號、換行、跳脫字元
  時要走完整 parse。文字索引的候選驗證也要注意這件事。
- 單機、單次基準；沒有量 embedding 產生成本與檢索品質（Recall@k 要真資料才有意義）。

---

## 9. 重跑

```sh
npm run bench                          # 一般 Node（>= 22.5）
# 或指定 DSH 宿主的 Node（與插件執行環境一致）
ELECTRON_RUN_AS_NODE=1 \
  "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
  bench/storage-bench.mjs
```

選項與段落說明見 [`bench/README.md`](../bench/README.md)。

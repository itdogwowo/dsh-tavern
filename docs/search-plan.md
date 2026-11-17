# 跨房搜尋（設計）

> **狀態（2.20.0，2026-11-16）**：已實作。`lib/search.js`（宿主半）＋
> `🔍 搜尋` 分頁（瀏覽器半）＋ `search.query`／`search.index`／`search.status` 三個 op。
> 測試：`test-search.mjs`（資料層）、`test-client.mjs` 的「4y」（接線）。
>
> **先讀 `docs/storage-benchmark.md` 再讀這一頁**——所有「為什麼不是資料庫」的
> 數字都在那裡。這一頁只講「那要做什麼、怎麼做、怎麼壞」。

---

## 0. 一句話

**`chat.jsonl` 是真相；搜尋直接掃它。索引只是一份可以丟的 JSON 快取
（`~/.dsh/cache/dsh-tavern/<酒館>/search/bigram.json`），選用、可重建、過期就退回掃描。**
沒有 SQLite、沒有向量資料庫、沒有第二份真相。

---

## 1. 為什麼是這個形狀（實測結論）

| 問題 | 實測（12 萬則） | 決定 |
|---|---|---|
| 純文字掃描會不會太慢？ | 逐則 parse **114 ms**（按鈕觸發） | 不會。先做掃描就夠 |
| SQLite 全表掃描多快？ | **28 ms**，但要多一份 16 MiB 同步檔 | 快 3 倍，不值得用可攜性換 |
| SQLite FTS5 中文行不行？ | `unicode61` 召回 **0**；`trigram` 只能 ≥3 字，**兩字詞 0** | 不可行 |
| 要索引的話用什麼？ | bigram 文字索引：建 607 ms／24.4 MiB；**稀有詞查詢 5–8 ms**、常見詞 ~100 ms（仍要逐字驗證），兩字詞可用 | 文字索引，住快取 |
| 向量？ | 10 萬條 ×768 維暴力 **79 ms** | 不需要資料庫；但也**還沒有 embedding 來源**，v2.20 不做 |

完整數據與限制見 `docs/storage-benchmark.md`。

---

## 2. 資料流

```
🔍 搜尋分頁（lib/client.js 的 RoomSearchPane）
   │  rpc('search.query', { id, character, room, query, scope, limit })
   ▼
宿主半（lib/index.js 的 search.* op）
   │  workspace.listRooms('') → [{ character, room, name }]
   ▼
lib/search.js  searchTavern()
   ├─ 有「指紋相符」的索引 → queryIndex()（bigram 候選 → 回檔案切那幾行驗證）
   └─ 否則 → scanTavern()（逐行 parse，命中就回；標頭／壞行跳過）
   ▼
{ hits: [...], total, mode: 'scan'|'index', tookMs, truncated }
   │  點一列
   ▼
對話頁：同一間房＝捲到那一則；跨房＝先換 currentChat，載入訊息後才捲
```

## 3. RPC 契約

| op | args | 回傳 |
|---|---|---|
| `search.query` | `{ id, character?, room?, query, scope?: 'room'\|'tavern', limit?: 1–100 }` | `{ query, scope, mode, indexFrom, hits, total, rooms, truncated, tookMs }` |
| `search.index` | `{ id }` | `{ docs, grams, bytes, rooms, builtAt, path, ms }` |
| `search.status` | `{ id }` | `{ exists, valid, schema, docs, rooms, changedRooms, builtAt, dir }` |

- `scope: 'room'` 一定先 `resolveRoom`：送錯房間 id 要**明確報錯**，不要在整間酒館安靜地搜一圈。
- 空查詢／超過 200 字直接報錯（安靜回空清單會讓使用者以為沒有資料）。
- 每一則 hit：`{ character, room, roomName, seq, who, role, at, snippet, text }`；
  `text` 上限 4000 字（畫面只需要 snippet，完整文字是「點開再看」的預備）。

## 4. 索引：形狀、位置、失效

```
~/.dsh/cache/dsh-tavern/<sha1(酒館絕對路徑).slice(0,20)>/search/bigram.json
{
  "schema": 1,
  "builtAt": "2026-11-16T…",
  "tavernDir": "…",
  "rooms": [{ "room": "m1k3x9-a7f2", "character": "老闆娘", "name": "雨夜",
              "mtimeMs": 1763…, "size": 12345 }],
  "docs":  [["老闆娘", "m1k3x9-a7f2", 3, 1024, 88], …],   // character, room, seq, offset, length
  "grams": { "阿蘅": [2, 7, …], … }
}
```

- **不存文字**：`docs` 只記「哪一行在檔案的哪個位元組」。查詢時回 `chat.jsonl` 切那一行
  驗證與取 snippet——索引永遠不會變成第二份真相。
- **指紋**＝每間房的 `mtimeMs` ＋ `size`。任何一間房變了，索引即過期。
- **失效的處理一律是「退回掃描」，不是報錯**：schema 不對、指紋不符、JSON 壞掉、
  檔案被刪掉——全部都還能搜，只是慢一點。`searchStatus().changedRooms` 會說哪幾間房變了。
- 記憶體快取（模組層級，鍵是酒館根目錄）讓同一輪的第二次查詢不用重讀幾十 MB 的 JSON。
- 索引建置**同步**做（12 萬則 485–607 ms）——使用者是按了按鈕才付這個成本，不背景化。
- ⚠️ 有索引≠一定快：命中候選之後仍要回 `chat.jsonl` 逐字驗證（否則 bigram 會給出
  「阿蘅」這種二字詞的假陽性）。所以**稀有詞**從 114 ms 降到 5–8 ms，**常見詞**
  （幾乎每則都中）只從 114 ms 降到 ~100 ms——省掉的是 parse 全部行，不是讀檔。
  索引的價值在「選擇性高的查詢」；這也是為什麼掃描路徑永遠要留著。

## 5. `seq` 的定義（整個專案只有一份規則）

`seq` 是「這一間房的第幾則**訊息**」，1 起：

- 跳過 `chat_metadata` 標頭行（SillyTavern 的第一行）與解析不了的行；
- 與 `TavernWorkspace.readRoomMessages()`、`turns/000001.md` 的檔名、
  記憶的「來源（哪幾則訊息）」**同一套號碼**；
- 搜尋結果、跳轉、記憶來源因此可以互相對得上。

> ⚠️ 這一條是這一頁最容易安靜壞掉的地方：只要把標頭行算進序號，所有「第 N 句」
> 都會偏一。`test-search.mjs` 用標頭行＋壞行釘住它。

## 6. UI（🔍 搜尋 分頁）

- 位置：對話頁 → 介於 🧠 記憶 與 🕸️ 工作樓 之間。
- 範圍：**這一間房**（預設）／**整間酒館**；換範圍會清掉上一批結果
  （不然會看起來像「已經用新範圍搜好了」）。
- 結果列：`房間名 · 第 N 句 · 說話者` ＋ 命中處前後各 36 字的 snippet。
- 點一列：
  - 同一間房 → `data-seq` 找到那一則、`scrollIntoView({ block: 'center' })`；
  - 別間房 → 先換 `currentChat`（身分是**房間 id**），等 `chat.jsonl` 載入完才捲
    （`pendingSearchSeq` 放在模組層級：換房會重建元件 state）。
- 底下有「⚡ 建立索引」：回報幾則、幾個二字詞、檔案大小、耗時。
  **不建索引也能用**，只是每次查詢走掃描。

## 7. 測試釘住的事

`test-search.mjs`：

1. `seq`：標頭行與壞行不佔序號（含 CRLF）；
2. 召回：兩字詞、三字詞、不存在、含引號的查詢；
3. 範圍、上限（`total` 是完整命中數，`hits` 才是截過的）；
4. 索引與掃描**答案一樣**（總數、順序、位置）；
5. 索引過期／JSON 壞掉／快取刪掉 → 一律退回掃描、答案不變；
6. 快取**只准住 `DSH_HOME`**，酒館資料夾一個字都不動。

`test-client.mjs` 4y：

1. 分頁存在、RPC 參數（酒館 id／房間 id／查詢／範圍）；
2. 結果列顯示 seq 與 snippet；
3. 點結果只呼叫 `props.onOpen`（換房與捲動是對話頁的責任）；
4. 換範圍清舊結果、空查詢不送 RPC 但要說原因。

## 8. 限制與下一步

- 查詢是**逐字子字串**（不是模糊比對、不是正則、英文大小寫有差）。這是刻意的：
  可預測、不需要模型、跟 `grep` 一致。
- 只回前 30 則（上限 100），沒有「載入更多」；酒館規模夠用。
- 索引是**全量重建**；增量更新等「量到了」再說（目前 12 萬則 485 ms）。
- 索引目前只涵蓋 `chat.jsonl`。`memory/*.md`、世界書要不要一起搜是下一版的事——
  形狀已經預留（`docs` 陣列可以多一種來源），但不要現在為了想像中的需求加欄位。
- 這個索引**不能**保證與即時寫入同步：`room.append` 之後 `mtimeMs` 會變，下一次查詢
  自動退回掃描——正確性優先於索引命中率。

# bench：儲存方案基準測試

這一支回答「記憶／聊天要存 SQLite 還是純文字」與「要不要向量資料庫」的**實測**，
不是推論。所有資料都是合成產生的，寫在 `os.tmpdir()`，不碰 repo、不碰酒館資料、
不上傳任何東西；跑完預設刪掉。

結果的判讀與決策寫在 [`docs/storage-benchmark.md`](../docs/storage-benchmark.md)。

## 跑法

宿主是 DSH 桌面版（快取／執行環境與插件相同：Node 24）：

```sh
ELECTRON_RUN_AS_NODE=1 \
  "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
  bench/storage-bench.mjs
```

一般 Node（>= 22.5，要有 `node:sqlite`；沒有也能跑，會跳過 SQLite 段落）：

```sh
npm run bench
```

選項：

```sh
--sizes=5000,30000,120000   # 訊息量級（預設這三個）
--only=A,B,C,D,E            # 只跑指定段落
--keep                      # 保留暫存資料夾（預設跑完刪掉）
```

結果（含失敗項目）寫進 `bench/results/last-run.json`（已 gitignore）。
退出碼非 0 表示有用到的方案召回率與預期不符——那是實作 bug，不是「量測差異」。

## 五個段落

| 段落 | 量什麼 | 對應的問題 |
|---|---|---|
| **A** 環境 | Node／SQLite 版本、`node:sqlite` lazy import 成本、FTS5 是否有編進來、實驗性警告 | 這個模組在實際宿主上可不可用、載入要不要付代價 |
| **B** 搜尋 | 純文字全掃（讀檔＋parse、行字串先掃）vs SQLite `instr` vs FTS5 `unicode61`／`trigram`；每個方案都比對**召回率**與檔案大小 | 跨房搜尋要不要索引？中文兩字詞找得到嗎？ |
| **C** 向量 | Float32 平面檔的寫入／載入／暴力 top-10；Int8 量化的檔案大小、延遲、top-10 重疊 | 向量資料庫有必要嗎？ |
| **D** 投影 | 10,000 個 `turns/*.md` 的建立／`readdir`／全讀成本 | 每句一檔在量級大時會不會拖垮？ |
| **E** 運維 | WAL 未 checkpoint 時只複製 `.db` 會少幾列、兩個連線同時寫入的結果、`integrity_check`、開既有索引檔的成本 | SQLite 當「可丟索引」的真實代價 |

## 讀結果的三個提醒

1. **召回率優先於延遲。** 一個 0.3 ms 但找不到中文兩字詞的索引，比 30 ms 但找得對的掃描糟。
2. **純文字的「冷」不是真的冷。** 檔案寫完後 OS 頁面快取是熱的；真正的冷讀在雲端硬碟／
   防毒掃描下會更慢。要更保守就把 `--sizes` 加大一級。
3. **向量段落只量「儲存＋檢索」**，沒有量 embedding（本機沒有模型）。真正的成本在產生
   向量那一步，而且那一步需要 provider 或本機模型——那才是「要不要向量」的門檻。

/**
 * 儲存方案的「先量再講」基準測試。
 *
 * 這支腳本回答三個問題，全部用資料而不是推論：
 *   1. 純文字（chat.jsonl）掃描 vs SQLite（LIKE／FTS5）到底差多少？
 *      —— 含中文兩字詞的召回率（FTS5 預設分詞器切不開中文）。
 *   2. 向量檢索需要向量資料庫嗎？
 *      —— 平面 Float32 檔 ＋ 暴力餘弦在酒館規模的延遲與記憶體。
 *   3. SQLite 當「可丟索引」有哪些運維代價？
 *      —— WAL 未 checkpoint 時只複製 .db 會丟資料（雲端同步／備份的真實狀況）、
 *         兩個連線同時寫會 locked、node:sqlite 的載入成本。
 *
 * 用法（DSH 桌面版的宿主 Node）：
 *   ELECTRON_RUN_AS_NODE=1 \
 *     "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
 *     bench/storage-bench.mjs
 *
 * 一般 Node（>= 22.5，需 node:sqlite）也可以：
 *   node bench/storage-bench.mjs
 *
 * 選項：
 *   --sizes=5000,30000,120000   訊息量級（預設這三個）
 *   --only=A,B,C,D,E            只跑指定段落
 *   --keep                      保留暫存資料夾（預設跑完刪掉）
 *
 * 所有產物都在 os.tmpdir()，不會碰到 repo 或酒館資料。結果只寫
 * bench/results/last-run.json（已 gitignore）。
 */

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { performance } from 'node:perf_hooks'

/* ------------------------------- 參數 ---------------------------------- */

const argv = process.argv.slice(2)
const opt = (name, fallback) => {
  const hit = argv.find((a) => a === '--' + name || a.startsWith('--' + name + '='))
  if (hit === undefined) return fallback
  const eq = hit.indexOf('=')
  return eq < 0 ? true : hit.slice(eq + 1)
}
const SIZES = String(opt('sizes', '5000,30000,120000'))
  .split(',')
  .map((n) => Number(n.trim()))
  .filter((n) => Number.isFinite(n) && n > 0)
const ONLY = String(opt('only', 'A,B,C,D,E'))
  .split(',')
  .map((s) => s.trim().toUpperCase())
const KEEP = opt('keep', false) === true
const want = (section) => ONLY.includes(section)

const ROOM_COUNT = 6
const VECTOR_DIMS = 768
const BIGRAM_MAX_N = 120000 // 再大會吃掉幾百 MB 記憶體，超出「快取」的合理範圍
const FTS_MAX_N = 120000 // trigram 索引約是原文的 1.4 倍

/* ------------------------------- 小工具 -------------------------------- */

const results = { startedAt: new Date().toISOString(), env: {}, sections: {} }
const failures = []
let tmpRoot = ''

function msSince(t0) {
  return Number((performance.now() - t0).toFixed(2))
}
function median(nums) {
  const sorted = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}
function timeIt(fn, runs = 3) {
  fn() // 暖一次：避免把 JIT／頁面快取算成演算法成本
  const samples = []
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now()
    const value = fn()
    samples.push(msSince(t0))
    if (i === runs - 1) return { ms: median(samples), samples, value }
  }
  throw new Error('unreachable')
}
function mib(bytes) {
  return Number((bytes / 1048576).toFixed(2))
}
function row(label, value) {
  console.log('  ' + String(label).padEnd(38, ' ') + value)
}
function section(title) {
  console.log('\n=== ' + title + ' ' + '='.repeat(Math.max(0, 58 - title.length)))
}
function note(text) {
  console.log('  ⚠️  ' + text)
}
function fail(text) {
  failures.push(text)
  console.log('  ❌ ' + text)
}

/** 可重現的偽隨機（mulberry32）。 */
function makeRng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* --------------------------- 產生測試資料 -------------------------------- */

/*
 * 刻意避開查詢字串的每一個字，這樣「預期命中數」就是生成時注入的數量，
 * 不會有隨機文字偷渡命中。
 */
const NAMES = ['客人', '掌櫃', '酒保', '船工', '旅人', '守夜人', '小姑娘', '老漁夫']
const PLACES = ['霧隱鎮', '潮音巷', '舊碼頭', '燈塔', '渡口', '山神廟']
const ITEMS = ['銅鈴', '航海圖', '酒罈', '銀幣', '舊信', '火折子']
const VERBS = ['說', '問', '看著', '收起', '遞給', '想起', '走進', '靠在']
const FILLER = [
  '今天',
  '昨夜',
  '海風很冷',
  '霧還沒散',
  '酒館裡很安靜',
  '遠處有鐘聲',
  '沉默片刻',
  '火光晃了一下',
  '雨水順著窗沿流下',
  '他沒有回頭',
]

const QUERIES = [
  { id: 'c2', label: '2 字（阿蘅）', kw: '阿蘅', injectEvery: 53 },
  { id: 'c3', label: '3 字（鯨落港）', kw: '鯨落港', injectEvery: 97 },
  { id: 'c3rare', label: '3 字罕（油紙傘）', kw: '油紙傘', injectEvery: 997 },
  { id: 'absent', label: '不存在（深海的第七個太陽）', kw: '深海的第七個太陽', injectEvery: 0 },
]

/**
 * 一則訊息：SillyTavern 的欄位形狀（`mes`／`is_user`／`send_date`），
 * 這是插件 `chat.jsonl` 真正寫的格式。
 */
function makeMessages(n, seed) {
  const rng = makeRng(seed)
  const pick = (list) => list[Math.floor(rng() * list.length)]
  const messages = []
  let seqByRoom = Array.from({ length: ROOM_COUNT }, () => 0)
  for (let i = 0; i < n; i += 1) {
    const parts = []
    const clauses = 2 + Math.floor(rng() * 5)
    for (let c = 0; c < clauses; c += 1) {
      const kind = rng()
      if (kind < 0.35) parts.push(pick(NAMES) + pick(VERBS) + pick(FILLER))
      else if (kind < 0.55) parts.push(pick(FILLER) + '，' + pick(NAMES) + pick(VERBS))
      else if (kind < 0.7) parts.push(pick(PLACES) + '那邊' + pick(FILLER))
      else if (kind < 0.8) parts.push(pick(NAMES) + '把' + pick(ITEMS) + pick(VERBS) + '了')
      else parts.push(pick(FILLER) + '，' + pick(FILLER))
    }
    let text = parts.join('，') + '。'
    // 注入可量化的命中。刻意夾在一個更長的中文詞串中間（`他提起X的事`）：
    // 真實對話的查詢字詞幾乎不會剛好是一個獨立 token，而中文沒有空格，
    // 所以這才是 FTS5 預設分詞器真正要面對的形狀。
    if (i % 53 === 0) text += '，他提起阿蘅的事。'
    if (i % 97 === 0) text += '，他提起鯨落港的事。'
    if (i % 997 === 0) text += '，他提起油紙傘的事。'
    const room = i % ROOM_COUNT
    const seq = seqByRoom[room]
    seqByRoom[room] += 1
    messages.push({
      room,
      seq,
      record: {
        name: pick(NAMES),
        is_user: i % 2 === 0,
        send_date: new Date(1700000000000 + i * 60000).toISOString(),
        mes: text,
      },
    })
  }
  return messages
}

function expectedCount(messages, kw) {
  let n = 0
  for (const m of messages) if (m.record.mes.includes(kw)) n += 1
  return n
}

function writeChatFiles(root, messages) {
  const dir = join(root, 'tavern')
  mkdirSync(dir, { recursive: true })
  const roomMsg = Array.from({ length: ROOM_COUNT }, () => [])
  for (const m of messages) roomMsg[m.room].push(m)
  const paths = []
  for (let r = 0; r < ROOM_COUNT; r += 1) {
    const roomDir = join(dir, 'rooms', 'r' + r)
    mkdirSync(roomDir, { recursive: true })
    const path = join(roomDir, 'chat.jsonl')
    const body = roomMsg[r].map((m) => JSON.stringify(m.record)).join('\n') + '\n'
    writeFileSync(path, body)
    paths.push(path)
  }
  return { dir, paths, roomMsg }
}

/* ------------------------------ A. 環境 --------------------------------- */

async function sectionA() {
  section('A. 執行環境與 node:sqlite')
  const warnings = []
  process.on('warning', (w) => warnings.push(w.name + ': ' + w.message))

  const t0 = performance.now()
  let sqlite = null
  let importError = ''
  try {
    sqlite = await import('node:sqlite')
  } catch (error) {
    importError = String(error.message).split('\n')[0]
  }
  const importMs = msSince(t0)
  let sqliteVersion = ''
  let hasFts5 = ''

  row('Node', process.version)
  row('平台', process.platform + ' / ' + process.arch)
  row('CPU', (await import('node:os')).cpus()[0].model)
  row('記憶體', (await import('node:os')).totalmem() / 1073741824 + ' GB')
  row('node:sqlite lazy import', importError ? '失敗 — ' + importError : importMs + ' ms')
  if (sqlite) {
    const db = new sqlite.DatabaseSync(':memory:')
    sqliteVersion = db.prepare('select sqlite_version() v').get().v
    row('SQLite 版本', sqliteVersion)
    try {
      db.exec("CREATE VIRTUAL TABLE f USING fts5(x)")
      hasFts5 = '有'
    } catch {
      hasFts5 = '沒有（少見）'
    }
    db.close()
    row('FTS5 編譯進來了嗎', hasFts5)
  }
  row('ExperimentalWarning', warnings.length === 0 ? '（沒有）' : warnings.map((w) => w.message).join(' | '))
  results.env = {
    node: process.version,
    platform: process.platform + '/' + process.arch,
    cpu: (await import('node:os')).cpus()[0].model,
    memGB: (await import('node:os')).totalmem() / 1073741824,
    sqliteImportMs: importError ? null : importMs,
    sqliteImportError: importError || undefined,
    sqliteVersion: sqliteVersion || null,
    hasFts5: hasFts5 || null,
    warnings,
  }
  return { sqlite, importMs }
}

/* --------------------------- B. 搜尋方案 -------------------------------- */

function searchNaiveParseAll(paths, kw) {
  let found = 0
  for (const path of paths) {
    const lines = readFileSync(path, 'utf8').split('\n')
    for (const line of lines) {
      if (line === '') continue
      const record = JSON.parse(line)
      if (record.mes.includes(kw)) found += 1
    }
  }
  return found
}

/**
 * 「先看原始行有沒有這個字」再 parse：中文在 UTF-8 JSONL 裡是原樣輸出的，
 * 所以子字串檢查對純文字檔是合法的快路徑（插件實際可以這樣做）。
 */
function searchNaiveLineScan(paths, kw) {
  let found = 0
  for (const path of paths) {
    const lines = readFileSync(path, 'utf8').split('\n')
    for (const line of lines) {
      if (line === '' || !line.includes(kw)) continue
      const record = JSON.parse(line)
      if (record.mes.includes(kw)) found += 1
    }
  }
  return found
}

function buildBigram(messages) {
  const postings = new Map()
  let grams = 0
  for (let idx = 0; idx < messages.length; idx += 1) {
    const text = messages[idx].record.mes
    const seen = new Set()
    for (let i = 0; i + 1 < text.length; i += 1) {
      const gram = text.slice(i, i + 2)
      if (seen.has(gram)) continue
      seen.add(gram)
      grams += 1
      const list = postings.get(gram)
      if (list === undefined) postings.set(gram, [idx])
      else list.push(idx)
    }
  }
  return { postings, grams }
}

function bigramCandidates(postings, kw) {
  const lists = []
  for (let i = 0; i + 1 < kw.length; i += 1) {
    const list = postings.get(kw.slice(i, i + 2))
    if (list === undefined) return []
    lists.push(list)
  }
  lists.sort((a, b) => a.length - b.length)
  let out = lists[0] ?? []
  for (let i = 1; i < lists.length; i += 1) {
    const set = new Set(lists[i])
    out = out.filter((id) => set.has(id))
    if (out.length === 0) break
  }
  return out
}

function sqliteBuildPlain(sqlite, dbPath, messages) {
  const db = new sqlite.DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = OFF;')
  db.exec('CREATE TABLE turns (room INTEGER NOT NULL, seq INTEGER NOT NULL, text TEXT NOT NULL)')
  const insert = db.prepare('INSERT INTO turns (room, seq, text) VALUES (?, ?, ?)')
  db.exec('BEGIN')
  for (const m of messages) insert.run(m.room, m.seq, m.record.mes)
  db.exec('COMMIT')
  return db
}

function sqliteBuildFts(sqlite, dbPath, messages, tokenizer) {
  const db = new sqlite.DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = OFF;')
  const extra = tokenizer === undefined ? '' : `, tokenize='${tokenizer}'`
  db.exec(`CREATE VIRTUAL TABLE fts USING fts5(text${extra})`)
  const insert = db.prepare('INSERT INTO fts (text) VALUES (?)')
  db.exec('BEGIN')
  for (const m of messages) insert.run(m.record.mes)
  db.exec('COMMIT')
  return db
}

function statBytes(...paths) {
  let total = 0
  for (const path of paths) {
    try {
      total += statSync(path).size
    } catch {
      /* -wal 可能不存在 */
    }
  }
  return total
}

async function sectionB(sqlite) {
  section('B. 搜尋：純文字 vs SQLite')
  results.sections.search = []
  for (const n of SIZES) {
    console.log('\n-- 訊息量 ' + n.toLocaleString('en-US') + ' 則（' + ROOM_COUNT + ' 間房）--')
    const messages = makeMessages(n, 1000 + n)
    const root = join(tmpRoot, 'search-' + n)
    mkdirSync(root, { recursive: true })
    const tWrite = performance.now()
    const { paths, dir } = writeChatFiles(root, messages)
    const writeMs = msSince(tWrite)
    const chatBytes = paths.reduce((sum, p) => sum + statSync(p).size, 0)
    const expected = Object.fromEntries(QUERIES.map((q) => [q.id, expectedCount(messages, q.kw)]))
    row('聊天檔總大小', mib(chatBytes) + ' MiB（' + writeMs + ' ms 寫入）')
    row('預期命中', QUERIES.map((q) => q.label + '=' + expected[q.id]).join('，'))
    if (expected.c3rare !== Math.ceil(n / 997)) {
      fail('生成器注入數與預期不符（' + expected.c3rare + ' vs ' + Math.ceil(n / 997) + '）')
    }

    /* --- 純文字：每次查詢都重新讀檔＋parse --- */
    const naiveAll = {}
    const naiveScan = {}
    for (const q of QUERIES) {
      const parsed = timeIt(() => searchNaiveParseAll(paths, q.kw))
      const scanned = timeIt(() => searchNaiveLineScan(paths, q.kw))
      naiveAll[q.id] = parsed.ms
      naiveScan[q.id] = scanned.ms
      if (parsed.value !== expected[q.id]) fail(`naive-parseAll 召回錯誤 ${q.id}: ${parsed.value} != ${expected[q.id]}`)
      if (scanned.value !== expected[q.id]) fail(`naive-lineScan 召回錯誤 ${q.id}: ${scanned.value} != ${expected[q.id]}`)
    }
    const parseAllMs = Math.round(median(Object.values(naiveAll)))
    const lineScanMs = Math.round(median(Object.values(naiveScan)))
    row('純文字 讀檔＋全 parse（中位）', parseAllMs + ' ms')
    row('純文字 行字串掃描→只 parse 命中（中位）', lineScanMs + ' ms')

    const entry = { n, chatBytes, expected, naiveParseAllMs: naiveAll, naiveLineScanMs: naiveScan }

    /* --- 二連字（bigram）反向索引 --- */
    if (n <= BIGRAM_MAX_N) {
      const heapBefore = process.memoryUsage().heapUsed
      const tBuild = performance.now()
      const { postings, grams } = buildBigram(messages)
      const buildMs = msSince(tBuild)
      const bigramHeap = process.memoryUsage().heapUsed - heapBefore
      const json = JSON.stringify(Object.fromEntries(postings))
      row('bigram 索引：建置時間 / 詞表', Math.round(buildMs) + ' ms / ' + postings.size.toLocaleString('en-US') + ' 個二連字')
      row('bigram 索引：JSON 大小', mib(Buffer.byteLength(json)) + ' MiB')
      row('bigram 索引：heap 增量', mib(bigramHeap) + ' MiB')
      const idxPath = join(dir, 'bigram.json')
      writeFileSync(idxPath, json)
      const tLoad = performance.now()
      const loaded = new Map(Object.entries(JSON.parse(readFileSync(idxPath, 'utf8'))))
      const loadMs = msSince(tLoad)
      row('bigram 索引：從磁碟載入', Math.round(loadMs) + ' ms')
      const gramQuery = {}
      let wrong = ''
      for (const q of QUERIES) {
        const t = performance.now()
        const candidates = bigramCandidates(loaded, q.kw)
        let found = 0
        for (const idx of candidates) if (messages[idx].record.mes.includes(q.kw)) found += 1
        gramQuery[q.id] = msSince(t)
        if (found !== expected[q.id]) wrong += q.id + '=' + found + '/' + expected[q.id] + ' '
      }
      if (wrong !== '') fail('bigram 召回錯誤：' + wrong)
      row('bigram 索引：查詢（中位，含驗證）', Math.round(median(Object.values(gramQuery))) + ' ms')
      entry.bigram = { buildMs, grams, jsonBytes: Buffer.byteLength(json), loadMs, queryMs: gramQuery, wrong }
    } else {
      note('bigram 索引 > ' + BIGRAM_MAX_N + ' 則不測（索引本身是快取，量級超出酒館合理範圍）')
    }

    /* --- SQLite：一般表 + instr --- */
    if (sqlite) {
      const dbPath = join(dir, 'plain.sqlite')
      const tBuild = performance.now()
      const db = sqliteBuildPlain(sqlite, dbPath, messages)
      const buildMs = msSince(tBuild)
      const q = db.prepare('SELECT room, seq FROM turns WHERE instr(text, ?) > 0')
      const likeQuery = {}
      let wrong = ''
      for (const item of QUERIES) {
        const res = timeIt(() => q.all(item.kw).length)
        likeQuery[item.id] = res.ms
        if (res.value !== expected[item.id]) wrong += item.id + '=' + res.value + '/' + expected[item.id] + ' '
      }
      if (wrong !== '') fail('SQLite instr 召回錯誤：' + wrong)
      db.close()
      row('SQLite 一般表：建置 / 檔案', Math.round(buildMs) + ' ms / ' + mib(statBytes(dbPath)) + ' MiB')
      row('SQLite instr 全表掃描（中位）', Math.round(median(Object.values(likeQuery))) + ' ms')
      row('SQLite/文字 檔案大小比', (statBytes(dbPath) / chatBytes).toFixed(2) + '×')
      entry.sqliteInstr = { buildMs, bytes: statBytes(dbPath), queryMs: likeQuery, wrong }
    }

    /* --- SQLite FTS5：unicode61 與 trigram --- */
    if (sqlite && n <= FTS_MAX_N) {
      const ftsUniPath = join(dir, 'fts-unicode61.sqlite')
      const tUni = performance.now()
      const dbUni = sqliteBuildFts(sqlite, ftsUniPath, messages, undefined)
      const uniBuildMs = msSince(tUni)
      const uniHit = {}
      const uniQuery = {}
      for (const item of QUERIES) {
        try {
          const res = timeIt(() => dbUni.prepare('SELECT count(*) c FROM fts WHERE fts MATCH ?').get(item.kw).c)
          uniHit[item.id] = res.value
          uniQuery[item.id] = res.ms
        } catch (error) {
          uniHit[item.id] = 'ERR:' + String(error.message).split('\n')[0]
          uniQuery[item.id] = 0
        }
      }
      dbUni.close()
      row('FTS5 unicode61：建置 / 檔案', Math.round(uniBuildMs) + ' ms / ' + mib(statBytes(ftsUniPath)) + ' MiB')
      row('FTS5 unicode61：命中（中文）', QUERIES.map((item) => item.id + '=' + uniHit[item.id]).join('，'))
      const uniRecallOk = QUERIES.every((item) => uniHit[item.id] === expected[item.id])
      if (!uniRecallOk) note('FTS5 預設分詞器對中文召回失敗（這是 SQLite 的限制，不是實作 bug）')

      const ftsTriPath = join(dir, 'fts-trigram.sqlite')
      const tTri = performance.now()
      const dbTri = sqliteBuildFts(sqlite, ftsTriPath, messages, 'trigram')
      const triBuildMs = msSince(tTri)
      const triHit = {}
      const triQuery = {}
      for (const item of QUERIES) {
        try {
          const res = timeIt(() => dbTri.prepare('SELECT count(*) c FROM fts WHERE fts MATCH ?').get(item.kw).c)
          triHit[item.id] = res.value
          triQuery[item.id] = res.ms
        } catch (error) {
          triHit[item.id] = 'ERR:' + String(error.message).split('\n')[0]
          triQuery[item.id] = 0
        }
      }
      dbTri.close()
      row('FTS5 trigram：建置 / 檔案', Math.round(triBuildMs) + ' ms / ' + mib(statBytes(ftsTriPath)) + ' MiB')
      row('FTS5 trigram：命中', QUERIES.map((item) => item.id + '=' + triHit[item.id]).join('，'))
      row('FTS5 trigram：查詢（中位）', Math.round(median(Object.values(triQuery))) + ' ms')
      // trigram 只支援 >= 3 字的查詢，2 字查詢要誠實標成「不支援」而不是 bug。
      const triThreeOk = QUERIES.filter((item) => item.kw.length >= 3).every((item) => triHit[item.id] === expected[item.id])
      if (!triThreeOk) fail('FTS5 trigram 對 >=3 字查詢召回錯誤')
      if (triHit.c2 !== 0) fail('FTS5 trigram 對 2 字查詢竟然有命中？' + triHit.c2)
      entry.ftsUnicode61 = { buildMs: uniBuildMs, bytes: statBytes(ftsUniPath), hits: uniHit, queryMs: uniQuery }
      entry.ftsTrigram = { buildMs: triBuildMs, bytes: statBytes(ftsTriPath), hits: triHit, queryMs: triQuery }
    } else if (sqlite) {
      note('FTS5 trigram > ' + FTS_MAX_N + ' 則不測（trigram 索引大小約為原文數倍）')
    }

    results.sections.search.push(entry)
  }
}

/* ----------------------------- C. 向量 ---------------------------------- */

function makeVectors(n, dims, seed) {
  const rng = makeRng(seed)
  const data = new Float32Array(n * dims)
  for (let i = 0; i < n; i += 1) {
    let norm = 0
    const base = i * dims
    for (let d = 0; d < dims; d += 1) {
      const value = rng() * 2 - 1
      data[base + d] = value
      norm += value * value
    }
    norm = Math.sqrt(norm) || 1
    for (let d = 0; d < dims; d += 1) data[base + d] /= norm
  }
  return data
}

function quantizeInt8(vectors, n, dims) {
  const ints = new Int8Array(n * dims)
  const scales = new Float32Array(n)
  for (let i = 0; i < n; i += 1) {
    const base = i * dims
    let maxAbs = 0
    for (let d = 0; d < dims; d += 1) maxAbs = Math.max(maxAbs, Math.abs(vectors[base + d]))
    const scale = maxAbs / 127 || 1
    scales[i] = scale
    for (let d = 0; d < dims; d += 1) ints[base + d] = Math.round(vectors[base + d] / scale)
  }
  return { ints, scales }
}

function topKFloat(vectors, n, dims, query, k) {
  const best = new Float32Array(k).fill(-Infinity)
  const bestIdx = new Int32Array(k).fill(-1)
  for (let i = 0; i < n; i += 1) {
    const base = i * dims
    let dot = 0
    for (let d = 0; d < dims; d += 1) dot += query[d] * vectors[base + d]
    if (dot <= best[k - 1]) continue
    let at = k - 1
    while (at > 0 && best[at - 1] < dot) {
      best[at] = best[at - 1]
      bestIdx[at] = bestIdx[at - 1]
      at -= 1
    }
    best[at] = dot
    bestIdx[at] = i
  }
  return Array.from(bestIdx)
}

async function sectionC() {
  section('C. 向量檢索：平面檔案 ＋ 暴力餘弦')
  note('這裡只量「儲存＋檢索」；真正的成本是 embedding（本機沒有模型可量，見結論）。')
  results.sections.vector = []
  // 預設量級是 5k/30k/120k；向量段落把 120k 換成 100k（120k × 768 維的檔案太大，
  // 而且 100k 已經足以外推）。非預設 sizes 就照使用者給的跑。
  const vectorSizes = SIZES.includes(120000)
    ? [...new Set([...SIZES.filter((n) => n <= 100000), 100000])].sort((a, b) => a - b)
    : SIZES.filter((n) => n <= 100000)
  for (const n of vectorSizes) {
    console.log('\n-- 向量 ' + n.toLocaleString('en-US') + ' 條 × ' + VECTOR_DIMS + ' 維 --')
    const root = join(tmpRoot, 'vector-' + n)
    mkdirSync(root, { recursive: true })
    const tGen = performance.now()
    const vectors = makeVectors(n, VECTOR_DIMS, 7000 + n)
    const genMs = msSince(tGen)
    const floatPath = join(root, 'vectors.f32')
    const tWrite = performance.now()
    writeFileSync(floatPath, Buffer.from(vectors.buffer))
    const writeMs = msSince(tWrite)
    const floatBytes = statBytes(floatPath)
    const tLoad = performance.now()
    const buffer = readFileSync(floatPath)
    const aligned = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
    const loaded = new Float32Array(aligned)
    const loadMs = msSince(tLoad)
    const query = makeVectors(1, VECTOR_DIMS, 99)
    const timed = timeIt(() => topKFloat(loaded, n, VECTOR_DIMS, query, 10))
    row('Float32 檔：生成 / 寫入 / 載入', Math.round(genMs) + ' / ' + Math.round(writeMs) + ' / ' + Math.round(loadMs) + ' ms')
    row('Float32 檔大小', mib(floatBytes) + ' MiB')
    row('暴力 top-10 查詢（中位）', timed.ms + ' ms')
    const floatTop = timed.value

    const tQ = performance.now()
    const { ints, scales } = quantizeInt8(loaded, n, VECTOR_DIMS)
    const quantMs = msSince(tQ)
    const intPath = join(root, 'vectors.i8')
    writeFileSync(intPath, Buffer.from(ints.buffer))
    writeFileSync(join(root, 'scales.f32'), Buffer.from(scales.buffer))
    const intBytes = statBytes(intPath) + statBytes(join(root, 'scales.f32'))
    function topKInt8(q) {
      const best = new Float32Array(10).fill(-Infinity)
      const bestIdx = new Int32Array(10).fill(-1)
      for (let i = 0; i < n; i += 1) {
        const base = i * VECTOR_DIMS
        let dot = 0
        for (let d = 0; d < VECTOR_DIMS; d += 1) dot += q[d] * ints[base + d]
        dot *= scales[i]
        if (dot <= best[9]) continue
        let at = 9
        while (at > 0 && best[at - 1] < dot) {
          best[at] = best[at - 1]
          bestIdx[at] = bestIdx[at - 1]
          at -= 1
        }
        best[at] = dot
        bestIdx[at] = i
      }
      return Array.from(bestIdx)
    }
    const intTimed = timeIt(() => topKInt8(query))
    const overlap = intTimed.value.filter((id) => floatTop.includes(id)).length
    row('Int8 量化：大小 / 量化時間', mib(intBytes) + ' MiB / ' + Math.round(quantMs) + ' ms')
    row('Int8 量化：查詢（中位）/ top-10 重疊', intTimed.ms + ' ms / ' + overlap + '/10')
    if (overlap < 7) note('隨機向量下 int8 的排名重疊偏低；真實 embedding 的鄰居間距通常更寬，但仍應實測。')
    results.sections.vector.push({
      n,
      dims: VECTOR_DIMS,
      genMs,
      writeMs,
      loadMs,
      floatBytes,
      floatQueryMs: timed.ms,
      int8: { bytes: intBytes, quantMs, queryMs: intTimed.ms, overlap },
    })
  }
}

/* ------------------------ D. 每句一檔（投影） --------------------------- */

async function sectionD() {
  section('D. 每句一檔投影（turns/）的檔案系統成本')
  const n = 10000
  const messages = makeMessages(n, 424242)
  const root = join(tmpRoot, 'turns-' + n)
  const turnsDir = join(root, 'turns')
  mkdirSync(turnsDir, { recursive: true })
  const chatPath = join(root, 'chat.jsonl')
  writeFileSync(chatPath, messages.map((m) => JSON.stringify(m.record)).join('\n') + '\n')

  const tCreate = performance.now()
  for (let i = 0; i < messages.length; i += 1) {
    const front = '---\nseq: ' + i + '\nrole: ' + (messages[i].record.is_user ? 'user' : 'assistant') + '\n---\n'
    writeFileSync(join(turnsDir, String(i).padStart(6, '0') + '.md'), front + messages[i].record.mes + '\n')
  }
  const createMs = msSince(tCreate)
  const files = readdirSync(turnsDir, { withFileTypes: true })
  const totalBytes = files.reduce((sum, f) => sum + statSync(join(turnsDir, f.name)).size, 0)
  const tList = performance.now()
  for (let i = 0; i < 20; i += 1) readdirSync(turnsDir, { withFileTypes: true })
  const listMs = msSince(tList) / 20
  const tRead = performance.now()
  for (const f of files) readFileSync(join(turnsDir, f.name), 'utf8')
  const readMs = msSince(tRead)
  const tChat = performance.now()
  const lines = readFileSync(chatPath, 'utf8').split('\n')
  let parsed = 0
  for (const line of lines) {
    if (line === '') continue
    JSON.parse(line)
    parsed += 1
  }
  const chatMs = msSince(tChat)
  row('建 10,000 個 .md', Math.round(createMs) + ' ms（' + ((createMs * 1000) / n).toFixed(0) + ' µs/檔）')
  row('目錄總大小 / 平均檔', mib(totalBytes) + ' MiB / ' + Math.round(totalBytes / n) + ' B')
  row('readdir 一次（中位）', listMs.toFixed(2) + ' ms')
  row('全部讀一遍 10,000 檔', Math.round(readMs) + ' ms')
  row('同一批資料讀 chat.jsonl＋parse', Math.round(chatMs) + ' ms（' + parsed + ' 則）')
  results.sections.turns = { n, createMs, totalBytes, listMs, readMs, chatMs }
}

/* ------------------------- E. SQLite 運維代價 --------------------------- */

async function sectionE(sqlite) {
  section('E. SQLite 當索引的運維代價')
  if (!sqlite) {
    note('node:sqlite 不可用，跳過。')
    return
  }
  results.sections.sqliteOps = {}
  const root = join(tmpRoot, 'ops')
  mkdirSync(root, { recursive: true })

  /* E0. 開啟既有索引檔的成本：如果放在宿主啟動路徑上會多花多少。 */
  const openPath = join(root, 'open.db')
  const seed = new sqlite.DatabaseSync(openPath)
  seed.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = OFF;')
  seed.exec('CREATE TABLE turns (room INTEGER, seq INTEGER, text TEXT)')
  const seedInsert = seed.prepare('INSERT INTO turns VALUES (?, ?, ?)')
  seed.exec('BEGIN')
  for (let i = 0; i < 30000; i += 1) {
    seedInsert.run(i % ROOM_COUNT, i, '第' + i + '句，這是一段普通的對話文字，用來量測開啟成本。')
  }
  seed.exec('COMMIT')
  seed.close()
  const tOpen = performance.now()
  const opened = new sqlite.DatabaseSync(openPath)
  const openMs = msSince(tOpen)
  opened.prepare('SELECT count(*) c FROM turns').get()
  opened.close()
  row('開啟 30,000 列的索引檔', openMs + ' ms')

  /* E1. WAL 未 checkpoint 時，只複製 .db = 少資料（雲端同步／備份的現實） */
  const dbPath = join(root, 'wal.db')
  const db = new sqlite.DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
  db.exec('CREATE TABLE t (x TEXT)')
  const insert = db.prepare('INSERT INTO t (x) VALUES (?)')
  for (let i = 0; i < 2000; i += 1) insert.run('第' + i + '列')
  const onlyDb = join(root, 'wal-only-db.db')
  copyFileSync(dbPath, onlyDb) // 故意不複製 -wal/-shm
  const onlyCount = (() => {
    try {
      const copy = new sqlite.DatabaseSync(onlyDb, { readOnly: true })
      try {
        return copy.prepare('SELECT count(*) c FROM t').get().c
      } finally {
        copy.close()
      }
    } catch (error) {
      return 'ERR:' + String(error.message).split('\n')[0]
    }
  })()
  const fullCopy = join(root, 'wal-full.db')
  copyFileSync(dbPath, fullCopy)
  try {
    copyFileSync(dbPath + '-wal', fullCopy + '-wal')
    copyFileSync(dbPath + '-shm', fullCopy + '-shm')
  } catch {
    /* 可能沒有 -shm */
  }
  const fullCount = (() => {
    try {
      const copy = new sqlite.DatabaseSync(fullCopy, { readOnly: true })
      try {
        return copy.prepare('SELECT count(*) c FROM t').get().c
      } finally {
        copy.close()
      }
    } catch (error) {
      return 'ERR:' + String(error.message).split('\n')[0]
    }
  })()
  row('WAL 模式：原庫列數', 2000)
  row('只複製 .db（模擬雲端同步）', '讀到 ' + onlyCount + ' 列 ← 少 ' + (2000 - onlyCount) + ' 列')
  row('連 -wal/-shm 一起複製', '讀到 ' + fullCount + ' 列')
  if (onlyCount === 2000) note('這台機器上 WAL 剛好已被 checkpoint；同步情境仍可能拿到舊快照。')

  /* E2. 兩個連線同時寫：第二個立刻 locked（宿主半＋agent 工具／外部工具） */
  const busyPath = join(root, 'busy.db')
  const a = new sqlite.DatabaseSync(busyPath)
  a.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF;')
  a.exec('CREATE TABLE t (x INTEGER)')
  const b = new sqlite.DatabaseSync(busyPath)
  b.exec('PRAGMA busy_timeout = 0;')
  a.exec('BEGIN IMMEDIATE')
  a.prepare('INSERT INTO t (x) VALUES (?)').run(1)
  const tB = performance.now()
  let busyResult = '成功（沒有鎖？）'
  try {
    b.prepare('INSERT INTO t (x) VALUES (?)').run(2)
  } catch (error) {
    busyResult = (error.code || error.name) + ' — ' + String(error.message).split('\n')[0]
  }
  const busyMs = msSince(tB)
  a.exec('ROLLBACK')
  a.close()
  b.close()
  row('第二個連線在交易期間寫入', busyMs.toFixed(2) + ' ms → ' + busyResult)

  /* E3. 正常關閉後 integrity_check */
  const checkPath = join(root, 'check.db')
  const check = new sqlite.DatabaseSync(checkPath)
  check.exec('PRAGMA journal_mode = WAL')
  check.exec('CREATE TABLE t (x TEXT)')
  for (let i = 0; i < 500; i += 1) check.prepare('INSERT INTO t (x) VALUES (?)').run('x' + i)
  check.close()
  const reopened = new sqlite.DatabaseSync(checkPath)
  const integrity = reopened.prepare('PRAGMA integrity_check').get()
  reopened.close()
  row('關閉後 integrity_check', JSON.stringify(integrity))
  results.sections.sqliteOps = { openMs, walOnlyDbCount: onlyCount, walFullCount: fullCount, busyResult, busyMs, integrity }
}

/* ------------------------------- 主流程 --------------------------------- */

function cleanup() {
  if (!KEEP && tmpRoot !== '') {
    try {
      rmSync(tmpRoot, { recursive: true, force: true })
    } catch {
      /* 清不掉就留著，不影響結果 */
    }
  }
}

async function main() {
  tmpRoot = mkdtempSync(join(tmpdir(), 'dsh-tavern-bench-'))
  console.log('暫存目錄：' + tmpRoot + (KEEP ? '（保留）' : '（跑完刪除）'))
  const { sqlite } = want('A') ? await sectionA() : { sqlite: await import('node:sqlite').catch(() => null) }
  if (want('B')) await sectionB(sqlite)
  if (want('C')) await sectionC()
  if (want('D')) await sectionD()
  if (want('E')) await sectionE(sqlite)

  results.failures = failures
  results.finishedAt = new Date().toISOString()
  const outDir = join(import.meta.dirname, 'results')
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'last-run.json'), JSON.stringify(results, null, 2) + '\n')

  section('結論')
  if (failures.length > 0) {
    console.log('  ❌ ' + failures.length + ' 項實作錯誤（見上面）')
  } else {
    console.log('  ✅ 所有可用方案的召回率與預期一致')
  }
  console.log('  完整數據：bench/results/last-run.json')
  cleanup()
  if (failures.length > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  cleanup()
  process.exitCode = 1
})

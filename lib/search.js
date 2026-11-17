/**
 * 跨房搜尋（2.20.0）：**純檔案，沒有資料庫。**
 *
 * 兩條路，同一個答案：
 *   1. **掃描**（預設）——直接讀 `rooms/<room>/chat.jsonl`，逐行 parse（標頭與壞行
 *      跳過），命中就直接回。12 萬則在宿主上是 114 ms，酒館規模根本不需要索引。
 *   2. **bigram 索引**（選用）——按一次「建立索引」。索引只是一份 JSON，住在
 *      `~/.dsh/cache/dsh-tavern/<酒館>/search/`，**不是真相**：
 *      刪掉、壞掉、過期都退回掃描，`chat.jsonl` 一個字都不會動。
 *
 * 為什麼不是 SQLite：
 *   - 中文讓 FTS5 廢掉（`unicode61` 召回 0；`trigram` 查不到兩字詞）；
 *   - WAL 模式下「複製資料夾」不等於「複製資料庫」；
 *   - 索引本來就只是快取，一份 JSON 就夠了。
 *   實測見 `docs/storage-benchmark.md`。
 *
 * 這一支只依賴 `node:` 與自己的相對檔案（零執行期依賴是硬規則）。
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { CHAT_FILE, ROOMS_DIR, resolveDshHome } from './workspace.js'

/** 索引的格式版本。形狀一改就 +1：舊快取會被當成過期，退回掃描（不是壞掉）。 */
export const SEARCH_SCHEMA = 1

export const DEFAULT_LIMIT = 30
export const MAX_LIMIT = 100
export const MAX_QUERY_LENGTH = 200
export const SNIPPET_RADIUS = 36
/** 單一則訊息回給畫面時的上限；避免一次把整本小說塞進 RPC 回應。 */
export const MAX_HIT_TEXT = 4000

/** 模組層級的索引快取：鍵是酒館根目錄，值是 `{ fingerprint, index }`。 */
const INDEX_CACHE = new Map()

/* ------------------------------- 小工具 -------------------------------- */

function normalizeLimit(value) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_LIMIT
  return Math.min(MAX_LIMIT, Math.floor(number))
}

/** 正規化查詢字串；空字串／太長都直接報錯（安靜回空清單會讓使用者以為沒資料）。 */
export function normalizeQuery(value) {
  const query = typeof value === 'string' ? value.trim() : ''
  if (query === '') throw new Error('請輸入搜尋字串')
  if (query.length > MAX_QUERY_LENGTH) throw new Error(`搜尋字串太長（上限 ${MAX_QUERY_LENGTH} 字）`)
  return query
}

/** 命中處附近的一段文字（清單一次顯示 30 條，不需要整篇）。 */
export function makeSnippet(text, query, radius = SNIPPET_RADIUS) {
  const source = typeof text === 'string' ? text : ''
  const at = source.indexOf(query)
  if (at < 0) return source.length <= radius * 2 ? source : source.slice(0, radius * 2) + '…'
  const start = Math.max(0, at - radius)
  const end = Math.min(source.length, at + query.length + radius)
  return (start > 0 ? '…' : '') + source.slice(start, end) + (end < source.length ? '…' : '')
}

/** 一則訊息的 `role` 字串（與 `turns/*.md` 的 front matter 同一套規則）。 */
function roleOf(record) {
  if (record.is_user === true) return 'user'
  if (record.is_system === true) return 'system'
  return 'assistant'
}

/** 一間房的對話檔路徑（`rooms/<room>/chat.jsonl`，房間 id 就是資料夾名）。 */
export function chatFileOf(tavernDir, room) {
  return join(resolve(tavernDir), ROOMS_DIR, String(room), CHAT_FILE)
}

/**
 * 把一行 JSONL 變成「一則訊息」。第一行標頭（`chat_metadata`）與壞行都回 `null`。
 *
 * ⚠️ 規則要與 `TavernWorkspace.readRoomMessages()` 一字不差：`seq` 是**只算訊息**的
 * 1 起序號，對得上 `turns/` 的檔名與記憶的來源範圍。
 */
export function messageOfLine(line) {
  const text = typeof line === 'string' ? line.trim() : ''
  if (text === '') return null
  let record
  try {
    record = JSON.parse(text)
  } catch {
    return null
  }
  if (record === null || typeof record !== 'object') return null
  if (record.chat_metadata !== undefined) return null
  if (typeof record.mes !== 'string') return null
  return {
    who: typeof record.name === 'string' && record.name !== '' ? record.name : 'unused',
    role: roleOf(record),
    at: typeof record.send_date === 'string' ? record.send_date : '',
    text: record.mes,
  }
}

function hitOf({ character, room, roomName, seq, message, query, context }) {
  return {
    character,
    room,
    roomName,
    seq,
    who: message.who,
    role: message.role,
    at: message.at,
    snippet: makeSnippet(message.text, query, context),
    text: message.text.length > MAX_HIT_TEXT ? message.text.slice(0, MAX_HIT_TEXT) + '…' : message.text,
  }
}

/* ------------------------------- 掃描路徑 ------------------------------- */

/**
 * 掃一間房（或整間酒館）。
 *
 * @param {{ tavernDir: string, rooms: Array<{character?: string, host?: string, room: string, name?: string}>, query: string, scope?: 'room'|'tavern', room?: string, limit?: number, context?: number }} options
 * @returns {Promise<{ hits: object[], total: number, scannedRooms: number, tookMs: number }>}
 */
export async function scanTavern(options) {
  const tavernDir = resolve(options.tavernDir)
  const query = normalizeQuery(options.query)
  const scope = options.scope === 'room' ? 'room' : 'tavern'
  const limit = normalizeLimit(options.limit)
  const context = typeof options.context === 'number' && options.context > 0 ? options.context : SNIPPET_RADIUS
  const wantedRoom = typeof options.room === 'string' ? options.room : ''
  const list = Array.isArray(options.rooms) ? options.rooms : []
  const rooms = scope === 'room' ? list.filter((one) => String(one.room) === wantedRoom) : list
  const started = Date.now()
  const hits = []
  let total = 0
  for (const room of rooms) {
    const character = typeof room.character === 'string' ? room.character : String(room.host ?? '')
    const roomId = String(room.room)
    let raw = ''
    try {
      raw = await readFile(chatFileOf(tavernDir, roomId), 'utf8')
    } catch {
      continue // 沒有對話檔的房間（殘骸）跳過，不要讓一次搜尋失敗
    }
    let seq = 0
    for (const line of raw.split('\n')) {
      if (line === '') continue
      // ⚠️ 這裡不能先用「原始行有沒有查詢字串」跳過：seq 要算到**每一則訊息**
      // （標頭行不佔序號），所以只跳過「一定不是訊息」的行。`"mes"` 是 JSON 的鍵，
      // 緊湊或留白的序列化都會有它；標頭行沒有。
      if (!/"mes"\s*:/.test(line)) continue
      const message = messageOfLine(line)
      if (message === null) continue // 壞行不佔 seq（與 readRoomMessages 一致）
      seq += 1
      if (!message.text.includes(query)) continue
      total += 1
      if (hits.length >= limit) continue
      hits.push(
        hitOf({
          character,
          room: roomId,
          roomName: typeof room.name === 'string' && room.name !== '' ? room.name : roomId,
          seq,
          message,
          query,
          context,
        }),
      )
    }
  }
  return { hits, total, scannedRooms: rooms.length, tookMs: Date.now() - started }
}

/* ----------------------------- bigram 索引 ------------------------------ */

/** 索引住的資料夾（**不在酒館資料夾裡**：那是快取，不是真相）。 */
export function searchCacheDir(tavernDir, env = process.env) {
  const key = createHash('sha1').update(resolve(tavernDir)).digest('hex').slice(0, 20)
  return join(resolveDshHome(env), 'cache', 'dsh-tavern', key, 'search')
}

function indexPath(tavernDir, env = process.env) {
  return join(searchCacheDir(tavernDir, env), 'bigram.json')
}

/** 一拍指紋：每個房間的 `mtimeMs` ＋ `size`。任何一間房變了，索引就過期。 */
export async function fingerprintRooms(tavernDir, rooms) {
  const out = []
  for (const room of Array.isArray(rooms) ? rooms : []) {
    const roomId = String(room.room)
    const info = await stat(chatFileOf(tavernDir, roomId)).catch(() => undefined)
    out.push({
      room: roomId,
      character: typeof room.character === 'string' ? room.character : String(room.host ?? ''),
      name: typeof room.name === 'string' && room.name !== '' ? room.name : roomId,
      mtimeMs: info === undefined ? null : info.mtimeMs,
      size: info === undefined ? null : info.size,
    })
  }
  return out.sort((left, right) => left.room.localeCompare(right.room))
}

function sameFingerprint(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    if (left[i].room !== right[i].room) return false
    if (left[i].mtimeMs !== right[i].mtimeMs) return false
    if (left[i].size !== right[i].size) return false
  }
  return true
}

/** 切 bigram（每個文件去重：同一則裡重複的二字組只記一次）。 */
function bigramsOf(text) {
  const seen = new Set()
  for (let i = 0; i + 1 < text.length; i += 1) seen.add(text.slice(i, i + 2))
  return seen
}

/**
 * 建立索引（會寫入快取檔）。索引形狀：
 *
 *   { schema, builtAt, rooms: [fingerprint],
 *     docs: [[character, room, seq, offset, length], …],
 *     grams: { "阿蘅": [文件編號…] } }
 *
 * 詳情**不存文字**：查詢時照 `offset/length` 回檔案切那一行來驗證，
 * 索引本身不會變成第二份真相（刪掉照樣能搜，只是慢一點）。
 */
export async function buildSearchIndex(options) {
  const tavernDir = resolve(options.tavernDir)
  const rooms = Array.isArray(options.rooms) ? options.rooms : []
  const started = Date.now()
  const fingerprint = await fingerprintRooms(tavernDir, rooms)
  const docs = []
  const grams = new Map()
  const seqByRoom = new Map()
  for (const entry of fingerprint) {
    if (entry.size === null) continue
    let buffer
    try {
      buffer = await readFile(chatFileOf(tavernDir, entry.room))
    } catch {
      continue
    }
    let offset = 0
    const pushLine = (end) => {
      const lineBuffer = buffer.subarray(offset, end)
      const lineOffset = offset
      offset = end + 1
      if (lineBuffer.length === 0) return
      const message = messageOfLine(lineBuffer.toString('utf8'))
      if (message === null) return
      const docId = docs.length
      const seq = (seqByRoom.get(entry.room) ?? 0) + 1
      seqByRoom.set(entry.room, seq)
      docs.push([entry.character, entry.room, seq, lineOffset, lineBuffer.length])
      for (const gram of bigramsOf(message.text)) {
        const list = grams.get(gram)
        if (list === undefined) grams.set(gram, [docId])
        else list.push(docId)
      }
    }
    for (let at = 0; at < buffer.length; at += 1) {
      if (buffer[at] === 10) pushLine(at)
    }
    if (offset < buffer.length) pushLine(buffer.length)
  }
  const index = {
    schema: SEARCH_SCHEMA,
    builtAt: new Date().toISOString(),
    tavernDir,
    rooms: fingerprint,
    docs,
    grams: Object.fromEntries(grams),
  }
  const dir = searchCacheDir(tavernDir, options.env)
  await mkdir(dir, { recursive: true })
  const text = JSON.stringify(index)
  const target = indexPath(tavernDir, options.env)
  const tmp = target + '.' + process.pid + '.tmp'
  await writeFile(tmp, text)
  // Windows 上 rename 蓋既有檔案會 EPERM；先刪再 rename（快取檔，刪掉不心痛）。
  try {
    await rename(tmp, target)
  } catch {
    await rm(target, { force: true })
    await rename(tmp, target)
  }
  INDEX_CACHE.set(tavernDir, { fingerprint, index })
  return {
    docs: docs.length,
    grams: grams.size,
    bytes: Buffer.byteLength(text),
    rooms: fingerprint.length,
    builtAt: index.builtAt,
    path: target,
    ms: Date.now() - started,
  }
}

/** 讀回索引（先看模組記憶體快取，避免每次查詢都 parse 幾十 MB 的 JSON）。 */
async function loadIndex(tavernDir, fingerprint, env) {
  const cached = INDEX_CACHE.get(tavernDir)
  if (cached !== undefined && sameFingerprint(cached.fingerprint, fingerprint)) {
    return { index: cached.index, from: 'memory' }
  }
  let raw
  try {
    raw = await readFile(indexPath(tavernDir, env), 'utf8')
  } catch {
    return null
  }
  let index
  try {
    index = JSON.parse(raw)
  } catch {
    return null
  }
  if (index === null || typeof index !== 'object') return null
  if (index.schema !== SEARCH_SCHEMA) return null
  if (!sameFingerprint(index.rooms, fingerprint)) return null
  INDEX_CACHE.set(tavernDir, { fingerprint, index })
  return { index, from: 'disk' }
}

/** 索引查詢：候選（bigram 交集）→ 回檔案切那幾行驗證 → 命中。 */
async function queryIndex(index, options) {
  const tavernDir = resolve(options.tavernDir)
  const query = normalizeQuery(options.query)
  const limit = normalizeLimit(options.limit)
  const context = typeof options.context === 'number' && options.context > 0 ? options.context : SNIPPET_RADIUS
  const scope = options.scope === 'room' ? 'room' : 'tavern'
  const wantedRoom = typeof options.room === 'string' ? options.room : ''
  // 1 個字的查詢沒有 bigram 可用——這不是錯誤，退回掃描就好。
  if (query.length < 2) return null

  const grams = [...bigramsOf(query)]
  const lists = []
  for (const gram of grams) {
    const list = index.grams[gram]
    if (list === undefined || list.length === 0) {
      return { hits: [], total: 0, scannedRooms: 0, tookMs: 0 }
    }
    lists.push(list)
  }
  lists.sort((left, right) => left.length - right.length)
  const sets = lists.slice(1).map((list) => new Set(list))
  let candidates = lists[0].filter((id) => sets.every((set) => set.has(id)))
  if (candidates.length === 0) return { hits: [], total: 0, scannedRooms: 0, tookMs: 0 }

  const started = Date.now()
  const names = new Map(index.rooms.map((one) => [one.room, one.name]))
  const byRoom = new Map()
  for (const docId of candidates) {
    const doc = index.docs[docId]
    if (doc === undefined) continue
    const [character, room, seq, offset, length] = doc
    if (scope === 'room' && room !== wantedRoom) continue
    if (!byRoom.has(room)) byRoom.set(room, [])
    byRoom.get(room).push({ character, room, seq, offset, length })
  }
  const hits = []
  let total = 0
  for (const [room, docs] of byRoom) {
    let buffer
    try {
      buffer = await readFile(chatFileOf(tavernDir, room))
    } catch {
      continue
    }
    for (const doc of docs) {
      const line = buffer.toString('utf8', doc.offset, doc.offset + doc.length)
      const message = messageOfLine(line)
      if (message === null) continue
      if (!message.text.includes(query)) continue // bigram 只是候選，仍要逐字驗證
      total += 1
      if (hits.length >= limit) continue
      hits.push(
        hitOf({
          character: doc.character,
          room,
          roomName: names.get(room) ?? room,
          seq: doc.seq,
          message,
          query,
          context,
        }),
      )
    }
  }
  return { hits, total, scannedRooms: byRoom.size, tookMs: Date.now() - started }
}

/* ------------------------------- 對外入口 ------------------------------- */

/**
 * 搜尋一間酒館。`mode: 'auto'`（預設）＝有有效索引就用索引，否則掃描；
 * `'scan'` 強制掃描（測試與「索引壞了」的退路）。
 *
 * @returns {Promise<{ query, scope, mode: 'scan'|'index', hits, total, rooms, truncated, tookMs, indexFrom }>}
 */
export async function searchTavern(options) {
  const tavernDir = resolve(options.tavernDir)
  const query = normalizeQuery(options.query)
  const scope = options.scope === 'room' ? 'room' : 'tavern'
  const limit = normalizeLimit(options.limit)
  const rooms = Array.isArray(options.rooms) ? options.rooms : []
  const started = Date.now()
  if (options.mode !== 'scan') {
    const fingerprint = await fingerprintRooms(tavernDir, rooms)
    const loaded = await loadIndex(tavernDir, fingerprint, options.env)
    if (loaded !== null) {
      const result = await queryIndex(loaded.index, { ...options, tavernDir, query, scope, limit })
      if (result !== null) {
        return {
          query,
          scope,
          mode: 'index',
          indexFrom: loaded.from,
          hits: result.hits,
          total: result.total,
          rooms: scope === 'room' ? 1 : rooms.length,
          truncated: result.total > result.hits.length,
          tookMs: Date.now() - started,
        }
      }
    }
  }
  const scanned = await scanTavern({ ...options, tavernDir, query, scope, limit })
  return {
    query,
    scope,
    mode: 'scan',
    indexFrom: '',
    hits: scanned.hits,
    total: scanned.total,
    rooms: scanned.scannedRooms,
    truncated: scanned.total > scanned.hits.length,
    tookMs: Date.now() - started,
  }
}

/** 索引現況（UI 的「⚡ 建立索引」那一列要顯示的東西）。 */
export async function searchStatus(options) {
  const tavernDir = resolve(options.tavernDir)
  const rooms = Array.isArray(options.rooms) ? options.rooms : []
  const fingerprint = await fingerprintRooms(tavernDir, rooms)
  let info = null
  try {
    info = JSON.parse(await readFile(indexPath(tavernDir, options.env), 'utf8'))
  } catch {
    info = null
  }
  const exists = info !== null && typeof info === 'object'
  const valid = exists && info.schema === SEARCH_SCHEMA && sameFingerprint(info.rooms, fingerprint)
  const changed = []
  if (exists && Array.isArray(info.rooms)) {
    const current = new Map(fingerprint.map((one) => [one.room, one]))
    for (const old of info.rooms) {
      const now = current.get(old.room)
      if (now === undefined) changed.push(old.room)
      else if (now.mtimeMs !== old.mtimeMs || now.size !== old.size) changed.push(old.room)
    }
  }
  return {
    exists,
    valid,
    schema: exists ? info.schema : null,
    docs: exists && Array.isArray(info.docs) ? info.docs.length : 0,
    rooms: fingerprint.length,
    changedRooms: changed,
    builtAt: exists && typeof info.builtAt === 'string' ? info.builtAt : '',
    dir: searchCacheDir(tavernDir, options.env),
  }
}

/** 清掉記憶體快取（測試換資料時用；正常流程不需要）。 */
export function forgetSearchCache() {
  INDEX_CACHE.clear()
}

/** 房間清單的形狀收斂：接受 `{host}` 或 `{character}`，其餘欄位照舊。 */
export function roomListOf(rooms) {
  return (Array.isArray(rooms) ? rooms : []).map((one) => ({
    character: typeof one.character === 'string' ? one.character : String(one.host ?? ''),
    host: typeof one.host === 'string' ? one.host : String(one.character ?? ''),
    room: String(one.room),
    name: typeof one.name === 'string' && one.name !== '' ? one.name : String(one.room),
  }))
}

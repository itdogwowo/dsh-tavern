/**
 * 記憶（`rooms/<room>/memory/*.md`）：**這一場已經發生的事**，不是這個世界的設定。
 *
 * ────────────────────────────────────────────────────────────────────────
 * 為什麼要有這一支（使用者 2026-11-13）：
 *
 *   > 繼續完善餘下的酒館流程…世界書這些都未十分完善，記憶管理器這些
 *
 * 世界書是**酒館層、關鍵字觸發**（提到「鳳梨」才想起鳳梨）；記憶是**房間層、
 * 永遠注入**（「她已經知道你是誰」「還欠你一頓飯」）。兩者都會進提示詞，但
 * 生命的長度完全不同——世界書跟著店走，記憶跟著這一場走。
 *
 * ⚠️ **零模型、純檔案。** 這一支不做摘要、不做向量、不呼叫模型：
 * 研究報告（`docs/research-roleplay-features.md`）的結論是「記憶／摘要需要模型，
 * 但應該是使用者明確觸發的 agent 行為，不是插件的背景行為」。所以：
 *   - 新增／編輯記憶：使用者，或**外面的 agent**（讀 `turns/`、寫 `memory/`）
 *   - 注入：這一支（純函式），由 `lib/agent.js` 在每一輪放進提示詞
 *
 * ⚠️ **一條記憶一個 `.md`**（不是一個 `memory.json`）：使用者要的是「看得見、
 * 可以手改」的物件。front matter 是**受控方言**——我們寫的時候每個值都用
 * `JSON.stringify`（所以引號、冒號、換行都不會壞），讀的時候先試 `JSON.parse`，
 * 不是 JSON 就當純字串；**不認得的鍵原樣保留**，手改過的檔案不會被洗掉。
 *
 * 設計與理由：`docs/turns-memory-plan.md` §3。
 * @module dsh-tavern/memory
 */

/** 一條記憶一個 `.md`，住在房間底下的這個資料夾。 */
export const MEMORY_DIR = 'memory'

/**
 * 我們認得的 front matter 鍵（**只有這些會進 `data`**）。
 *
 * ⚠️ 不認得的鍵會進 `extras` 並**原樣寫回去**——使用者手寫的欄位不會因為
 * 我們重存一次就消失。這一組也是「檔案格式」的唯一定義；要加欄位先加這裡。
 */
export const MEMORY_KEYS = [
  'id',
  'title',
  'kind',
  'enabled',
  'order',
  'position',
  'source',
  'createdAt',
  'updatedAt',
]

/** 記憶的分類（**給人看的**；v1 不影響注入）。 */
export const MEMORY_KINDS = ['canon', 'summary', 'thread', 'note']

/** 注入位置。`inherit`＝跟這一間房的設定。 */
export const MEMORY_POSITIONS = ['inherit', 'in-chat', 'system-before', 'system-after']

/**
 * 房間層可以選的位置（**沒有 `inherit`**：房間就是那一層的預設，
 * 它沒有更上面的一層可以繼承）。
 */
export const ROOM_MEMORY_POSITIONS = ['in-chat', 'system-before', 'system-after']

/** 預設位置：接在最新一則訊息前面（與世界書的預設相同，KV 快取最友善）。 */
export const DEFAULT_MEMORY_POSITION = 'in-chat'

/** 預設預算（字元）。按 `order` 逐條放，放不下就跳過——**不切一半**。 */
export const DEFAULT_MEMORY_BUDGET_CHARS = 2000

export const MEMORY_BUDGET_LIMITS = { min: 200, max: 20000 }

/** 順序的範圍（與世界書的 `order` 同一組，避免兩套數字）。 */
export const MEMORY_ORDER_LIMITS = { min: -9999, max: 9999 }

/** 預設順序：與 ST 的世界書條目相同，沒調過的就是 100。 */
export const DEFAULT_MEMORY_ORDER = 100

/**
 * 產生一個記憶 id。
 *
 * 形狀與房間 id 相同（`時間 base36` ＋ `-` ＋ `隨機 4 碼`）：可排序、刪掉之後
 * 不會撞號。**它是身分**——改標題不會動它，所以 `source` 之類的參照不會走散。
 */
export function newMemoryId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

/** 這一臺的 id 形狀合法嗎（我們產生的，所以可以嚴格）。 */
export function isMemoryId(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{1,79}$/.test(value)
}

/**
 * 從檔名推一個**穩定**的 id（給沒有 front matter `id` 的手寫檔）。
 *
 * ⚠️ 這個函式必須是純的：每次讀同一個檔名都要得到同一個 id。
 * 用亂數的話，每讀一次就像換了一條記憶——`source`、未來的參照全部走散。
 * 所以用 FNV-1a 的 32 位雜湊（不需要密碼學強度，只需要穩定）。
 */
export function memoryIdFromFile(fileName) {
  const base = String(fileName === null || fileName === undefined ? '' : fileName)
    .replace(/\.md$/i, '')
    .trim()
  if (isMemoryId(base)) return base
  let hash = 2166136261
  for (let index = 0; index < base.length; index += 1) {
    hash ^= base.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `m${(hash >>> 0).toString(36)}`
}

/** 一個值是不是「沒有設定」（null／undefined／空字串）。 */
function isUnset(value) {
  return value === null || value === undefined || value === ''
}

/** 正規化預算。壞值落回預設（同 `normalizeTemperature` 那一組的規矩）。 */
export function normalizeMemoryBudget(value) {
  if (isUnset(value)) return DEFAULT_MEMORY_BUDGET_CHARS
  const num = typeof value === 'number' ? value : Number(value)
  if (Number.isFinite(num) === false) return DEFAULT_MEMORY_BUDGET_CHARS
  return Math.min(MEMORY_BUDGET_LIMITS.max, Math.max(MEMORY_BUDGET_LIMITS.min, Math.round(num)))
}

/** 正規化位置。`null`／空字串＝沒有指定（用房間的預設）。 */
export function normalizeMemoryPosition(value) {
  if (isUnset(value)) return ''
  return MEMORY_POSITIONS.includes(value) ? value : ''
}

/** 正規化順序。 */
export function normalizeMemoryOrder(value) {
  if (isUnset(value)) return DEFAULT_MEMORY_ORDER
  const num = typeof value === 'number' ? value : Number(value)
  if (Number.isFinite(num) === false) return DEFAULT_MEMORY_ORDER
  return Math.min(MEMORY_ORDER_LIMITS.max, Math.max(MEMORY_ORDER_LIMITS.min, Math.round(num)))
}

/**
 * 正規化 `source`（哪幾則訊息）。
 *
 * 只收**正整數**、去重、排序。壞掉的值丟掉但**回報**（`dropped`）——
 * 「我明明標了來源」卻沒存下來是最糟的失敗方式。
 */
export function normalizeMemorySource(value) {
  const dropped = []
  if (value === null || value === undefined) return { source: [], dropped }
  if (Array.isArray(value) === false) {
    dropped.push('source（要是一個陣列）')
    return { source: [], dropped }
  }
  const seen = new Set()
  for (const one of value) {
    const num = typeof one === 'number' ? one : Number(one)
    if (Number.isInteger(num) === false || num <= 0) {
      dropped.push(`source（只收正整數）：${String(one)}`)
      continue
    }
    seen.add(num)
  }
  return { source: [...seen].sort((left, right) => left - right), dropped }
}

/**
 * 解析一份記憶檔的 front matter（**受控方言**）。
 *
 * 每行 `key: value`；`value` 先試 `JSON.parse`（我們寫出去的形狀），失敗就當
 * 純字串。**不認得的鍵原樣留下**（`extras`），寫回去時照原順序接在後面——
 * 使用者手改的欄位不會因為我們重存一次就消失。
 *
 * 沒有 front matter（或不完整）時：整份都是正文，`data` 是空的。
 *
 * @returns `{ data, body, extras }`；`extras` 是 `[{ key, raw }]`。
 */
export function parseMemoryFile(text) {
  const source = typeof text === 'string' ? text.replace(/^\uFEFF/, '') : ''
  const lines = source.split('\n')
  if (lines.length === 0 || lines[0].replace(/\r$/, '').trim() !== '---') {
    return { data: {}, body: source, extras: [] }
  }
  let close = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].replace(/\r$/, '').trim() === '---') {
      close = index
      break
    }
  }
  if (close === -1) return { data: {}, body: source, extras: [] }
  const data = {}
  const extras = []
  for (const rawLine of lines.slice(1, close)) {
    const line = rawLine.replace(/\r$/, '')
    if (line.trim() === '') continue
    const at = line.indexOf(':')
    if (at <= 0) {
      extras.push({ key: '', raw: line })
      continue
    }
    const key = line.slice(0, at).trim()
    const raw = line.slice(at + 1).trim()
    let value = raw
    try {
      value = JSON.parse(raw)
    } catch {
      value = raw
    }
    if (MEMORY_KEYS.includes(key) === false) {
      // 不認得的鍵：原樣留著（`raw` 是一整行，寫回去時一個字都不改）。
      extras.push({ key, raw })
      continue
    }
    // 重複的鍵：後面的贏（與 YAML 的常見慣例一致）；重存時收斂成一個。
    data[key] = value
  }
  return { data, body: lines.slice(close + 1).join('\n'), extras }
}

/**
 * 一串 front matter 的值 → YAML 一行。
 *
 * 字串一律 `JSON.stringify`（雙引號是合法的 YAML scalar）；布林與數字照原樣。
 */
function yamlValue(value) {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return JSON.stringify(value)
  return JSON.stringify(String(value))
}

/**
 * 把一條記憶寫成檔案內容（**與 `parseMemoryFile` 一對一**）。
 *
 * @param memory - `{ id, title, kind, enabled, order, position, source, createdAt, updatedAt, body }`。
 * @param extras - `parseMemoryFile()` 回來的 `extras`（原樣接回去）。
 */
export function renderMemoryFile(memory, extras) {
  const lines = ['---']
  lines.push(`id: ${yamlValue(memory.id)}`)
  lines.push(`title: ${yamlValue(memory.title)}`)
  lines.push(`kind: ${yamlValue(memory.kind)}`)
  lines.push(`enabled: ${yamlValue(memory.enabled === true)}`)
  lines.push(`order: ${yamlValue(memory.order)}`)
  lines.push(`position: ${yamlValue(memory.position === '' ? 'inherit' : memory.position)}`)
  lines.push(`source: ${yamlValue(Array.isArray(memory.source) ? memory.source : [])}`)
  lines.push(`createdAt: ${yamlValue(memory.createdAt)}`)
  lines.push(`updatedAt: ${yamlValue(memory.updatedAt)}`)
  for (const one of Array.isArray(extras) ? extras : []) {
    if (one === null || typeof one !== 'object') continue
    if (typeof one.key !== 'string' || one.key === '') {
      if (typeof one.raw === 'string' && one.raw.trim() !== '') lines.push(one.raw)
      continue
    }
    lines.push(`${one.key}: ${one.raw}`)
  }
  lines.push('---')
  const body = typeof memory.body === 'string' ? memory.body : ''
  return lines.join('\n') + '\n' + (body.endsWith('\n') || body === '' ? body : body + '\n')
}

/**
 * 正規化一條記憶。
 *
 * 與 `normalizeRender()`／`normalizeTheme()` 同一條規矩：**壞掉的欄位落回預設、
 * 但回報 `dropped`**——打錯一個 `kind` 卻看起來像存成功了，是這一組欄位最糟的
 * 失敗方式。
 *
 * @param raw - 從檔案或使用者送來的 patch 取出來的物件。
 * @param options - `{ id, now }`（id 給「沒有 front matter 的舊檔」、now 給測試）。
 * @returns `{ memory, dropped }`；`memory` 永遠是完整的一條。
 */
export function normalizeMemory(raw, options) {
  const given = raw !== null && typeof raw === 'object' && Array.isArray(raw) === false ? raw : {}
  const dropped = []
  const now = typeof options?.now === 'string' && options.now !== '' ? options.now : new Date().toISOString()

  let id = typeof given.id === 'string' ? given.id.trim() : ''
  if (id === '') id = typeof options?.id === 'string' && options.id !== '' ? options.id : newMemoryId()
  if (isMemoryId(id) === false) {
    dropped.push(`id（只接受英數與 -）：${String(given.id)}`)
    id = newMemoryId()
  }

  let title = typeof given.title === 'string' ? given.title.trim() : ''
  if (title === '') {
    // 沒有標題時**不要丟掉這一條**：使用者可能只改了正文，標題還在檔案裡
    // （呼叫端會把舊的那一份一起送上來）。真的沒有就用一個看得懂的名字。
    title = '未命名記憶'
  }
  title = title.slice(0, 120)

  let kind = typeof given.kind === 'string' ? given.kind.trim() : ''
  if (kind === '') kind = 'note'
  else if (MEMORY_KINDS.includes(kind) === false) {
    dropped.push(`kind（要是 ${MEMORY_KINDS.join('／')} 其中之一）：${kind}`)
    kind = 'note'
  }

  let position = ''
  if (given.position !== undefined) {
    if (isUnset(given.position) || given.position === 'inherit') position = 'inherit'
    else {
      position = normalizeMemoryPosition(given.position)
      if (position === '') {
        dropped.push(`position（要是 ${MEMORY_POSITIONS.join('／')} 其中之一）：${String(given.position)}`)
        position = 'inherit'
      }
    }
  } else {
    position = 'inherit'
  }

  const source = normalizeMemorySource(given.source)
  dropped.push(...source.dropped)

  const body = typeof given.body === 'string' ? given.body : typeof given.text === 'string' ? given.text : ''
  const createdAt = typeof given.createdAt === 'string' && given.createdAt !== '' ? given.createdAt : now

  return {
    memory: {
      id,
      title,
      kind,
      enabled: given.enabled === false ? false : true,
      order: normalizeMemoryOrder(given.order),
      position,
      source: source.source,
      createdAt,
      updatedAt: typeof given.updatedAt === 'string' && given.updatedAt !== '' ? given.updatedAt : now,
      body,
    },
    dropped,
  }
}

/** 一條記憶的比較（給清單與注入用）：`order` 小的先，同序照標題。 */
export function compareMemory(left, right) {
  const a = left !== null && typeof left === 'object' ? left : {}
  const b = right !== null && typeof right === 'object' ? right : {}
  const order = normalizeMemoryOrder(a.order) - normalizeMemoryOrder(b.order)
  if (order !== 0) return order
  return String(a.title || '').localeCompare(String(b.title || ''))
}

/**
 * 把記憶渲染成一段要放進提示詞的文字。
 *
 * ⚠️ **預算按字元算、逐條放、放不下就跳過**（不切一半：半條記憶比沒有更糟）。
 * 跳過的 `skipped` 要回報，設定頁才說得出「還有幾條沒放進去」。
 *
 * @param entries - 已正規化的記憶陣列。
 * @param options - `{ budgetChars }`。
 * @returns `{ text, used, count, skipped, budget }`。
 */
export function renderMemory(entries, options) {
  const budget = normalizeMemoryBudget(options?.budgetChars)
  const list = (Array.isArray(entries) ? entries : [])
    .filter((one) => one !== null && typeof one === 'object')
    .filter((one) => one.enabled !== false)
    .sort(compareMemory)
  const blocks = []
  const header = '# 記憶'
  let used = header.length + 2
  let skipped = 0
  for (const one of list) {
    const body = typeof one.body === 'string' ? one.body.trim() : ''
    if (body === '') {
      skipped += 1
      continue
    }
    const block = `## ${one.title || '未命名記憶'}\n${body}`
    const cost = block.length + 2
    if (used + cost > budget) {
      skipped += 1
      continue
    }
    blocks.push(block)
    used += cost
  }
  if (blocks.length === 0) return { text: '', used: 0, count: 0, skipped, budget }
  const text = header + '\n\n' + blocks.join('\n\n')
  return { text, used: text.length, count: blocks.length, skipped, budget }
}

/**
 * 每一條記憶最後會被放在哪裡。
 *
 * `inherit` → 這一間房的 `memoryPosition` → `in-chat`。
 * 回傳的是**三堆**（給 agent 面直接吃）＋ `resolved`（每一條算完的位置）。
 */
export function groupMemoryByPosition(entries, roomPosition) {
  const fallback =
    normalizeMemoryPosition(roomPosition) === '' ? DEFAULT_MEMORY_POSITION : normalizeMemoryPosition(roomPosition)
  const groups = { 'in-chat': [], 'system-before': [], 'system-after': [] }
  const resolved = []
  for (const one of (Array.isArray(entries) ? entries : []).filter((item) => item !== null && typeof item === 'object')) {
    const own = normalizeMemoryPosition(one.position)
    const where = own === '' || own === 'inherit' ? fallback : own
    groups[where].push(one)
    resolved.push({ id: one.id, position: where })
  }
  return { groups, resolved, roomPosition: fallback }
}

/**
 * 一次算完「每一堆要放什麼文字」，而且**三堆共用同一個預算**。
 *
 * 為什麼共用：使用者設的是「這一間房的記憶最多佔幾個字」，不是「每一堆各幾個字」。
 * 分配順序＝**條目的 `order`**（不是位置）——所以拉高一條的優先序，它就會先被放進去，
 * 不管它最後放在哪裡。
 *
 * @param entries - 已正規化的記憶。
 * @param options - `{ roomPosition, budgetChars }`。
 * @returns `{ texts: { in-chat, system-before, system-after }, used, count, skipped, budget, roomPosition }`。
 */
export function renderMemoryByPosition(entries, options) {
  const budget = normalizeMemoryBudget(options?.budgetChars)
  const { groups, resolved, roomPosition } = groupMemoryByPosition(entries, options?.roomPosition)
  const accepted = new Set()
  const textOf = (list) => {
    const blocks = []
    for (const one of list) {
      if (accepted.has(one) === false) continue
      const body = typeof one.body === 'string' ? one.body.trim() : ''
      if (body === '') continue
      blocks.push(`## ${one.title || '未命名記憶'}\n${body}`)
    }
    if (blocks.length === 0) return ''
    return '# 記憶\n\n' + blocks.join('\n\n')
  }
  const header = '# 記憶'
  let used = 0
  let count = 0
  let skipped = 0
  // ⚠️ 先算「有沒有任何一堆會有東西」：完全沒有記憶時不要為了預算把 header 算進去。
  const anyBody = [...groups['in-chat'], ...groups['system-before'], ...groups['system-after']].some(
    (one) => typeof one.body === 'string' && one.body.trim() !== '',
  )
  if (anyBody === false) {
    return {
      texts: { 'in-chat': '', 'system-before': '', 'system-after': '' },
      used: 0,
      count: 0,
      skipped: 0,
      budget,
      roomPosition,
      resolved,
    }
  }
  used = header.length + 2
  for (const one of [...groups['in-chat'], ...groups['system-before'], ...groups['system-after']].sort(compareMemory)) {
    const body = typeof one.body === 'string' ? one.body.trim() : ''
    if (body === '') {
      skipped += 1
      continue
    }
    const cost = `## ${one.title || '未命名記憶'}\n${body}`.length + 2
    if (used + cost > budget) {
      skipped += 1
      continue
    }
    accepted.add(one)
    used += cost
    count += 1
  }
  // 三堆各自開頭都帶一次 `# 記憶`（提示詞裡看得到它是什麼），所以實際用量會比
  // 上面估的多一點；那是刻意的——預算守的是「內容的總量」，標題不算重複扣。
  const texts = {
    'in-chat': textOf(groups['in-chat']),
    'system-before': textOf(groups['system-before']),
    'system-after': textOf(groups['system-after']),
  }
  return { texts, used, count, skipped, budget, roomPosition, resolved }
}

/**
 * 這一間房的記憶設定（`room.json` 的那三格）→ 正規化的一份。
 *
 * 壞值落回預設（**不是丟錯**：房間設定壞掉不該讓對話開不起來），但要能回報。
 */
export function normalizeMemorySettings(raw) {
  const given = raw !== null && typeof raw === 'object' && Array.isArray(raw) === false ? raw : {}
  const position = normalizeMemoryPosition(given.memoryPosition)
  return {
    memoryEnabled: given.memoryEnabled === false ? false : true,
    // `inherit` 在房間層沒有意義（沒有更上面的一層了）⇒ 落回預設。
    memoryPosition: position === '' || position === 'inherit' ? DEFAULT_MEMORY_POSITION : position,
    memoryBudgetChars: normalizeMemoryBudget(given.memoryBudgetChars),
  }
}

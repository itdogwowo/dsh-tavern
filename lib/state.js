/**
 * 這一場的狀態：`rooms/<room>/state.json`。
 *
 * ────────────────────────────────────────────────────────────────────────
 * ## 為什麼狀態不放在角色卡或 room.json
 *
 * 同一張卡在兩間房可以有完全不同的狀態（第一晚的老闆娘與第十晚的老闆娘不是
 * 同一個人）。角色卡是**她是誰**，狀態是**她現在怎麼樣**——兩者混在一起，
 * 「複製一張卡去開新房間」就會把上一場的心情帶過去。
 *
 * `room.json` 也不適合：那是使用者會手改的**設定**（一次改，長期有效），
 * 而狀態是每一輪都可能被裁定節點改寫的**現場**。分開存，兩邊都乾淨。
 *
 * ## 為什麼只有純量
 *
 * 這份檔案會被：
 *   1. Agent 面在每一次模型請求裡讀（`agent/pre-step`）
 *   2. 裁定節點用一行一個 `key: value` 的格式寫
 *   3. 使用者在 🪞 狀態分頁手改
 *
 * 巢狀結構在三個地方都會變成「要怎麼寫、怎麼逃脫」的問題。所以只留純量，
 * 要放一組開關就用 `flags.<鍵>`（只准一層）。狀態是給模型看的幾行字，
 * 不是一個小資料庫。
 *
 * ## 失敗的形狀
 *
 * 任何壞掉的值**丟掉並回報**，不丟錯。這個檔案的任何一行都不應該讓
 * 一輪對話跑不起來——它只是提示詞前面的一段話。
 * ────────────────────────────────────────────────────────────────────────
 */

/** 狀態檔的檔名（在房間資料夾裡）。 */
export const STATE_FILE = 'state.json'

/** 檔案格式版本。讀到不認得的版本時照讀（跟工作流同一條規矩）。 */
export const STATE_VERSION = 1

/** 防手改把提示詞撐爆的上限（不是安全邊界）。 */
export const STATE_LIMITS = {
  characters: 24,
  fields: 16,
  keyLength: 40,
  textLength: 600,
  flags: 24,
  blockLines: 64,
  bytes: 64_000,
}

/**
 * 場景的欄位（順序就是提示詞裡的順序）。
 *
 * `tension` 是 0–1 的數字；其餘是短字串。不認得的鍵丟掉——要放額外的東西
 * 就放 `flags`。
 */
export const SCENE_FIELDS = ['location', 'time', 'weather', 'mood', 'tension', 'plot']

/** 角色常用的欄位（不認得的鍵**不丟**，見 `normalizeCharacter`）。 */
export const CHARACTER_FIELDS = ['mood', 'intent', 'plot', 'trust', 'goal', 'secret', 'status']

/** 這些欄位是 0–1 的數字（超出範圍會被夾住）。 */
const UNIT_FIELDS = new Set(['tension', 'trust', 'affinity', 'moodValue', 'suspicion'])

/** 角色 id／欄位名可以用的字元（跟房間、節點 id 同一個字集）。 */
const SAFE_KEY = /^[\w\u4e00-\u9fff.-]+$/

/** 場景的中文標籤（提示詞與 UI 共用；UI 另外有一份顯示用的）。 */
const SCENE_LABELS = {
  location: '地點',
  time: '時間',
  weather: '天氣',
  mood: '氣氛',
  tension: '張力',
  plot: '劇情走向',
}

/** 角色欄位的中文標籤。 */
const CHARACTER_LABELS = {
  mood: '心情',
  intent: '打算',
  plot: '希望劇情往哪走',
  trust: '信任',
  goal: '目標',
  secret: '秘密',
  status: '狀態',
}

/** 一個單純的物件（不是陣列、不是 null）。 */
function plainObject(value) {
  return typeof value === 'object' && value !== null && Array.isArray(value) === false
}

/** 一個可以當鍵的字串（去空白、截斷、字元白名單）。 */
function safeKey(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..' || !SAFE_KEY.test(trimmed)) return ''
  return trimmed.slice(0, STATE_LIMITS.keyLength)
}

/** 一個純量值：字串／有限數字／布林／null。其他一律回 `undefined`。 */
function scalar(value) {
  if (value === null) return null
  if (typeof value === 'string') return value.trim().slice(0, STATE_LIMITS.textLength)
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'boolean') return value
  return undefined
}

/** 0–1 的數字：超出範圍夾住，不是數字就丟掉。 */
function unitNumber(value) {
  if (typeof value !== 'number' || Number.isFinite(value) === false) return undefined
  return Math.min(1, Math.max(0, value))
}

/**
 * 空狀態。**讀不到檔案時回這個**（呼叫端不要自己編一個形狀）。
 * @returns `{ version, scene, characters, updatedAt }`
 */
export function emptyState() {
  return { version: STATE_VERSION, scene: {}, characters: {}, updatedAt: '' }
}

/**
 * 清洗一份狀態。
 *
 * @param raw - 任何東西（JSON.parse 的結果、使用者手改的物件、模型給的 patch）。
 * @returns `{ state, dropped }`；`state` 一定是可以直接用的形狀。
 */
export function normalizeState(raw) {
  const dropped = []
  const source = plainObject(raw) ? raw : {}
  if (plainObject(raw) === false && raw !== undefined && raw !== null) dropped.push('整份狀態不是一個物件，已忽略')

  const state = emptyState()
  state.updatedAt = typeof source.updatedAt === 'string' ? source.updatedAt : ''

  // ── 場景 ──
  const rawScene = plainObject(source.scene) ? source.scene : {}
  if (source.scene !== undefined && plainObject(source.scene) === false) dropped.push('scene 不是一個物件，已忽略')
  for (const key of SCENE_FIELDS) {
    if (rawScene[key] === undefined) continue
    if (key === 'tension') {
      const value = unitNumber(rawScene[key])
      if (value === undefined) dropped.push(`scene.tension 不是 0–1 的數字，已忽略`)
      else state.scene.tension = value
      continue
    }
    const value = scalar(rawScene[key])
    if (value === undefined || value === null) {
      if (rawScene[key] !== null) dropped.push(`scene.${key} 不是文字，已忽略`)
      continue
    }
    if (value !== '') state.scene[key] = value
  }
  // 場景的 flags（只准一層）
  const sceneFlags = normalizeFlags(rawScene.flags, dropped, 'scene.flags')
  if (Object.keys(sceneFlags).length > 0) state.scene.flags = sceneFlags
  for (const key of Object.keys(rawScene)) {
    if (SCENE_FIELDS.includes(key) || key === 'flags') continue
    dropped.push(`scene.${key}：不認得的場景欄位，已忽略（額外的東西請放 scene.flags）`)
  }

  // ── 角色 ──
  const rawCharacters = plainObject(source.characters) ? source.characters : {}
  if (source.characters !== undefined && plainObject(source.characters) === false) {
    dropped.push('characters 不是一個物件，已忽略')
  }
  for (const [rawId, rawValue] of Object.entries(rawCharacters)) {
    if (Object.keys(state.characters).length >= STATE_LIMITS.characters) {
      dropped.push(`角色超過 ${String(STATE_LIMITS.characters)} 個，多的已忽略`)
      break
    }
    const id = safeKey(rawId)
    if (id === '') {
      dropped.push(`角色 id 不合法：${rawId}`)
      continue
    }
    if (id.startsWith('__')) {
      dropped.push(`角色 id「${id}」是系統保留的，已忽略`)
      continue
    }
    if (plainObject(rawValue) === false) {
      dropped.push(`角色「${id}」的狀態不是一個物件，已忽略`)
      continue
    }
    const character = normalizeCharacter(rawValue, dropped, id)
    if (Object.keys(character).length > 0) state.characters[id] = character
  }

  // 最後一道：整份太大時，從最後一個角色開始丟（保留場景）。
  const ids = Object.keys(state.characters)
  while (JSON.stringify(state).length > STATE_LIMITS.bytes && ids.length > 0) {
    const gone = ids.pop()
    delete state.characters[gone]
    dropped.push(`整份狀態超過 ${String(STATE_LIMITS.bytes)} bytes，已丟掉角色「${gone}」`)
  }

  return { state, dropped }
}

/** 一個角色的狀態：純量欄位 ＋ 一層 flags。 */
function normalizeCharacter(raw, dropped, id) {
  const out = {}
  let count = 0
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    if (rawKey === 'flags') {
      const flags = normalizeFlags(rawValue, dropped, `${id}.flags`)
      if (Object.keys(flags).length > 0) out.flags = flags
      continue
    }
    const key = safeKey(rawKey)
    if (key === '') {
      dropped.push(`${id}.${rawKey}：欄位名不合法，已忽略`)
      continue
    }
    if (count >= STATE_LIMITS.fields) {
      dropped.push(`角色「${id}」的欄位超過 ${String(STATE_LIMITS.fields)} 個，多的已忽略`)
      break
    }
    if (UNIT_FIELDS.has(key)) {
      const value = unitNumber(rawValue)
      if (value === undefined) {
        dropped.push(`${id}.${key} 不是 0–1 的數字，已忽略`)
        continue
      }
      out[key] = value
      count += 1
      continue
    }
    const value = scalar(rawValue)
    if (value === undefined) {
      dropped.push(`${id}.${key} 只接受字串／數字／布林，已忽略`)
      continue
    }
    if (value === null) continue
    if (value === '') continue
    out[key] = value
    count += 1
  }
  return out
}

/** 一層 flags：鍵 → 純量。 */
function normalizeFlags(raw, dropped, where) {
  const out = {}
  if (raw === undefined) return out
  if (plainObject(raw) === false) {
    dropped.push(`${where} 不是一個物件，已忽略`)
    return out
  }
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    if (Object.keys(out).length >= STATE_LIMITS.flags) {
      dropped.push(`${where} 超過 ${String(STATE_LIMITS.flags)} 個，多的已忽略`)
      break
    }
    const key = safeKey(rawKey)
    if (key === '') {
      dropped.push(`${where}.${rawKey}：鍵不合法，已忽略`)
      continue
    }
    const value = scalar(rawValue)
    if (value === undefined) {
      dropped.push(`${where}.${key} 只接受字串／數字／布林，已忽略`)
      continue
    }
    if (value === null) continue
    out[key] = value
  }
  return out
}

/** 這份狀態是不是空的（沒有場景、沒有角色）。 */
export function stateIsEmpty(state) {
  if (plainObject(state) === false) return true
  const scene = plainObject(state.scene) ? state.scene : {}
  const characters = plainObject(state.characters) ? state.characters : {}
  return Object.keys(scene).length === 0 && Object.keys(characters).length === 0
}

/** 一行的「標籤：值」；值是空的不出現。 */
function line(label, value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value === 'number') return `- ${label}：${String(value)}`
  if (typeof value === 'boolean') return `- ${label}：${value ? '是' : '否'}`
  return `- ${label}：${String(value)}`
}

/** 場景那幾行（不含標題）。 */
function sceneLines(scene) {
  const one = plainObject(scene) ? scene : {}
  const out = []
  const place = [one.location, one.time, one.weather].filter((part) => typeof part === 'string' && part !== '')
  if (place.length > 0) out.push(`- 地點：${place.join('／')}`)
  if (typeof one.mood === 'string' && one.mood !== '') {
    out.push(`- 氣氛：${one.mood}${typeof one.tension === 'number' ? `（張力 ${String(one.tension)}）` : ''}`)
  } else if (typeof one.tension === 'number') {
    out.push(`- 張力：${String(one.tension)}`)
  }
  if (typeof one.plot === 'string' && one.plot !== '') out.push(`- 劇情走向：${one.plot}`)
  const flags = plainObject(one.flags) ? one.flags : {}
  const flagText = Object.entries(flags)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : String(value)}`)
    .join('、')
  if (flagText !== '') out.push(`- 場景開關：${flagText}`)
  return out
}

/** 一個角色的那幾行。 */
function characterLines(character) {
  const one = plainObject(character) ? character : {}
  const out = []
  for (const key of CHARACTER_FIELDS) {
    const text = line(CHARACTER_LABELS[key], one[key])
    if (text !== '') out.push(text)
  }
  for (const key of Object.keys(one)) {
    if (CHARACTER_FIELDS.includes(key) || key === 'flags') continue
    const text = line(key, one[key])
    if (text !== '') out.push(text)
  }
  const flags = plainObject(one.flags) ? one.flags : {}
  const flagText = Object.entries(flags)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : String(value)}`)
    .join('、')
  if (flagText !== '') out.push(`- 狀態開關：${flagText}`)
  return out
}

/**
 * 把狀態變成幾行提示詞。
 *
 * @param state - `normalizeState()` 的結果。
 * @param options - `{ card, all, sceneOnly }`：
 *   `card` 只寫那個角色；`all: true` 寫全部角色（裁定者用）；
 *   `sceneOnly` 只寫場景。
 * @returns 文字；沒有內容時回 `''`（呼叫端就不注入）。
 */
export function stateBrief(state, options) {
  const one = plainObject(state) ? state : {}
  const opts = plainObject(options) ? options : {}
  const scene = plainObject(one.scene) ? one.scene : {}
  const characters = plainObject(one.characters) ? one.characters : {}
  const parts = []

  const scenePart = sceneLines(scene)
  if (scenePart.length > 0) parts.push(['# 這一場的狀態', ...scenePart].join('\n'))

  const showCharacters = opts.sceneOnly !== true
  if (showCharacters) {
    if (opts.all === true) {
      const rows = []
      for (const [id, character] of Object.entries(characters)) {
        const lines = characterLines(character)
        if (lines.length === 0) continue
        rows.push(`## ${id}`, ...lines)
      }
      if (rows.length > 0) parts.push(['# 每個角色的狀態（只有你看得到）', ...rows].join('\n'))
    } else {
      const card = typeof opts.card === 'string' ? opts.card : ''
      const character = card !== '' && plainObject(characters[card]) ? characters[card] : null
      if (character !== null) {
        const lines = characterLines(character)
        if (lines.length > 0) {
          parts.push(
            ['# 你現在的狀態（只有你看得到，不要直接複述）', ...lines].join('\n'),
          )
        }
      }
    }
  }

  if (parts.length === 0) return ''
  return parts.join('\n\n')
}

/**
 * 從模型輸出裡拆出 `[[state]]` 區塊。
 *
 * 格式（一行一個）：
 *
 * ```
 * scene.tension: 0.6
 * 老闆娘.mood: 動搖
 * 老闆娘.flags.sawLetter: true
 * ```
 *
 * @param text - 模型吐的原文。
 * @param options - `{ characters }`：已知的角色 id（用來判斷
 *   `老闆娘.mood` 這種簡寫是哪一個角色；角色 id 可以有 `.`，所以一定要有清單）。
 * @returns `{ text, patch, found, dropped }`：
 *   `text` 是拿掉區塊後的正文；`patch` 是 `{ scene, characters }`（沒有區塊時 null）。
 */
export function parseStateBlock(text, options) {
  const source = typeof text === 'string' ? text : ''
  const dropped = []
  const open = source.lastIndexOf('[[state]]')
  if (open < 0) return { text: source, patch: null, found: false, dropped }
  const close = source.indexOf('[[/state]]', open + '[[state]]'.length)
  if (close < 0) {
    dropped.push('有 [[state]] 但沒有 [[/state]]，整個區塊當成正文')
    return { text: source, patch: null, found: false, dropped }
  }
  const body = source.slice(open + '[[state]]'.length, close)
  const cleaned = (source.slice(0, open) + source.slice(close + '[[/state]]'.length)).replace(/\n{3,}/g, '\n\n').trim()
  const known = Array.isArray(options?.characters)
    ? options.characters.filter((one) => typeof one === 'string' && one !== '').sort((a, b) => b.length - a.length)
    : []
  const patch = { scene: {}, characters: {} }
  const lines = body.split(/\r?\n/).map((one) => one.trim()).filter((one) => one !== '' && one.startsWith('#') === false)
  if (lines.length > STATE_LIMITS.blockLines) {
    dropped.push(`狀態區塊超過 ${String(STATE_LIMITS.blockLines)} 行，多的已忽略`)
    lines.length = STATE_LIMITS.blockLines
  }
  for (const rawLine of lines) {
    const match = /^([^:：]+)[:：]\s*(.*)$/.exec(rawLine)
    if (match === null) {
      dropped.push(`看不懂這一行：${rawLine}`)
      continue
    }
    const key = match[1].trim()
    const rawValue = match[2].trim()
    const value = parseScalar(rawValue)
    if (value === undefined) {
      dropped.push(`${key}：值看不懂（${rawValue}）`)
      continue
    }
    const target = resolveStateKey(key, known)
    if (target === null) {
      dropped.push(`${key}：認不得的狀態鍵`)
      continue
    }
    if (target.kind === 'scene') {
      if (target.flag !== '') {
        if (plainObject(patch.scene.flags) === false) patch.scene.flags = {}
        if (value === null) patch.scene.flags[target.flag] = null
        else patch.scene.flags[target.flag] = value
      } else {
        patch.scene[target.field] = value
      }
      continue
    }
    if (plainObject(patch.characters[target.card]) === false) patch.characters[target.card] = {}
    if (target.flag !== '') {
      if (plainObject(patch.characters[target.card].flags) === false) patch.characters[target.card].flags = {}
      if (value === null) patch.characters[target.card].flags[target.flag] = null
      else patch.characters[target.card].flags[target.flag] = value
    } else {
      patch.characters[target.card][target.field] = value
    }
  }
  return { text: cleaned, patch, found: true, dropped }
}

/**
 * 一個狀態鍵 → `{ kind, card, field, flag }`；認不得就回 null。
 *
 * 支援三種寫法：
 *   `scene.tension`
 *   `characters.老闆娘.mood`
 *   `老闆娘.mood`（角色名一定要在 known 裡）
 */
function resolveStateKey(key, known) {
  if (key.startsWith('scene.')) return resolveStateField('scene', '', key.slice('scene.'.length))
  if (key.startsWith('characters.')) {
    const rest = key.slice('characters.'.length)
    const dot = rest.indexOf('.')
    if (dot <= 0) return null
    return resolveStateField('character', rest.slice(0, dot), rest.slice(dot + 1))
  }
  for (const card of known) {
    if (key.startsWith(card + '.')) return resolveStateField('character', card, key.slice(card.length + 1))
  }
  return null
}

/** `field` 或 `flags.<鍵>`。 */
function resolveStateField(kind, card, rest) {
  if (rest === '') return null
  if (rest.startsWith('flags.')) {
    const flag = safeKey(rest.slice('flags.'.length))
    return flag === '' ? null : { kind, card, field: '', flag }
  }
  const field = safeKey(rest)
  return field === '' ? null : { kind, card, field, flag: '' }
}

/** 一行狀態值 → 純量；看不懂回 undefined。 */
function parseScalar(raw) {
  const text = raw.trim()
  if (text === '') return undefined
  if (text === 'null' || text === '~') return null
  if (text === 'true') return true
  if (text === 'false') return false
  if (/^-?\d+(?:\.\d+)?$/.test(text)) {
    const value = Number(text)
    return Number.isFinite(value) ? value : undefined
  }
  if (
    (text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
    (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
  ) {
    return text.slice(1, -1).slice(0, STATE_LIMITS.textLength)
  }
  return text.slice(0, STATE_LIMITS.textLength)
}

/**
 * 把一個 patch 套到狀態上（**不改傳進來的物件**）。
 *
 * @param state - 目前狀態。
 * @param patch - `parseStateBlock()` 的 `patch`，或手寫的 `{ scene, characters }`。
 * @returns `{ state, changed }`；`state` 是清洗過的**新**物件。
 */
export function applyStatePatch(state, patch) {
  const before = normalizeState(state).state
  const next = JSON.parse(JSON.stringify(before))
  const source = plainObject(patch) ? patch : {}
  let changed = 0

  const applyOne = (target, key, value) => {
    if (value === null) {
      if (Object.prototype.hasOwnProperty.call(target, key)) {
        delete target[key]
        changed += 1
      }
      return
    }
    const now = target[key]
    if (now !== value) {
      target[key] = value
      changed += 1
    }
  }

  const scene = plainObject(source.scene) ? source.scene : {}
  if (plainObject(next.scene) === false) next.scene = {}
  for (const [key, value] of Object.entries(scene)) {
    if (key === 'flags') {
      const flags = plainObject(value) ? value : {}
      if (plainObject(next.scene.flags) === false) next.scene.flags = {}
      for (const [flag, flagValue] of Object.entries(flags)) applyOne(next.scene.flags, flag, flagValue)
      continue
    }
    // 只讓 normalizeState 認得的欄位進來（`parseStateBlock` 已經擋過，
    // 但手寫 patch 也走這條路）。
    if (SCENE_FIELDS.includes(key) === false) continue
    applyOne(next.scene, key, value)
  }

  const characters = plainObject(source.characters) ? source.characters : {}
  for (const [card, fields] of Object.entries(characters)) {
    if (safeKey(card) === '' || plainObject(fields) === false) continue
    if (plainObject(next.characters[card]) === false) next.characters[card] = {}
    const target = next.characters[card]
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'flags') {
        const flags = plainObject(value) ? value : {}
        if (plainObject(target.flags) === false) target.flags = {}
        for (const [flag, flagValue] of Object.entries(flags)) applyOne(target.flags, flag, flagValue)
        continue
      }
      applyOne(target, key, value)
    }
    if (Object.keys(target).length === 0) delete next.characters[card]
  }

  const normalized = normalizeState(next)
  return { state: normalized.state, changed, dropped: normalized.dropped }
}

/**
 * 兩份狀態的差（給「這一輪改了什麼」的 run log／UI 用）。
 *
 * 回傳扁平的路徑：`scene.tension`、`老闆娘.mood`、`老闆娘.flags.sawLetter`。
 * @returns `[{ path, before, after }]`
 */
export function diffState(before, after) {
  const left = normalizeState(before).state
  const right = normalizeState(after).state
  const out = []
  const walk = (a, b, prefix) => {
    if (plainObject(a) === false && plainObject(b) === false) {
      if (a !== b) out.push({ path: prefix, before: a, after: b })
      return
    }
    const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])
    for (const key of keys) {
      const nextPrefix = prefix === '' ? key : `${prefix}.${key}`
      walk(a?.[key], b?.[key], nextPrefix)
    }
  }
  walk(left.scene, right.scene, 'scene')
  const cards = new Set([...Object.keys(left.characters), ...Object.keys(right.characters)])
  for (const card of cards) walk(left.characters[card], right.characters[card], card)
  return out
}

/**
 * 裝備與數值：這一間房的「遊戲層」。
 *
 * ────────────────────────────────────────────────────────────────────────
 * ## 為什麼是獨立的一個檔
 *
 * `state.json` 記的是「這一場的現在」（心情、打算、劇情走向）——那些是**敘事**，
 * 每一輪都可能被裁定節點改掉。裝備、背包、生命值、攻擊力是**遊戲數值**：
 * 它們有自己的守恆規則（物品不能無中生有、脫裝備要還原），而且不該讓模型
 * 用一行 `[[state]]` 就隨便改。
 *
 * 所以 `game.json` 跟 `state.json` 分開：
 *   - `state.json`：劇情／心情，模型與使用者都會改。
 *   - `game.json`：裝備／數值，**只有工具與使用者**會改（模型只能透過
 *     `game` 節點或 `game.apply` 的明確動作）。
 *
 * ## 為什麼派生值不落地
 *
 * `base` 是基礎值，裝備的 `mods` 是修正；真正的 `atk`／`def` 每次由
 * `base ＋ 裝備` 算出來。這樣「脫掉裝備」不需要記得「當初加了幾點」——
 * 少一個會漂移的真相。
 *
 * 這個檔是純函式、零 import：工作流、宿主半、Agent 面與 UI 都可以各自呼叫同一份
 * 規則（Agent 面與瀏覽器半各有一份等價的讀取端，但計算規則以這一支為準）。
 * ────────────────────────────────────────────────────────────────────────
 */

/** 房間裡的檔名。 */
export const GAME_FILE = 'game.json'

/** 檔案格式版本。 */
export const GAME_VERSION = 1

/** 防手改把提示詞撐爆的上限（不是安全邊界）。 */
export const GAME_LIMITS = {
  items: 100,
  characters: 24,
  stats: 24,
  inventory: 40,
  effects: 12,
  log: 40,
  keyLength: 60,
  textLength: 400,
  count: 999,
}

/** 常用裝備槽（UI 會照這個順序畫；物品也可以有自訂槽）。 */
export const EQUIP_SLOTS = ['weapon', 'armor', 'accessory']

/** 槽位的中文標籤。 */
export const SLOT_LABELS = { weapon: '武器', armor: '防具', accessory: '飾品' }

/** 數值的中文標籤（不認得的數值照原 key 顯示）。 */
export const STAT_LABELS = {
  hp: '生命',
  maxHp: '生命上限',
  atk: '攻擊',
  def: '防禦',
  agi: '敏捷',
  luck: '幸運',
  gold: '金幣',
}

/** 沒有寫 base 時的第一版數值（讓新角色至少能玩）。 */
export const DEFAULT_BASE = { maxHp: 10, hp: 10, atk: 1, def: 0, agi: 1, luck: 0, gold: 0 }

/** 這些數值有下界 0；hp 另外有上界 maxHp。 */
const NON_NEGATIVE = new Set(['hp', 'maxHp', 'gold'])

/** 一個單純的物件（不是陣列、不是 null）。 */
function plainObject(value) {
  return typeof value === 'object' && value !== null && Array.isArray(value) === false
}

/** 字元 id 的白名單（跟角色卡 id 一致：不能有空白）。 */
function safeId(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..') return ''
  if (!/^[\w\u4e00-\u9fff.-]+$/.test(trimmed)) return ''
  return trimmed.slice(0, GAME_LIMITS.keyLength)
}

/** 物品／槽位／數值 key 的白名單（允許空白，因為物品名可能有多個字）。 */
function safeKey(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..') return ''
  if (!/^[\w\u4e00-\u9fff .-]+$/.test(trimmed)) return ''
  return trimmed.slice(0, GAME_LIMITS.keyLength)
}

/** 一個有限數字；不是就回 undefined。 */
function numberOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** 一個整數（夾在範圍內）。 */
function intOr(value, fallback, min, max) {
  if (typeof value !== 'number' || Number.isFinite(value) === false) return fallback
  return Math.max(min, Math.min(max, Math.trunc(value)))
}

/** 空遊戲。 */
export function emptyGame() {
  return { version: GAME_VERSION, items: {}, characters: {}, log: [] }
}

/** 清洗一組「數值 → 加減」的物件。 */
function normalizeMods(raw, dropped, where) {
  const out = {}
  if (raw === undefined) return out
  if (plainObject(raw) === false) {
    dropped.push(`${where} 不是一個物件，已忽略`)
    return out
  }
  let count = 0
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    if (count >= GAME_LIMITS.stats) {
      dropped.push(`${where} 超過 ${String(GAME_LIMITS.stats)} 個，多的已忽略`)
      break
    }
    const key = safeKey(rawKey)
    if (key === '') {
      dropped.push(`${where}.${rawKey}：鍵不合法，已忽略`)
      continue
    }
    const value = numberOr(rawValue, undefined)
    if (value === undefined) {
      dropped.push(`${where}.${key} 不是有限數字，已忽略`)
      continue
    }
    out[key] = value
    count += 1
  }
  return out
}

/**
 * 清洗一份遊戲資料。
 *
 * @param raw - JSON.parse 的結果（或任何東西）。
 * @returns `{ game, dropped }`；`game` 一定是可以直接算的形狀。
 */
export function normalizeGame(raw) {
  const dropped = []
  const source = plainObject(raw) ? raw : {}
  if (plainObject(raw) === false && raw !== undefined && raw !== null) dropped.push('整份遊戲資料不是一個物件，已忽略')
  const game = emptyGame()

  // ── 物品目錄 ──
  const rawItems = plainObject(source.items) ? source.items : {}
  if (source.items !== undefined && plainObject(source.items) === false) dropped.push('items 不是一個物件，已忽略')
  for (const [rawId, rawValue] of Object.entries(rawItems)) {
    if (Object.keys(game.items).length >= GAME_LIMITS.items) {
      dropped.push(`物品超過 ${String(GAME_LIMITS.items)} 個，多的已忽略`)
      break
    }
    const id = safeKey(rawId)
    if (id === '') {
      dropped.push(`物品 id 不合法：${rawId}`)
      continue
    }
    if (plainObject(rawValue) === false) {
      dropped.push(`物品「${id}」不是一個物件，已忽略`)
      continue
    }
    const hasSlot = rawValue.slot !== undefined && rawValue.slot !== null && rawValue.slot !== ''
    const slot = hasSlot ? safeKey(rawValue.slot) : ''
    if (hasSlot && slot === '') {
      dropped.push(`物品「${id}」的 slot 不合法，已當成不可裝備`)
    }
    const mods = normalizeMods(rawValue.mods, dropped, `${id}.mods`)
    const use = normalizeMods(rawValue.use, dropped, `${id}.use`)
    const tags = Array.isArray(rawValue.tags)
      ? rawValue.tags.filter((one) => typeof one === 'string' && one.trim() !== '').map((one) => one.trim().slice(0, 40)).slice(0, 8)
      : []
    const desc = typeof rawValue.desc === 'string' ? rawValue.desc.trim().slice(0, GAME_LIMITS.textLength) : ''
    game.items[id] = { slot, mods, ...(Object.keys(use).length > 0 ? { use } : {}), tags, desc }
  }

  // ── 角色 ──
  const rawCharacters = plainObject(source.characters) ? source.characters : {}
  if (source.characters !== undefined && plainObject(source.characters) === false) {
    dropped.push('characters 不是一個物件，已忽略')
  }
  for (const [rawId, rawValue] of Object.entries(rawCharacters)) {
    if (Object.keys(game.characters).length >= GAME_LIMITS.characters) {
      dropped.push(`角色超過 ${String(GAME_LIMITS.characters)} 個，多的已忽略`)
      break
    }
    const id = safeId(rawId)
    if (id === '') {
      dropped.push(`角色 id 不合法：${rawId}`)
      continue
    }
    if (plainObject(rawValue) === false) {
      dropped.push(`角色「${id}」不是一個物件，已忽略`)
      continue
    }
    const base = { ...DEFAULT_BASE }
    const rawBase = plainObject(rawValue.base) ? rawValue.base : {}
    if (rawValue.base !== undefined && plainObject(rawValue.base) === false) dropped.push(`${id}.base 不是一個物件，已忽略`)
    let baseCount = 0
    for (const [rawKey, rawStat] of Object.entries(rawBase)) {
      if (baseCount >= GAME_LIMITS.stats) {
        dropped.push(`${id}.base 超過 ${String(GAME_LIMITS.stats)} 個，多的已忽略`)
        break
      }
      const key = safeKey(rawKey)
      const value = numberOr(rawStat, undefined)
      if (key === '' || value === undefined) {
        dropped.push(`${id}.base.${rawKey}：鍵不合法或不是數字，已忽略`)
        continue
      }
      base[key] = value
      baseCount += 1
    }
    // 沒有寫 maxHp 時，上限就等於 hp（不要讓預設的 10 把 hp 夾掉）。
    if (rawBase.maxHp === undefined && typeof base.hp === 'number') base.maxHp = base.hp

    const equipment = {}
    const rawEquipment = plainObject(rawValue.equipment) ? rawValue.equipment : {}
    if (rawValue.equipment !== undefined && plainObject(rawValue.equipment) === false) {
      dropped.push(`${id}.equipment 不是一個物件，已忽略`)
    }
    for (const [rawSlot, rawItem] of Object.entries(rawEquipment)) {
      if (typeof rawItem !== 'string' || rawItem.trim() === '') continue
      const slot = safeKey(rawSlot)
      const item = safeKey(rawItem)
      if (slot === '' || item === '' || game.items[item] === undefined) {
        dropped.push(`${id}.equipment.${rawSlot}：槽位或物品不合法（物品「${rawItem}」不存在），已忽略`)
        continue
      }
      if (game.items[item].slot !== slot) {
        dropped.push(`${id}.equipment.${rawSlot}：物品「${item}」不是 ${rawSlot} 槽，已忽略`)
        continue
      }
      equipment[slot] = item
    }

    const inventory = {}
    const rawInventory = plainObject(rawValue.inventory) ? rawValue.inventory : {}
    if (rawValue.inventory !== undefined && plainObject(rawValue.inventory) === false) {
      dropped.push(`${id}.inventory 不是一個物件，已忽略`)
    }
    let invCount = 0
    for (const [rawItem, rawCount] of Object.entries(rawInventory)) {
      if (invCount >= GAME_LIMITS.inventory) {
        dropped.push(`${id}.inventory 超過 ${String(GAME_LIMITS.inventory)} 種，多的已忽略`)
        break
      }
      const item = safeKey(rawItem)
      const count = intOr(rawCount, 0, 0, GAME_LIMITS.count)
      if (item === '' || game.items[item] === undefined || count <= 0) {
        dropped.push(`${id}.inventory.${rawItem}：物品不存在或數量不是正整數，已忽略`)
        continue
      }
      inventory[item] = count
      invCount += 1
    }

    const effects = []
    const rawEffects = Array.isArray(rawValue.effects) ? rawValue.effects : []
    if (rawValue.effects !== undefined && Array.isArray(rawValue.effects) === false) {
      dropped.push(`${id}.effects 不是陣列，已忽略`)
    }
    for (const rawEffect of rawEffects) {
      if (effects.length >= GAME_LIMITS.effects) {
        dropped.push(`${id}.effects 超過 ${String(GAME_LIMITS.effects)} 個，多的已忽略`)
        break
      }
      if (plainObject(rawEffect) === false) continue
      const stat = safeKey(rawEffect.stat)
      const delta = numberOr(rawEffect.delta, undefined)
      const turns = intOr(rawEffect.turns, 0, 0, 999)
      if (stat === '' || delta === undefined || turns <= 0) {
        dropped.push(`${id}.effects：需要 stat、delta 與正數 turns，已忽略一條`)
        continue
      }
      effects.push({
        id: safeKey(rawEffect.id) || `effect-${String(effects.length + 1)}`,
        stat,
        delta,
        turns,
        desc: typeof rawEffect.desc === 'string' ? rawEffect.desc.trim().slice(0, GAME_LIMITS.textLength) : '',
      })
    }

    game.characters[id] = { base, equipment, inventory, effects }
  }

  // ── log（只留最後 40 筆；不是真相）──
  const rawLog = Array.isArray(source.log) ? source.log : []
  for (const entry of rawLog) {
    if (game.log.length >= GAME_LIMITS.log) break
    if (plainObject(entry) === false) continue
    const text = typeof entry.text === 'string' ? entry.text.trim().slice(0, GAME_LIMITS.textLength) : ''
    if (text === '') continue
    game.log.push({
      at: typeof entry.at === 'string' ? entry.at : '',
      kind: safeKey(entry.kind) || 'event',
      card: safeId(entry.card) || '',
      text,
    })
  }

  return { game, dropped }
}

/** 確保角色存在（回傳同一個物件；呼叫端通常在做深拷貝之後呼叫）。 */
export function ensureCharacter(game, card) {
  const id = safeId(card)
  if (id === '') throw new Error('角色 id 不可為空')
  if (plainObject(game.characters[id]) === false) {
    game.characters[id] = { base: { ...DEFAULT_BASE }, equipment: {}, inventory: {}, effects: [] }
  }
  const character = game.characters[id]
  if (plainObject(character.base) === false) character.base = { ...DEFAULT_BASE }
  if (plainObject(character.equipment) === false) character.equipment = {}
  if (plainObject(character.inventory) === false) character.inventory = {}
  if (Array.isArray(character.effects) === false) character.effects = []
  return character
}

/** 把一件物品放進背包（內部用；呼叫端已驗證物品存在）。 */
function addInventory(character, item, count) {
  const now = (character.inventory[item] ?? 0) + count
  if (now <= 0) delete character.inventory[item]
  else character.inventory[item] = Math.min(GAME_LIMITS.count, now)
}

/** 把 base 的 hp／gold 夾回合法範圍（裝備／效果改動後呼叫）。 */
function clampBase(character) {
  const base = character.base
  if (typeof base.maxHp === 'number') base.maxHp = Math.max(0, base.maxHp)
  const maxHp = typeof base.maxHp === 'number' ? base.maxHp : typeof base.hp === 'number' ? base.hp : DEFAULT_BASE.maxHp
  if (typeof base.hp === 'number') base.hp = Math.max(0, Math.min(maxHp, base.hp))
  if (typeof base.gold === 'number') base.gold = Math.max(0, base.gold)
}

/**
 * 派生數值：base ＋ 裝備 mods。
 *
 * @returns `{ base, stats, maxHp, mods }`；`stats` 是「現在真正拿來用的值」。
 */
export function derivedStats(game, card) {
  const id = safeId(card)
  const character = plainObject(game?.characters?.[id]) ? game.characters[id] : null
  if (character === null) return { base: { ...DEFAULT_BASE }, stats: { ...DEFAULT_BASE }, maxHp: DEFAULT_BASE.maxHp, mods: [] }
  const base = { ...DEFAULT_BASE, ...(plainObject(character.base) ? character.base : {}) }
  const stats = { ...base }
  const mods = []
  for (const [slot, itemId] of Object.entries(plainObject(character.equipment) ? character.equipment : {})) {
    const item = plainObject(game.items?.[itemId]) ? game.items[itemId] : null
    if (item === null) continue
    for (const [stat, delta] of Object.entries(item.mods ?? {})) {
      stats[stat] = (stats[stat] ?? 0) + delta
      mods.push({ slot, item: itemId, stat, delta })
    }
  }
  const maxHp = Math.max(0, numberOr(stats.maxHp, numberOr(stats.hp, DEFAULT_BASE.maxHp)))
  if (typeof stats.maxHp !== 'number') stats.maxHp = maxHp
  stats.maxHp = maxHp
  stats.hp = Math.max(0, Math.min(maxHp, numberOr(stats.hp, maxHp)))
  if (typeof stats.gold === 'number') stats.gold = Math.max(0, stats.gold)
  return { base, stats, maxHp, mods }
}

/** 角色卡片的完整快照（UI／工作流用）。 */
export function characterSheet(game, card) {
  const id = safeId(card)
  const character = plainObject(game?.characters?.[id]) ? game.characters[id] : null
  const derived = derivedStats(game, id)
  return {
    card: id,
    base: derived.base,
    stats: derived.stats,
    maxHp: derived.maxHp,
    mods: derived.mods,
    equipment: character === null ? {} : { ...(character.equipment ?? {}) },
    inventory: character === null ? {} : { ...(character.inventory ?? {}) },
    effects: character === null ? [] : (character.effects ?? []).map((one) => ({ ...one })),
  }
}

/** 一行的「標籤：值」。 */
function line(label, value) {
  if (value === undefined || value === null) return ''
  if (typeof value === 'number') return `- ${label}：${String(value)}`
  return `- ${label}：${String(value)}`
}

/** 一個角色的摘要（給 Agent 與 game.read 節點用）。 */
export function gameBrief(game, options) {
  const opts = plainObject(options) ? options : {}
  const all = opts.all === true
  const cards = all ? Object.keys(game?.characters ?? {}) : [safeId(opts.card)]
  const parts = []
  for (const card of cards) {
    if (card === '' || plainObject(game?.characters?.[card]) === false) continue
    const sheet = characterSheet(game, card)
    const stats = sheet.stats
    const lines = []
    const hp = stats.hp
    const maxHp = sheet.maxHp
    if (typeof hp === 'number') lines.push(`- 生命：${String(hp)}／${String(maxHp)}`)
    for (const key of ['atk', 'def', 'agi', 'luck', 'gold']) {
      if (typeof stats[key] !== 'number' || key === 'hp') continue
      const label = STAT_LABELS[key] ?? key
      const modSum = sheet.mods.filter((one) => one.stat === key).reduce((sum, one) => sum + one.delta, 0)
      const baseValue = typeof sheet.base[key] === 'number' ? sheet.base[key] : 0
      const suffix = modSum === 0 ? '' : `（基礎 ${String(baseValue)}，裝備 ${modSum > 0 ? '+' : ''}${String(modSum)}）`
      lines.push(`- ${label}：${String(stats[key])}${suffix}`)
    }
    for (const [key, value] of Object.entries(stats)) {
      if (['hp', 'maxHp', 'atk', 'def', 'agi', 'luck', 'gold'].includes(key)) continue
      if (typeof value !== 'number') continue
      lines.push(`- ${STAT_LABELS[key] ?? key}：${String(value)}`)
    }
    const equipment = []
    const seenSlots = new Set([...EQUIP_SLOTS, ...Object.keys(sheet.equipment)])
    for (const slot of seenSlots) {
      const item = sheet.equipment[slot]
      if (typeof item !== 'string' || item === '') continue
      equipment.push(`${SLOT_LABELS[slot] ?? slot}：${item}`)
    }
    if (equipment.length > 0) lines.push(`- 裝備：${equipment.join('、')}`)
    const inventory = Object.entries(sheet.inventory)
      .filter(([, count]) => typeof count === 'number' && count > 0)
      .map(([item, count]) => `${item}×${String(count)}`)
    if (inventory.length > 0) lines.push(`- 背包：${inventory.join('、')}`)
    const effects = sheet.effects
      .map((one) => `${one.desc || one.id}（${STAT_LABELS[one.stat] ?? one.stat} ${one.delta > 0 ? '+' : ''}${String(one.delta)}，剩 ${String(one.turns)} 回合）`)
    if (effects.length > 0) lines.push(`- 效果：${effects.join('、')}`)
    if (lines.length > 0) {
      parts.push(all ? [`## ${card}`, ...lines].join('\n') : [`# 你的裝備與數值（只有你看得到）`, ...lines].join('\n'))
    }
  }
  if (parts.length === 0) return ''
  if (all) return ['# 這一場的裝備與數值', ...parts].join('\n\n')
  return parts.join('\n\n')
}

/** 一個有號數字。 */
function signed(value) {
  return `${value > 0 ? '+' : ''}${String(value)}`
}

/** 一個動作裡「數值加減」的摘要。 */
function modsText(mods) {
  const entries = Object.entries(mods ?? {})
  if (entries.length === 0) return '（沒有數值變化）'
  return entries.map(([key, value]) => `${STAT_LABELS[key] ?? key} ${signed(value)}`).join('、')
}

/** 在 game 的 log 尾巴加一筆（最多 40 筆）。 */
function pushLog(game, options, kind, card, text) {
  const at = typeof options?.now === 'string' && options.now !== '' ? options.now : new Date().toISOString()
  game.log.push({ at, kind, card, text })
  if (game.log.length > GAME_LIMITS.log) game.log = game.log.slice(-GAME_LIMITS.log)
}

/** 解析 `1d20` 這種骰子；認不得就回預設。 */
export function parseDice(value) {
  if (typeof value !== 'string') return { count: 1, sides: 20 }
  const match = /^\s*(\d{1,2})\s*[dD]\s*(\d{1,4})\s*$/.exec(value)
  if (match === null) return { count: 1, sides: 20 }
  return { count: Math.max(1, Math.min(10, Number(match[1]))), sides: Math.max(2, Math.min(1000, Number(match[2]))) }
}

/** 丟一次骰子；`roll` 有給就固定用那個（測試／重播用）。 */
function rollDice(spec, fixed) {
  if (typeof fixed === 'number' && Number.isFinite(fixed)) return Math.max(1, Math.trunc(fixed))
  let total = 0
  for (let index = 0; index < spec.count; index += 1) total += 1 + Math.floor(Math.random() * spec.sides)
  return total
}

/**
 * 套用一個動作（**不改輸入的 game**）。
 *
 * @returns `{ game, result }`；`result` 是 `{ action, card, ok, text, data }`。
 */
export function applyGameAction(game, action, options) {
  const baseGame = normalizeGame(game).game
  const next = JSON.parse(JSON.stringify(baseGame))
  const raw = plainObject(action) ? action : {}
  const kind = typeof raw.action === 'string' ? raw.action.trim() : ''
  const card = safeId(raw.card) || safeId(options?.defaultCard) || ''
  const result = { action: kind, card, ok: true, text: '', data: {} }
  const fail = (message) => {
    result.ok = false
    result.text = `失敗：${message}`
    return { game: baseGame, result }
  }

  try {
    if (kind === 'read') {
      result.text = gameBrief(next, { card }) || '（這個角色還沒有裝備與數值）'
      return { game: baseGame, result }
    }

    if (card === '') throw new Error('沒有指定角色')
    const character = ensureCharacter(next, card)

    if (kind === 'equip') {
      const itemId = safeKey(raw.item)
      const item = next.items[itemId]
      if (item === undefined) throw new Error(`沒有這件物品：${itemId}`)
      if (item.slot === '') throw new Error(`「${itemId}」不是可裝備的物品`)
      const slot = item.slot
      if (character.equipment[slot] === itemId) {
        result.text = `${card} 已經裝備著 ${itemId}`
        return { game: next, result }
      }
      const have = character.inventory[itemId] ?? 0
      if (have <= 0) throw new Error(`背包裡沒有 ${itemId}`)
      addInventory(character, itemId, -1)
      const old = character.equipment[slot]
      if (typeof old === 'string' && old !== '') addInventory(character, old, 1)
      character.equipment[slot] = itemId
      clampBase(character)
      result.text = `${card} 裝備了 ${itemId}（${modsText(item.mods)}）`
      result.data = { slot, item: itemId, old, mods: item.mods }
    } else if (kind === 'unequip') {
      let slot = safeKey(raw.slot)
      let itemId = safeKey(raw.item)
      if (slot === '' && itemId !== '') {
        slot = Object.keys(character.equipment).find((one) => character.equipment[one] === itemId) ?? ''
      }
      if (slot === '' || typeof character.equipment[slot] !== 'string' || character.equipment[slot] === '') {
        throw new Error('那個槽位沒有裝備')
      }
      itemId = character.equipment[slot]
      delete character.equipment[slot]
      addInventory(character, itemId, 1)
      clampBase(character)
      const item = next.items[itemId]
      result.text = `${card} 脫下了 ${itemId}${item === undefined ? '' : `（${modsText(item.mods)} 已還原）`}`
      result.data = { slot, item: itemId }
    } else if (kind === 'add') {
      const itemId = safeKey(raw.item)
      const count = intOr(raw.count, 1, 1, GAME_LIMITS.count)
      if (next.items[itemId] === undefined) throw new Error(`沒有這件物品：${itemId}`)
      addInventory(character, itemId, count)
      result.text = `${card} 獲得 ${itemId}×${String(count)}`
      result.data = { item: itemId, count }
    } else if (kind === 'use') {
      const itemId = safeKey(raw.item)
      const item = next.items[itemId]
      if (item === undefined) throw new Error(`沒有這件物品：${itemId}`)
      if (plainObject(item.use) === false || Object.keys(item.use).length === 0) throw new Error(`「${itemId}」不是消耗品`)
      if ((character.inventory[itemId] ?? 0) <= 0) throw new Error(`背包裡沒有 ${itemId}`)
      addInventory(character, itemId, -1)
      for (const [stat, delta] of Object.entries(item.use)) {
        const current = numberOr(character.base[stat], 0)
        character.base[stat] = current + delta
      }
      clampBase(character)
      result.text = `${card} 使用 ${itemId}（${modsText(item.use)}）`
      result.data = { item: itemId, use: item.use }
    } else if (kind === 'adjust') {
      const stat = safeKey(raw.stat)
      const delta = numberOr(raw.delta, undefined)
      if (stat === '' || delta === undefined) throw new Error('adjust 需要 stat 與 delta')
      const current = numberOr(character.base[stat], 0)
      character.base[stat] = current + delta
      if (raw.min !== undefined && typeof raw.min === 'number') character.base[stat] = Math.max(raw.min, character.base[stat])
      if (raw.max !== undefined && typeof raw.max === 'number') character.base[stat] = Math.min(raw.max, character.base[stat])
      if (NON_NEGATIVE.has(stat)) character.base[stat] = Math.max(0, character.base[stat])
      clampBase(character)
      result.text = `${card} ${STAT_LABELS[stat] ?? stat} ${signed(delta)}（目前 ${String(character.base[stat] ?? 0)}）`
      result.data = { stat, delta, now: character.base[stat] }
    } else if (kind === 'check') {
      const stat = safeKey(raw.stat)
      if (stat === '') throw new Error('check 需要 stat')
      const dc = numberOr(raw.dc, 10)
      const spec = parseDice(raw.dice)
      const fixed = numberOr(raw.roll, numberOr(options?.roll, undefined))
      const roll = rollDice(spec, fixed)
      const statValue = numberOr(derivedStats(next, card).stats[stat], 0)
      const total = statValue + roll
      const success = total >= dc
      result.text = `${card} ${STAT_LABELS[stat] ?? stat}判定：${String(spec.count)}d${String(spec.sides)}=${String(roll)} ＋ ${String(statValue)} = ${String(total)} vs DC ${String(dc)} → ${success ? '成功' : '失敗'}`
      result.data = { stat, dc, roll, total, success, dice: raw.dice || '1d20' }
    } else if (kind === 'turn') {
      const cards = raw.all === true ? Object.keys(next.characters) : [card]
      const lines = []
      for (const who of cards) {
        const one = next.characters[who]
        if (plainObject(one) === false) continue
        const before = new Set((one.effects ?? []).map((effect) => effect.id))
        const keep = []
        for (const effect of one.effects ?? []) {
          const current = numberOr(one.base[effect.stat], 0)
          one.base[effect.stat] = current + effect.delta
          effect.turns = intOr(effect.turns, 0, 0, 999) - 1
          if (NON_NEGATIVE.has(effect.stat)) one.base[effect.stat] = Math.max(0, one.base[effect.stat])
          clampBase(one)
          if (effect.turns > 0) keep.push(effect)
          lines.push(`${who} ${effect.desc || effect.id}：${STAT_LABELS[effect.stat] ?? effect.stat} ${signed(effect.delta)}（剩 ${String(effect.turns)} 回合）`)
        }
        one.effects = keep
        if (before.size > keep.length) {
          for (const effect of before) {
            if (keep.some((one2) => one2.id === effect) === false) lines.push(`${who} ${effect} 效果結束`)
          }
        }
      }
      if (lines.length === 0) result.text = `${card} 沒有回合效果`
      else result.text = lines.join('\n')
      result.data = { lines }
    } else {
      throw new Error(`不認得的動作：${kind}`)
    }

    pushLog(next, options, kind, card, result.text)
    return { game: normalizeGame(next).game, result }
  } catch (error) {
    return fail(String((error && error.message) || error))
  }
}

/**
 * 套用一串動作（工作流用）。
 *
 * 一個動作失敗**不中斷**其他動作；每一條的結果都回傳，讓 run log／UI 看得到。
 *
 * @returns `{ game, results, changed, text }`。
 */
export function applyGameActions(game, actions, options) {
  let working = normalizeGame(game).game
  const results = []
  for (const action of Array.isArray(actions) ? actions : []) {
    const one = applyGameAction(working, action, options)
    working = one.game
    results.push(one.result)
  }
  const changed = results.filter((one) => one.ok === true && one.action !== 'read' && one.action !== 'check').length
  return {
    game: working,
    results,
    changed,
    text: results.map((one) => one.text).filter((one) => one !== '').join('\n'),
  }
}

/** 給 log 的一行（測試用；讓測試不用自己拼格式）。 */
export function lastLog(game) {
  return Array.isArray(game?.log) && game.log.length > 0 ? game.log[game.log.length - 1] : null
}

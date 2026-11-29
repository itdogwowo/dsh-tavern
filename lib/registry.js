/**
 * 酒館街：有哪些酒館、目前在哪一間。
 *
 * 註冊表只是一個清單檔（`~/.dsh/taverns.json`），內容是「使用者的資料夾在哪裡」。
 * 每間酒館的內容與設定都住在它自己的資料夾裡，這裡不碰。
 *
 * 三個刻意的設計：
 *   - **不會自動建立任何酒館**：只有 `create()`（街裡開一間）與 `add()`（匯入既有
 *     資料夾）兩個入口。
 *   - 註冊表壞掉時退化成空清單，面板永遠開得起來（不會讓 DSH 卡住）。
 *   - **2.26 起名冊多一層「街」**：`street.path` 是使用者選的那個資料夾，酒館住在
 *     它底下的 `taverns/<slug>/`。沒有設定街的舊名冊（v1）照舊運作——`street: null`
 *     ＝「還沒搬家」，一切走舊路徑。
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { atomicWrite } from './write.js'
import { TavernWorkspace, resolveDshHome } from './workspace.js'
import {
  ensureStreet,
  isInside,
  listStreetTaverns,
  suggestedStreet,
  moveIntoStreet as moveStreetTavern,
  slugOfStreetPath,
  streetTavernPath,
  uniqueStreetSlug,
} from './street.js'
import { fullTokens } from './theme.js'
import { defaultShop } from './shop.js'

/** 註冊表檔名（放在 DSH home，不是任何酒館資料夾裡）。 */
export const REGISTRY_FILE = 'taverns.json'

/** 註冊表版本：2 ＝多了 `street`（2.26）。 */
export const REGISTRY_VERSION = 2

/** 空的註冊表。 */
const emptyState = () => ({ version: REGISTRY_VERSION, street: null, activeId: '', taverns: [] })

/** 由資料夾路徑推導顯示名稱。 */
function nameFromPath(path) {
  const parts = resolve(path).split(/[\\/]/).filter((part) => part !== '')
  return parts.length > 0 ? parts[parts.length - 1] : path
}

/** 路徑存不存在（不丟錯）。 */
async function pathExists(path) {
  return (await stat(path).catch(() => undefined)) !== undefined
}

/** 一個安全的資料夾名（名冊壞掉時的後備）。 */
function safeSlug(value, path) {
  if (typeof value === 'string' && value !== '' && !value.includes('/') && !value.includes('\\')) return value
  return basename(resolve(path))
}

/**
 * 一筆新記錄。
 *
 * `slug` 是它在街裡那個資料夾的名字（顯示名稱可以改、資料夾不跟著改）。
 */
function tavernRecord(path, name, slug) {
  const absolute = resolve(path)
  return {
    id: randomUUID(),
    name: typeof name === 'string' && name.trim() !== '' ? name.trim() : nameFromPath(absolute),
    path: absolute,
    slug: safeSlug(slug, absolute),
    addedAt: new Date().toISOString(),
    // 酒館街那一列顯示的圖示（emoji 或短字串）；空字串＝用內建的彩色燈籠。
    icon: '',
  }
}

/** 把 `taverns.json` 裡的 `street` 正規化；不是街就回 `null`。 */
function normalizeStreet(value) {
  if (value === null || typeof value !== 'object' || typeof value.path !== 'string' || value.path.trim() === '') return null
  const path = resolve(value.path)
  return {
    path,
    name: typeof value.name === 'string' && value.name !== '' ? value.name : nameFromPath(path),
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
  }
}

/** 店面只拿它需要的幾個 token；不要把整份主題丟給街。 */
function shopPaletteOf(tokens) {
  const source = tokens !== null && typeof tokens === 'object' ? tokens : {}
  return {
    accent: source.accent,
    accentSoft: source['accent-soft'],
    surface: source['surface-1'],
    surface2: source['surface-2'],
    surface3: source['surface-3'],
    text: source['text-1'],
    text2: source['text-2'],
    line: source.line,
    glow: source.glow,
  }
}

/**
 * 酒館註冊表。
 *
 * @param home - DSH home 目錄
 */
export class TavernRegistry {
  constructor(home) {
    this.home = home
    this.file = join(home, REGISTRY_FILE)
  }

  /** 由環境建立（`DSH_HOME` 優先）。 */
  static fromEnv(env) {
    return new TavernRegistry(resolveDshHome(env))
  }

  /** 讀註冊表；壞掉或不存在時回傳空狀態。 */
  async read() {
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.taverns)) return emptyState()
      const street = normalizeStreet(parsed.street)
      const taverns = parsed.taverns
        .filter((item) => item !== null && typeof item === 'object' && typeof item.path === 'string')
        .map((item) => ({
          id: typeof item.id === 'string' && item.id !== '' ? item.id : randomUUID(),
          name: typeof item.name === 'string' && item.name !== '' ? item.name : nameFromPath(item.path),
          path: resolve(item.path),
          slug: safeSlug(item.slug, item.path),
          addedAt: typeof item.addedAt === 'string' ? item.addedAt : '',
          icon: typeof item.icon === 'string' ? item.icon : '',
        }))
      const activeId = taverns.some((item) => item.id === parsed.activeId) ? parsed.activeId : (taverns[0]?.id ?? '')
      return { version: REGISTRY_VERSION, street, activeId, taverns }
    } catch {
      return emptyState()
    }
  }

  /** 寫註冊表（原子寫入：這是酒館街唯一的真相，寫壞就整條街不見）。 */
  async write(state) {
    await mkdir(dirname(this.file), { recursive: true })
    const body = {
      version: REGISTRY_VERSION,
      street: state.street === null || state.street === undefined ? null : state.street,
      activeId: typeof state.activeId === 'string' ? state.activeId : '',
      taverns: Array.isArray(state.taverns) ? state.taverns : [],
    }
    await atomicWrite(this.file, `${JSON.stringify(body, null, 2)}\n`)
  }

  /** 這一間酒館的 workspace（街的位置要一起傳：街外的酒館才知道綁定寫去哪）。 */
  workspaceFor(record, street) {
    return new TavernWorkspace(record.path, { street: street !== null && street !== undefined ? street.path : '' })
  }

  /**
   * 這條街的現況（`null` ＝ 還沒設定）。
   * @returns `{ path, name, createdAt, exists }` 或 `null`。
   */
  async street() {
    const state = await this.read()
    if (state.street === null) return null
    return { ...state.street, exists: await pathExists(state.street.path) }
  }

  /** 列出所有酒館，附上每個的存在狀態與計數。 */
  async list() {
    const state = await this.read()
    const taverns = []
    for (const record of state.taverns) {
      const workspace = this.workspaceFor(record, state.street)
      // 2.8：先把 `chats/<角色>/<roomId>` 搬成 `rooms/<roomId>`（冪等）。
      // 搬不動時（撞號）不讓整條街掛掉：回一張「有問題」的卡，不掃房間。
      let summary = null
      let migrationError = ''
      try {
        await workspace.migrateLayout()
        summary = await workspace.summary()
      } catch (error) {
        migrationError = String(error && error.message ? error.message : error)
        summary = {
          root: record.path,
          name: record.name,
          exists: await workspace.exists(),
          scaffolded: false,
          files: [],
          counts: { characters: 0, worldbooks: 0, rooms: 0, art: 0 },
        }
      }
      taverns.push({
        id: record.id,
        name: record.name,
        path: record.path,
        slug: record.slug,
        addedAt: record.addedAt,
        icon: record.icon,
        exists: summary.exists,
        // 沒有 tavern.json ⇒ 這個資料夾不是這一版建立的（v1 的「預設酒館」就是這樣）。
        // 面板靠這個標記把舊紀錄跟正常酒館分開，不然使用者會以為新增時多冒出一間。
        scaffolded: summary.scaffolded,
        counts: summary.counts,
        inStreet: state.street !== null && slugOfStreetPath(state.street.path, record.path) !== '',
        migrationError,
        active: record.id === state.activeId,
      })
    }
    return { activeId: state.activeId, street: state.street, streetDefault: suggestedStreet(), taverns }
  }

  /**
   * 街頁要的卡片：一次回每間酒館的計數與最近幾間房。
   *
   * 為什麼不讓客戶端打 N 次 `room.list`：街上有幾間酒館就打幾次（外加 N 次
   * `tavern.list` 已經做過的掃描）。這裡一次掃完，卡片回來就是畫得出來的資料。
   *
   * 讀取只讀：`missing` 的資料夾照樣回一張卡（讓使用者可以從街把它移除），
   * 不會因為一個路徑不見就整條街打不開。
   */
  async cards(limit = 3) {
    const state = await this.read()
    const cards = []
    for (const record of state.taverns) {
      const workspace = this.workspaceFor(record, state.street)
      let summary = null
      let migrationError = ''
      try {
        await workspace.migrateLayout()
        summary = await workspace.summary()
      } catch (error) {
        migrationError = String(error && error.message ? error.message : error)
        summary = {
          root: record.path,
          name: record.name,
          exists: await workspace.exists(),
          scaffolded: false,
          files: [],
          counts: { characters: 0, worldbooks: 0, rooms: 0, art: 0 },
        }
      }
      let rooms = []
      let front = ''
      let shop = defaultShop()
      let shopPalette = shopPaletteOf(fullTokens('dark'))
      if (summary.exists) {
        try {
          rooms = (await workspace.listAllRooms()).slice(0, Math.max(0, limit)).map((room) => ({
            room: room.room,
            name: room.name,
            character: room.character,
            mtimeMs: room.mtimeMs,
          }))
        } catch (error) {
          rooms = []
        }
        // 店面圖：街上的卡片要看得見「這間店長什麼樣」。沒有就讓客戶端畫遮陽棚。
        try {
          const art = await workspace.describeEntityAssets('tavern', '')
          const names = Array.isArray(art.items) ? art.items : []
          const pick = names.find((item) => item.name === art.primary) || names[0]
          if (pick !== undefined && typeof pick.url === 'string') front = pick.url
        } catch (error) {
          front = ''
        }
        // 店面：招牌／樣式＋**這間酒館 theme.json 的色盤**（店面吃室內裝修）。
        try {
          const [readShop, readTheme] = await Promise.all([workspace.readShop(), workspace.readTheme()])
          const theme = readTheme !== null && readTheme !== undefined ? readTheme.theme : null
          const base = theme !== null && theme !== undefined && theme.base === 'light' ? 'light' : 'dark'
          const tokens = {
            ...fullTokens(base),
            ...(theme !== null && theme !== undefined && theme.tokens !== null && typeof theme.tokens === 'object'
              ? theme.tokens
              : {}),
          }
          shop = { ...readShop.shop, palette: shopPaletteOf(tokens) }
        } catch (error) {
          shop = { ...defaultShop(), palette: shopPalette }
        }
      }
      cards.push({
        id: record.id,
        name: record.name,
        path: record.path,
        slug: record.slug,
        addedAt: record.addedAt,
        icon: record.icon,
        exists: summary.exists,
        scaffolded: summary.scaffolded,
        counts: summary.counts,
        inStreet: state.street !== null && slugOfStreetPath(state.street.path, record.path) !== '',
        rooms,
        front,
        shop,
        migrationError,
        active: record.id === state.activeId,
      })
    }
    return { activeId: state.activeId, street: state.street, streetDefault: suggestedStreet(), cards }
  }

  /**
   * 把一個資料夾變成「酒館街」（2.26）。
   *
   * 只建立兩樣東西：`street.json` 與 `taverns/`。資料夾裡本來有什麼都不動。
   * 已經有 `street.json` 就沿用（名稱不覆蓋）；`taverns/*` 裡已經有酒館
   * （有 `tavern.json`）但名冊上沒有的，會被**收養**回來——名冊掉了也能救。
   *
   * @returns `{ street, adopted }`。
   */
  async openStreet(path, name) {
    const absolute = resolve(path)
    if (absolute === resolve(this.home)) throw new Error('DSH 的家目錄不能拿來當酒館街')
    // 家目錄（`~`）或它的上層也不行：`.`／`Documents` 這種範圍太大的位置會把
    // `.dsh/` 一起圈進工作區，之後每個 plugin／session 都變成這條街的一部分。
    if (isInside(absolute, this.home) || isInside(this.home, absolute)) {
      throw new Error('酒館街不能包含（或放在）DSH 的家目錄裡——請選一個獨立的資料夾')
    }
    const state = await this.read()
    if (state.taverns.some((item) => resolve(item.path) === absolute)) {
      throw new Error('這個資料夾已經是一間酒館了。請另選一個資料夾當酒館街，或把那間酒館搬進去。')
    }
    if (await pathExists(join(absolute, 'tavern.json'))) {
      throw new Error('這個資料夾是一間酒館（有 tavern.json）。請另選一個資料夾當酒館街。')
    }
    /**
     * ⚠️ 街不能放在某一間酒館**裡面**（那間酒館會被搬進它自己的子資料夾，
     * `rename` 直接失敗，或更糟：搬進去之後原路徑變成街的一部份）。
     * 反過來也一樣：街選成酒館的父資料夾，搬的時候會把街自己搬走。
     */
    if (state.taverns.some((item) => isInside(item.path, absolute) || isInside(absolute, item.path))) {
      throw new Error('酒館街不能和既有酒館的資料夾互相包含——請選一個獨立的資料夾')
    }
    await mkdir(absolute, { recursive: true })
    const ensured = await ensureStreet(absolute, name)
    // 收養：`taverns/*/tavern.json` 但名冊上沒有 → 補登記（名冊掉了的重建路）。
    const adopted = []
    const next = { ...state, taverns: state.taverns.slice() }
    const known = new Set(next.taverns.map((item) => resolve(item.path)))
    for (const found of await listStreetTaverns(absolute)) {
      const target = resolve(found.path)
      if (known.has(target)) continue
      const record = tavernRecord(target, found.name, found.slug)
      next.taverns.push(record)
      known.add(target)
      adopted.push(record)
    }
    const street = ensured.street
    next.street = { path: street.root, name: street.name, createdAt: street.createdAt }
    if (next.activeId === '' && next.taverns.length > 0) next.activeId = next.taverns[0].id
    await this.write(next)
    return { street: { ...next.street, exists: true }, adopted }
  }

  /**
   * 第一次設定酒館街，並把**名冊上還在街外的酒館全部搬進來**。
   *
   * 搬遷會動到使用者的資料夾，所以分成兩段：`beforeMove` 由呼叫端決定
   * （封存舊 session、清掉舊工作區登記），失敗就跳過那一間；`afterMove`
   * 收拾搬完之後的綁定。兩者都可以不給（測試與「只建街」的情況）。
   *
   * @param hooks - `{ beforeMove(record) → { ok, reason } | undefined, afterMove(moved) }`
   * @returns `{ street, adopted, migrated, failed }`（每一間都回報結果，不靜默）。
   */
  async setupStreet(path, name, hooks) {
    const opened = await this.openStreet(path, name)
    const report = {
      street: opened.street,
      adopted: opened.adopted.map((record) => ({ id: record.id, name: record.name, path: record.path, slug: record.slug })),
      migrated: [],
      failed: [],
    }
    const state = await this.read()
    if (state.street === null) return report
    for (const record of state.taverns) {
      if (slugOfStreetPath(state.street.path, record.path) !== '') continue
      let before
      if (hooks !== null && hooks !== undefined && typeof hooks.beforeMove === 'function') {
        before = await hooks.beforeMove({ ...record }).catch((error) => ({
          ok: false,
          reason: String(error && error.message ? error.message : error),
        }))
        if (before !== null && before !== undefined && before.ok === false) {
          report.failed.push({
            id: record.id,
            name: record.name,
            path: record.path,
            reason: before.reason || '前置作業失敗，這一間先不搬',
          })
          continue
        }
      }
      try {
        const moved = await this.moveIntoStreet(record.id)
        report.migrated.push({ ...moved, before: before === undefined ? null : before })
        if (hooks !== null && hooks !== undefined && typeof hooks.afterMove === 'function') {
          await hooks.afterMove(moved).catch(() => undefined)
        }
      } catch (error) {
        report.failed.push({
          id: record.id,
          name: record.name,
          path: record.path,
          reason: String(error && error.message ? error.message : error),
        })
      }
    }
    report.street = await this.street()
    return report
  }

  /**
   * 在街裡開一間新酒館（＋ 新增酒館 走這條）。
   *
   * 名稱可以重複（身分是 id）；資料夾名由名稱推導、撞名補 `-2`。
   *
   * @returns `{ tavern, created, skeleton }`。
   */
  async create(name) {
    const state = await this.read()
    if (state.street === null) throw new Error('還沒有設定酒館街——先在酒館街按「選一個資料夾」')
    const wanted = typeof name === 'string' ? name.trim() : ''
    if (wanted === '') throw new Error('請給這間酒館一個名字')
    const slug = await uniqueStreetSlug(state.street.path, wanted)
    const path = streetTavernPath(state.street.path, slug)
    const record = tavernRecord(path, wanted, slug)
    const skeleton = await new TavernWorkspace(path, { street: state.street.path })
      .seed()
      .catch(() => [])
    await this.write({ ...state, taverns: [...state.taverns, record], activeId: record.id })
    return { tavern: record, created: true, skeleton }
  }

  /**
   * 加入一間酒館（匯入既有資料夾），並在資料夾裡建立固定結構。
   *
   * ⚠️ 2.26 起**不搬資料夾**：匯入就是「登記你選的那個資料夾」。它會出現在街上，
   * 但標成「街外」——要住進街裡得按「搬進街」（`moveIntoStreet`），因為那會動到
   * 檔案、也會作廢舊 session，不能偷偷來。
   *
   * @returns `{ tavern, created, skeleton }`；同一條路徑已經註冊過時 `created: false`。
   */
  async add(path, name) {
    const state = await this.read()
    const absolute = resolve(path)
    const existing = state.taverns.find((item) => resolve(item.path) === absolute)
    if (existing !== undefined) {
      await this.write({ ...state, activeId: existing.id })
      return { tavern: existing, created: false, skeleton: [] }
    }
    const slug = state.street !== null ? slugOfStreetPath(state.street.path, absolute) || basename(absolute) : basename(absolute)
    const record = tavernRecord(absolute, name, slug)
    await this.write({ ...state, taverns: [...state.taverns, record], activeId: record.id })
    // 建結構 ＋ 附上預設內容（老闆娘與世界書）；失敗也保留記錄，
    // 面板會顯示錯誤讓使用者自己處理。
    const skeleton = await new TavernWorkspace(record.path, { street: state.street === null ? '' : state.street.path })
      .seed()
      .catch(() => [])
    return { tavern: record, created: true, skeleton }
  }

  /**
   * 把某一間酒館搬進街裡（`<街>/taverns/<slug>`）。
   *
   * ⚠️ 搬完之後 session 的舊 `cwd` 就沒了，呼叫端要負責封存舊 session 與清綁定
   * （見 `setupStreet` 的 hooks 與 `lib/index.js` 的 `tavern.move`）。
   *
   * @returns `{ id, name, moved, path, slug, from, mode, keptSource }`
   */
  async moveIntoStreet(id) {
    const state = await this.read()
    const record = state.taverns.find((item) => item.id === id)
    if (record === undefined) throw new Error(`沒有這間酒館：${String(id)}`)
    if (state.street === null) throw new Error('還沒有設定酒館街——先選一個資料夾當酒館街')
    const already = slugOfStreetPath(state.street.path, record.path)
    if (already !== '') {
      return { id: record.id, name: record.name, moved: false, path: record.path, slug: already, from: record.path, mode: 'none', keptSource: false }
    }
    // 已經在街裡就不要再搬（呼叫端也不該為它封存 session）。
    if (isInside(join(state.street.path, 'taverns'), record.path)) {
      return { id: record.id, name: record.name, moved: false, path: record.path, slug: '', from: record.path, mode: 'none', keptSource: false }
    }
    const moved = await moveStreetTavern(state.street.path, record.path, record.name)
    const taverns = state.taverns.map((item) =>
      item.id === id ? { ...item, path: moved.path, slug: moved.slug } : item,
    )
    await this.write({ ...state, taverns })
    return { id: record.id, name: record.name, ...moved }
  }

  /** 移除一間酒館（只從清單移除，**不刪磁碟上的資料夾**）。 */
  async remove(id) {
    const state = await this.read()
    const next = state.taverns.filter((item) => item.id !== id)
    if (next.length === state.taverns.length) return { removed: false, activeId: state.activeId }
    const activeId = state.activeId === id ? (next[0]?.id ?? '') : state.activeId
    await this.write({ ...state, taverns: next, activeId })
    return { removed: true, activeId }
  }

  /** 選定目前要用的酒館。 */
  async select(id) {
    // id 一定要是字串。以前沒有這道檢查，所以「把整個酒館物件當 id 傳進來」
    // （客戶端真的發生過）會得到 `沒有這間酒館：[object Object]`——
    // 訊息完全指不出問題在哪。寧可現在就說清楚。
    if (typeof id !== 'string' || id === '') {
      throw new Error(`酒館 id 必須是字串（收到 ${id === null ? 'null' : typeof id}）`)
    }
    const state = await this.read()
    if (!state.taverns.some((item) => item.id === id)) throw new Error(`沒有這間酒館：${id}`)
    await this.write({ ...state, activeId: id })
    return id
  }

  /**
   * 更新顯示屬性（名稱／圖示）。只動註冊表。
   * @param patch - `{ name?, icon? }`；`icon` 空字串＝回到內建圖示。
   */
  async update(id, patch) {
    const state = await this.read()
    const target = state.taverns.find((item) => item.id === id)
    if (target === undefined) throw new Error(`沒有這間酒館：${String(id)}`)
    const name = typeof patch?.name === 'string' && patch.name.trim() !== '' ? patch.name.trim() : undefined
    const icon = typeof patch?.icon === 'string' ? patch.icon.trim().slice(0, 8) : undefined
    const next = state.taverns.map((item) =>
      item.id === id
        ? { ...item, ...(name === undefined ? {} : { name }), ...(icon === undefined ? {} : { icon }) }
        : item,
    )
    await this.write({ ...state, taverns: next })
    return id
  }

  /** 改顯示名稱（`update` 的別名）。 */
  async rename(id, name) {
    return this.update(id, { name })
  }

  /**
   * 取得目前選中的酒館（含它的 TavernWorkspace）。
   * @returns `{ record, workspace }`，沒有選中任何酒館時 undefined。
   */
  async active() {
    const state = await this.read()
    const record = state.taverns.find((item) => item.id === state.activeId)
    if (record === undefined) return undefined
    return { record, workspace: this.workspaceFor(record, state.street), street: state.street }
  }

  /**
   * 取得指定 id 的酒館；空字串或 undefined 時等同 `active()`。
   */
  async byId(id) {
    if (typeof id !== 'string' || id === '') return this.active()
    const state = await this.read()
    const record = state.taverns.find((item) => item.id === id)
    if (record === undefined) return undefined
    return { record, workspace: this.workspaceFor(record, state.street), street: state.street }
  }

  /**
   * 取得目前選中的酒館；沒有就丟錯，並附上可行的下一步。
   * 面板的操作都走這條，錯誤訊息要能直接顯示給使用者。
   */
  async requireActive() {
    const found = await this.active()
    if (found === undefined) throw new Error('還沒有選定酒館——請先在酒館街按＋新增一間')
    const exists = await found.workspace.exists()
    if (!exists) throw new Error(`這間酒館的資料夾不存在了：${found.record.path}`)
    // 2.8：任何 op 動到這間酒館之前，先讓佈局升級（碰撞時丟錯，不靜默）。
    await found.workspace.migrateLayout()
    return found
  }

  /**
   * 取得指定酒館；找不到或資料夾不在就丟錯。
   * @param id - 酒館 id；空字串或 undefined 時等同 `requireActive()`。
   */
  async requireById(id) {
    if (typeof id !== 'string' || id === '') return this.requireActive()
    const found = await this.byId(id)
    if (found === undefined) throw new Error(`找不到這間酒館：${String(id)}`)
    const exists = await found.workspace.exists()
    if (!exists) throw new Error(`這間酒館的資料夾不存在了：${found.record.path}`)
    return found
  }
}

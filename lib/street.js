/**
 * 酒館街（2.26）：一個資料夾裝下所有酒館，也是 DSH 唯一的那個工作區。
 *
 * ────────────────────────────────────────────────────────────────────────────
 * **為什麼要有這一層**
 *
 * DSH 的分組單位是工作區，而工作區的判定是**嚴格相等**：
 * `Workspace.attachSession()` 要求 session 的 `cwd` 與工作區路徑一字不差；
 * 沒有歸屬的 session 在啟動時會按 `cwd` 自動長出一個工作區。所以
 * 「一間酒館＝一個資料夾＝一個工作區」的舊設計，開幾間酒館就會在側邊欄
 * 多幾個分組——那正是使用者要收掉的東西。
 *
 * 收成一個工作區的唯一辦法：**所有酒館的 session 都用「街」當 `cwd`**，
 * 酒館只是街底下的子資料夾。代價是 session 不能再靠 `cwd` 認出自己屬於
 * 哪一間酒館，因此多一份**街層綁定**（`<街>/.sessions/<sessionId>.json`），
 * 裡面記 `tavern`（或街外匯入的 `tavernPath`）。
 *
 * 這個模組只碰檔案：`street.json`、`taverns/`、街層綁定，以及把酒館搬進來。
 * 「名冊」（`~/.dsh/taverns.json`）在 `registry.js`；綁定真相仍然住在各間
 * 酒館自己的 `.sessions/`（`workspace.js`）。
 * ────────────────────────────────────────────────────────────────────────────
 */
import { cp, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { createExclusive, isExistsError } from './write.js'
import {
  SESSIONS_DIR,
  SETTINGS_FILE,
  STREET_FILE,
  STREET_TAVERNS_DIR,
  requireSessionId,
  segmentFromName,
} from './workspace.js'

/** 街的佈局版本（寫在 `street.json`；之後要搬家時用）。 */
export const STREET_LAYOUT_VERSION = 1

/** 沒有名字時叫什麼。UI 的標題也是這一個（「酒館街」）。 */
export const STREET_NAME = '酒館街'

/**
 * 第一次設定的**預填位置**（只是建議，不是硬性預設）。
 *
 * 使用者按下「開始」之前不會建立任何資料夾——所以這不違反「不要偷偷挑儲存位置」。
 * `DSH_TAVERN_STREET` 可以換掉這個建議（測試與自動化用）。
 */
export function suggestedStreet() {
  const override = String(process.env.DSH_TAVERN_STREET ?? '').trim()
  if (override !== '') return resolve(override)
  return join(homedir(), 'Documents', '酒館街')
}

/** 預設的顯示名稱：資料夾名，空的話才用「酒館街」。 */
function nameFromPath(path) {
  const name = basename(resolve(path))
  return name === '' || name === '.' || name === sep ? STREET_NAME : name
}

/** `child` 在不在 `parent` 裡面（或等於它）。 */
export function isInside(parent, child) {
  const base = resolve(parent)
  const target = resolve(child)
  return target === base || target.startsWith(base + sep)
}

/** 路徑存不存在（不丟錯）。 */
async function exists(path) {
  return (await stat(path).catch(() => undefined)) !== undefined
}

/**
 * 讀「這是不是一條街」。
 *
 * @returns `{ root, name, layout, createdAt }`，或 `null`（不是街／讀不到）。
 */
export async function readStreet(root) {
  const absolute = resolve(root)
  try {
    const parsed = JSON.parse(await readFile(join(absolute, STREET_FILE), 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return {
      root: absolute,
      name: typeof parsed.name === 'string' && parsed.name !== '' ? parsed.name : nameFromPath(absolute),
      layout: typeof parsed.layout === 'number' ? parsed.layout : 0,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
    }
  } catch {
    return null
  }
}

/**
 * 建立（或補齊）一條街：資料夾、`taverns/`、`street.json`。
 *
 * **只補不覆蓋**：已經有 `street.json` 就沿用（`created: false`），使用者手改的
 * 名稱不會被蓋掉。資料夾裡本來就有別的東西也沒關係——我們只加兩個項目。
 *
 * @returns `{ root, created, street }`。
 */
export async function ensureStreet(root, name) {
  const absolute = resolve(root)
  await mkdir(absolute, { recursive: true })
  await mkdir(join(absolute, STREET_TAVERNS_DIR), { recursive: true })
  let created = false
  try {
    const body = {
      version: 1,
      layout: STREET_LAYOUT_VERSION,
      name: typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, 80) : nameFromPath(absolute),
      createdAt: new Date().toISOString(),
    }
    await createExclusive(join(absolute, STREET_FILE), `${JSON.stringify(body, null, 2)}\n`)
    created = true
  } catch (error) {
    if (!isExistsError(error)) throw error
  }
  return { root: absolute, created, street: await readStreet(absolute) }
}

/**
 * 街裡有哪些酒館（掃 `taverns/*`，只認有 `tavern.json` 的資料夾）。
 *
 * **這不是名冊**：名冊記的是顯示用的名稱／圖示／順序。這一支是「資料夾裡真的
 * 有什麼」，用途是「名冊掉了也能被收養回來」與搬遷時的防撞。
 *
 * @returns `[{ slug, path, name }]`，依資料夾名排序。
 */
export async function listStreetTaverns(root) {
  const absolute = resolve(root)
  const dir = join(absolute, STREET_TAVERNS_DIR)
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const out = []
  for (const entry of entries) {
    if (entry.isDirectory() !== true) continue
    const path = join(dir, entry.name)
    const info = await stat(join(path, SETTINGS_FILE)).catch(() => undefined)
    if (info === undefined || info.isFile() !== true) continue
    let name = entry.name
    try {
      const parsed = JSON.parse(await readFile(join(path, SETTINGS_FILE), 'utf8'))
      if (parsed !== null && typeof parsed === 'object' && typeof parsed.name === 'string' && parsed.name !== '') {
        name = parsed.name
      }
    } catch {
      /* 讀不到就用資料夾名：酒館還是要列得出來 */
    }
    out.push({ slug: entry.name, path, name })
  }
  return out.sort((left, right) => left.slug.localeCompare(right.slug))
}

/** 由名稱推導資料夾名（保留中日韓；其餘換成 `-`）。 */
export function slugFor(name, fallback = 'tavern') {
  const wanted = segmentFromName(name)
  return wanted === '' ? fallback : wanted
}

/**
 * 在街裡找一個沒被用過的資料夾名。
 *
 * 撞名就補 `-2`、`-3`……**不改使用者的名稱**：名稱是顯示用的，slug 只是路徑。
 */
export async function uniqueStreetSlug(root, name) {
  const base = slugFor(name)
  let slug = base
  let index = 2
  while (await exists(join(resolve(root), STREET_TAVERNS_DIR, slug))) {
    slug = `${base}-${index}`
    index += 1
  }
  return slug
}

/** 遞迴算「幾個檔案、總共幾 bytes」——跨磁碟區複製後用來驗證。 */
async function treeSummary(root) {
  let files = 0
  let bytes = 0
  const walk = async (dir) => {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(path)
        continue
      }
      files += 1
      const info = await stat(path).catch(() => undefined)
      bytes += info === undefined ? 0 : info.size
    }
  }
  await walk(root)
  return { files, bytes }
}

/**
 * 把一間酒館搬進街裡（`<街>/taverns/<slug>`）。
 *
 * 兩個模式：
 *   - **同一個磁碟區**：`rename`（原子、瞬間完成）——這是常態。
 *   - **跨磁碟區**（`EXDEV`）：複製 ＋ 驗證檔案數／大小，**原資料夾保留**
 *     （`keptSource: true`）。不刪使用者的東西；要不要刪由使用者自己決定。
 *
 * @returns `{ moved, path, slug, from, mode, keptSource }`；已經在街裡時 `moved: false`。
 */
export async function moveIntoStreet(root, source, name) {
  const street = resolve(root)
  const taverns = join(street, STREET_TAVERNS_DIR)
  const absolute = resolve(source)
  if (isInside(taverns, absolute) === true) {
    return { moved: false, path: absolute, slug: basename(absolute), from: absolute, mode: 'none', keptSource: false }
  }
  const info = await stat(absolute).catch(() => undefined)
  if (info === undefined || info.isDirectory() !== true) throw new Error(`找不到酒館資料夾：${absolute}`)
  const slug = await uniqueStreetSlug(street, typeof name === 'string' && name !== '' ? name : basename(absolute))
  const target = join(taverns, slug)
  await mkdir(taverns, { recursive: true })

  let mode = 'rename'
  try {
    await rename(absolute, target)
  } catch (error) {
    if (error === null || typeof error !== 'object' || error.code !== 'EXDEV') throw error
    mode = 'copy'
    await cp(absolute, target, { recursive: true, force: false, errorOnExist: true })
    const before = await treeSummary(absolute)
    const after = await treeSummary(target)
    if (before.files !== after.files || before.bytes !== after.bytes) {
      throw new Error(
        `複製不完整（${before.files} 個檔案 / ${before.bytes} bytes → ${after.files} 個檔案 / ${after.bytes} bytes），` +
          '原資料夾保留、街裡這一份請手動刪除',
      )
    }
  }
  return { moved: true, path: target, slug, from: absolute, mode, keptSource: mode === 'copy' }
}

/* ------------------------------ 街層綁定 ------------------------------ */

/** 街層綁定的路徑（id 會驗證，擋掉 `../`）。 */
export function streetSessionPath(root, sessionId) {
  const id = requireSessionId(sessionId)
  return join(resolve(root), SESSIONS_DIR, `${id}.json`)
}

/** 讀一份街層綁定；讀不到／壞掉回 `null`。 */
export async function readStreetSession(root, sessionId) {
  try {
    const parsed = JSON.parse(await readFile(streetSessionPath(root, sessionId), 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed
  } catch {
    return null
  }
}

/** 拿掉一份街層綁定。回傳「本來有沒有」。 */
export async function removeStreetSession(root, sessionId) {
  const path = streetSessionPath(root, sessionId)
  const before = await exists(path)
  await rm(path, { force: true })
  return before
}

/** 列出街層的所有綁定（給清理與測試用）。 */
export async function listStreetSessions(root) {
  const dir = join(resolve(root), SESSIONS_DIR)
  const files = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json')).sort()
  const out = []
  for (const file of files) {
    const record = await readStreetSession(root, file.slice(0, -'.json'.length))
    if (record !== null) out.push(record)
  }
  return out
}

/**
 * 清掉屬於某一間酒館的所有街層綁定（移除酒館、或把酒館搬走時用）。
 *
 * @param match - `{ tavern: '<slug>' }` 或 `{ tavernPath: '<absolute>' }`
 * @returns 清掉幾筆。
 */
export async function removeStreetSessionsOf(root, match) {
  const tavern = typeof match?.tavern === 'string' ? match.tavern : ''
  const tavernPath = typeof match?.tavernPath === 'string' ? resolve(match.tavernPath) : ''
  if (tavern === '' && tavernPath === '') return 0
  const list = await listStreetSessions(root)
  let removed = 0
  for (const record of list) {
    const hit =
      (tavern !== '' && record.tavern === tavern) ||
      (tavernPath !== '' && typeof record.tavernPath === 'string' && resolve(record.tavernPath) === tavernPath)
    if (!hit) continue
    await rm(streetSessionPath(root, record.sessionId), { force: true }).catch(() => undefined)
    removed += 1
  }
  return removed
}

/** 一間酒館在街裡的位置（給註冊表／搬遷用）。 */
export function streetTavernPath(root, slug) {
  return join(resolve(root), STREET_TAVERNS_DIR, slug)
}

/** 由酒館資料夾的路徑推導 slug（不在街裡回 `''`）。 */
export function slugOfStreetPath(root, path) {
  const taverns = join(resolve(root), STREET_TAVERNS_DIR)
  const target = resolve(path)
  if (!isInside(taverns, target) || target === taverns) return ''
  const relative = target.slice(taverns.length + 1)
  return relative.includes(sep) ? '' : relative
}

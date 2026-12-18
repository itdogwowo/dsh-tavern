/**
 * 一間酒館 = 使用者選的一個資料夾。
 *
 * 這個檔案只做兩件事：
 *   1. 在資料夾裡建立／維護固定的結構（人物卡、世界書、對話、立繪、設定檔）
 *   2. 讀寫那些檔案（純檔案 I/O，沒有任何模型、提示詞或正則的邏輯）
 *
 * 刻意保持「笨」：所有東西都是磁碟上的真檔案，使用者可以直接備份、手改、
 * 丟進 SillyTavern 或其他工具。
 */
import { existsSync } from 'node:fs'
import { appendFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { atomicWrite, createExclusive, createUnique, isExistsError } from './write.js'
import {
  DEFAULT_CHARACTER_ID,
  DEFAULT_WORLDBOOK_ID,
  FORMAT_WORLDBOOK_ID,
  defaultCharacter,
  defaultFormatWorldbook,
  defaultWorldbook,
} from './defaults.js'
import { CUSTOM_CSS_FILE, CUSTOM_CSS_TEMPLATE, THEME_FILE, normalizeTheme } from './theme.js'
import { SHOP_FILE, defaultShop, normalizeShop } from './shop.js'
import { RENDER_FILE, RENDER_MODES, formatSpecEntries, normalizeRender } from './render.js'
import {
  MEMORY_DIR,
  ROOM_MEMORY_POSITIONS,
  compareMemory,
  isMemoryId,
  memoryIdFromFile,
  newMemoryId,
  normalizeMemory,
  normalizeMemorySettings,
  parseMemoryFile,
  renderMemoryFile,
} from './memory.js'
import {
  WORKFLOW_DIR,
  defaultWorkflow,
  normalizeWorkflow,
  planRun,
  summarizeWorkflow,
  validateWorkflow,
} from './workflow.js'
import {
  ORDER_LIMITS,
  WORLDBOOK_POSITIONS,
  applyBookOverride,
  entryKeyOf,
  entryLabelOf,
  entryOverridesOf,
  normalizeEntries,
  normalizeOrder,
  normalizePosition,
  positionOf,
} from './worldbook.js'
import {
  SAMPLER_KEYS,
  maxTokensProblem,
  normalizeMaxTokens,
  normalizeStop,
  normalizeTemperature,
  stopProblem,
  temperatureProblem,
} from './samplers.js'
import {
  ASSETS_FIELD,
  assetIdFor,
  normalizeAssetId,
  parseAssetOwner,
  makeAssetIdResolver,
  nextPrimaryMap,
  readPrimaryMap,
  describeAssets,
  writeAsset,
  cardAssetName,
  cardUrl,
} from './assets.js'
import { isPng, readCardFromPng, replaceCardInPng } from './pngcard.js'
import { ROOM_FILES_DIR, normalizeMediaList } from './roomfiles.js'
import { STATE_FILE, applyStatePatch, emptyState, normalizeState } from './state.js'
import { GAME_FILE, applyGameActions, characterSheet, emptyGame, normalizeGame } from './game.js'
import { STORY_FILE, emptyStory, normalizeStory, sceneStatePatch, storyBrief, storySceneOf } from './story.js'
import { DEMO_NPC_ID, DEMO_ROOM_NAME, DEMO_WORKFLOW_NAME, demoAdventure } from './demo.js'

/** 一間酒館的固定子資料夾。 */
export const SUBDIRS = ['characters', 'worldbooks', 'rooms', 'art', 'workflows']

/**
 * 一張人物卡的兩種形式，**順序就是優先序**。
 *
 *   - `json`：酒館自己的格式（純文字、可 diff、沒有圖的卡用它，例如「＋ 新增角色」）
 *   - `png` ：**PNG 卡**——SillyTavern 的交換格式，**提示詞住在 `ccv3` 區塊裡**，
 *             而圖本身就是這張卡的立繪。使用者把卡丟進 `characters/` 就會出現。
 *
 * 兩個同名檔案都存在時 `.json` 優先（那是酒館自己編的那一份）。
 */
export const CARD_EXTENSIONS = ['json', 'png']

/** 酒館自己的設定檔（存在酒館資料夾裡，跟著資料夾走）。 */
export const SETTINGS_FILE = 'tavern.json'

/* ---------------------- 房間：一間房＝一個資料夾 ---------------------- */
//
// 佈局（2.8 起，`docs/room-layout.md`）：
//   rooms/<roomId>/room.json    這間房的設定（人看得懂、可以手改）
//   rooms/<roomId>/chat.jsonl   對話本身（SillyTavern 格式，一行一則）
//   rooms/<roomId>/art/         這間房的插圖（跟著房間走）
//
// ⚠️ 舊佈局 `chats/<角色>/<roomId>/` 由 `migrateLayout()` 一次性搬過來；
// **身分是 `<roomId>`，不是角色**——角色只是房主（`room.json.host`）。

/** 房間的根目錄（2.8）。舊的 `chats/` 只給遷移讀。 */
export const ROOMS_DIR = 'rooms'

/** 這一版酒館資料夾的佈局版本（`tavern.json.layout`）。 */
export const LAYOUT_VERSION = 3

/** 房間的設定檔。 */
export const ROOM_FILE = 'room.json'

/** 房間的對話檔。名字沿用舊格式的檔名，別的工具一眼認得出。 */
export const CHAT_FILE = 'chat.jsonl'

/**
 * 工作流的執行紀錄（`chats/<角色>/<roomId>/runs/<runId>.jsonl`）。
 *
 * ⚠️ 這一份**可以丟**（跟 `session_projcache` 同一種東西）：刪掉只失去「重播」，
 * 不失去對話。所以它有上限（`RUN_KEEP`）——不這樣做的話，一間天天用的房會累積出
 * 幾千個小檔案，而那正是使用者最不想在資料夾裡看到的東西。
 */
export const RUNS_DIR = 'runs'
export const RUN_FILE_EXT = '.jsonl'

/**
 * 每句一檔的投影（`rooms/<room>/turns/`）。
 *
 * ⚠️ **這是投影，不是真相**：`chat.jsonl` 仍然是唯一真相（I2：原文一個字都不改），
 * `turns/` 只是把它攤成人看得懂的一則一檔，隨時可以刪掉重建。
 * 記憶管理器／搜尋／外面的 agent 讀的是這一份，不是反過來。
 */
export const TURNS_DIR = 'turns'

/** 一間房最多留幾份執行紀錄（新的優先）。 */
export const RUN_KEEP = 50

/** 執行紀錄裡單一欄位最多留幾個字元（心理狀態那種私有輸出可能很長）。 */
const RUN_FIELD_LIMIT = 20000

/**
 * 房間可以選的工具等級。`inherit`＝沿用酒館那一層（**預設**）。
 *
 * 這一格之所以適合放房間：`tools.restrict()` 本來就是 **per-agent＝per-session**
 * 的，所以「這一間房只給唯讀、那一間房全開」正是機制上最自然的粒度。
 */
export const ROOM_TOOL_LEVELS = ['inherit', 'none', 'read', 'write', 'web', 'all']

/**
 * 一間房的設定預設值。
 *
 * `allowTools: 'inherit'` 而不是 `'none'`：房間的預設是**聽酒館的**，
 * 而酒館的預設是 `none`（全關）——所以「什麼都沒設」＝全關，跟以前一樣。
 */
export function defaultRoom(name, host) {
  return {
    // 2：多了 `host` 與 `sessions`（房間 → session 的兩個方向，見 `bindSession`）。
    version: 2,
    name: typeof name === 'string' ? name : '',
    /**
     * 這一間房的**預設發言人／頭像**（建立時選的角色）。
     *
     * ⚠️ **房主≠唯一成員**：成員名單的真相是 `cast`，空＝只有房主。
     * 房主只是「這一間房從誰開始」——路徑不再帶角色之後，這個欄位就是它唯一的家。
     */
    host: typeof host === 'string' ? host : '',
    roomPrompt: '',
    model: '',
    reasoningEffort: '',
    allowTools: 'inherit',
    // `null` ＝ 聽酒館的（＝不碰 DSH 的決定）。見 `lib/samplers.js`。
    temperature: null,
    maxTokens: null,
    // 同上，`null` ＝ 聽酒館的。⚠️ 不是空陣列（見 `readSettings` 的說明）。
    stop: null,
    // `null` ＝ 聽酒館的；`false` ＝ 這一間**明確關掉**（蓋過酒館的「開」）。
    stopEnabled: null,
    /**
     * 世界書的注入位置（**這一間房的**）。
     *
     * ⚠️ `null` ＝ 聽酒館的（那是房間的預設值）——所以既有房間的行為不變。
     * 值是 `WORLDBOOK_POSITIONS` 之一時蓋過酒館那一層；而每一本書自己的
     * `position` 再蓋過它（由窄到寬：**這一間房對那一本書的指定** → 書 → 房 → 酒館）。
     */
    worldbookPosition: null,
    /**
     * 這一間房對**個別世界書**的覆寫（2.6.64）。
     *
     * ⚠️ 形狀 `{ "<書的 id>": { enabled, position } }`，**沒列到的書照酒館那一層**
     * ——所以既有房間（沒有這個鍵）的行為完全不變。
     * ⚠️ 它只調「這一場要不要用這本書、把它放在哪」——**書的內容一個字都不會被改**
     * （那是使用者的 ST 檔；「房間的微調」不該動到書本身）。
     */
    worldbookOverrides: {},
    /**
     * 記憶（`rooms/<room>/memory/*.md`）的房間層設定（2.16）。
     *
     * ⚠️ 三個值都有明確的預設（`true`／`in-chat`／`2000`），不是 `null`：
     * 記憶是**房間自己的東西**，不像世界書那樣有酒館層可以繼承——它不該
     * 因為「沒設」而突然變成另一間房的行為。
     */
    memoryEnabled: true,
    memoryPosition: 'in-chat',
    memoryBudgetChars: 2000,
    /**
     * 這一間房的**回覆格式模式**（2.18）。
     *
     * ⚠️ `''` ＝ 聽酒館的（`render.json` 的 `mode`）——那是房間的預設值，所以既有
     * 房間的行為不變。三個模式名之一時蓋過酒館那一層。
     * ⚠️ **只蓋模式，不蓋標記／引號**：那些是「這間店怎麼讀訊息」的定義，
     * 分散到每一間房會讓「同一句話在 A 房是台詞、B 房是旁白」。
     */
    renderMode: '',
    /**
     * 這一間房對**個別條目** `order`（優先序）的覆寫（2.6.71）。
     *
     * ⚠️ 形狀 `{ "<書的 id>": { "<條目的鍵>": { order } } }`，**沒列到的條目
     * 照書自己的 `order`**——所以既有房間一字不差。條目的鍵見 `entryKeyOf`
     * （`uid` 優先，沒有 `uid` 才用 `#<索引>`）。
     *
     * ⚠️ **與 `worldbookOverrides` 分開**是刻意的：「這一場用不用這本書、放哪裡」
     * 與「這一場裡某一條排多前面」是兩件事，混在同一個物件裡會讓
     * 「整份覆寫取代」的 patch 很難寫對（漏帶一個鍵就會清掉別的設定）。
     *
     * ⚠️ **書的檔案一個字都不會被改**——這正是使用者要的（「不包括內容，
     * 只是修改位置以及優先序」）。
     */
    worldbookEntryOverrides: {},
    /**
     * 這一間房用哪一張**工作流**（節點圖）的 id（`workflows/<id>.json`）。
     *
     * ⚠️ `''` ＝ **沒有指定**——那時這一房跑的是一張**算出來的預設圖**
     * （使用者輸入 → 房主這個角色 → 輸出，見 `lib/workflow.js` 的 `defaultWorkflow`），
     * 而且**不會寫任何檔案**（讀取只讀）。所以既有房間（沒有這個鍵）一個字都不變，
     * 但它們打開工作流時已經有一張等價的圖可以拆。
     *
     * ⚠️ 指到的圖**被刪掉**時不報錯、也不擋：退回預設圖並在回應裡標記
     * `dangling`，讓 UI 說「這一間房原本用的圖不見了」——而不是讓整頁打不開。
     */
    workflow: '',
    /**
     * **這一間房有誰**（角色卡 id 的清單，2.7.0 的多人房間）。
     *
     * ⚠️ **空陣列＝單人房**（＝這一版以前的所有房間）：那時成員就是**房主**
     * （路徑的第一層）。所以既有房間的行為一個字都不變。
     *
     * ⚠️ **房主不一定要在 `cast` 裡**（他可能只是「這一間房掛在誰的資料夾底下」）
     * ——`membersOf()` 才是唯一算出「這一間房有誰」的地方，不要各自去讀這個鍵。
     *
     * ⚠️ 順序有意義：它是**預設圖裡節點的順序**，也是群聊時的發言順序。
     */
    cast: [],
    /**
     * 房間 → session（一個成員一個 session）。
     *
     * ⚠️ 反向的 `.sessions/<sessionId>.json` 是 **agent 面**要用的索引：
     * agent 只有 session id，需要立刻知道是哪一間房。兩邊是同一段關係的兩個方向；
     * `sessions` 是這裡的真相，`.sessions/` 可以由它重建。
     */
    sessions: {},
    createdAt: nowIso(),
  }
}

/**
 * 對話 ↔ DSH session 的對照表放這裡：`.sessions/<sessionId>.json`。
 *
 * **為什麼要有一份對照表**：一場真的對話是 DSH 的 session 在跑的，而酒館這邊
 * 只有一個 `.jsonl`。兩邊要接起來，必須有人記得「這個 session 是哪個角色的哪份對話」。
 *
 * **為什麼放酒館資料夾而不是 DSH 的家目錄**：酒館的規矩是「一間酒館＝一個資料夾，
 * 帶走就好」。把綁定放在外面，資料夾就會在別的機器上「忘記自己是誰」。
 *
 * **這不是第二份真相**：它只是索引，內容全部可以由 `chats/` 的標頭重建
 * （見 `rebuildSessionBindings`）。刪掉它只會失去「哪個 session 接哪份對話」，
 * 對話本身一個字都不會少。
 */
export const SESSIONS_DIR = '.sessions'

/**
 * 「酒館街」的兩個固定名字（2.26）。
 *
 * 街是一個普通資料夾：`<街>/street.json` 說「這裡是街」，
 * `<街>/taverns/<slug>/` 才是酒館。這裡放常數而不是 `lib/street.js` 裡，
 * 因為 `TavernWorkspace` 要先認出「我自己是不是住在一條街裡」才知道
 * 要不要寫街層綁定；`lib/street.js` 反過來 import 這兩個名字。
 */
export const STREET_FILE = 'street.json'
export const STREET_TAVERNS_DIR = 'taverns'

/** 街層綁定（`<街>/.sessions/<sessionId>.json`）的版本。 */
export const STREET_SESSION_VERSION = 1

/**
 * sessionId 會直接變成檔名，所以只收安全字元。
 *
 * DSH 產生的 id 長得像 `session-8e6ef1b9-b52f-47f3-8f60-c92f1f575e74`
 * （也可能是 `0af5b548-…` 這種子代理 id）。這裡刻意**不接受**路徑分隔符、
 * 開頭是點、或空字串——任何一個都會讓對照表跑到資料夾外面。
 */
const SAFE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/

/** 進資料夾時附上的說明（讓「這是一包真檔案」這件事一眼看得出來）。 */
export const README_FILE = 'README.txt'

const README_TEXT = `這是 DSH 酒館模式的一間酒館（一個普通資料夾）。

  characters/   人物卡：.json（酒館格式）或 .png（PNG 卡——提示詞住在圖裡面，
                而那張圖同時是這張卡的立繪）。丟一張 ST 的卡進來就會出現。
  worldbooks/   世界書：一個 .json 一本
  rooms/        對話紀錄：一間房＝一個資料夾（身分是房間 id，改名只動 room.json）
                  rooms/<房間 id>/room.json    這間房自己的設定（房主／成員／session）
                  rooms/<房間 id>/chat.jsonl   對話本身（SillyTavern 格式）
                  rooms/<房間 id>/art/         這間房的插圖
                  rooms/<房間 id>/files/       訊息裡夾帶的附件
                  rooms/<房間 id>/runs/        工作流的執行紀錄
  art/          插圖：一項一個資料夾，可以放很多張（表情圖、動作圖）
                  art/characters/<卡 id>/*.png
                  art/worldbooks/<書 id>/*.png
                  art/tavern/*.png ← 酒館自己的店面／背景圖
  tavern.json   這間酒館自己的設定（名稱、備註、你是誰、哪一張是主圖）

裝修（外觀也可以整組換掉，改完重新載入頁面）：

  theme.json    顏色、圓角、陰影、字體、對話框樣式（token）
  shop.json     店面：招牌字、一句話、招牌／店面樣式、遮陽棚、燈籠
                （顏色跟 theme.json 走；街道本身跟 DSH）
  custom.css    上面改不到的形狀與材質（背景圖、動畫…）——範本已經放在這裡，
                全部註解掉了，要用就把開頭的 * 拿掉

每個檔案都是普通的文字檔或圖片檔，可以直接編輯、備份、傳給別人。
插圖直接丟進對應的資料夾就會出現在面板上，不用改任何設定檔。
DSH 只是幫你把這個資料夾的內容顯示出來。
`

/** 路徑片段白名單：不合法一律拒絕，不偷偷改名。 */
const SAFE_SEGMENT = /^[\w\u4e00-\u9fff.-]+$/

/**
 * 驗證呼叫端明確指定的 id／檔名片段。
 * @throws 不合法時丟錯（呼叫端會把它顯示給使用者）。
 */
export function requireId(value, label) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} 不可為空`)
  const trimmed = value.trim()
  if (trimmed === '.' || trimmed === '..' || !SAFE_SEGMENT.test(trimmed)) {
    throw new Error(`${label} 不合法（只接受英數、中日韓、- _ .）：${value}`)
  }
  return trimmed.slice(0, 80)
}

/** 由內容推導安全檔名（卡片名稱可能含任意字元；這裡是唯一允許轉換的地方）。 */
export function segmentFromName(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..') return ''
  return trimmed
    .replace(/[^\w\u4e00-\u9fff.-]/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 80)
}

/**
 * 驗證 session id。
 *
 * 跟 `requireId` 分開，因為規則不一樣：session id 是**我們產生的**（DSH 給的），
 * 使用者不會手打，所以可以嚴格要求「ASCII、不以點開頭、不含路徑分隔符」。
 * 拿它當檔名最怕的就是 `../`——那個檢查在這裡一次做掉。
 *
 * @throws 不合法時丟錯。
 */
export function requireSessionId(value) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error('session id 不可為空')
  const trimmed = value.trim()
  if (SAFE_SESSION_ID.test(trimmed) === false) {
    throw new Error(`session id 不合法（只接受英數、- _ .，且不以點開頭）：${value}`)
  }
  return trimmed
}

/** DSH home（`DSH_HOME` 優先）——酒館街的註冊表放在那裡。 */
export function resolveDshHome(env = process.env) {
  const fromEnv = typeof env?.DSH_HOME === 'string' && env.DSH_HOME.trim() !== '' ? env.DSH_HOME.trim() : ''
  return resolve(fromEnv !== '' ? fromEnv : join(homedir(), '.dsh'))
}

/** 現在時間字串（寫進檔案用）。 */
const nowIso = () => new Date().toISOString()

/**
 * 出貨的「輸出格式」世界書：**這一份是不是沒改過的原版？**
 *
 * ⚠️ **只認「逐字等於出貨版」的條目**。判斷方法是把兩個方向都檢查過：
 *   - 出貨版的每一條都在使用者那份裡，而且 `content` 一字不差
 *   - 使用者那份**沒有多出來的條目**、也沒有多出來的頂層鍵
 *     （多出來＝他自己加過東西 ⇒ 不要動）
 *
 * 任何一項不成立就回 `null`（＝不升級）。**寧可不升級，也不要蓋掉使用者的東西。**
 *
 * @param raw - 檔案原文。
 * @param shipped - `defaultFormatWorldbook()`。
 * @returns 升級後的物件，或 `null`（＝不動它）。
 */
export function upgradeFormatBook(raw, shipped) {
  let parsed = null
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null

  const shippedEntries = shipped.entries
  const current = normalizeBookEntries(parsed)
  if (current.length === 0) return null

  // 「原版」的定義：條目數一樣、而且每一條的 content 都是出貨版的其中一條。
  const shippedContents = Object.values(shippedEntries).map((one) => one.content)
  if (current.length > shippedContents.length) return null
  for (const entry of current) {
    if (shippedContents.includes(entry.content) === false) return null
  }
  // 頂層鍵：只准有我們知道的那些（`name`／`position`／`entries`／`version`）。
  for (const key of Object.keys(parsed)) {
    if (['name', 'position', 'entries', 'version'].includes(key) === false) return null
  }

  // ---- 到這裡確定是「沒改過的原版」⇒ 升級（但保留 uid 與使用者動過的標題）----
  const byContent = new Map()
  for (const [id, one] of Object.entries(shippedEntries)) byContent.set(one.content, { id, spec: one })
  const nextEntries = {}
  let nextUid = 0
  for (const entry of current) {
    const hit = byContent.get(entry.content)
    // ⚠️ 保留 uid（`collectLore` 用 uid 決勝負，換掉會改變排序的穩定性）
    //    與 `comment`（使用者可能只是改了標題——那不該讓整本書停止升級）。
    nextEntries[String(nextUid)] = {
      ...hit.spec,
      uid: typeof entry.uid === 'number' ? entry.uid : hit.spec.uid,
      comment: typeof entry.comment === 'string' && entry.comment !== '' ? entry.comment : hit.spec.comment,
      displayIndex: nextUid,
    }
    byContent.delete(entry.content)
    nextUid += 1
  }
  // 剩下的就是**出貨版新增的條目**（這一版就是「哪種內容用哪個 kind」那一條）。
  for (const { id, spec } of byContent.values()) {
    nextEntries[String(nextUid)] = { ...spec, uid: spec.uid, displayIndex: nextUid }
    void id
    nextUid += 1
  }

  const next = {
    ...parsed,
    name: typeof parsed.name === 'string' && parsed.name !== '' ? parsed.name : shipped.name,
    // `position` 用出貨版的值：那是這一版刻意的預設（系統提示），
    // 而「原版」的判斷已經保證使用者沒動過這本書的內容。
    position: shipped.position,
    entries: nextEntries,
  }

  /**
   * ⚠️ **內容等價就回 `null`**（＝不必寫檔）。
   *
   * 少了這一步，「已經是最新版」的書也會被回報成「更新過」——因為升級的
   * 結果雖然**內容一樣**，卻是一個新的物件（鍵的順序也可能不同）。
   * 症狀是使用者按了「補上預設內容」，畫面說「已更新」而實際上什麼都沒變
   * ——那比不做事更糟：**它讓「有沒有做事」這件事失去意義**。
   */
  const before = JSON.stringify(parsed)
  const after = JSON.stringify(next)
  /**
   * ⚠️ **`null` 與 `'same'` 是兩件不同的事，一定要分開**（2026-09-27 修）：
   *
   * | 回傳 | 意思 | 呼叫端該說什麼 |
   * |---|---|---|
   * | `null` | **不是我們的原版**（改過、多了鍵、壞檔…） | 「你改過它，所以原樣保留」 |
   * | `'same'` | 是我們的原版，而且**已經是最新版**（升級後內容一樣 ⇒ 不必寫檔） | 「已經是最新的」 |
   *
   * 以前兩者都用 `null` 表示，於是**剛建好的酒館**按「補上預設內容」會被回報成
   * 「你改過它」——而那句話是錯的（他什麼都沒改）。說謊的訊息比不做事更糟：
   * 它讓「有沒有做事」這件事失去意義。
   */
  return before === after ? 'same' : next
}

/** 世界書的條目 → 陣列（兩種方言都吃；`lib/worldbook.js` 那一支的輕量版）。 */
function normalizeBookEntries(book) {
  const entries = book?.entries
  if (Array.isArray(entries)) return entries.filter((one) => one !== null && typeof one === 'object')
  if (entries !== null && typeof entries === 'object') {
    return Object.values(entries).filter((one) => one !== null && typeof one === 'object')
  }
  return []
}

/**
 * 生成參數那幾個欄位（`SAMPLER_KEYS`：`temperature`／`maxTokens`／`stop`）的寫入。
 *
 * ⚠️ **抽出來不是為了好看，是為了「只有一份」。** 在這一支出現之前，
 * `writeSettings` 與 `writeRoom` 各有一份一模一樣的 for 迴圈——而那個形狀
 * （「驗 → 合法就正規化、不合法就推進 `dropped`」）正是**最容易只改一邊**的東西：
 * 加 `stop` 的時候漏掉酒館那一半，症狀會是「酒館層存不進去、房間層可以」，
 * 而那要按到第二層才發現。這一輪就是因為要加第三個欄位才動它的。
 *
 * `patch[key] === undefined` 是「這次不要動這一欄」，與 `null`（＝清除／聽上一層）
 * 是兩件不同的事——`undefined` 在 JSON 裡根本不會出現，所以那一定是「沒送」。
 *
 * ⚠️ `stop` 的合法值是一個**陣列**，所以它不能走「先驗再正規化」那個對稱形狀
 * 的短路寫法（`stopProblem` 只是 `normalizeStop` 的前置檢查）——但兩個都呼叫，
 * 所以那條「驗一次、用同一個判斷」的規矩還是成立的。
 *
 * @param next - 已經併好的設定物件（**會被就地修改**）。
 * @param patch - 使用者送來的那幾個欄位。
 * @param dropped - 收集被丟掉的欄位說明（**會被就地 push**）。
 */
function applySamplerPatch(next, patch, dropped) {
  for (const key of SAMPLER_KEYS) {
    if (patch?.[key] === undefined) continue
    if (key === 'stop') {
      const problem = stopProblem(patch.stop)
      if (problem === '') next.stop = normalizeStop(patch.stop)
      else dropped.push(`stop（${problem}）`)
      continue
    }
    const problem = key === 'temperature' ? temperatureProblem(patch[key]) : maxTokensProblem(patch[key])
    if (problem === '') {
      next[key] = key === 'temperature' ? normalizeTemperature(patch[key]) : normalizeMaxTokens(patch[key])
    } else {
      dropped.push(`${key}（${problem}）`)
    }
  }
  /**
   * `stop` 的開關（`stopEnabled`）。
   *
   * ⚠️ 它**不是** `SAMPLER_KEYS` 的一員，因為那個清單是「有值／沒有值」的欄位，
   * 而開關有三種狀態：**`true`（開）／`false`（關）／`null`（聽上一層）**。
   * 混進那個迴圈會被「只搬認得的欄位」的規矩漏掉，於是關不掉。
   *
   * ⚠️ **`null` ＝ 回到「聽上一層」，不是 `false`。** 這兩者混掉就會出現
   * 「我把房間那一格按回『聽酒館的』，結果它變成『關』」——而畫面上那兩個選項
   * 是不同的東西（`triStateOf` 也是照這個分的）。
   *
   * 壞字串（`'on'`、`1`…）要**回報且不覆蓋**原本的值：默默留著舊值看起來像
   * 設定成功了，而那正是這一組欄位最糟的失敗方式。
   */
  if (patch?.stopEnabled !== undefined) {
    const wanted = patch.stopEnabled
    if (wanted === true || wanted === false) next.stopEnabled = wanted
    else if (wanted === null || wanted === '') next.stopEnabled = null
    else dropped.push('stopEnabled（要是 true、false 或 null）')
  }
}

/** 圖片的副檔名（`summary()` 數圖用；真正的驗證在 assets.js）。 */
const ART_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp']

/**
 * 遞迴數 `art/` 底下有幾張圖。
 *
 * 結構是 `art/<種類>/<id>/<圖>`，所以要往下走兩層；只數圖片檔，
 * 不把資料夾本身算進去（以前是 `readdir().length`，那會把資料夾也數成圖）。
 */
/**
 * 房間資料夾裡的插圖（`chats/<角色>/<roomId>/art/`）。
 *
 * 為什麼要另外數：房間的圖**跟著房間走**，不在 `art/` 底下——而 `countArt` 只掃給它的
 * 那棵子樹，所以兩邊都要數，大廳的「插圖」才是全部的圖。
 */
async function countRoomArt(roomsDir) {
  let total = 0
  const entries = await readdir(roomsDir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    // 2.8：`rooms/<room>/art`。舊的 `chats/<角色>/<room>/art` 也認（遷移前）。
    const direct = join(roomsDir, entry.name, 'art')
    if (existsSync(direct)) {
      total += await countArt(direct)
      continue
    }
    const nested = await readdir(join(roomsDir, entry.name), { withFileTypes: true }).catch(() => [])
    for (const room of nested) {
      if (!room.isDirectory()) continue
      total += await countArt(join(roomsDir, entry.name, room.name, 'art'))
    }
  }
  return total
}

async function countArt(dir, depth = 0) {
  if (depth > 3) return 0
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  let total = 0
  for (const entry of entries) {
    if (entry.isDirectory()) {
      total += await countArt(join(dir, entry.name), depth + 1)
      continue
    }
    const lower = entry.name.toLowerCase()
    if (ART_EXTENSIONS.some((extension) => lower.endsWith(extension))) total += 1
  }
  return total
}

/**
 * 清一列執行紀錄。
 *
 * ⚠️ **只留單純的鍵值**（跟節點的 `config` 同一條規矩）：這一列會被寫成一行 JSON，
 * 而它是**證據**——「這一輪到底發生什麼」不該因為寫進去的物件有一顆循環參考而爆掉，
 * 也不該讓 `JSON.stringify` 產生一個幾 MB 的字串（模型輸出可能很長）。
 * 陣列（例如用量）保留，但一樣清過。
 *
 * @param line - 呼叫端給的一列。
 * @returns 可以安全 `JSON.stringify` 的物件。
 */
function normalizeRunLine(line) {
  const source = line !== null && typeof line === 'object' && Array.isArray(line) === false ? line : {}
  const out = {}
  for (const [key, value] of Object.entries(source)) {
    if (typeof key !== 'string' || key === '') continue
    const type = typeof value
    if (value === null || type === 'boolean') {
      out[key] = value
      continue
    }
    if (type === 'number') {
      if (Number.isFinite(value)) out[key] = value
      continue
    }
    if (type === 'string') {
      out[key] = value.length > RUN_FIELD_LIMIT ? value.slice(0, RUN_FIELD_LIMIT) + '\n…（已截斷）' : value
      continue
    }
    if (Array.isArray(value)) {
      out[key] = value
        .filter((one) => one === null || typeof one === 'string' || typeof one === 'number' || typeof one === 'boolean')
        .slice(0, 200)
      continue
    }
    // 其他（物件、函式、Service…）一律丟掉：這一列要能被 JSON 帶走。
  }
  return out
}

/**
 * 一份執行紀錄的摘要（清單那一頁用；不把內容帶出來）。
 *
 * @param lines - 已經解析好的列。
 * @param bytes - 檔案大小。
 * @returns `{ nodes, failed, ms, at, bytes }`。
 */
function summarizeRun(lines, bytes) {
  let ms = 0
  let failed = 0
  let at = ''
  for (const line of lines) {
    if (typeof line.ms === 'number' && Number.isFinite(line.ms)) ms += line.ms
    if (line.failed === true) failed += 1
    if (at === '' && typeof line.at === 'string') at = line.at
  }
  return { nodes: lines.length, failed, ms, at, bytes }
}

/**
 * **這一間房有誰**——唯一算出成員名單的地方。
 *
 * ⚠️ 為什麼要有這一支（而不是各自去讀 `room.json` 的 `cast`）：
 *   1. **空名單＝單人房**（＝2.7.0 以前的所有房間），那時成員是**房主**。
 *      漏掉這一條的症狀是「既有房間突然沒有人講話」。
 *   2. **房主不一定要在 `cast` 裡**（他可能只是「這一間房掛在誰的資料夾底下」）。
 *   3. 去重與去空白要在**同一個地方**做：兩處各做一次＝兩份會走散的名單。
 *
 * @param record - `readRoom()` 的結果（或任何有 `cast` 的物件）。
 * @param owner - 房主（路徑的第一層）。
 * @returns 成員的卡 id（**順序照 `cast`**，那是有意義的：預設圖的節點順序）。
 */
export function membersOf(record, owner) {
  const list = record !== null && typeof record === 'object' && Array.isArray(record.cast) ? record.cast : []
  const out = []
  for (const one of list) {
    if (typeof one !== 'string') continue
    const id = one.trim()
    if (id === '' || out.includes(id)) continue
    out.push(id)
  }
  if (out.length === 0 && typeof owner === 'string' && owner.trim() !== '') out.push(owner.trim())
  return out
}

/**
 * 一則訊息裡那張「合卡」的形狀（`extra.card`）。
 *
 * 2.27.0 的 `output` 節點可以選「一張卡」：一則訊息裡放所有人的最後發言，
 * 但 `chat.jsonl` 的 `mes` 仍然是一份可讀的純文字（給匯出、給 ST、給搜尋）。
 * 這一份結構只是讓畫面可以畫成一段一段，**不是新的顯示語意**。
 *
 * @param raw - `extra.card`（任何東西）。
 * @returns `{ version, title, pieces }` 或 `null`（沒有卡片時回 null，
 *   呼叫端就不會畫成卡片）。
 */
export function normalizeMessageCard(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const rawPieces = Array.isArray(raw.pieces) ? raw.pieces : []
  const pieces = []
  for (const entry of rawPieces) {
    if (pieces.length >= 24) break
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const text = typeof entry.text === 'string' ? entry.text.slice(0, 20_000) : ''
    if (text === '') continue
    pieces.push({
      name: typeof entry.name === 'string' ? entry.name.trim().slice(0, 80) : '',
      text,
    })
  }
  if (pieces.length === 0) return null
  return {
    version: 1,
    title: typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : '',
    pieces,
  }
}

/** 一份 game 的所有角色快照（UI／RPC 用；派生值只算一次）。 */
function gameSheets(game) {
  return Object.keys(game?.characters ?? {}).map((card) => characterSheet(game, card))
}

/**
 * 一個酒館資料夾。
 *
 * 所有路徑都經過 `resolveWithin`，一定落在這間酒館裡面
 * （`../` 之類的跳脫會被拒絕）。
 */
export class TavernWorkspace {
  /**
   * @param root - 酒館資料夾的絕對路徑
   * @param options - `{ street? }`：酒館街的根目錄（2.26）。
   *   住在街裡的酒館（`<街>/taverns/<slug>`）自己認得出來，不必傳；
   *   **街外**的酒館（使用者用「匯入資料夾」登記的）只有呼叫端知道街在哪，
   *   所以要靠這個選項才寫得出街層綁定。
   */
  constructor(root, options) {
    this.root = resolve(root)
    this.street = options !== null && options !== undefined && typeof options.street === 'string' && options.street !== ''
      ? resolve(options.street)
      : null
  }

  /** `root/<part...>`（呼叫端自己保證 parts 安全）。 */
  dir(...parts) {
    return join(this.root, ...parts)
  }

  /**
   * 解析一個「必須在這間酒館裡」的路徑。
   * @throws 跳出 root 時丟錯。
   */
  resolveWithin(...parts) {
    const target = resolve(this.root, ...parts)
    const base = resolve(this.root)
    if (target !== base && !target.startsWith(base + sep)) {
      throw new Error(`酒館：路徑跳脫被拒絕（${parts.join('/')}）`)
    }
    return target
  }

  /** 資料夾在不在。 */
  async exists() {
    const info = await stat(this.root).catch(() => undefined)
    return info !== undefined && info.isDirectory()
  }

  /**
   * 建立／補齊這間酒館的結構。
   *
   * 這是「新增酒館」唯一會做的寫入動作：四個子資料夾＋設定檔＋說明檔。
   * 已經存在的東西不會被覆蓋——用**獨佔建立**（`wx`）而不是「先檢查再寫」，
   * 因為後者在檢查與寫入之間有空窗，而這正是我們要避免的東西。
   * @returns 這次實際建立了哪些項目（給使用者看「幫你建了什麼」）。
   */
  async ensure() {
    const created = []
    await mkdir(this.root, { recursive: true })
    for (const part of SUBDIRS) {
      const target = this.dir(part)
      const before = await stat(target).catch(() => undefined)
      await mkdir(target, { recursive: true })
      if (before === undefined) created.push(`${part}/`)
    }

    const defaults = `${JSON.stringify({ version: 1, layout: LAYOUT_VERSION, name: '', note: '', createdAt: nowIso() }, null, 2)}\n`
    try {
      await createExclusive(this.resolveWithin(SETTINGS_FILE), defaults)
      created.push(SETTINGS_FILE)
    } catch (error) {
      // 已經有設定檔（或剛好被別人建立）＝不是我們建的，不用回報。
      if (!isExistsError(error)) throw error
    }

    try {
      await createExclusive(this.resolveWithin(README_FILE), README_TEXT)
      created.push(README_FILE)
    } catch (error) {
      if (!isExistsError(error)) throw error
    }
    return created
  }

  /**
   * 補上新建酒館的預設內容：一位老闆娘 ＋ 一本寫著這間店的世界書。
   *
   * 為什麼要這個：一間剛開好的酒館如果是空的（0 人物卡 0 世界書），使用者
   * 面對的是一片空白，不好下手。
   *
   * 三個約束（見 `defaults.js`）：
   *   - **只在新建立酒館時呼叫**（`registry.add()`），不在任何讀取路徑上。
   *     這條是硬規則：讀取路徑寫檔曾經讓「舊版殘留」的標記自己消失。
   *   - **只補不覆蓋**：同名檔案已存在就跳過，使用者自己的東西不會被蓋掉。
   *   - 寫出來的是一般的卡與世界書，沒有任何隱藏格式。
   *
   * @returns 這次實際建立了哪些檔案（給使用者看「幫你建了什麼」）
   */
  async seed() {
    const created = []
    await this.ensure()

    /**
     * 預設的老闆娘：**從出貨的 PNG 卡讀出來**（`samples/characters/老闆娘.png`），
     * 而且那張 PNG 同時是她的立繪。
     *
     * 為什麼是「讀 PNG」而不是「抄一份 JS 物件」：
     *   1. **提示詞住在卡片裡**。PNG 的 `ccv3` 區塊就是那張卡的全文（描述、開場白、
     *      對話示範…），而 `defaultCharacter()` 只是同一個內容的另一種寫法。
     *      從 PNG 讀，等於「卡片是唯一真相」——改卡片不用改程式，也不會走樣。
     *   2. 使用者拿到的預設角色**有臉**。以前只寫一份 JSON，畫面永遠是字母頭像；
     *      而那張畫本來就在 repo 裡。
     *
     * ⚠️ 出貨檔不在時（例如 `npm publish` 少了 `samples/`）**要能退回純資料**：
     * 沒有圖的預設角色仍然可用，不可以讓整個新增酒館失敗。
     */
    const seededCard = await this.seedDefaultCard(created)

    const bookPath = this.resolveWithin('worldbooks', `${DEFAULT_WORLDBOOK_ID}.json`)
    try {
      await createExclusive(bookPath, `${JSON.stringify(defaultWorldbook(), null, 2)}\n`)
      created.push(`worldbooks/${DEFAULT_WORLDBOOK_ID}.json`)
    } catch (error) {
      if (!isExistsError(error)) throw error
    }

    // 輸出格式是**預設**，不是選配——沒有它模型就吐普通小說，解析器只能靠推斷。
    // 它跟其他世界書一樣是普通檔案：使用者看得到、改得動、刪得掉。
    await this.seedFormatBook(created)

    /**
     * **一間可以直接聊的房間**（使用者：「新酒館和新房間都應該要有一個預設」）。
     *
     * 只有「這一輪真的建了老闆娘」才建房間：
     *   - 既有的資料夾（使用者自己的角色）不會被塞一間莫名其妙的房
     *   - 開場白就是卡片的 `first_mes`，也就是推門進來的第一句話
     */
    if (seededCard !== null) {
      const room = await this.createRoom(seededCard.id, '')
      const opening = typeof seededCard.card.first_mes === 'string' ? seededCard.card.first_mes.trim() : ''
      if (opening !== '') {
        await this.appendRoomMessages(seededCard.id, room.room, [
          { name: seededCard.card.name ?? seededCard.id, isUser: false, text: opening },
        ])
      }
      created.push(`rooms/${room.room}/${CHAT_FILE}`)
    }

    /**
     * 「裝修」的入口：附一份**整份註解掉**的 `custom.css` 範本。
     *
     * 為什麼要附：這一層是「token 改不到的形狀」唯一的出口，但它不會自己出現——
     * 使用者得先知道有這個檔案才用得下去（只寫在 README 裡等於藏起來）。
     * 範本沒有任何一條生效的規則，所以附了不會改變外觀。
     *
     * ⚠️ 只在**新建酒館**時給（跟老闆娘、世界書同一條規矩）：既有的酒館不會被補，
     * 免得在使用者的資料夾裡冒出他沒要的檔案。
     */
    try {
      await createExclusive(this.resolveWithin(CUSTOM_CSS_FILE), CUSTOM_CSS_TEMPLATE)
      created.push(CUSTOM_CSS_FILE)
    } catch (error) {
      if (!isExistsError(error)) throw error
    }

    return created
  }

  /**
   * 補上／更新**出貨的預設內容**（既有的酒館用）。
   *
   * ⚠️ **這是 `seed()` 的「既有酒館」版本，而它刻意不是自動的。**
   *
   * 新建酒館跑 `seed()`；既有的酒館永遠不會再跑一次，所以出貨內容的修正
   * （例如 2.6.59 多了一條「哪種內容用哪個 kind」）到不了它們手上——
   * 使用者的感想會是「更新了但沒變」。
   *
   * 但**讀取路徑不寫檔**是這個 repo 的硬規則（§2c：讀取順手補結構曾經讓
   * 「舊版殘留」的標記自己消失）。所以它是**使用者按一下才會跑**的動作，
   * 而且回報它動了什麼——不藏在背景。
   *
   * 它做的三件事，每一件都是「只補不覆蓋」：
   *   1. 缺少的預設世界書 ⇒ 建（`seedFormatBook` 順便處理格式書的升級）
   *   2. 格式書沒被改過 ⇒ 升級成出貨版
   *   3. 什麼都沒缺 ⇒ 回一份空的清單（**不必假裝做了事**）
   *
   * @returns `{ changed, skipped }`——兩邊都是字串陣列，給使用者看。
   */
  async repairDefaults() {
    const created = []
    const before = await this.seedFormatBook(created)
    const changed = [...created]
    if (before === 'upgraded') changed.push(`worldbooks/${FORMAT_WORLDBOOK_ID}.json（更新成出貨版本）`)

    const skipped = []
    if (before === 'kept') {
      skipped.push(
        `worldbooks/${FORMAT_WORLDBOOK_ID}.json（你改過它，所以原樣保留）`,
      )
    }
    // ⚠️ `'unchanged'`（＝已經是最新版）**不進 `skipped`**：那句話是「你改過它」，
    //    而事實是他什麼都沒改——剛建好的酒館按這一顆就會看到那句錯話。
    const unchanged = before === 'unchanged'
    /**
     * 預設角色卡：**只有 JSON、沒有圖**的舊酒館 → 換成有圖的 PNG 卡（2.7.0）。
     * 使用者回報的正是這個：「老闆娘應該是有一張預設的 PNG 的」。
     */
    const cardBefore = created.length
    const cardAction = await this.upgradeDefaultCard(created)
    if (cardAction === 'upgraded') {
      changed.push(`characters/${DEFAULT_CHARACTER_ID}.png（換掉沒有圖的 .json）`)
    }
    if (cardAction === 'kept') {
      skipped.push(`characters/${DEFAULT_CHARACTER_ID}.json（你改過它，所以原樣保留）`)
    }
    if (created.length === cardBefore && cardAction === 'none') {
      /* 沒有預設卡要處理（已經是 PNG 卡、或這一間酒館沒有那一張） */
    }
    return { changed, skipped, unchanged }
  }

  /**
   * 舊酒館的預設卡升級：**JSON（沒有圖）→ 出貨的 PNG 卡**。
   *
   * ────────────────────────────────────────────────────────────────────────
   * ⚠️ **為什麼需要這一支**：`seedDefaultCard()` 只在「兩個檔案都不在」時才跑，
   * 所以**既有的酒館永遠不會**補到那張有圖的卡。而早期版本寫的是純 JSON
   * （`characters/老闆娘.json`），於是那些酒館的老闆娘**沒有臉**——使用者看到的是
   * 一個字母頭像，而他的印象是「本來有一張預設的 PNG」。
   *
   * 三條路（跟 `seedFormatBook` 同一條規矩，**沒改過才動**）：
   *   1. 已經是 PNG 卡／沒有那張 JSON／讀不到出貨卡 ⇒ 什麼都不做（`none`）
   *   2. JSON 的內容**與出貨卡一字不差** ⇒ 我們的東西，安全換成 PNG（`upgraded`）
   *   3. 其他（使用者改過名字、來歷…）⇒ **完全不動**（`kept`）——那是他的角色，
   *      而我們給不了他「他自己的圖」
   *
   * ⚠️ 換的時候**一定要把 `.json` 刪掉**：`cardFileOf()` 的規矩是 `.json` 優先，
   * 留著它＝新的 PNG 被無視（症狀是「按了修復，但還是沒有臉」）。
   * ────────────────────────────────────────────────────────────────────────
   *
   * @param created - 這次動了哪些檔案（會被就地 push）。
   * @returns `'upgraded'`／`'kept'`／`'none'`。
   */
  async upgradeDefaultCard(created) {
    const id = DEFAULT_CHARACTER_ID
    const jsonPath = this.resolveWithin('characters', `${id}.json`)
    const pngPath = this.resolveWithin('characters', `${id}.png`)
    if ((await stat(pngPath).catch(() => undefined)) !== undefined) return 'none'
    const jsonRaw = await readFile(jsonPath, 'utf8').catch(() => null)
    if (jsonRaw === null) return 'none'
    let shipped = null
    let bytes = null
    try {
      bytes = await readFile(new URL(`../samples/characters/${id}.png`, import.meta.url))
      if (isPng(bytes)) shipped = unwrapCard(readCardFromPng(bytes).card)
    } catch {
      return 'none'
    }
    if (shipped === null || bytes === null) return 'none'
    let mine = null
    try {
      mine = unwrapCard(JSON.parse(jsonRaw))
    } catch {
      return 'none'
    }
    /**
     * ⚠️ **「沒改過」比 `sameCardData` 寬一點是刻意的**（2026-09-27）：
     *
     * 出廠那張卡**改過兩次**（2.6.44 補上「她的長相」那段文字 ＋ 連圖），所以
     * 舊酒館裡的出廠卡**一定不會**與現在的出貨卡逐字相同——嚴格比對的結果是
     * **每一間舊酒館都永遠沒有臉**，而那正是使用者回報的症狀。
     *
     * 所以「是我們的原版」看兩件事：
     *   1. 除了 `description` 以外，五個核心欄位與出貨卡**一字不差**
     *      （`description` 例外＝那正是 2.6.44 補上長相的那一段）
     *   2. `description` **還留著出廠註記**（「（這是一張預設卡片——…」）
     *      ——那句話就是「這是預設卡、你可以改」的標記；使用者真的改寫了這個角色，
     *      幾乎一定會把那段話一起改掉。
     *
     * 兩條有一條不成立 ⇒ `kept`（不動他的角色）。這個取捨寫在這裡，將來看的人
     * 才知道為什麼不是逐字比對。
     */
    const FACTORY_NOTE = '（這是一張預設卡片'
    const core = ['name', 'personality', 'scenario', 'first_mes', 'mes_example']
    const coreSame = core.every((key) => JSON.stringify(mine[key]) === JSON.stringify(shipped[key]))
    const noteKept = typeof mine.description === 'string' && mine.description.includes(FACTORY_NOTE)
    if (sameCardData(mine, shipped) === false && (coreSame === false || noteKept === false)) return 'kept'
    await atomicWrite(pngPath, bytes)
    await rm(jsonPath, { force: true })
    created.push(`characters/${id}.png`)
    return 'upgraded'
  }

  /**
   * 出貨的「輸出格式」世界書：沒有就建，**有的話只補不覆蓋**。
   *
   * ────────────────────────────────────────────────────────────────────────
   * ⚠️ **為什麼這一支不是單純的 `createExclusive()`**（2.6.59 改的）。
   *
   * 出貨的說明文字會**跟著版本改**（例如 2.6.59 多了一條「哪種內容用哪個 kind」，
   * 因為實測發現模型會把同一種內容一下寫純文字、一下寫 JSON）。
   * 而既有的酒館**永遠不會**再跑一次 seed ⇒ 那些修正到不了它們手上，
   * 使用者的感想會是「更新了但沒變」。
   *
   * 所以三條路，而且**判斷「是不是我們的原版」用逐字比對**：
   *
   *   1. 檔案不在 ⇒ 建一份完整的
   *   2. 檔案在、而且**條目內容與出貨版一字不差**（＋沒有我們認不得的東西）
   *      ⇒ 那是「沒改過的原版」，安全升級：保留 uid 與使用者可能動過的
   *      條目標題，換上新文字、補上新條目
   *   3. 其他（沒有 `entries`／內容被改過／有額外的鍵）⇒ **完全不動**
   *
   * 「有沒有被改過」用內容比對而不是記一個版本號：版本號要我們自己維護，
   * 而且使用者手改了內容之後版本號還是舊的 ⇒ 會被誤判成原版而被蓋掉。
   * 逐字比對的代價是「使用者改一個字就不升級」——那正是我們要的結果。
   * ────────────────────────────────────────────────────────────────────────
   *
   * @param created - 這次建立了哪些檔案（會被就地 push）。
   * @returns `'created'`／`'upgraded'`／`'kept'`／`'skipped'`。
   */
  async seedFormatBook(created) {
    const path = this.resolveWithin('worldbooks', `${FORMAT_WORLDBOOK_ID}.json`)
    const shipped = defaultFormatWorldbook()

    let raw = null
    try {
      raw = await readFile(path, 'utf8')
    } catch {
      raw = null
    }

    if (raw === null) {
      await atomicWrite(path, `${JSON.stringify(shipped, null, 2)}\n`)
      if (Array.isArray(created)) created.push(`worldbooks/${FORMAT_WORLDBOOK_ID}.json`)
      return 'created'
    }

    const upgraded = upgradeFormatBook(raw, shipped)
    if (upgraded === null) return 'kept'
    if (upgraded === 'same') return 'unchanged'
    await atomicWrite(path, `${JSON.stringify(upgraded, null, 2)}\n`)
    return 'upgraded'
  }

  /**
   * 預設角色（老闆娘）：資料從出貨的 PNG 卡讀，PNG 本身當她的立繪。
   *
   * @param created - 回報清單（會被推進去的陣列）
   * @returns `{ id, card }`；**已經有同名的卡**（使用者的東西）時回 `null`
   */
  async seedDefaultCard(created) {
    const id = DEFAULT_CHARACTER_ID
    const cardPath = this.resolveWithin('characters', `${id}.json`)
    const pngPath = this.resolveWithin('characters', `${id}.png`)
    if ((await stat(cardPath).catch(() => undefined)) !== undefined) return null
    if ((await stat(pngPath).catch(() => undefined)) !== undefined) return null

    let bytes = null
    let card = null
    try {
      bytes = await readFile(new URL(`../samples/characters/${id}.png`, import.meta.url))
      if (isPng(bytes)) card = unwrapCard(readCardFromPng(bytes).card)
    } catch (error) {
      // 出貨檔不在（或壞掉）→ 退回純資料，不讓新增酒館失敗。
      bytes = null
      card = null
    }
    if (card === null || card === undefined) {
      card = defaultCharacter()
      bytes = null
    }

    /**
     * ⚠️ **寫成 PNG 卡**（`characters/老闆娘.png`），不是 JSON ＋ 插圖。
     *
     * 使用者：「留意他的提示詞要寫進 PNG 卡片當中」——所以預設角色**就是那張卡**：
     * 提示詞住在 `ccv3` 裡，圖也同一份，不需要再複製一張到 `art/`。
     */
    if (bytes !== null) {
      await atomicWrite(pngPath, bytes)
      created.push(`characters/${id}.png`)
    } else {
      await createExclusive(cardPath, `${JSON.stringify(toCardEnvelope(card), null, 2)}\n`)
      created.push(`characters/${id}.json`)
    }
    return { id, card }
  }

  /** 這間酒館的概況：路徑、名稱、各類檔案數量，以及實際存在哪些項目。 */
  async summary() {
    const exists = await this.exists()
    const counts = { characters: 0, worldbooks: 0, chats: 0, art: 0 }
    let scaffolded = false
    const files = []
    if (exists) {
      const cards = await readdir(this.dir('characters'), { withFileTypes: true }).catch(() => [])
      // ⚠️ **兩種卡都要數**：PNG 卡（`characters/<id>.png`）也是卡，
      // 只數 `.json` 的話新建酒館的大廳會顯示「0 張卡」——而畫面上明明有一張。
      counts.characters = cards.filter((file) => {
        if (!file.isFile()) return false
        const ext = file.name.split('.').pop().toLowerCase()
        return CARD_EXTENSIONS.includes(ext)
      }).length
      const books = await readdir(this.dir('worldbooks')).catch(() => [])
      counts.worldbooks = books.filter((file) => file.endsWith('.json')).length
      counts.chats = (await this.listAllRooms()).length
      /**
       * ⚠️ **要數兩邊。** 房間的圖現在**跟著房間走**（`chats/<角色>/<roomId>/art/`），
       * 不在 `art/` 底下——所以光掃 `art/` 會漏掉它們，大廳那個「插圖」數字會少算
       * （2.6.6 加房間佈局時就是這樣少了一張，測試把數字從 4 改成 3 才發現）。
       */
      counts.art = (await countArt(this.dir('art'))) + (await countRoomArt(this.dir(ROOMS_DIR)))
      // 這個資料夾是不是「v2 建出來的」。v1 只留四個空資料夾、沒有 tavern.json，
      // 所以這是分辨「舊版殘留」與「正常酒館」最便宜的判準——面板會用它提醒使用者
      // 那筆紀錄其實不是這版建立的（使用者實際回報過「怎麼多一間預設酒館」）。
      scaffolded = (await stat(this.resolveWithin(SETTINGS_FILE)).catch(() => undefined)) !== undefined
      // 實際存在的項目（給面板顯示用）。**不可以用猜的**：以前面板把
      // `tavern.json`、`README.txt` 永久硬寫在「資料夾結構」裡，
      // 於是舊版殘留酒館會同時顯示「有 tavern.json」和「沒有 tavern.json」。
      if (scaffolded) files.push(SETTINGS_FILE)
      // `.sessions` 是插件自己的中繼資料（對話 ↔ DSH session 的對照表）。
      // 照實列出來，但**只有真的存在才列**——跟 `originals/` 一樣的規矩。
      for (const extra of [README_FILE, 'originals', SESSIONS_DIR]) {
        if ((await stat(this.resolveWithin(extra)).catch(() => undefined)) !== undefined) files.push(extra)
      }
    }
    return {
      root: this.root,
      name: this.root.split(sep).pop() ?? this.root,
      exists,
      scaffolded,
      files,
      counts,
    }
  }

  /* ------------------------------ 設定檔 ------------------------------ */

  /** 讀 tavern.json；壞掉或不存在時回傳預設值（面板永遠開得起來）。 */
  async readSettings() {
    const fallback = {
      version: 1,
      name: '',
      note: '',
      userName: '',
      userPersona: '',
      tavernPrompt: '',
      allowTools: 'none',
      // ⚠️ `null`（不是 0）＝**沒有設定**，意思是「不要碰 DSH 的決定」。
      // 見 `lib/samplers.js` 的說明。
      temperature: null,
      maxTokens: null,
      // `null` ＝ 沒有 stop 序列。⚠️ **不是空陣列**——存檔只有一種「沒有」，
      // 兩個都收會出現「這一間是空的、那一間是沒有」的假區別（見 `normalizeStop`）。
      stop: null,
      // `stop` 的開關。預設**關**：開了會多送四串內建的（見 `STOP_PRESET`），
      // 而那會改變既有對話的行為——所以預設必須是「與以前一字不差」。
      stopEnabled: false,
      /**
       * 世界書的**預設注入位置**（這一間酒館的）。
       *
       * ⚠️ **空字串＝沒有指定**，而 `positionOf()` 會落到 `'in-chat'`
       * ——那正是 2.6.58 以前的行為。所以這一格上線時既有酒館「一個字都不變」，
       * 而每一本書自己的 `position` 會蓋過它。
       */
      worldbookPosition: '',
      // 0＝2.8 之前（房間在 chats/<角色>/）。新酒館建立時直接寫 3。
      layout: 0,
      createdAt: '',
    }
    try {
      const raw = await readFile(this.resolveWithin(SETTINGS_FILE), 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
      return { ...fallback, ...parsed }
    } catch {
      return fallback
    }
  }

  /**
   * 合併寫回 tavern.json（只動給定的欄位）。
   *
   * `assets`（哪一張是主圖）是唯一一個「不是文字欄位」的東西，所以它走自己的
   * 分支：只收物件、逐項驗證成圖片檔名。以前沒有這條分支，插圖的主圖設定
   * 會**默默被丟掉**——面板看起來像「設了主圖但沒生效」。
   */
  async writeSettings(patch) {
    await this.ensure()
    const current = await this.readSettings()
    const next = { ...current }
    /** 被丟掉的值（不合法）——只在真的有東西時回報，見下面 `samplers` 那一段。 */
    const dropped = []
    if (typeof patch?.name === 'string') next.name = patch.name.trim().slice(0, 120)
    if (typeof patch?.note === 'string') next.note = patch.note.slice(0, 4000)
    /**
     * 你在故事裡的名字，對應提示詞裡的 `{{user}}`。
     *
     * 為什麼放在酒館層級而不是每個對話：它是「你是誰」，跨對話不該變。而 agent 面
     * 需要它才能把卡片裡的 `{{user}}` 換掉——在那之前那個變數永遠是預設的「你」。
     *
     * ⚠️ **這一條一定要在 `writeSettings` 的白名單裡**：這支函式只搬它認得的欄位，
     * 沒列到的會被**默默丟掉**（面板看起來像「設了但沒生效」——`assets` 就是這樣
     * 壞過一次，見上面的註解）。
     */
    if (typeof patch?.userName === 'string') next.userName = patch.userName.trim().slice(0, 60)
    /**
     * `userPersona`＝**你是誰**（比名字多一點：身分、來歷、說話方式）；
     * `tavernPrompt`＝**這間店的規則**（每輪都要帶進去的那些）。
     *
     * 兩個都是**輸入**：agent 面會把它們接在角色卡後面一起送進去。注意跟 `note`
     * 的差別——`note` 只給人看，**不會**進提示詞；這兩個會。
     *
     * ⚠️ 同 `userName`：**沒列在白名單裡的欄位會被默默丟掉**（`assets` 就是這樣
     * 壞過一次）。新欄位一律要記得回來加。
     */
    if (typeof patch?.userPersona === 'string') next.userPersona = patch.userPersona.slice(0, 4000)
    if (typeof patch?.tavernPrompt === 'string') next.tavernPrompt = patch.tavernPrompt.slice(0, 4000)
    /**
     * 這個角色能用哪些工具（`none`／`read`／`write`／`web`／`all`）。
     *
     * ⚠️ **預設是 `none`**，而且**只認白名單裡的值**——打錯字或不明字串一律存成
     * `none`。這是安全開關，不可以用「存進去就好、由讀的那邊判斷」的態度處理：
     * 讀的那邊（agent 面）也要 fail closed。
     */
    if (typeof patch?.allowTools === 'string') {
      next.allowTools = ['none', 'read', 'write', 'web', 'all'].includes(patch.allowTools)
        ? patch.allowTools
        : 'none'
    }
    /**
     * 世界書的**預設注入位置**（2.6.59）。
     *
     * ⚠️ **不合法時回報，不靜靜吞掉**（與生成參數同一條理由）：打錯一個位置名
     * 而落回「預設」，使用者會以為自己設好了——然後奇怪為什麼書還是被讀成
     * 「使用者講的話」。空字串是**合法**的（＝沒有指定 ⇒ `in-chat`）。
     */
    if (patch?.worldbookPosition !== undefined) {
      const wanted = patch.worldbookPosition
      if (wanted === '' || wanted === null) next.worldbookPosition = ''
      else if (WORLDBOOK_POSITIONS.includes(wanted)) next.worldbookPosition = wanted
      else dropped.push(`worldbookPosition（要是 ${WORLDBOOK_POSITIONS.join('／')} 其中之一）`)
    }
    /**
     * 生成參數（`temperature`／`maxTokens`／`stop`）。**沒設＝不要碰 DSH 的決定**
     * （`null`，不是 0 或某個自以為是的預設值）。
     *
     * ⚠️ 這一組與上面每一個欄位都不同：**不合法時不是靜靜吞掉**，而是收進
     * `dropped` 一起回報。理由——`allowTools` 打錯字落回 `none` 是 fail closed
     * （安全的），而 `temperature: 5` 落回「沒有設定」是**看起來有設、其實沒設**
     * 的典型：使用者會以為調好了，然後覺得「這插件沒用」。
     *
     * ⚠️ 這裡的驗證**不是**安全檢查（它影響不了檔案系統），是**誠實**：
     * 送不出去的值不要假裝收下了。
     *
     * ⚠️ 那三個欄位的規矩與正規化在 `applySamplerPatch()`（**與 `writeRoom` 共用
     * 同一支**——以前這裡有一份自己的迴圈，那正是「只改一邊」的溫床）。
     */
    applySamplerPatch(next, patch, dropped)
    if (patch?.assets !== undefined) {
      if (patch.assets === null || typeof patch.assets !== 'object' || Array.isArray(patch.assets)) {
        throw new Error('assets 必須是物件（{ "種類:名稱": "檔名" }）')
      }
      next.assets = readPrimaryMap({ [ASSETS_FIELD]: patch.assets })
    }
    next.updatedAt = nowIso()
    // 原子寫入：這是「我們管理的檔案」，寫壞了就等於設定全丟。
    await atomicWrite(this.resolveWithin(SETTINGS_FILE), `${JSON.stringify(next, null, 2)}\n`)
    // `dropped` 只在真的有東西被丟掉時才出現——不然每一個呼叫端都要處理一個
    // 永遠是空陣列的欄位，而那種欄位最後一定會有人忘記處理。
    return dropped.length === 0 ? next : { ...next, dropped }
  }

  /**
   * 讀這間酒館的主題（`<酒館>/theme.json`）。
   *
   * 主題住在酒館資料夾裡是刻意的：**一間酒館＝一個資料夾，整包帶走**的時候
   * 外觀也跟著走。沒有那個檔案就回預設（不是錯誤）。
   *
   * 壞掉的檔案（不是合法 JSON、或不是物件）也是回預設，但會帶 `broken: true`
   * ——設定頁要能告訴使用者「你的 theme.json 讀不出來」，而不是默默用預設。
   *
   * @returns `{ exists, broken, theme }`；`theme` 是 `normalizeTheme()` 的結果。
   */
  async readTheme() {
    const path = this.resolveWithin(THEME_FILE)
    let raw
    try {
      raw = await readFile(path, 'utf8')
    } catch {
      return { exists: false, broken: false, theme: normalizeTheme(null) }
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { exists: true, broken: true, theme: normalizeTheme(null) }
    }
    try {
      return { exists: true, broken: false, theme: normalizeTheme(parsed) }
    } catch {
      return { exists: true, broken: true, theme: normalizeTheme(null) }
    }
  }

  /**
   * 寫這間酒館的主題。
   *
   * **只寫使用者真正改過的項目**（`normalizeTheme()` 已經把不認得的 key 丟掉），
   * 而且原子寫入——主題檔壞掉等於整個外觀壞掉。
   *
   * @param patch - `{ base, tokens }`。
   * @returns 寫進去的內容（正規化之後）。
   */
  async writeTheme(patch) {
    const theme = normalizeTheme(patch)
    const payload = { version: 1, base: theme.base, tokens: theme.tokens, style: theme.style }
    await this.ensure()
    await atomicWrite(this.resolveWithin(THEME_FILE), `${JSON.stringify(payload, null, 2)}\n`)
    return { exists: true, broken: false, theme }
  }

  /**
   * 讀這間酒館的自訂 CSS（`<酒館>/custom.css`）。
   *
   * 這是「裝修」的**逃生口**：token 改不到的形狀、材質、背景圖、動畫，用這一層。
   * 它是 `theme.json` 的補充而不是替代——能改的就用 token 改，token 改不動的才寫這裡。
   *
   * ⚠️ 內容是使用者寫的，宿主**不解析、不驗證**，只原樣送給客戶端；
   * 由客戶端用 `@scope (.dsh-tv-view)` 包起來再注入，所以它碰不到宿主自己的 DOM
   * （SillyTavern 的 `* { text-shadow }` 污染整個宿主是前例，見 `design-language.md`）。
   *
   * 沒有那個檔案就回空字串——**不是錯誤**（大多數酒館不會有）。
   *
   * @returns CSS 文字（可能是空的）。
   */
  async readCustomCss() {
    try {
      const text = await readFile(this.resolveWithin(CUSTOM_CSS_FILE), 'utf8')
      return typeof text === 'string' ? text : ''
    } catch {
      return ''
    }
  }

  /* ---------------------------- 店面（shop.json） ---------------------------- */

  /**
   * 讀店面（`<酒館>/shop.json`）。沒有檔案回預設，不是錯誤。
   * 壞掉也回預設 ＋ `broken: true`，讓設定頁能說出來。
   */
  async readShop() {
    const path = this.resolveWithin(SHOP_FILE)
    let raw
    try {
      raw = await readFile(path, 'utf8')
    } catch {
      return { exists: false, broken: false, shop: defaultShop() }
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { exists: true, broken: true, shop: defaultShop() }
    }
    try {
      return { exists: true, broken: false, shop: normalizeShop(parsed) }
    } catch {
      return { exists: true, broken: true, shop: defaultShop() }
    }
  }

  /**
   * 寫店面（整份寫入，不是 patch）。
   * `normalizeShop()` 會把不認得的 key 與超長文字收斂掉；原子寫入。
   */
  async writeShop(patch) {
    const shop = normalizeShop(patch)
    await this.ensure()
    await atomicWrite(
      this.resolveWithin(SHOP_FILE),
      `${JSON.stringify({ version: shop.version, ...shop }, null, 2)}\n`,
    )
    return { exists: true, broken: false, shop }
  }

  /* ---------------------------- 回覆格式 ---------------------------- */

  /**
   * 讀這間酒館的回覆格式（`<酒館>/render.json`）。
   *
   * ⚠️ **這一份與 `theme.json` 是兩件事**：那個管「看起來怎樣」，
   * 這一個管「**我們怎麼告訴模型該怎麼回**，以及我們怎麼讀懂它」。
   * 兩者改的時機完全不同（換外觀 vs 換模型／換卡），所以放在兩個檔案裡。
   *
   * 沒有那個檔案 ⇒ 回預設（`mode: 'plain'`），所以**它不存在也不會壞**
   * ——這一點很重要：`plain` 模式下提示詞一個字都不加，也就是與以前一字不差。
   *
   * 壞掉的檔案回預設 ＋ `broken: true`（同 `readTheme()`）：設定頁要能說出來，
   * 而不是默默用預設。
   *
   * @returns `{ exists, broken, render }`；`render` 是 `normalizeRender()` 的結果。
   */
  async readRender() {
    const path = this.resolveWithin(RENDER_FILE)
    let raw
    try {
      raw = await readFile(path, 'utf8')
    } catch {
      return { exists: false, broken: false, render: normalizeRender(null).render }
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { exists: true, broken: true, render: normalizeRender(null).render }
    }
    return { exists: true, broken: false, render: normalizeRender(parsed).render, dropped: [] }
  }

  /**
   * 寫這間酒館的回覆格式（**整份寫入**，不是 patch）。
   *
   * ⚠️ **與 `writeTheme()` 同一條規矩**：沒有 patch 語意。要改一個欄位就把
   * 完整的一份送過來（客戶端讀回來、改一格、整份寫回去）。理由是這一支的
   * 輸入是一個**清單**（標記），而「patch 一個陣列」的語意很快就會變成
   * 「怎麼刪掉一個標記」的哲學問題——不值得。
   *
   * ⚠️ 但**不合法的那幾項會回報**（`dropped`），不會靜靜吞掉：
   * 打錯一個 kind 卻看起來像設定成功了，是這一組欄位最糟的失敗方式。
   *
   * @param patch - `{ mode, markers, quotes, parens, choicesClickable }`（可省略）。
   * @returns 寫進去的內容（正規化之後）＋ `dropped`（有的話）。
   */
  async writeRender(patch) {
    const { render, dropped } = normalizeRender(patch)
    const payload = {
      version: 1,
      mode: render.mode,
      markers: render.markers,
      quotes: render.quotes,
      parens: render.parens,
      choicesClickable: render.choicesClickable,
    }
    await this.ensure()
    await atomicWrite(this.resolveWithin(RENDER_FILE), `${JSON.stringify(payload, null, 2)}\n`)
    return dropped.length === 0 ? render : { ...render, dropped }
  }

  /* ------------------------------ 人物卡 ------------------------------ */

  /**
   * 列出人物卡。
   * @returns `[{ id, file, name, card, assets, error }]`；`card` 是**原始** JSON 物件
   *   （如果是 `{spec, data}` 信封就取 `data`），解析失敗時 `card` 為 null。
   *   `assets` 是插圖狀態（`{ items, primary }`），面板用它畫縮圖。
   *
   * ⚠️ **刻意不呼叫 `ensure()`**：這是「讀」。以前讀取路徑會順手補結構，
   * 結果光是瀏覽一間舊版殘留的酒館就幫它建了 `tavern.json`，
   * 「舊版殘留」的標記就此消失（使用者看到的現象是「標記自己不見了」）。
   * 讀取只讀；要建東西請走寫入路徑（`writeCharacter` 等）。
   */
  /**
   * 一張卡的檔案：`.json`（酒館自己的格式）或 `.png`（**PNG 卡**，提示詞住在 `ccv3` 裡）。
   *
   * ⚠️ **PNG 卡是「卡」不是「圖」**：使用者把 SillyTavern 的卡丟進 `characters/` 就會出現，
   * 在面板上改完也**寫回同一張 PNG**（見 `writeCharacter`）。`.json` 只在「這張卡沒有圖」
   * 時才是儲存形式（例如「＋ 新增角色」）。
   *
   * 兩個都存在時 **`.json` 優先**（那是酒館自己編的那一份，離使用者最近）。
   * @returns `{ file, ext }`；都沒有時回 `null`
   */
  async cardFileOf(id) {
    const key = requireId(id, '角色 id')
    for (const ext of CARD_EXTENSIONS) {
      const file = `${key}.${ext}`
      if ((await stat(this.resolveWithin('characters', file)).catch(() => undefined)) !== undefined) {
        return { file, ext }
      }
    }
    return null
  }

  async listCharacters() {
    const dir = this.dir('characters')
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    /**
     * 先收 id（`.json` 與 `.png` 都算），同一個 id 只留一份——兩個都有時 `.json` 優先，
     * 交給 `cardFileOf()` 決定，這裡不重複判斷。
     */
    const ids = []
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (!entry.isFile()) continue
      const ext = entry.name.split('.').pop().toLowerCase()
      if (!CARD_EXTENSIONS.includes(ext)) continue
      const id = entry.name.slice(0, -(ext.length + 1))
      if (id !== '' && !ids.includes(id)) ids.push(id)
    }
    const cards = []
    for (const id of ids) {
      const found = await this.cardFileOf(id)
      const assets = await this.describeEntityAssets('character', id)
      if (found === null) continue
      try {
        const raw = await readFile(join(dir, found.file))
        const card = found.ext === 'png' ? unwrapCard(readCardFromPng(raw).card) : unwrapCard(JSON.parse(raw.toString('utf8')))
        cards.push({
          id,
          file: found.file,
          name: typeof card.name === 'string' && card.name !== '' ? card.name : id,
          card,
          assets,
          error: '',
        })
      } catch (error) {
        cards.push({
          id,
          file: found.file,
          name: id,
          card: null,
          assets,
          error: found.ext === 'png' ? '無法解析這張 PNG 卡' : '無法解析這個 JSON',
        })
      }
    }
    return cards
  }

  /** 讀一張卡（原始物件）。`.json` 與 PNG 卡都讀（PNG 卡走 `ccv3`／`chara`）。 */
  async readCharacter(id) {
    const key = requireId(id, '角色 id')
    const found = await this.cardFileOf(key)
    if (found === null) throw new Error(`找不到這張卡：characters/${key}.json（或 .png）`)
    const raw = await readFile(this.resolveWithin('characters', found.file))
    if (found.ext === 'png') return unwrapCard(readCardFromPng(raw).card)
    return unwrapCard(JSON.parse(raw.toString('utf8')))
  }

  /**
   * 寫一張卡。
   *
   * **寫回同一種形式**（使用者：「PNG 卡直接就是卡，讀得到、寫得回去」）：
   *   - 原本是 **PNG 卡** → 把新的卡片資料**換進那張 PNG**（`replaceCardInPng`），
   *     `IDAT` 原封不動，所以圖不會被重新編碼。提示詞因此一直住在卡片裡。
   *   - 原本是 `.json`、或這是一張新卡 → 寫 `.json`（沒有圖的卡不需要 PNG）。
   *
   * ⚠️ 兩個都存在時以 `.json` 為準（見 `cardFileOf`），所以**不會**出現
   * 「改了 PNG、顯示的卻是 JSON」這種兩份真相。
   *
   * 信封一律是 SillyTavern 相容的 `{spec, spec_version, data}`；`data` 裡的未知欄位
   * 原樣保留（面板只改它認得的欄位）。
   * @returns 實際寫入的 id。
   */
  async writeCharacter(id, card) {
    await this.ensure()
    if (card === null || typeof card !== 'object' || Array.isArray(card)) {
      throw new Error('角色卡必須是物件')
    }
    const fromId = typeof id === 'string' && id.trim() !== '' ? requireId(id, '角色 id') : ''
    const base = fromId || segmentFromName(card.name) || `card-${Date.now().toString(36)}`
    const existing = await this.cardFileOf(base)
    if (existing !== null && existing.ext === 'png') {
      const path = this.resolveWithin('characters', existing.file)
      const bytes = await readFile(path)
      // 沿用原本那一個關鍵字（`ccv3` 或 `chara`）——不要在存檔時偷偷換掉卡的方言。
      let keyword = 'ccv3'
      try {
        keyword = readCardFromPng(bytes).keyword
      } catch (error) {
        keyword = 'chara'
      }
      await atomicWrite(path, replaceCardInPng(bytes, toCardEnvelope(card), { keyword }))
      return base
    }
    // 原子寫入：這是使用者擁有的檔案（見 docs/storage-layout.md §4）。
    await atomicWrite(
      this.resolveWithin('characters', `${base}.json`),
      `${JSON.stringify(toCardEnvelope(card), null, 2)}\n`,
    )
    return base
  }

  /** 刪一張卡（只刪這一個檔案）。 */
  /**
   * 把一份 **PNG 卡的位元組原封不動**存成 `characters/<id>.png`。
   *
   * 這是「PNG 卡直接就是卡」的寫入端：匯入與新建酒館的預設角色都走這裡——
   * 卡片資料（提示詞）住在 PNG 的 `ccv3` 裡，所以**不需要**再寫一份 JSON，
   * 也不需要把它複製成插圖（`describeEntityAssets` 會把卡片本體當成立繪）。
   *
   * ⚠️ 撞名時**自動編號**（`名字-2.png`）：那張卡是使用者的檔案，不可以蓋掉。
   * @param id - 想要的 id；空字串＝由 `name` 推導
   * @param name - 卡片裡的顯示名稱（只用來推導 id）
   * @param bytes - PNG 檔的完整位元組（**原樣寫入，不改一個位元組**）
   * @returns 實際寫入的 id
   */
  async writeCardPng(id, name, bytes) {
    if (!isPng(bytes)) throw new Error('這不是 PNG 檔（檔頭不對）')
    // 先確認裡面真的有卡片資料——不然會存進一張「看起來是卡但讀不出來」的圖。
    readCardFromPng(bytes)
    await this.ensure()
    const fromId = typeof id === 'string' && id.trim() !== '' ? requireId(id, '角色 id') : ''
    const base = fromId || segmentFromName(name) || `card-${Date.now().toString(36)}`
    const existing = new Set(
      (await readdir(this.dir('characters'), { withFileTypes: true }).catch(() => []))
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name.replace(/\.(json|png)$/i, '')),
    )
    let key = base
    for (let n = 2; existing.has(key) && n < 999; n += 1) key = `${base}-${String(n)}`
    await atomicWrite(this.resolveWithin('characters', `${key}.png`), bytes)
    return key
  }

  /** 刪掉一張卡。**兩種形式都刪**（不然被刪掉的 PNG 卡會在下一次列舉時冒出來）。 */
  async deleteCharacter(id) {
    const key = requireId(id, '角色 id')
    for (const ext of CARD_EXTENSIONS) {
      await rm(this.resolveWithin('characters', `${key}.${ext}`), { force: true })
    }
    return key
  }

  /* ------------------------------ 世界書 ------------------------------ */

  /**
   * 列出世界書檔案。
   * @returns `[{ id, file, assets }]`；`assets` 是插圖狀態（面板畫縮圖用）。
   * 同 `listCharacters()`：**不呼叫 `ensure()`**，讀取不該改動資料夾。
   */
  async listWorldbooks() {
    const dir = this.dir('worldbooks')
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const books = []
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const id = entry.name.slice(0, -5)
      books.push({ id, file: entry.name, assets: await this.describeEntityAssets('worldbook', id) })
    }
    return books
  }

  /** 讀一本世界書（原樣回傳 JSON）。 */
  async readWorldbook(id) {
    const key = requireId(id, '世界書 id')
    const raw = await readFile(this.resolveWithin('worldbooks', `${key}.json`), 'utf8')
    return JSON.parse(raw)
  }

  /**
   * 設定一本世界書的**注入位置**（2.6.59）。
   *
   * ⚠️ **這是「只改書的 `position` 一個欄位」的專用路徑**，而不是叫客戶端
   * 用 `worldbook.write` 送整本。理由有兩個：
   *   1. 整本送過來要**逐位元組保留**使用者的書（那是 ST 的檔，裡面幾十個
   *      我們不認得的欄位）——而「讀出來、改一格、寫回去」在客戶端做
   *      就是要相信那一趟來回沒有掉東西。
   *   2. 位置是**這本書怎麼被讀**的後設資料，不是書的內容。
   *
   * ⚠️ **三態**（2.6.71）：`null`／`''` ＝ **把那個鍵刪掉**（＝回到上一層：
   * 這一間房的預設／酒館的預設／`in-chat`），三個位置名之一 ＝ 寫進去。
   * 刪得掉是必要的——在那之前畫面上寫著「要回到跟著酒館預設，請到原始 JSON
   * 把 position 刪掉」，那是一個**叫使用者去用別的工具**的設定。
   *
   * ⚠️ 位置存**我們的名字**（`'system-after'` 這種字串），不是 ST 的數字
   * ——但 `positionOf()` 兩種都讀得懂，所以舊檔不會壞。
   *
   * @param id - 世界書 id。
   * @param where - `WORLDBOOK_POSITIONS` 之一，或 `null`／`''`（＝清掉）。
   * @returns 寫進去的值（清掉時是 `null`）。
   */
  async writeWorldbookPosition(id, where) {
    const list = await this.listWorldbooks()
    const key = typeof id === 'string' ? id : ''
    // 先把 id 驗成清單裡的檔案名（避免 `../` 之類的東西直接進路徑）。
    const found = list.find((one) => one.id === key)
    if (found === undefined) throw new Error(`找不到這本世界書：${key}`)
    const data = await this.readWorldbook(found.id)
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('這本世界書的內容不是物件，無法設定位置')
    }
    // 只動 `position` 一個鍵，其餘（ST 的幾十個欄位）原樣保留。
    const next = { ...data }
    let written = null
    if (where === null || where === '') {
      delete next.position
    } else {
      const normalized = normalizePosition(where)
      if (normalized === '') {
        throw new Error(`位置要是 ${WORLDBOOK_POSITIONS.join('／')} 其中之一（收到 ${JSON.stringify(where)}）`)
      }
      next.position = normalized
      written = normalized
    }
    await atomicWrite(this.resolveWithin('worldbooks', `${found.id}.json`), `${JSON.stringify(next, null, 2)}\n`)
    return written
  }

  /**
   * 哪幾本世界書在教**回覆格式**？
   *
   * ⚠️ **這不是一個功能，是一個警告的來源。** 格式指令有兩個可能的老師：
   * 世界書（`constant` 條目，住在訊息裡）與 `render.json`（plugin 送進系統提示）。
   * 兩個同時開著就會給模型**兩份規格**——而設定頁要看得見那件事。
   *
   * 讀不到／壞掉的書**跳過**（不丟錯）：這只是提示，不該讓設定頁打不開。
   *
   * @returns `[{ id, entries }]`——`entries` 是命中的條目標題。
   */
  async formatSpecBooks() {
    const listed = await this.listWorldbooks()
    const out = []
    for (const one of listed) {
      let data = null
      try {
        data = JSON.parse(await readFile(this.resolveWithin('worldbooks', `${one.id}.json`), 'utf8'))
      } catch {
        continue
      }
      const entries = formatSpecEntries(data)
      if (entries.length > 0) out.push({ id: one.id, entries })
    }
    return out
  }

  /**
   * 每一本世界書的**注入位置**（設定頁要顯示目前的值）。
   *
   * ⚠️ 回的是「**這本書最後會被放在哪裡**」——也就是已經把酒館層的預設
   * 算進去的結果（`positionOf`），不是檔案裡那個原始值。使用者要看到的
   * 是「它會被放在哪」，不是「它寫了什麼」。
   *
   * @returns `[{ id, position, explicit }]`——`explicit` 是「這本書自己有指定嗎」。
   */
  async worldbookPositions() {
    const listed = await this.listWorldbooks()
    const fallback = (await this.readSettings()).worldbookPosition
    const out = []
    for (const one of listed) {
      let data = null
      try {
        data = JSON.parse(await readFile(this.resolveWithin('worldbooks', `${one.id}.json`), 'utf8'))
      } catch {
        continue
      }
      out.push({
        id: one.id,
        // ⚠️ 這裡沒有房間可用（「📖 藏書」是酒館層的頁面），所以只算到酒館層。
        position: positionOf(data, '', fallback),
        explicit: normalizePosition(data?.position) !== '',
      })
    }
    return { fallback: typeof fallback === 'string' ? fallback : '', books: out }
  }

  /**
   * **這一間房**最後會把每一本世界書放在哪裡（房間 ＋ 酒館的預設都算進去）。
   *
   * ⚠️ 為什麼要單獨一支：房間那一頁要顯示的是「**在這一間房裡**，這本書會被
   * 放在哪」——而那要四層一起算（房 → 書 → 房預設 → 酒館）。用酒館那一支的結果
   * 會顯示錯的位置，而那是**安靜的**：使用者看到一個位置，實際送去的是另一個。
   *
   * @param character - 角色 id。
   * @param room - 房間 id。
   * @returns `{ room, tavern, overrides, books }`——`books` 每一項有
   *   `position`（這一間房算完的）、`ownPosition`（**書自己的**，沒有就空字串）、
   *   `explicit`（書自己有沒有指定）。
   */
  async roomWorldbookPositions(character, room) {
    const id = await this.resolveRoom(character, room)
    const roomData = await this.readRoom(character, id)
    const tavernFallback = (await this.readSettings()).worldbookPosition
    const roomFallback = typeof roomData?.worldbookPosition === 'string' ? roomData.worldbookPosition : ''
    const overrides =
      roomData?.worldbookOverrides !== null && typeof roomData?.worldbookOverrides === 'object' && Array.isArray(roomData.worldbookOverrides) === false
        ? roomData.worldbookOverrides
        : {}
    const out = []
    for (const one of await this.listWorldbooks()) {
      let data = null
      try {
        data = JSON.parse(await readFile(this.resolveWithin('worldbooks', `${one.id}.json`), 'utf8'))
      } catch {
        continue
      }
      out.push({
        id: one.id,
        /**
         * ⚠️ **要先 `applyBookOverride` 再算位置**——不然房間指定的位置
         * 不會出現在「最後會放在哪」裡面（而那一格正是使用者要看的東西）。
         * 2.6.69 起這一間的指定排在**最前面**（見 `positionOf`）。
         */
        position: positionOf(applyBookOverride({ id: one.id, data }, overrides)?.data, roomFallback, tavernFallback),
        /**
         * ⚠️ **書自己指定的那一個值**（不是算完的）。
         *
         * 房間那一頁的「放在哪」下拉只有兩種值：這一間房指定的、或**空字串**
         * （＝不指定）。空格子要老實寫出「不指定的話會用什麼」，而那取決於
         * **書自己有沒有指定**——所以它必須是書檔案裡的原值。
         *
         * 用 `position` 代替它在這一間房指定過的時候會**說謊**
         * （那時 `position` 是房間的值，不是書的）。
         */
        ownPosition: normalizePosition(data?.position),
        explicit: normalizePosition(data?.position) !== '',
        /**
         * ⚠️ **這一間房有沒有關掉它**（`worldbookOverrides[id].enabled === false`）。
         * 房間那一頁要顯示這個——不然使用者會看到「沒生效」而不知道為什麼。
         */
        enabled: overrides[one.id]?.enabled === false ? false : true,
        /** 這一間房有沒有**碰過**這本書（有覆寫）。 */
        overridden: overrides[one.id] !== undefined,
      })
    }
    return {
      room: normalizePosition(roomData?.worldbookPosition) === '' ? '' : roomData.worldbookPosition,
      tavern: typeof tavernFallback === 'string' ? tavernFallback : '',
      overrides: overrides,
      /**
       * ⚠️ **條目層的覆寫也要回去**：房間那一頁送 patch 時是**整份取代**，
       * 它得先知道現在有哪些（不然調一條就會把別的清掉）。
       */
      entryOverrides:
        roomData?.worldbookEntryOverrides !== null &&
        typeof roomData?.worldbookEntryOverrides === 'object' &&
        Array.isArray(roomData.worldbookEntryOverrides) === false
          ? roomData.worldbookEntryOverrides
          : {},
      books: out,
    }
  }

  /**
   * **這一間房裡**，某一本世界書的每一條條目（含它的優先序）。
   *
   * ⚠️ **為什麼要有這一支**（而不是叫客戶端自己 `worldbook.read` 再算）：
   *   1. **條目的鍵由宿主半算**（`entryKeyOf`：`uid` 優先、沒有才 `#<索引>`）。
   *      客戶端要送出覆寫就得知道每一條的鍵——兩邊各算一份就是「同一個東西
   *      兩個來源」，走散時症狀是**安靜的**（覆寫存到不存在的鍵上、永遠不生效）。
   *   2. 「**這一間房**的優先序是多少」是四層算完的結果（房 → 書 → ST 預設），
   *      而那只有宿主半算得對。
   *
   * 回傳的每一條：`order` ＝ 這一間房算完的，`ownOrder` ＝ **書自己的**
   * （房間那一頁要靠它做「還原」），`overridden` ＝ 這一間房有沒有指定過。
   *
   * ⚠️ **內容唯讀**：這一支順便回 `content`（房間那一頁的「▸ 內容」要畫它），
   * 但**沒有任何寫入條目的路**——房間不改書的內容，那是使用者一再強調的。
   *
   * @param character - 角色 id。
   * @param room - 房間 id。
   * @param book - 世界書 id。
   * @returns `{ book, position, entries }`。
   */
  async roomEntries(character, room, book) {
    const id = await this.resolveRoom(character, room)
    const roomData = await this.readRoom(character, id)
    const key = typeof book === 'string' ? book : ''
    const listed = await this.listWorldbooks()
    if (listed.some((one) => one.id === key) === false) throw new Error(`找不到這本世界書：${key}`)
    let data = null
    try {
      data = JSON.parse(await readFile(this.resolveWithin('worldbooks', `${key}.json`), 'utf8'))
    } catch {
      throw new Error(`這本世界書讀不出來（不是合法的 JSON）：${key}`)
    }
    const entryOverrides =
      roomData?.worldbookEntryOverrides !== null &&
      typeof roomData?.worldbookEntryOverrides === 'object' &&
      Array.isArray(roomData.worldbookEntryOverrides) === false
        ? roomData.worldbookEntryOverrides
        : {}
    const bag = entryOverridesOf(entryOverrides, key)
    const list = normalizeEntries(data)
    const entries = list.map((entry, index) => {
      const entryKey = entryKeyOf(entry, index)
      const mine = bag[entryKey]
      const ownOrder = typeof entry.order === 'number' ? entry.order : 100
      const fromRoom = mine !== null && typeof mine === 'object' ? normalizeOrder(mine.order) : null
      return {
        key: entryKey,
        label: entryLabelOf(entry),
        content: typeof entry.content === 'string' ? entry.content : '',
        constant: entry.constant === true,
        disabled: entry.disable === true || entry.enabled === false,
        /** 這一間房算完的優先序（房間的覆寫 → 書自己的 → 100）。 */
        order: fromRoom === null ? ownOrder : fromRoom,
        /** 書自己的值——房間那一頁的「還原」要打回它。 */
        ownOrder: ownOrder,
        overridden: fromRoom !== null,
      }
    })
    return {
      book: key,
      // 這一本書在這一間房的位置（房間 → 書 → 房預設 → 酒館預設）。
      position: positionOf(data, roomData?.worldbookPosition, (await this.readSettings()).worldbookPosition),
      entries: entries,
    }
  }

  /** 寫一本世界書（原樣寫入，不做欄位轉換）。 */
  async writeWorldbook(id, data) {
    await this.ensure()
    if (data === null || typeof data !== 'object') throw new Error('世界書必須是 JSON 物件或陣列')
    const fromId = typeof id === 'string' && id.trim() !== '' ? requireId(id, '世界書 id') : ''
    const derived = typeof data.name === 'string' ? segmentFromName(data.name) : ''
    const base = fromId || derived || `worldbook-${Date.now().toString(36)}`
    await atomicWrite(this.resolveWithin('worldbooks', `${base}.json`), `${JSON.stringify(data, null, 2)}\n`)
    return base
  }

  /** 刪一本世界書。 */
  async deleteWorldbook(id) {
    const key = requireId(id, '世界書 id')
    await rm(this.resolveWithin('worldbooks', `${key}.json`), { force: true })
    return key
  }

  /* ------------------------------ 工作流 ------------------------------ */

  /**
   * 列出這一間酒館的每一張工作流。
   *
   * ⚠️ **壞掉的圖也要列出來**（`broken: true`）：它跟世界書一樣是使用者的檔案，
   * 手改壞了要看得見、要能修，而不是從清單上消失（那會讓人以為自己被刪了東西）。
   *
   * @returns `[{ id, file, broken, summary }]`；`summary` 見 `summarizeWorkflow`。
   */
  async listWorkflows() {
    const dir = this.dir(WORKFLOW_DIR)
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const rows = []
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      const id = entry.name.slice(0, -5)
      const read = await this.readWorkflow(id).catch(() => null)
      // ⚠️ 兩種壞掉都要算「壞掉」：檔案讀不到／丟錯（`null`），與 JSON 解析失敗
      //    （`read.broken`）。只認前者的話，一個手改壞的檔案在清單上會長得跟
      //    一張空圖一模一樣——那會讓人以為自己的節點被刪光了。
      const broken = read === null || read.broken === true
      rows.push({
        id,
        file: entry.name,
        broken,
        summary: broken ? null : summarizeWorkflow(read.workflow),
      })
    }
    return rows
  }

  /**
   * 讀一張工作流。
   *
   * ⚠️ **`id` 一律以檔名為準**（跟世界書、房間同一條規矩）：檔案裡的 `id` 欄位
   * 只是備註，改名不會改身分。這一條讓「複製一張圖去改」變成一件安全的事。
   *
   * @param id - 圖的 id（＝檔名去 `.json`）。
   * @returns `{ id, exists, broken, workflow, dropped, errors, warnings }`。
   *   `broken` 是「檔案在、但 JSON 壞掉」——那時回一張空的圖（不是丟錯）。
   */
  async readWorkflow(id) {
    const key = requireId(id, '工作流 id')
    let raw
    try {
      raw = await readFile(this.resolveWithin(WORKFLOW_DIR, `${key}.json`), 'utf8')
    } catch {
      return {
        id: key,
        exists: false,
        broken: false,
        workflow: normalizeWorkflow({ id: key }).workflow,
        dropped: [],
        errors: [],
        warnings: [],
      }
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return {
        id: key,
        exists: true,
        broken: true,
        workflow: normalizeWorkflow({ id: key }).workflow,
        dropped: ['這個檔案的 JSON 壞掉了'],
        errors: [],
        warnings: [],
      }
    }
    const { workflow, dropped } = normalizeWorkflow(parsed)
    const check = validateWorkflow(workflow)
    return {
      id: key,
      exists: true,
      broken: false,
      workflow: { ...workflow, id: key },
      dropped,
      errors: check.errors,
      warnings: check.warnings,
    }
  }

  /**
   * 寫一張工作流（**整份寫入**，跟 `writeTheme`／`writeRender` 同一條規矩）。
   *
   * ⚠️ **壞掉的圖照樣存下來**（有環、沒有起點…）：使用者正在編輯的時候，
   * 圖一定會經過「還不完整」的狀態，拒絕存檔＝把他的工作丟掉。所以這裡回傳
   * `errors`／`warnings` 讓 UI 說清楚，**執行**那一端才擋（`topoOrder` 會拒絕）。
   *
   * @param id - 圖的 id；`''` 時由名稱推導（`segmentFromName`），再不行就給一個時間戳。
   * @param patch - 整份圖（`{ name, nodes, edges }`）。
   * @returns `{ id, workflow, dropped, errors, warnings }`。
   */
  async writeWorkflow(id, patch) {
    const fromId = typeof id === 'string' && id.trim() !== '' ? requireId(id, '工作流 id') : ''
    const derived = typeof patch?.name === 'string' ? segmentFromName(patch.name) : ''
    const key = fromId || derived || `workflow-${Date.now().toString(36)}`
    await this.ensure()
    const source = patch !== null && typeof patch === 'object' && Array.isArray(patch) === false ? patch : {}
    const { workflow, dropped } = normalizeWorkflow({ ...source, id: key })
    const check = validateWorkflow(workflow)
    await atomicWrite(
      this.resolveWithin(WORKFLOW_DIR, `${key}.json`),
      `${JSON.stringify({ ...workflow, id: key }, null, 2)}\n`,
    )
    return { id: key, workflow: { ...workflow, id: key }, dropped, ...check }
  }

  /** 刪一張工作流。指到它的房間會退回預設圖（見 `roomWorkflow`），不會壞掉。 */
  async deleteWorkflow(id) {
    const key = requireId(id, '工作流 id')
    await rm(this.resolveWithin(WORKFLOW_DIR, `${key}.json`), { force: true })
    return key
  }

  /**
   * **這一間房實際會跑的那張圖**。
   *
   * 兩條路，順序不能反：
   *   1. `room.json` 的 `workflow` 指到一張存在的圖 → 用它（`source: 'file'`）。
   *   2. 否則**算一張預設圖**（使用者輸入 → 房主 → 輸出）——**不寫任何檔案**。
   *
   * ⚠️ **第 2 條是這個功能的入口**：任何一間房（包含 2.6.72 以前就存在的）
   * 打開工作流都會看到一張**與現在行為等價**的圖。使用者不必先「建立工作流」，
   * 他就是打開、然後開始拆。
   *
   * ⚠️ 指到的圖**不存在**時回 `dangling: true`（UI 要說出來），但**不丟錯**。
   *
   * @param character - 房主（路徑的第一層）。
   * @param room - 房間 id。
   * @returns `{ source, id, dangling, workflow, plan, dropped, errors, warnings }`。
   */
  async roomWorkflow(character, room) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const record = await this.readRoom(who, id)
    const bound = typeof record.workflow === 'string' ? record.workflow.trim() : ''
    if (bound !== '') {
      const read = await this.readWorkflow(bound).catch(() => null)
      if (read !== null && read.exists === true && read.broken === false) {
        return { source: 'file', id: read.id, dangling: false, plan: planRun(read.workflow), ...read }
      }
    }
    /**
     * ⚠️ 預設圖要**照這一間房的成員**畫（`membersOf`）：多人房間打開工作流時，
     * 看到的應該就是「這一間房有誰」——而不是只有房主一顆節點（那會讓使用者
     * 以為自己加的成員沒有生效）。
     */
    const members = membersOf(record, who)
    const fallback = defaultWorkflow({
      card: who,
      cast: members,
      name: `${members.length > 1 ? members.join('、') : id}：預設工作流`,
    })
    return {
      source: 'default',
      id: '',
      dangling: bound !== '',
      workflow: fallback,
      plan: planRun(fallback),
      dropped: [],
      ...validateWorkflow(fallback),
    }
  }

  /* ------------------------------ 這一場的狀態 ------------------------------ */

  /**
   * 讀這一間房的狀態（`rooms/<room>/state.json`）。
   *
   * ⚠️ **讀取不建立檔案**（跟 `room.json` 同一條規矩）：沒有狀態＝空的狀態，
   * 不是「幫你開一份」。使用者第一次開啟 🪞 狀態分頁時看到的應該是空格，
   * 而不是一個我們替他決定的場景。
   *
   * @returns `{ exists, state, dropped }`；壞掉的欄位丟掉並回報，不丟錯。
   */
  async readRoomState(character, room) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const path = join(this.roomDir(who, id), STATE_FILE)
    let raw
    try {
      raw = await readFile(path, 'utf8')
    } catch (error) {
      return { exists: false, state: emptyState(), dropped: [] }
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      return { exists: true, state: emptyState(), dropped: [STATE_FILE + ' 的 JSON 壞掉了'] }
    }
    const { state, dropped } = normalizeState(parsed)
    return { exists: true, state, dropped }
  }

  /**
   * 整份寫入狀態（🪞 狀態分頁用）。
   *
   * ⚠️ **寫入一定會補 `updatedAt`**：它是「這份狀態上一次被誰改」的線索，
   * 使用者手改與裁定節點自動改都要留下時間。
   *
   * @returns `{ state, dropped }`；`state` 是清洗後真正寫進去的那一份。
   */
  async writeRoomState(character, room, raw) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const { state, dropped } = normalizeState(raw)
    const next = { ...state, version: 1, updatedAt: nowIso() }
    await atomicWrite(join(this.roomDir(who, id), STATE_FILE), `${JSON.stringify(next, null, 2)}\n`)
    return { state: next, dropped }
  }

  /**
   * 套用一個 patch（裁定節點的 `[[state]]` 區塊用）。
   *
   * 跟整份寫入的差別：**只改 patch 指到的欄位**。裁定通常只動兩三個值，
   * 整份寫回會把使用者同時在 🪞 分頁改的東西蓋掉。
   *
   * @param patch - `{ scene, characters }`（見 `lib/state.js` 的 `applyStatePatch`）。
   * @returns `{ state, changed, dropped }`；`changed` 是真正變了幾個值。
   */
  async applyRoomState(character, room, patch) {
    const current = await this.readRoomState(character, room)
    const { state, changed, dropped } = applyStatePatch(current.state, patch)
    if (changed === 0) return { state, changed: 0, dropped: [...current.dropped, ...dropped] }
    const saved = await this.writeRoomState(character, room, state)
    return {
      state: saved.state,
      changed,
      dropped: [...current.dropped, ...dropped, ...saved.dropped],
    }
  }

  /* ------------------------------ 裝備與數值（game.json） ------------------------------ */

  /**
   * 讀這一間房的裝備／數值（`rooms/<room>/game.json`）。
   *
   * ⚠️ **讀取不建立檔案**（跟 `room.json`／`state.json` 同一條規矩）：
   * 沒有檔案＝空的遊戲資料，不是「幫你開一份」。
   *
   * @returns `{ exists, game, dropped }`；壞掉的欄位丟掉並回報，不丟錯。
   */
  async readRoomGame(character, room) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const path = join(this.roomDir(who, id), GAME_FILE)
    let raw
    try {
      raw = await readFile(path, 'utf8')
    } catch (error) {
      return { exists: false, game: emptyGame(), dropped: [], sheets: [] }
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      return { exists: true, game: emptyGame(), dropped: [GAME_FILE + ' 的 JSON 壞掉了'], sheets: [] }
    }
    const { game, dropped } = normalizeGame(parsed)
    return { exists: true, game, dropped, sheets: gameSheets(game) }
  }

  /**
   * 整份寫入裝備／數值（🎒 裝備分頁用）。
   *
   * @returns `{ game, dropped }`；`game` 是清洗後真正寫進去的那一份。
   */
  async writeRoomGame(character, room, raw) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const { game, dropped } = normalizeGame(raw)
    await atomicWrite(join(this.roomDir(who, id), GAME_FILE), `${JSON.stringify(game, null, 2)}\n`)
    return { game, dropped, sheets: gameSheets(game) }
  }

  /**
   * 套用一串裝備／數值動作（工作流的 `game` 節點用）。
   *
   * 一個動作失敗**不中斷**其他動作；只有真的有變更（`changed > 0`）才寫檔，
   * 所以 `read`／`check` 不會讓檔案的 mtime 亂跳。
   *
   * @param actions - 動作陣列（見 `lib/game.js` 的 `applyGameActions`）。
   * @returns `{ game, results, changed, text, dropped }`。
   */
  async applyRoomGame(character, room, actions) {
    const current = await this.readRoomGame(character, room)
    const applied = applyGameActions(current.game, actions, { defaultCard: character })
    if (applied.changed > 0) {
      const saved = await this.writeRoomGame(character, room, applied.game)
      return {
        ...applied,
        game: saved.game,
        sheets: gameSheets(saved.game),
        dropped: [...current.dropped, ...saved.dropped],
      }
    }
    return { ...applied, dropped: current.dropped, sheets: gameSheets(applied.game) }
  }

  /* ------------------------------ 劇本（story.json） ------------------------------ */

  /**
   * 讀這一間房的劇本（`rooms/<room>/story.json`）。
   *
   * ⚠️ **讀取不建立檔案**（跟 state／game／room 同一條規矩）：沒有劇本＝
   * 空的劇本，不是「幫你開一份」。使用者第一次打開劇本頁時看到的應該是空格。
   *
   * @returns `{ exists, story, dropped }`；壞掉的欄位丟掉並回報，不丟錯。
   */
  async readRoomStory(character, room) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const path = join(this.roomDir(who, id), STORY_FILE)
    let raw
    try {
      raw = await readFile(path, 'utf8')
    } catch (error) {
      return { exists: false, story: emptyStory(), dropped: [], brief: '', directorBrief: '' }
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      return {
        exists: true,
        story: emptyStory(),
        dropped: [STORY_FILE + ' 的 JSON 壞掉了'],
        brief: '',
        directorBrief: '',
      }
    }
    const { story, dropped } = normalizeStory(parsed)
    // 兩種提示詞摘要由劇本模組算（角色的只含章節與目標；導演版含梗概／節拍／備註）。
    // 一起回給客戶端的工作流，免得客戶端自己再拼一份會走散的格式。
    return {
      exists: true,
      story,
      dropped,
      brief: storyBrief(story),
      directorBrief: storyBrief(story, { director: true }),
    }
  }

  /**
   * 整份寫入劇本（劇本頁用）。
   *
   * @returns `{ story, dropped }`；`story` 是清洗後真正寫進去的那一份。
   */
  async writeRoomStory(character, room, raw) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const { story, dropped } = normalizeStory(raw)
    const next = { ...story, version: 1, updatedAt: nowIso() }
    await atomicWrite(join(this.roomDir(who, id), STORY_FILE), `${JSON.stringify(next, null, 2)}\n`)
    return { story: next, dropped }
  }

  /**
   * 把一幕設為「現在這一幕」，並把它場景欄位寫進 `state.json`。
   *
   * 這是劇本層和遊戲層唯一有箭頭的地方：`state.scene` 是模型與工作流
   * 真正讀到的「現在」，而劇本是「作者規劃的這一幕」。不接這一條，
   * 劇本就只是另一疊提示詞——這是 `docs/rpg-simulator-plan.md` §5 P4
   * 說的那件事，這裡只做最小的一步（換幕→場景欄位、目標→scene.plot）。
   *
   * 只動 `scene`，不洗角色狀態（心情／裝備／秘密是演員自己的連續性）。
   * 狀態本來就一樣時 `state.changed` 會是 0，不寫 state 檔。
   *
   * @returns `{ story, state, changed, dropped }`。
   */
  async activateRoomScene(character, room, sceneId) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const read = await this.readRoomStory(who, id)
    const scene = storySceneOf(read.story, typeof sceneId === 'string' ? sceneId.trim() : '')
    if (scene === null) throw new Error(`找不到這一幕：${String(sceneId)}`)
    const savedStory = await this.writeRoomStory(who, id, { ...read.story, activeSceneId: scene.id })
    const applied = await this.applyRoomState(who, id, sceneStatePatch(scene))
    return {
      story: savedStory.story,
      state: applied.state,
      changed: applied.changed,
      dropped: [...read.dropped, ...savedStory.dropped, ...applied.dropped],
    }
  }

  /**
   * 建立「新手村試玩」示範遊戲（2.32）。
   *
   * 做的都是**使用者自己按介面也會做的事**，只是打包成一個按鈕：
   *   1. 沒有「村長阿福」這張卡就建（已有就沿用，**不覆蓋**）；
   *   2. 開一間「新手村試玩」房；
   *   3. 寫入 story.json（兩幕：新手村 → 第一關）、game.json（木劍／粗布衣／
   *      新手藥水＋村長的小數值）、state.json（村長的初始心情），並把第一幕
   *      套進 state.scene；
   *   4. 建一張「新手村試玩」工作流並綁到房間（id 帶房間後綴，不蓋使用者的圖）；
   *   5. 寫入開場白。
   *
   * ⚠️ 不是另一套引擎：這些都是普通檔案，使用者進房後可以照常改、
   * 換人物卡、換劇本或把整間房刪掉。重複按幾次就會多開幾間；
   * 房間顯示名稱相同是允許的（身分是 room id）。
   */
  async installDemoAdventure() {
    await this.ensure()
    const demo = demoAdventure()
    const cards = await this.listCharacters()
    const existing = cards.find((one) => one.id === DEMO_NPC_ID) ?? null
    const npcName = existing !== null && typeof existing.name === 'string' && existing.name !== '' ? existing.name : demo.npcCard.name
    if (existing === null) await this.writeCharacter(DEMO_NPC_ID, demo.npcCard)

    const created = await this.createRoom(DEMO_NPC_ID, DEMO_ROOM_NAME)
    await this.writeRoomStory(DEMO_NPC_ID, created.room, demo.story)
    await this.writeRoomState(DEMO_NPC_ID, created.room, demo.state)
    await this.writeRoomGame(DEMO_NPC_ID, created.room, demo.game)
    const activeScene = typeof demo.story.activeSceneId === 'string' ? demo.story.activeSceneId : ''
    if (activeScene !== '') await this.activateRoomScene(DEMO_NPC_ID, created.room, activeScene)

    /**
     * 工作流 id 帶房間後綴：示範可以開很多間（每次多一間房），
     * 但不應該把使用者自己叫「新手村試玩」的圖蓋掉。
     */
    const workflowId = `${DEMO_WORKFLOW_NAME}-${created.room}`
    const graph = defaultWorkflow({ card: DEMO_NPC_ID, name: DEMO_WORKFLOW_NAME, id: workflowId })
    await this.writeWorkflow(workflowId, graph)
    await this.writeRoom(DEMO_NPC_ID, created.room, { workflow: workflowId })

    if (demo.opening !== '') {
      await this.appendRoomMessages(DEMO_NPC_ID, created.room, [
        { name: npcName, isUser: false, text: demo.opening },
      ])
    }

    return {
      demo: true,
      character: DEMO_NPC_ID,
      host: DEMO_NPC_ID,
      room: created.room,
      name: created.name,
      file: `${created.room}/chat.jsonl`,
      npc: npcName,
      cardCreated: existing === null,
      workflow: workflowId,
      story: {
        title: demo.story.title,
        scenes: demo.story.scenes.length,
        activeSceneId: activeScene,
      },
      items: Object.keys(demo.game.items),
    }
  }

  /* ------------------------- 工作流的執行紀錄（runs/） ------------------------- */

  /**
   * 追加一份執行紀錄（`chats/<角色>/<roomId>/runs/<runId>.jsonl`）。
   *
   * ⚠️ **為什麼這一塊非有不可**（`docs/workflow-plan.md` §4.3）：
   *   1. **私有輸出要有地方住**——角色的「心理狀態」不該進 `chat.jsonl`（那是對話
   *      紀錄，使用者要能讀、能匯出）。沒有 run log，那些中間產物就只能丟掉。
   *   2. **「變慢了」要有解釋**——一輪跑了 4 秒，使用者要能看到那 4 秒花在哪。
   *   3. **重播與除錯**——改了圖之後，「上一輪到底吃到什麼」是唯一能對照的東西。
   *
   * ⚠️ run log 是**可以丟的**（跟 `session_projcache` 同一種東西）：刪掉只失去重播，
   * 不失去對話。所以它有**上限**（`RUN_KEEP`）：追加時順手把最舊的刪掉——不這樣做的話
   * 一間天天用的房會累積出幾千個小檔案。
   *
   * @param character - 房主。
   * @param room - 房間 id。
   * @param run - 這一輪的 id（同一個 run 可以分很多次追加）。
   * @param lines - 要寫進去的列（每一列會被 `JSON.stringify` 成一行）。
   * @returns `{ run, appended, pruned }`。
   */
  async appendRunLines(character, room, run, lines) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const key = requireId(run, '執行紀錄 id')
    const list = Array.isArray(lines) ? lines : []
    if (list.length === 0) return { run: key, appended: 0, pruned: 0 }

    const dir = join(this.roomDir(who, id), RUNS_DIR)
    await mkdir(dir, { recursive: true })
    const body = list
      .map((line) => JSON.stringify(normalizeRunLine(line)))
      .join('\n')
    await appendFile(join(dir, `${key}${RUN_FILE_EXT}`), `${body}\n`, 'utf8')

    // 只留最新的 `RUN_KEEP` 份（用 mtime 排序；同一個 run 只會被算一次）。
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const files = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(RUN_FILE_EXT)) continue
      const info = await stat(join(dir, entry.name)).catch(() => undefined)
      files.push({ name: entry.name, at: info === undefined ? 0 : info.mtimeMs })
    }
    files.sort((left, right) => right.at - left.at)
    let pruned = 0
    for (const file of files.slice(RUN_KEEP)) {
      await rm(join(dir, file.name), { force: true })
      pruned += 1
    }
    return { run: key, appended: list.length, pruned }
  }

  /**
   * 列出一間房的執行紀錄（**最新在前**）。
   *
   * ⚠️ 為了畫面上的「這一輪跑了多久、幾個節點、有沒有失敗」，這一支會把每一份
   * 紀錄讀完再算——不做第二份索引檔（那就多一個會走散的真相）。上限 50 份、
   * 每一份是幾行 JSON，這個成本是刻意接受的。
   *
   * @returns `[{ run, nodes, failed, ms, at, bytes }]`。
   */
  async listRuns(character, room) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const dir = join(this.roomDir(who, id), RUNS_DIR)
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const rows = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(RUN_FILE_EXT)) continue
      const run = entry.name.slice(0, -RUN_FILE_EXT.length)
      const read = await this.readRun(who, id, run).catch(() => null)
      if (read === null) continue
      rows.push({ run, ...read.summary })
    }
    rows.sort((left, right) => String(right.at).localeCompare(String(left.at)))
    return rows
  }

  /**
   * 讀一份執行紀錄。
   *
   * ⚠️ 壞掉的那幾行**跳過**（不讓一份被改壞的紀錄讓整個面板打不開），
   * 但回報 `broken` 的行數——安靜地少幾行比壞掉更糟。
   *
   * @returns `{ run, lines, summary }`。
   */
  async readRun(character, room, run) {
    const who = requireId(character, '角色 id')
    const id = await this.resolveRoom(who, room)
    const key = requireId(run, '執行紀錄 id')
    const path = join(this.roomDir(who, id), RUNS_DIR, `${key}${RUN_FILE_EXT}`)
    let raw = ''
    try {
      raw = await readFile(path, 'utf8')
    } catch {
      throw new Error(`找不到這份執行紀錄：runs/${key}${RUN_FILE_EXT}`)
    }
    const lines = []
    let broken = 0
    for (const text of raw.split('\n')) {
      if (text.trim() === '') continue
      try {
        const parsed = JSON.parse(text)
        if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed) === false) lines.push(parsed)
        else broken += 1
      } catch {
        broken += 1
      }
    }
    const info = await stat(path).catch(() => undefined)
    return {
      run: key,
      lines,
      broken,
      summary: summarizeRun(lines, info === undefined ? 0 : info.size),
    }
  }

  /* ------------------------------ 對話紀錄 ------------------------------ */

  /**
   * 列出對話紀錄。
   * 目錄形狀照 SillyTavern：`chats/<角色>/<對話名>.jsonl`。
   *
   * 每一筆都附上 `assetId`——插圖資料夾的名字。對話名是使用者取的，
   * 可能含不能當資料夾名的字元，所以要正規化（見 `assets.js` 的 `assetOwner`）；
   * 先排序再解析，讓同一組檔案每次拿到同一組 assetId。
   */
  async listAllRooms() {
    const settings = await this.readSettings()
    const rooms = await this.listRooms('')
    const out = []
    for (const room of rooms) {
      const dir = this.roomDir(room.host, room.room)
      const info = await stat(join(dir, CHAT_FILE)).catch(() => undefined)
      out.push({
        ...room,
        assetId: makeAssetIdResolver(room.host)(room.room),
        // 2.8：房間資產的 owner 是**房間 id**（一段），不再帶角色。
        assets: await this.describeEntityAssets('chat', room.room, settings),
        mtimeMs: info === undefined ? null : info.mtimeMs,
        size: info === undefined ? null : info.size,
      })
    }
    return out.sort((left, right) => (right.mtimeMs || 0) - (left.mtimeMs || 0))
  }


  /**
   * 產生一個沒被用過的房間 id。
   *
   * 形狀：`時間 base36` ＋ `-` ＋ `隨機 4 碼`（例：`m1k3x9-a7f2`）。可排序、刪掉不會有
   * 空號、不必查表。用 `mkdir`（**不帶** `recursive`）當獨佔鎖：目錄已存在會丟
   * `EEXIST`，撞到就換一個——`createExclusive`／`createUnique` 是給檔案用的，
   * 這裡要的是目錄。
   */
  async nextRoomId(parent) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      try {
        await mkdir(join(parent, id))
        return id
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error
      }
    }
    throw new Error('建不出房間資料夾（連續撞名 8 次）')
  }

  /**
   * 開一間新房。
   *
   * @param character - 角色 id。
   * @param name - **顯示名稱**，不是路徑。改它不會動到任何資料夾。
   * @returns `{ character, room, name, dir }`。
   */
  async createRoom(character, name) {
    const who = requireId(character, '角色 id')
    await this.ensure()
    // 2.8：房間在 `rooms/<roomId>`，不再掛在角色底下。
    const parent = this.dir(ROOMS_DIR)
    await mkdir(parent, { recursive: true })

    const room = await this.nextRoomId(parent)
    const dir = join(parent, room)
    await mkdir(join(dir, 'art'), { recursive: true })
    const wanted = segmentFromName(name)
    /**
     * 顯示名稱：**沒給名字、或只給了角色名時，補上 id 的隨機尾巴**。
     *
     * 為什麼：預設名稱就是角色名，於是每一間房都叫「老闆娘」，清單上完全分不出
     * 誰是誰——使用者：「預設+隨機這些基本」。id 本來就有一截隨機碼，拿它當後綴
     * 剛好（可讀、穩定、不必再抽一次）。
     *
     * 自己取的名字**原樣保留**，不動它——那是使用者的決定。
     */
    const suffix = room.slice(room.indexOf('-') + 1)
    const display = wanted === '' || wanted === who ? `${who}-${suffix}` : wanted
    await atomicWrite(join(dir, ROOM_FILE), `${JSON.stringify(defaultRoom(display, who), null, 2)}\n`)
    // 對話檔的標頭與舊格式**一字不差**（SillyTavern 讀得懂），只是換了位置。
    await atomicWrite(
      join(dir, CHAT_FILE),
      `${JSON.stringify({ chat_metadata: {}, user_name: 'unused', character_name: 'unused' })}\n`,
    )
    return { character: who, host: who, room, name: display, dir }
  }

  /**
   * 讀一間房的設定。壞掉或不存在時回預設值（面板永遠開得起來）。
   *
   * 跟 `readSettings` 同一個規矩：**讀取不改檔案**。
   */
  async readRoom(character, room) {
    // `character` 是**舊路徑**那一層（P3 會拿掉）；它是舊房間補 `host` 的來源。
    const fallback = defaultRoom('', typeof character === 'string' ? character : '')
    try {
      const parsed = JSON.parse(await readFile(join(this.roomDir(character, room), ROOM_FILE), 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
      const merged = { ...fallback, ...parsed }
      // 舊房間（沒有 host）＝路徑那一層就是房主。
      if (typeof merged.host !== 'string' || merged.host === '') merged.host = fallback.host
      if (merged.sessions === null || typeof merged.sessions !== 'object' || Array.isArray(merged.sessions)) {
        merged.sessions = {}
      }
      /**
       * 記憶的三格：**壞值落回預設**（同 `readSettings` 的規矩：房間設定壞掉
       * 不該讓對話開不起來）。這裡只影響回傳值，**不動檔案**。
       */
      const memory = normalizeMemorySettings(merged)
      merged.memoryEnabled = memory.memoryEnabled
      merged.memoryPosition = memory.memoryPosition
      merged.memoryBudgetChars = memory.memoryBudgetChars
      // 回覆格式模式：不認得的值＝聽酒館的（讀取不改檔案）。
      merged.renderMode = RENDER_MODES.includes(merged.renderMode) ? merged.renderMode : ''
      return merged
    } catch (error) {
      return fallback
    }
  }

  /**
   * 合併寫回 `room.json`（只動給定的欄位）。
   *
   * ⚠️ 跟 `writeSettings` 一樣是**白名單**：沒列到的欄位會被默默丟掉。新欄位一律要
   * 記得回來加——`assets` 就是沒加而壞過一次的那一個。
   *
   * ⚠️ `name` 只改**設定裡的名字**，不動資料夾：房間的身分是 `roomId`，
   * 那正是這個佈局存在的目的。
   */
  async writeRoom(character, room, patch) {
    const dir = this.roomDir(character, room)
    await this.ensure()
    await mkdir(dir, { recursive: true })
    const next = { ...(await this.readRoom(character, room)) }
    if (typeof patch?.name === 'string') {
      const wanted = segmentFromName(patch.name)
      if (wanted !== '') next.name = wanted
    }
    if (typeof patch?.roomPrompt === 'string') next.roomPrompt = patch.roomPrompt.slice(0, 4000)
    if (typeof patch?.model === 'string') next.model = patch.model.slice(0, 120)
    if (typeof patch?.reasoningEffort === 'string') {
      next.reasoningEffort = patch.reasoningEffort.slice(0, 40)
    }
    if (typeof patch?.allowTools === 'string') {
      next.allowTools = ROOM_TOOL_LEVELS.includes(patch.allowTools) ? patch.allowTools : 'inherit'
    }
    /**
     * 生成參數：**房間這一層蓋過酒館**（與 `allowTools` 同一條規矩）。
     *
     * `null`＝聽酒館的（房間的預設值）；酒館也是 `null` 就等於「不要碰 DSH 的決定」。
     * 兩層的預設都是**不設**，所以這一組欄位上線時，既有對話的行為**一個字都不變**。
     *
     * ⚠️ 與 `writeSettings` 一樣：不合法的值收進 `dropped` 回報，不靜靜吞掉。
     * 而**兩邊共用同一支**（`applySamplerPatch`）——不要在這裡再寫一份迴圈。
     */
    const roomDropped = []
    applySamplerPatch(next, patch, roomDropped)
    /**
     * 世界書的注入位置（**這一間房的**）。
     *
     * ⚠️ **三態**：`null`／`''` ＝ 聽酒館的（房間的預設值）；三個位置名之一
     * ＝ 這一間房自己的選擇。不合法要**回報**，不靜靜吞掉——打錯一個位置名
     * 而落回「聽酒館的」，使用者會以為自己設好了。
     *
     * ⚠️ 它寫在 `roomDropped` 之後：那一格要先宣告才推得進去
     * （`const` 沒有提升——這一輪就是這樣被 `ReferenceError` 抓到的）。
     */
    if (patch?.worldbookPosition !== undefined) {
      const wanted = patch.worldbookPosition
      if (wanted === '' || wanted === null) next.worldbookPosition = null
      else if (WORLDBOOK_POSITIONS.includes(wanted)) next.worldbookPosition = wanted
      else roomDropped.push(`worldbookPosition（要是 ${WORLDBOOK_POSITIONS.join('／')} 其中之一）`)
    }
    /**
     * 記憶（2.16）：這一間房的開關、位置、預算。
     *
     * ⚠️ 位置與預算**沒有「聽酒館的」那一格**：記憶是房間自己的東西，
     * 沒有一個酒館層可以繼承。空字串／`null` 落回預設（`in-chat`／2000），
     * 不合法的值收進 `dropped` 回報。
     */
    /**
     * 回覆格式模式（2.18）：`''`／`null` ＝ 聽酒館的；三個模式名之一＝這一間房自己的。
     * 不合法的值收進 `dropped`（打錯一個字而落回「聽酒館的」是安靜的失敗）。
     */
    if (patch?.renderMode !== undefined) {
      const wanted = patch.renderMode
      if (wanted === '' || wanted === null) next.renderMode = ''
      else if (RENDER_MODES.includes(wanted)) next.renderMode = wanted
      else roomDropped.push(`renderMode（要是 ${RENDER_MODES.join('／')} 其中之一或空字串）`)
    }
    if (patch?.memoryEnabled !== undefined) next.memoryEnabled = patch.memoryEnabled !== false
    if (patch?.memoryPosition !== undefined) {
      const wanted = normalizeMemorySettings({ memoryPosition: patch.memoryPosition })
      const given = typeof patch.memoryPosition === 'string' ? patch.memoryPosition.trim() : ''
      // `inherit` 在房間層沒有意義（沒有更上面的一層），但**不是壞值**——
      // 落回預設就好，不要把它當成使用者打錯字。
      if (given !== '' && given !== 'inherit' && ROOM_MEMORY_POSITIONS.includes(given) === false) {
        roomDropped.push(`memoryPosition（要是 ${ROOM_MEMORY_POSITIONS.join('／')} 其中之一）`)
      }
      next.memoryPosition = wanted.memoryPosition
    }
    if (patch?.memoryBudgetChars !== undefined) {
      const raw = patch.memoryBudgetChars
      const numeric = typeof raw === 'number' ? raw : Number(raw)
      if (raw !== null && raw !== '' && Number.isFinite(numeric) === false) {
        roomDropped.push('memoryBudgetChars（要是一個數字）')
      }
      next.memoryBudgetChars = normalizeMemorySettings({ memoryBudgetChars: raw }).memoryBudgetChars
    }
    /**
     * 這一間房對個別世界書的覆寫（2.6.64）。
     *
     * ⚠️ **只收「認得的書」**：id 要真的在 `worldbooks/` 裡（不然打錯一個字
     * 就會留下一筆永遠不會生效的設定，而使用者以為自己關掉了那本書）。
     * 不認得的書收進 `dropped` 一起回報。
     *
     * ⚠️ `enabled: true` 與「沒有這一項」**意思一樣**（照酒館那一層），所以
     * 還原成預設時直接**刪掉那一項**——不要留一筆沒有作用的設定在檔案裡。
     */
    if (patch?.worldbookOverrides !== undefined) {
      const wanted = patch.worldbookOverrides
      if (wanted === null) {
        next.worldbookOverrides = {}
      } else if (typeof wanted !== 'object' || Array.isArray(wanted)) {
        roomDropped.push('worldbookOverrides（要是一個物件）')
      } else {
        const known = new Set((await this.listWorldbooks()).map((one) => one.id))
        const out = {}
        for (const [key, value] of Object.entries(wanted)) {
          if (known.has(key) === false) {
            roomDropped.push(`worldbookOverrides（沒有這本世界書：${key}）`)
            continue
          }
          if (value === null || value === undefined) continue
          if (typeof value !== 'object' || Array.isArray(value)) {
            roomDropped.push(`worldbookOverrides（${key} 要是一個物件）`)
            continue
          }
          const one = {}
          // `false` ＝ 這一間房不用這本書。`true`／沒給 ＝ 照酒館那一層（不寫進檔案）。
          if (value.enabled === false) one.enabled = false
          const position = typeof value.position === 'string' ? value.position : ''
          if (position !== '') {
            if (WORLDBOOK_POSITIONS.includes(position)) one.position = position
            else roomDropped.push(`worldbookOverrides（${key} 的位置不合法：${position}）`)
          }
          if (Object.keys(one).length > 0) out[key] = one
        }
        next.worldbookOverrides = out
      }
    }
    /**
     * 這一間房對**個別條目** `order` 的覆寫（2.6.71）。
     *
     * ⚠️ **兩層 id 都要驗**（書的 id 與條目的鍵）：不驗的話打錯一個字就會留下
     * 一筆永遠不會生效的設定，而使用者以為自己調好了——那是安靜的失敗。
     * 書不存在／條目不存在／`order` 不是整數，三種都收進 `dropped` 一起回報。
     *
     * ⚠️ **`order` 與書自己的值相同時照樣存**：那在排序上等價，但「這一間房
     * 明確指定過」這件事本身有意義（書以後改了，這一間不會跟著跑）——
     * 而客戶端的「還原」送的是 `null`（刪掉那個鍵），不是送原值。
     */
    if (patch?.worldbookEntryOverrides !== undefined) {
      const wanted = patch.worldbookEntryOverrides
      if (wanted === null) {
        next.worldbookEntryOverrides = {}
      } else if (typeof wanted !== 'object' || Array.isArray(wanted)) {
        roomDropped.push('worldbookEntryOverrides（要是一個物件）')
      } else {
        const listed = await this.listWorldbooks()
        const known = new Set(listed.map((one) => one.id))
        const out = {}
        for (const [bookId, entries] of Object.entries(wanted)) {
          if (known.has(bookId) === false) {
            roomDropped.push(`worldbookEntryOverrides（沒有這本世界書：${bookId}）`)
            continue
          }
          if (entries === null || entries === undefined) continue
          if (typeof entries !== 'object' || Array.isArray(entries)) {
            roomDropped.push(`worldbookEntryOverrides（${bookId} 要是一個物件）`)
            continue
          }
          // 條目的鍵要真的在那一本書裡——**讀不到書就不驗**（書壞掉不該讓房間寫不進去）。
          let keys = null
          try {
            const data = JSON.parse(await readFile(this.resolveWithin('worldbooks', `${bookId}.json`), 'utf8'))
            keys = new Set(normalizeEntries(data).map((entry, index) => entryKeyOf(entry, index)))
          } catch {
            keys = null
          }
          const bag = {}
          for (const [entryKey, value] of Object.entries(entries)) {
            if (keys !== null && keys.has(entryKey) === false) {
              roomDropped.push(`worldbookEntryOverrides（${bookId} 裡沒有這一條：${entryKey}）`)
              continue
            }
            if (value === null || value === undefined) continue
            if (typeof value !== 'object' || Array.isArray(value)) {
              roomDropped.push(`worldbookEntryOverrides（${bookId}／${entryKey} 要是一個物件）`)
              continue
            }
            if (value.order === null || value.order === undefined || value.order === '') continue
            const order = normalizeOrder(value.order)
            if (order === null) {
              roomDropped.push(
                `worldbookEntryOverrides（${bookId}／${entryKey} 的優先序要是 ${ORDER_LIMITS.min}～${ORDER_LIMITS.max} 的整數：${JSON.stringify(value.order)}）`,
              )
              continue
            }
            bag[entryKey] = { order }
          }
          if (Object.keys(bag).length > 0) out[bookId] = bag
        }
        next.worldbookEntryOverrides = out
      }
    }
    /**
     * 這一間房用哪一張**工作流**（節點圖）。
     *
     * ⚠️ **三態**：`''`／`null` ＝ 解綁（回到算出來的預設圖）；合法 id ＝ 指定。
     *
     * ⚠️ **只驗形狀、不驗存在**是刻意的，跟 `worldbookOverrides` 不一樣：那一邊
     * 指到不存在的書是**安靜的失敗**（設定永遠不生效，畫面看不出來）；這一邊指到
     * 不存在的圖，`roomWorkflow()` 看得出來，會退回預設並回報 `dangling`。
     * 擋在寫入端只會讓「先綁、再建圖」這種很自然的順序變成做不到。
     */
    if (patch?.workflow !== undefined) {
      const wanted = patch.workflow
      if (wanted === '' || wanted === null) {
        next.workflow = ''
      } else if (typeof wanted !== 'string') {
        roomDropped.push('workflow（要是一個工作流的 id）')
      } else {
        try {
          next.workflow = requireId(wanted, '工作流 id')
        } catch (error) {
          roomDropped.push(`workflow（${String(error.message)}）`)
        }
      }
    }
    /**
     * **這一間房有誰**（2.7.0 的多人房間）。
     *
     * ⚠️ **只收「認得的卡」**（跟 `worldbookOverrides` 同一條規矩）：打錯一個字就會
     * 留下一筆永遠不會生效的成員，而使用者以為自己加進去了——那是安靜的失敗。
     * 不認得的收進 `dropped` 一起回報。
     *
     * ⚠️ **空陣列＝回到單人房**（成員＝房主）。所以「把最後一個人移除」是安全的：
     * 它不會變成一間沒有人講話的房。
     */
    if (patch?.cast !== undefined) {
      const wanted = patch.cast
      if (wanted === null) {
        next.cast = []
      } else if (Array.isArray(wanted) === false) {
        roomDropped.push('cast（要是一個陣列）')
      } else {
        const known = new Set((await this.listCharacters()).map((one) => one.id))
        const out = []
        for (const one of wanted) {
          const id = typeof one === 'string' ? one.trim() : ''
          if (id === '') continue
          if (known.has(id) === false) {
            roomDropped.push(`cast（沒有這張角色卡：${id}）`)
            continue
          }
          if (out.includes(id)) continue
          out.push(id)
        }
        next.cast = out
      }
    }
    next.updatedAt = nowIso()
    await atomicWrite(join(dir, ROOM_FILE), `${JSON.stringify(next, null, 2)}\n`)
    return roomDropped.length === 0 ? next : { ...next, dropped: roomDropped }
  }

  /**
   * 確認一間房存在，回傳它的 id。
   *
   * ⚠️ **只認 id**。2.6.6 剛上線時這一支還接受「顯示名稱」（目的是讓客戶端不必一次改
   * 19 個呼叫點），但那個相容層的代價是三個 bug——最典型的是：同名可以有兩間房，
   * 依名字解析會命中**第一間**，症狀是「新開的房，訊息全跑進同一個對話框」。
   *
   * 客戶端現在一律送 id（`room.room`），所以名稱那條路在 2.6.7 拿掉了。
   * **顯示名稱仍然可以重複、可以改，只是不當身分**——那正是這個佈局的重點。
   */
  async resolveRoom(character, room) {
    const id = requireId(room, '房間 id')
    const chat = join(this.roomDir(character, id), CHAT_FILE)
    if ((await stat(chat).catch(() => undefined)) === undefined) {
      // 訊息要**可行動**：帶上相對路徑，使用者可以直接去看那個資料夾在不在。
      throw new Error(`找不到這間房：rooms/${id}`)
    }
    return id
  }

  /**
   * 一間房的資料夾。逐段驗證——`..` 之類的跳脫在 `resolveWithin` 被擋下。
   *
   * ⚠️ 房間 id **不套** `segmentFromName`：它是我們自己產的
   * （`時間 base36-隨機4碼`），把使用者的輸入正規化只會掩蓋傳錯值的 bug。
   */
  roomDir(character, room) {
    const id = requireId(room, '房間 id')
    const next = this.resolveWithin(ROOMS_DIR, id)
    // 2.8：房間在 `rooms/<roomId>`，**跟角色無關**。
    if (existsSync(next)) return next
    // 遷移前／遷移失敗時的退路：舊的 `chats/<角色>/<roomId>`。
    // `character` 只在這一條退路裡有意義（它是舊路徑的第一層）。
    if (typeof character === 'string' && character !== '') {
      try {
        const legacy = this.resolveWithin('chats', requireId(character, '角色 id'), id)
        if (existsSync(legacy)) return legacy
      } catch (error) {
        /* 不合法的角色 id 就當沒有退路 */
      }
    }
    return next
  }

  /** 房裡的插圖資料夾（跟著房間走，不再散到 `art/chats/`）。 */
  roomArtDir(character, room) {
    return join(this.roomDir(character, room), 'art')
  }

  /**
   * 房裡的**附件**資料夾（`<room>/files/`）。
   *
   * 與插圖分開放是刻意的：`art/` 是「這個實體長什麼樣」（海報牆、主圖、表情圖都在讀它），
   * 附件是「這一則訊息夾帶了什麼」。混在一起會讓主圖挑到一個 PDF。
   */
  roomFilesDir(character, room) {
    return join(this.roomDir(character, room), ROOM_FILES_DIR)
  }

  /**
   * 列出一個角色的所有房間。
   *
   * **只認資料夾**：`chats/<角色>/` 底下只要是目錄、而且裡面有 `room.json` 或
   * `chat.jsonl`，就是一間房。舊格式的 `<名>.jsonl`（檔案）**刻意不讀**——
   * 使用者同意「刪除重新來」，所以不做兩種形狀並存（那正是這類改動最容易長 bug
   * 的地方，見 `docs/room-layout.md` §5）。
   *
   * @returns `[{ character, room, name, file, size, artCount, roomPrompt, allowTools, model }]`。
   */
  /**
   * 把 `tavern.json` 的 `layout` 寫成指定版本。
   *
   * 為什麼不經過 `writeSettings`：那一支是**白名單**，而 `layout` 是內部欄位；
   * 讓客戶端能送它等於「可以跳過遷移」，房間會憑空消失。遷移是唯一寫它的地方。
   */
  async setLayout(version) {
    const current = await this.readSettings()
    const next = { ...current, layout: version }
    await atomicWrite(this.resolveWithin(SETTINGS_FILE), `${JSON.stringify(next, null, 2)}\n`)
  }

  /**
   * 一次性把舊佈局搬過來：`chats/<角色>/<roomId>/` → `rooms/<roomId>/`。
   *
   * **冪等**：搬過的房間不會再搬；中途 crash 之後再跑一次會接著搬。
   * **只做 rename**（同一個磁碟分割區上是原子的），不複製、不改內容；
   * **不覆蓋**：`rooms/<id>` 已存在就停下來回報（那是需要人看的撞號）。
   * 舊的 `chats/<角色>/*.jsonl`（2.6 以前的扁平格式）**不動也不讀**。
   *
   * 搬之前先把 `room.json` 補上 `host`（舊路徑的第一層）與 `sessions`
   * （從 `.sessions/` 的紀錄按房間分組）。這樣搬完之後 agent 面還是找得到房間。
   *
   * @returns 移動了幾間房（0＝已經是 layout 3）。
   */
  async migrateLayout() {
    // ⚠️ 沒有 `tavern.json` ＝ 這個資料夾不是這一版建立的（v1 殘留／使用者自己指的路徑）。
    // **不要**為了記 layout 就替它生一個設定檔——`scaffolded` 就是靠這個檔案判斷的，
    // 生了它會讓面板把「舊版殘留」誤認成「正常酒館」。
    if (existsSync(this.resolveWithin(SETTINGS_FILE)) !== true) return 0
    const settings = await this.readSettings()
    if (Number.isInteger(settings.layout) && settings.layout >= LAYOUT_VERSION) return 0

    const base = this.dir('chats')
    const entries = await readdir(base, { withFileTypes: true }).catch(() => [])
    if (entries.length === 0) {
      // 沒有舊東西（新酒館）：只補版本號。
      await this.setLayout(LAYOUT_VERSION)
      return 0
    }

    const roomsDir = this.dir(ROOMS_DIR)
    await mkdir(roomsDir, { recursive: true })
    // 主圖的 key 從 `chat:<角色>/<roomId>` 改成 `chat:<roomId>`；搬房間的同時改寫。
    const assets = settings.assets !== null && typeof settings.assets === 'object' && !Array.isArray(settings.assets)
      ? { ...settings.assets }
      : {}

    // 先把 `.sessions/` 讀進來按房間分組（搬完之後再讀也可以，但搬的過程
    // 不想一邊寫索引一邊讀）。
    const byRoom = new Map()
    for (const record of await this.listSessionBindings()) {
      const room = typeof record.room === 'string' ? record.room : ''
      if (room === '') continue
      const list = byRoom.get(room) ?? []
      list.push(record)
      byRoom.set(room, list)
    }

    let moved = 0
    for (const entry of entries) {
      if (entry.isDirectory() !== true) continue
      const charDir = join(base, entry.name)
      /** 待搬的房間：舊路徑、房間 id、以及路徑那一層的角色（host 的來源）。 */
      const candidates = []
      if (existsSync(join(charDir, ROOM_FILE))) {
        // 上次做到一半：`chats/<roomId>/room.json`（已經是扁平的形狀）。
        candidates.push({ src: charDir, id: entry.name, host: '' })
      } else {
        const subs = await readdir(charDir, { withFileTypes: true }).catch(() => [])
        for (const sub of subs) {
          if (sub.isDirectory() !== true) continue
          const src = join(charDir, sub.name)
          if (existsSync(join(src, ROOM_FILE))) candidates.push({ src, id: sub.name, host: entry.name })
        }
      }
      for (const candidate of candidates) {
        const dest = this.resolveWithin(ROOMS_DIR, candidate.id)
        if (existsSync(dest)) {
          throw new Error(
            `房間 id 撞號：rooms/${candidate.id} 已經存在，舊路徑 ${candidate.src} 沒有搬。請先處理其中一個再開酒館。`,
          )
        }
        let room = {}
        try {
          const parsed = JSON.parse(await readFile(join(candidate.src, ROOM_FILE), 'utf8'))
          if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) room = parsed
        } catch (error) {
          room = {}
        }
        if (typeof room.host !== 'string' || room.host === '') room.host = candidate.host
        // 2.8 的房間形狀（host／sessions）：檔案裏的版本號跟著升級。
        room.version = 2
        // 主圖 key：舊的 `chat:<舊角色>/<roomId>` → 新的 `chat:<roomId>`。
        if (candidate.host !== '') {
          const oldKey = `chat:${candidate.host}/${candidate.id}`
          const newKey = `chat:${candidate.id}`
          if (typeof assets[oldKey] === 'string') {
            if (assets[newKey] === undefined) assets[newKey] = assets[oldKey]
            delete assets[oldKey]
          }
        }
        const sessions = room.sessions !== null && typeof room.sessions === 'object' && !Array.isArray(room.sessions)
          ? { ...room.sessions }
          : {}
        for (const record of byRoom.get(candidate.id) ?? []) {
          if (typeof record.character === 'string' && record.character !== '') {
            sessions[record.character] = record.sessionId
          }
        }
        room.sessions = sessions
        await atomicWrite(join(candidate.src, ROOM_FILE), `${JSON.stringify(room, null, 2)}\n`)
        await rename(candidate.src, dest)
        moved += 1
      }
      // 空的舊角色資料夾可以收掉（裡面還有舊 `.jsonl` 就留著）。
      const left = await readdir(charDir).catch(() => [])
      if (left.length === 0) await rm(charDir, { recursive: true, force: true })
    }

    // 空的 `chats/` 也收掉（裡面還有 2.6 以前的 `.jsonl` 就留著，不刪使用者資料）。
    const leftTop = await readdir(base).catch(() => [])
    if (leftTop.length === 0) await rm(base, { recursive: true, force: true })
    await atomicWrite(
      this.resolveWithin(SETTINGS_FILE),
      `${JSON.stringify({ ...settings, layout: LAYOUT_VERSION, assets }, null, 2)}\n`,
    )
    return moved
  }

  async listRooms(character) {
    // 先確保舊佈局搬過來（layout 3 之後這一步只是讀一次 tavern.json）。
    await this.migrateLayout()
    const filter = typeof character === 'string' ? character.trim() : ''
    if (filter !== '') requireId(filter, '角色 id')
    const base = this.dir(ROOMS_DIR)
    // ⚠️ **讀取不建立資料夾**：舊版殘留（沒有 tavern.json）跑一輪 list 不可以多出 `rooms/`。
    const entries = await readdir(base, { withFileTypes: true }).catch(() => [])
    const rooms = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const room = entry.name
      const settings = await this.readRoom(filter, room)
      const host = typeof settings.host === 'string' && settings.host !== '' ? settings.host : filter
      // 有給角色時只列「房主是它」的房間（舊的 listRooms 語意）。
      if (filter !== '' && host !== filter) continue
      const dir = this.roomDir(host, room)
      const info = await stat(join(dir, CHAT_FILE)).catch(() => undefined)
      // 沒有對話檔、也沒有名字的資料夾是殘骸，不當一間房。
      if (info === undefined && settings.name === '') continue
      const art = await readdir(join(dir, 'art')).catch(() => [])
      rooms.push({
        // `character` 是舊的欄位名（＝房主），留著給既有客戶端；新的程式讀 `host`。
        character: host,
        host,
        room,
        name: settings.name === '' ? room : settings.name,
        file: `${room}/${CHAT_FILE}`,
        size: info === undefined ? null : info.size,
        artCount: art.length,
        roomPrompt: settings.roomPrompt,
        allowTools: settings.allowTools,
        model: settings.model,
        // 生成參數（`null` ＝ 聽酒館的）。客戶端「⚙️ 房間」那一格要顯示目前的值，
        // 所以它必須在**清單的投影**裡——漏了這一條的症狀是「存了但格子是空的」。
        temperature: settings.temperature,
        maxTokens: settings.maxTokens,
        stop: settings.stop,
        stopEnabled: settings.stopEnabled,
        worldbookPosition: settings.worldbookPosition,
        // 記憶（2.16）：客戶端「🧠 記憶」那一頁要顯示目前的位置與預算。
        memoryEnabled: settings.memoryEnabled,
        memoryPosition: settings.memoryPosition,
        memoryBudgetChars: settings.memoryBudgetChars,
        // 回覆格式（2.18）：空字串＝聽酒館的。客戶端要拿它算「這一間房怎麼解析訊息」。
        renderMode: settings.renderMode,
        /**
         * **這一間房有誰**（2.7.0 的多人房間）。
         *
         * ⚠️ 送的是 `membersOf()` 算完的結果（空名單＝房主），不是 `room.json`
         * 的原始 `cast`：客戶端要顯示的是「這一間房有誰」，而「空＝房主」那條
         * 規則只能有一份（不然清單說三個人、房間頁說零個人）。
         */
        cast: membersOf(settings, host),
        // 有沒有**明確指定過**成員（空＝還沒指定＝單人房）。畫面要分得出
        // 「只有房主」與「使用者自己把成員清空回到房主」。
        castDeclared: Array.isArray(settings.cast) && settings.cast.length > 0,
      })
    }
    return rooms.sort((left, right) => String(left.room).localeCompare(String(right.room)))
  }

  /**
   * 讀一間房的訊息（不含標頭行）。
   *
   * 形狀與 `readChatMessages` 一致。解析刻意**寬鬆**：壞掉的行跳過——不要因為一行
   * 壞掉就讓整間房打不開。
   */
  async readRoomMessages(character, room) {
    let raw = ''
    try {
      raw = await readFile(join(this.roomDir(character, room), CHAT_FILE), 'utf8')
    } catch (error) {
      return []
    }
    const out = []
    for (const line of raw.split('\n')) {
      const text = line.trim()
      if (text === '') continue
      let record
      try {
        record = JSON.parse(text)
      } catch (error) {
        continue
      }
      // 第一行是標頭（有 `chat_metadata`），不是訊息。
      if (record === null || typeof record !== 'object' || record.chat_metadata !== undefined) continue
      if (typeof record.mes !== 'string') continue
      const extra = record.extra !== null && typeof record.extra === 'object' ? record.extra : {}
      // ⚠️ `extra` 是 SillyTavern 的自由欄位，酒館的東西住在裡面：
      //   `reasoning`＝思考、`usage`／`ms`＝那一輪的用量與用時（DSH 那兩個「用量／用时」的
      //   小標籤就是讀這兩個）。**壞掉的值一律當沒有**，不要讓一行壞資料毀掉整則訊息。
      const usage = extra.usage !== null && typeof extra.usage === 'object' ? extra.usage : null
      out.push({
        name: typeof record.name === 'string' ? record.name : 'unused',
        isUser: record.is_user === true,
        isSystem: record.is_system === true,
        sendDate: typeof record.send_date === 'string' ? record.send_date : '',
        text: record.mes,
        reasoning: typeof extra.reasoning === 'string' ? extra.reasoning : '',
        usage:
          usage === null
            ? null
            : {
                input: typeof usage.input === 'number' ? usage.input : 0,
                output: typeof usage.output === 'number' ? usage.output : 0,
                cacheRead: typeof usage.cacheRead === 'number' ? usage.cacheRead : 0,
                cacheWrite: typeof usage.cacheWrite === 'number' ? usage.cacheWrite : 0,
                reasoning: typeof usage.reasoning === 'number' ? usage.reasoning : 0,
              },
        ms: typeof extra.ms === 'number' && extra.ms >= 0 ? extra.ms : null,
        // 那一則夾帶的附件（圖片／檔案）。`extra.media` 是 SillyTavern 自己的欄位，
        // 我們用它存「這一則訊息帶了什麼」——重新整理之後畫得出來靠的就是它。
        media: normalizeMediaList(extra.media),
        // 2.27.0：一則訊息裡的「合卡」（`output` 節點的 card 模式）。
        // ⚠️ 它不是新的顯示語意——`mes` 仍然是那一份可讀純文字，這一份只是
        //    讓畫面可以畫成一段一段。壞掉就回 null，退回一般氣泡。
        card: normalizeMessageCard(extra.card),
        // 2.31：私下對話的對象（空＝這一場的劇情）。它是 SillyTavern 的 extra 自由欄位，
        // 舊檔沒有就當一般訊息。真正的「不外洩」是靠它不進工作流的 input（見 client）。
        channel: typeof extra.channel === 'string' && extra.channel !== '' ? extra.channel.slice(0, 80) : '',
        // 那一輪的 provider／model（DSH 訊息上「提供方 / 模型」那一列）。
        route:
          extra.route !== null &&
          typeof extra.route === 'object' &&
          typeof extra.route.provider === 'string' &&
          typeof extra.route.model === 'string'
            ? {
                provider: extra.route.provider,
                model: extra.route.model,
                // 推理等級（有換過等級才會有）——chip 上那一格靠它。
                effort: typeof extra.route.effort === 'string' ? extra.route.effort : '',
              }
            : null,
      })
    }
    return out
  }

  /**
   * 把這一間房的對話攤成「一則訊息一個 `.md`」（`rooms/<room>/turns/`）。
   *
   * ────────────────────────────────────────────────────────────────────────
   * ⚠️ **`chat.jsonl` 還是唯一真相。** 這一支是**投影**：
   *   - 永遠由 `chat.jsonl` 重新生成，不反向讀回
   *   - 可以整個資料夾刪掉，下一次按再生成一次
   *   - 檔名只有序號（`000001.md`），所以改一段文字不會讓一堆檔案改名
   *
   * 為什麼要兩個真相以外的東西：使用者要的是「每句對話變成一個具體的文件」
   * ——那是**給人看與給外面的 agent 讀**的形狀（可搜尋、可 diff、可單獨開啟），
   * 但把它當真相會失去 `.jsonl` 的三件事：SillyTavern 讀得懂、原子追加、
   * 一行壞掉只損失那一行。
   *
   * 檔案的 front matter 只放**原文就有**的東西（序號、誰、角色、時間），
   * **不放解析結果**（I3：解析只發生在渲染期）。所以 `kind` 這種推斷出來的東西
   * 不會出現在這裡。
   *
   * @param character - 角色 id（房間是 `rooms/<id>`，這一個參數只給舊佈局的退路）。
   * @param room - **房間 id**。
   * @returns `{ dir, count, removed }`——`removed` 是清掉的舊投影檔數。
   */
  async projectRoomTurns(character, room) {
    const messages = await this.readRoomMessages(character, room)
    const dir = join(this.roomDir(character, room), TURNS_DIR)
    await mkdir(dir, { recursive: true })
    const written = new Set()
    for (let index = 0; index < messages.length; index += 1) {
      const one = messages[index]
      const seq = index + 1
      // ⚠️ 補零到 6 位：檔案總管照名字排序就等於對話順序。超過 999999 則照樣
      //    會排序正確（位數變長之後 `localeCompare` 仍然由左至右比）。
      const name = `${String(seq).padStart(6, '0')}.md`
      const role = one.isUser === true ? 'user' : one.isSystem === true ? 'system' : 'assistant'
      // JSON.stringify 產生的雙引號字串是合法的 YAML scalar，名字裡有冒號／引號
      // 都不會壞掉（手寫 YAML 的跳脫規則在這裡不適用）。
      const headLines = [
        '---',
        `seq: ${seq}`,
        `who: ${JSON.stringify(one.name)}`,
        `role: ${role}`,
        `at: ${JSON.stringify(one.sendDate)}`,
      ]
      // 單獨對話的投影也要看得出對象（不是新增的顯示語意，而是原文 extra.channel 的照抄）。
      if (typeof one.channel === 'string' && one.channel !== '') headLines.push(`channel: ${JSON.stringify(one.channel)}`)
      headLines.push('---', '')
      const head = headLines.join('\n')
      const body = one.text.endsWith('\n') ? one.text : one.text + '\n'
      await atomicWrite(join(dir, name), head + body)
      written.add(name)
    }
    // 清掉上一次有、這一次沒有的投影（刪過訊息、分支之後的重建）。
    // **只認我們自己的檔名**：`turns/` 裡如果有使用者自己放的筆記，一律不動。
    let removed = 0
    const existing = await readdir(dir).catch(() => [])
    for (const name of existing) {
      if (/^\d{6,}\.md$/.test(name) === false) continue
      if (written.has(name)) continue
      await rm(join(dir, name), { force: true })
      removed += 1
    }
    return { dir, count: messages.length, removed }
  }

  /** 把一輪對話追加到房間的 `chat.jsonl`（形狀與 `appendChatMessages` 相同）。 */
  async appendRoomMessages(character, room, messages) {
    const path = join(this.roomDir(character, room), CHAT_FILE)
    if ((await stat(path).catch(() => undefined)) === undefined) {
      throw new Error(`找不到這間房：${String(room)}`)
    }
    const lines = []
    for (const message of Array.isArray(messages) ? messages : []) {
      const text = typeof message?.text === 'string' ? message.text : ''
      // ⚠️ 空正文**只有在沒有附件時**才跳過：丟一張圖不說話是合法的（SillyTavern
      // 也允許），而「沒有正文就整則丟掉」會讓那張圖從紀錄裡消失。
      const media = normalizeMediaList(message?.media)
      if (text === '' && media.length === 0) continue
      const record = {
        name: typeof message?.name === 'string' && message.name !== '' ? message.name : 'unused',
        is_user: message?.isUser === true,
        is_system: message?.isSystem === true,
        send_date:
          typeof message?.sendDate === 'string' && message.sendDate !== '' ? message.sendDate : nowIso(),
        mes: text,
      }
      const reasoning = typeof message?.reasoning === 'string' ? message.reasoning : ''
      // `extra` 只在真的有東西時才寫（保持既有檔案的最小形狀）。
      //   `usage`／`ms`＝那一輪的用量與用時——DSH 把它們顯示在**訊息上**
      //   （「用量 22.6M tok」「用时 3分28秒」），所以跟著訊息一起存才活得過重新整理。
      const extra = {}
      if (reasoning !== '') extra.reasoning = reasoning
      const channel = typeof message?.channel === 'string' ? message.channel.trim().slice(0, 80) : ''
      if (channel !== '') extra.channel = channel
      const usage = message?.usage
      if (usage !== null && typeof usage === 'object') {
        const num = (value) => (typeof value === 'number' && value >= 0 ? value : 0)
        extra.usage = {
          input: num(usage.input),
          output: num(usage.output),
          cacheRead: num(usage.cacheRead),
          cacheWrite: num(usage.cacheWrite),
          reasoning: num(usage.reasoning),
        }
      }
      if (typeof message?.ms === 'number' && message.ms >= 0) extra.ms = message.ms
      // 附件（圖片／檔案）：`extra.media`——SillyTavern 的自由欄位之一，欄名照它。
      if (media.length > 0) extra.media = media
      // 2.27.0：`output` 的 card 模式。空的／壞的就不寫，維持既有檔案的最小形狀。
      const card = normalizeMessageCard(message?.card)
      if (card !== null) extra.card = card
      const route = message?.route
      if (
        route !== null &&
        typeof route === 'object' &&
        typeof route.provider === 'string' &&
        typeof route.model === 'string'
      ) {
        extra.route = {
          provider: route.provider,
          model: route.model,
          // 空字串＝沒指定（提供方預設），不要寫成 undefined。
          effort: typeof route.effort === 'string' ? route.effort : '',
        }
      }
      if (Object.keys(extra).length > 0) record.extra = extra
      lines.push(JSON.stringify(record))
    }
    if (lines.length === 0) return 0
    await appendFile(path, `${lines.join('\n')}\n`, 'utf8')
    return lines.length
  }

  /**
   * 改一間房的名字。
   *
   * ⚠️ **只改 `room.json` 裡的 `name`，不動任何路徑**——這就是房間用 id 當身分的
   * 全部目的。舊的 `renameChat` 要同時搬四處（檔名、`.sessions` 對照表、插圖資料夾、
   * `tavern.json` 的主圖 key），這裡一行都不用搬。
   */
  async renameRoom(character, room, name) {
    // ⚠️ 先 `resolveRoom`：它找不到就丟「找不到這間房」。
    // 不能直接 `writeRoom`——那一支會順手 `mkdir`（給 ⚙️ 房間 分頁的防禦），
    // 於是「對不存在的房間改名」會**默默把它建出來**。改名的前提是它存在。
    const id = await this.resolveRoom(character, room)
    const next = await this.writeRoom(character, id, { name: name })
    return { character: character, room: id, name: next.name }
  }

  /**
   * 刪一間房：**整個資料夾刪掉**（設定、對話、插圖都跟著走）。
   *
   * 這與舊的 `deleteChat` 不同：舊的只刪那個 `.jsonl`、插圖留在原地（會留孤兒圖）。
   * 房間的資源既然跟著房間走，刪除就是刪除整個房間——使用者的心智模型也一致：
   * 「我把這間房拆了」。
   *
   * 但對照表仍然要一起清：它是「關於這間房」的中繼資料，房間沒了它就是指向空氣。
   */
  async deleteRoom(character, room) {
    const who = requireId(character, '角色 id')
    const id = requireId(room, '房間 id')
    const dir = this.roomDir(who, id)
    if ((await stat(dir).catch(() => undefined)) === undefined) {
      throw new Error(`找不到這間房：rooms/${id}`)
    }
    // ⚠️ **先讀設定，再刪資料夾。** 反過來的話 `readRoom` 只會拿到預設值
    // （資料夾已經不在了），顯示名稱那條比對就永遠不成立——症狀是「刪掉了，
    // 但說沒有解掉任何 session」，而且看起來像綁定比對寫錯。
    const settings = await this.readRoom(who, id)
    /**
     * **先把圖與附件搬到救援資料夾**（2.7.0，使用者回報「原本綁定的圖片不見了」）。
     *
     * ⚠️ 為什麼是「搬」不是「刪」：房間的插圖與附件是**重建不出來的位元組**
     * （對話紀錄、卡片、世界書都還在，圖沒了就沒了）。而使用者看到的訊息本來就
     * 寫著「插圖留著」——那是舊行為的文字，房間改成資料夾之後**那句話變成謊話**。
     * 兩邊對齊的辦法不是改那句話，是**讓它變成真的**：搬到
     * `<酒館>/art/_deleted/<角色>-<房id>-<時間>/`，誰都沒損失。
     *
     * ⚠️ 放在 `art/` 底下（不是 `chats/`）：圖只有一棵樹，使用者要清就在同一個地方清。
     * 它**不會出現在插圖管理器裡**（那一頁只列「認得的實體」的資料夾），
     * 但在檔案總管裡看得到。
     */
    const rescued = []
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')
    const keepDir = this.resolveWithin('art', '_deleted', `${who}-${id}-${stamp}`)
    for (const [name, from] of [
      ['art', join(dir, 'art')],
      ['files', join(dir, 'files')],
    ]) {
      const files = await readdir(from).catch(() => [])
      if (files.length === 0) continue
      await mkdir(keepDir, { recursive: true })
      await rename(from, join(keepDir, name)).catch(() => undefined)
      rescued.push({ kind: name, dir: `art/_deleted/${who}-${id}-${stamp}/${name}`, files: files.length })
    }
    await rm(dir, { recursive: true, force: true })
    // 綁定裡記的可能是房間 id（新的），也可能是顯示名稱（舊的、或使用者看到的那個）。
    // 兩種都認。
    const unbound = []
    for (const record of await this.listSessionBindings()) {
      // 房間的身分是 id：**所有成員**的 session 都要一起解掉（不能只看房主）。
      const matches =
        record.room === id || record.chat === id || (settings.name !== '' && record.chat === settings.name)
      if (matches) {
        await this.unbindSession(record.sessionId)
        unbound.push(record.sessionId)
      }
    }
    return { character: who, room: id, unbound: unbound, rescued: rescued }
  }





  /**
   * 把匯入的原始卡片檔留一份。
   *
   * 為什麼只有 PNG 需要：PNG 卡除了卡片 JSON，還有**我們重建不出來的圖片位元組**。
   * 我們自己的儲存格式是 `<id>.json`，所以那張圖不留就真的沒了。
   * 相對地，JSON 卡的文字就是資料本身，寫出去不會失真，不需要多留一份。
   *
   * 位置刻意放在 `originals/cards/`，**不在 `characters/` 底下**：
   * `characters/` 是 SillyTavern 會讀的目錄，多放非卡片檔案會污染它的角色庫。
   *
   * @param id - 角色 id（檔名，不含副檔名）
   * @param bytes - 原始 PNG 位元組
   * @returns 有沒有真的留下來（同名已存在時回 false，不覆蓋）
   */
  async keepCardOriginal(id, bytes) {
    const key = requireId(id, '角色 id')
    const dir = this.resolveWithin('originals', 'cards')
    await mkdir(dir, { recursive: true })
    const target = this.resolveWithin('originals', 'cards', `${key}.png`)
    try {
      await createExclusive(target, bytes)
      return true
    } catch (error) {
      // 已經有一份原版了就不覆蓋——原版的意義就是「第一次匯進來的樣子」。
      if (isExistsError(error)) return false
      throw error
    }
  }

  /* --------------------------------- 記憶 --------------------------------- */

  /** 這一間房的記憶資料夾（`rooms/<room>/memory/`）。 */
  memoryDir(character, room) {
    return join(this.roomDir(character, room), MEMORY_DIR)
  }

  /**
   * 列出這一間房的所有記憶（**已正規化**）。
   *
   * 讀取**只讀**：不建立資料夾、不改檔案（同 `listWorldbooks` 的規矩）。
   * 壞掉的一條不會讓整份清單打不開——前 matter 解析是寬鬆的，不認得的鍵原樣
   * 留在 `extras`，下一次寫回去時還在。
   *
   * ⚠️ 沒有 front matter `id` 的手寫檔用**檔名推一個穩定的 id**
   * （`memoryIdFromFile`）——不能用亂數：讀兩次就像換了兩條記憶。
   *
   * @returns 已排序的清單（`order` 小的先，同序照標題）；每一筆多帶 `file`／`extras`／`dropped`。
   */
  async listMemories(character, room) {
    const dir = this.memoryDir(character, room)
    const names = await readdir(dir).catch(() => [])
    const out = []
    for (const name of names) {
      if (name.toLowerCase().endsWith('.md') === false) continue
      let text = ''
      try {
        text = await readFile(join(dir, name), 'utf8')
      } catch {
        continue
      }
      const parsed = parseMemoryFile(text)
      // ⚠️ **正文要一起送進去**：`parsed.data` 只有 front matter，漏了 body 的症狀
      // 是「清單讀得到標題、正文永遠是空的」——而且寫回去時會把正文清掉。
      const normalized = normalizeMemory({ ...parsed.data, body: parsed.body }, { id: memoryIdFromFile(name) })
      out.push({
        ...normalized.memory,
        file: name,
        extras: parsed.extras,
        dropped: normalized.dropped,
      })
    }
    return out.sort(compareMemory)
  }

  /**
   * 新增／修改一條記憶（**整份寫入**）。
   *
   * - `patch.id` 留空＝新增（產生 id）；有值＝改那一條，找不到要**明確報錯**
   *   （打錯一個 id 卻安靜地新增一條，會讓使用者以為存好了）。
   * - 檔名由**標題**推導（`segmentFromName`），撞名自動編號；改標題會改檔名，
   *   但 **id 不變**（它是身分）。
   * - 不認得的 front matter 欄位（`extras`）原樣寫回去。
   *
   * @returns `{ memory, dropped }`——`dropped` 是「不合法所以落回預設」的欄位。
   */
  async writeMemory(character, room, patch) {
    const dir = this.memoryDir(character, room)
    await mkdir(dir, { recursive: true })
    const all = await this.listMemories(character, room)
    const wantedId = typeof patch?.id === 'string' ? patch.id.trim() : ''
    if (wantedId !== '' && isMemoryId(wantedId) === false) {
      throw new Error(`記憶 id 不合法：${wantedId}`)
    }
    const found = wantedId === '' ? undefined : all.find((one) => one.id === wantedId)
    if (wantedId !== '' && found === undefined) {
      throw new Error(`找不到這條記憶：${wantedId}`)
    }
    const merged = found === undefined ? { ...(patch ?? {}) } : { ...found, ...(patch ?? {}) }
    const normalized = normalizeMemory(merged, { id: wantedId === '' ? newMemoryId() : wantedId })
    // 建立時間是「第一次寫進來那一刻」，改內容不該把它換掉。
    normalized.memory.createdAt = found === undefined ? nowIso() : found.createdAt
    normalized.memory.updatedAt = nowIso()

    const base = segmentFromName(normalized.memory.title) || `memory-${normalized.memory.id}`
    const used = new Set(all.filter((one) => one.id !== normalized.memory.id).map((one) => one.file))
    let fileName = `${base}.md`
    let suffix = 2
    while (used.has(fileName)) {
      fileName = `${base}-${suffix}.md`
      suffix += 1
    }
    const extras = found === undefined ? [] : found.extras
    await atomicWrite(join(dir, fileName), renderMemoryFile(normalized.memory, extras))
    if (found !== undefined && found.file !== fileName) {
      await rm(join(dir, found.file), { force: true })
    }
    return { memory: { ...normalized.memory, file: fileName }, dropped: normalized.dropped }
  }

  /**
   * 刪掉一條記憶（只刪檔案；房間與對話都不受影響）。
   *
   * @returns `{ removed, memory }`；找不到時**明確報錯**（同 `deleteWorkflow`）。
   */
  async deleteMemory(character, room, id) {
    const key = typeof id === 'string' ? id.trim() : ''
    if (key === '') throw new Error('記憶 id 不可為空')
    const all = await this.listMemories(character, room)
    const found = all.find((one) => one.id === key)
    if (found === undefined) throw new Error(`找不到這條記憶：${key}`)
    await rm(join(this.memoryDir(character, room), found.file), { force: true })
    return { removed: true, memory: found }
  }

  /* --------------------- 對話 ↔ DSH session 的對照表 --------------------- */

  /**
   * 把 session 寫進 `room.json.sessions`（房間 → session 的那個方向）。
   *
   * ⚠️ 這是 read-modify-write：同一個房間的兩個成員**同時**第一次綁定時，
   * 後寫的會蓋掉先寫的（少一個 session）。目前綁定只發生在開房／第一次發言，
   * 機率很低；真的遇到就把這裡換成一個 per-room 的序列化佇列。**不要**把它
   * 當成資料庫交易——它只是把同一個事實寫在房間那一側。
   *
   * 讀不到 `room.json`（舊房／搬過來的房）就靜靜跳過：`.sessions/` 還是寫得進去，
   * agent 面照樣找得到；下一次 `rebuildSessionBindings` 會補。
   */
  async linkRoomSession(character, room, sessionId) {
    if (typeof room !== 'string' || room === '') return
    const path = join(this.roomDir(character, room), ROOM_FILE)
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return
      const sessions = parsed.sessions !== null && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions)
        ? { ...parsed.sessions }
        : {}
      sessions[character] = sessionId
      parsed.sessions = sessions
      if (typeof parsed.host !== 'string' || parsed.host === '') parsed.host = character
      await atomicWrite(path, `${JSON.stringify(parsed, null, 2)}\n`)
    } catch (error) {
      /* 沒有 room.json 或寫不進去：索引仍然有效，下一次重建會補 */
    }
  }

  /** 反向：把 `room.json.sessions[character]` 移除（只有指到同一個 session 才動）。 */
  async unlinkRoomSession(character, room, sessionId) {
    if (typeof room !== 'string' || room === '') return
    const path = join(this.roomDir(character, room), ROOM_FILE)
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return
      if (parsed.sessions === null || typeof parsed.sessions !== 'object' || Array.isArray(parsed.sessions)) return
      if (parsed.sessions[character] !== sessionId) return
      delete parsed.sessions[character]
      await atomicWrite(path, `${JSON.stringify(parsed, null, 2)}\n`)
    } catch (error) {
      /* 沒有 room.json 就沒有東西要清 */
    }
  }

  /**
   * 這一間酒館住在一條街裡嗎？回傳街的根目錄，或 `null`。
   *
   * ⚠️ **為什麼要問**：2.26 起酒館可以住進「酒館街」（`<街>/taverns/<slug>`），
   * 而那時 session 的 `cwd` 是**街**、不是酒館。DSH 的 session 只記得 `cwd`，
   * 所以 Agent 面需要一份「這個 session 屬於哪一間酒館」的指標住在街那層：
   * `<街>/.sessions/<sessionId>.json`。綁定的時候由這裡順手寫。
   *
   * 住在外面的酒館（使用者匯入的）只能靠建構子的 `street` 選項知道街在哪。
   */
  async streetRootOf() {
    if (this.street !== null) {
      const marker = await stat(join(this.street, STREET_FILE)).catch(() => undefined)
      if (marker !== undefined && marker.isFile()) return this.street
    }
    const taverns = dirname(this.root)
    if (basename(taverns) !== STREET_TAVERNS_DIR) return null
    const street = dirname(taverns)
    const marker = await stat(join(street, STREET_FILE)).catch(() => undefined)
    return marker !== undefined && marker.isFile() ? street : null
  }

  /**
   * 在**街那層**寫一份綁定指標（`<街>/.sessions/<sessionId>.json`）。
   *
   * 內容＝這一筆綁定 ＋「去哪一間酒館」：
   *   - 住在街裡 → `{ tavern: '<slug>' }`（相對街，整條街搬走也不會壞）
   *   - 街外匯入 → `{ tavernPath: '<absolute>' }`
   *
   * ⚠️ 這一份是**指標**，不是第二份真相：完整綁定仍然住在酒館自己的
   * `.sessions/`。Agent 面先讀街那層知道去哪一間，再去讀酒館那一份。
   *
   * @returns 寫進去的紀錄，或 `null`（不在街裡）。
   */
  async writeStreetBinding(record) {
    const street = await this.streetRootOf()
    if (street === null) return null
    const id = requireSessionId(record?.sessionId)
    const taverns = join(street, STREET_TAVERNS_DIR)
    const inside = this.root === taverns || this.root.startsWith(taverns + sep)
    const next = {
      version: STREET_SESSION_VERSION,
      sessionId: id,
      ...(inside ? { tavern: basename(this.root) } : { tavernPath: this.root }),
      character: record.character,
      room: typeof record.room === 'string' ? record.room : '',
      chat: record.chat,
      boundAt: typeof record.boundAt === 'string' && record.boundAt !== '' ? record.boundAt : nowIso(),
      updatedAt: nowIso(),
    }
    await mkdir(join(street, SESSIONS_DIR), { recursive: true })
    await atomicWrite(join(street, SESSIONS_DIR, `${id}.json`), `${JSON.stringify(next, null, 2)}\n`)
    return next
  }

  /** 拿掉街那層的綁定指標（酒館那一份由 `unbindSession` 自己處理）。 */
  async removeStreetBinding(sessionId) {
    const street = await this.streetRootOf()
    if (street === null) return false
    const id = requireSessionId(sessionId)
    const before = await stat(join(street, SESSIONS_DIR, `${id}.json`)).catch(() => undefined)
    await rm(join(street, SESSIONS_DIR, `${id}.json`), { force: true })
    return before !== undefined
  }

  /**
   * 把這間酒館的 session 綁定**全部作廢**（搬家時用，2.26）。
   *
   * 為什麼搬家一定要作廢：DSH session 的 `cwd` 不可變，而酒館搬走之後那個
   * 舊路徑就消失了。留著舊綁定，下一次開房間會拿舊 session 去 `sessions.create`，
   * DSH 會把舊資料夾 **`mkdir` 回來**（空殼），Agent 面再從那裡找角色卡 → 找不到。
   *
   * 這裡只動「索引」與房間的清單，**對話文字一個字都不刪**：
   *   - `.sessions/*.json` 刪掉
   *   - 每間 `room.json` 的 `sessions` 清空
   *   - `chat.jsonl` 標頭的 `dsh_session_id` 拿掉（不然 `rebuildSessionBindings`
   *     會把它們救回來）
   *
   * @returns 被作廢的 session id（呼叫端負責封存它們）。
   */
  async resetSessions() {
    const bindings = await this.listSessionBindings()
    const ids = bindings.map((one) => one.sessionId).filter((id) => typeof id === 'string' && id !== '')
    await rm(this.dir(SESSIONS_DIR), { recursive: true, force: true })
    // 街那層的指標也要收：它跟酒館那一份是同一段關係的兩端。
    for (const id of ids) await this.removeStreetBinding(id).catch(() => false)
    const rooms = await this.listAllRooms()
    for (const chat of rooms) {
      const host = typeof chat.host === 'string' && chat.host !== '' ? chat.host : chat.character
      if (typeof host !== 'string' || host === '') continue
      await this.clearRoomSessions(host, chat.room).catch(() => false)
      await this.clearChatSessionId(host, chat.room).catch(() => false)
    }
    return ids
  }

  /**
   * 把 `room.json.sessions` 整份清空（搬家時用；房間清單以外一個欄位都不動）。
   *
   * ⚠️ 不走 `writeRoom`：那是一份**白名單**，`sessions` 不在裡面（它平常只由
   * `linkRoomSession`／`unlinkRoomSession` 這一對維護），傳進去會被默默丟掉。
   *
   * @returns 有沒有改到東西。
   */
  async clearRoomSessions(character, room) {
    if (typeof room !== 'string' || room === '') return false
    const path = join(this.roomDir(character, room), ROOM_FILE)
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false
      const sessions = parsed.sessions
      if (sessions === null || typeof sessions !== 'object' || Array.isArray(sessions)) return false
      if (Object.keys(sessions).length === 0) return false
      parsed.sessions = {}
      await atomicWrite(path, `${JSON.stringify(parsed, null, 2)}\n`)
      return true
    } catch (error) {
      return false
    }
  }

  /**
   * 把一個 DSH session 綁到這個酒館裡的一份對話。
   *
   * @param sessionId - DSH 的 session id（會變成檔名，所以先驗證）。
   * @param record - `{ character, chat, room? }`；`chat` 是**顯示名稱**，
   *   `room` 是**房間 id**（有它 agent 面才找得到 `room.json`）。
   * @returns 寫進去的完整紀錄（含 `sessionId` 與 `boundAt`）。
   *
   * 原子寫入：這一條會在**對話正在跑**的時候被讀（Agent 面每一次模型請求都讀），
   * 所以不能讓它讀到寫到一半的檔案。
   */
  async bindSession(sessionId, record) {
    const id = requireSessionId(sessionId)
    const character = requireId(record?.character, '角色 id')
    const chat = segmentFromName(record?.chat)
    if (chat === '') throw new Error('對話名稱不可為空')
    // NOT a whitelist bug this time——這裡是**明確列出**要寫的欄位，所以新增欄位
    // 一定要回來加。`room` 是房間的身分：agent 面靠它讀 `room.json`，套用「這一場的
    // 指示」與工具權限（`roomField`）。舊綁定沒有它就退回酒館那一層，不會壞。
    const room = typeof record?.room === 'string' && record.room !== '' ? record.room : ''

    await this.ensure()
    const dir = this.dir(SESSIONS_DIR)
    await mkdir(dir, { recursive: true })

    // 已經有綁定就保留原本的 boundAt（重新綁定不該假裝是新開的對話）。
    const previous = await this.readSession(id)
    const next = {
      version: 1,
      sessionId: id,
      character,
      room,
      chat,
      boundAt: typeof previous?.boundAt === 'string' ? previous.boundAt : nowIso(),
      updatedAt: nowIso(),
    }
    await atomicWrite(this.resolveWithin(SESSIONS_DIR, `${id}.json`), `${JSON.stringify(next, null, 2)}\n`)
    // 房間那一側也寫一份（房間 → session）；失敗不影響索引。
    if (room !== '') await this.linkRoomSession(character, room, id)
    /**
     * 街那層再寫一份指標（2.26）。住街裡／匯入的都有，不在街裡回 `null`（＝舊佈局）。
     *
     * ⚠️ 這裡**不吞錯**：指標寫不出來的話，session（`cwd`＝街）在 Agent 面就找不到
     * 這一間酒館，症狀是「模型用了預設卡片、不是這個角色」。寧可現在丟錯，也不要
     * 讓使用者對著錯的角色聊一整晚。不是街的佈局則完全不受影響。
     */
    await this.writeStreetBinding(next)
    return next
  }

  /**
   * 讀一個 session 的綁定。
   *
   * @returns 綁定紀錄，或 `null`（沒綁定／壞檔／id 不合法）。
   *
   * **永遠不丟錯**：Agent 面在每一次模型請求裡呼叫它，在那裡丟錯等於
   * 「每一輪都失敗」。讀不到就回 `null`，讓上層決定要不要退回預設行為。
   */
  async readSession(sessionId) {
    if (typeof sessionId !== 'string' || SAFE_SESSION_ID.test(sessionId) === false) return null
    try {
      const raw = await readFile(this.resolveWithin(SESSIONS_DIR, `${sessionId}.json`), 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
      if (typeof parsed.character !== 'string' || typeof parsed.chat !== 'string') return null
      return parsed
    } catch {
      return null
    }
  }

  /** 解掉一個 session 的綁定。回傳「本來有沒有」。 */
  async unbindSession(sessionId) {
    const id = requireSessionId(sessionId)
    const before = await this.readSession(id)
    await rm(this.resolveWithin(SESSIONS_DIR, `${id}.json`), { force: true })
    // 街那層的指標一起收掉（不在街裡＝沒有東西可收，不算錯）。
    await this.removeStreetBinding(id).catch(() => false)
    if (before !== null && typeof before.room === 'string' && before.room !== '') {
      await this.unlinkRoomSession(before.character, before.room, id)
    }
    return before !== null
  }

  /** 列出這間酒館所有的綁定（給「這份對話接的是哪個 session」的反查用）。 */
  async listSessionBindings() {
    const dir = this.dir(SESSIONS_DIR)
    const files = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json')).sort()
    const bindings = []
    for (const file of files) {
      const record = await this.readSession(file.slice(0, -'.json'.length))
      if (record !== null) bindings.push(record)
    }
    return bindings
  }

  /**
   * 重建 session 對照表（`.sessions/`）。
   *
   * **兩個來源，優先用房間那一側**：
   *   1. `room.json.sessions`（房間 → session；2.8 之後的真相）——它涵蓋
   *      **所有成員**，不只房主；多人房間的其他角色只能從這裡救回來。
   *   2. `chat.jsonl` 標頭（`chat_metadata.dsh_session_id`）——舊房間的修復麵包屑，
   *      只救得回**房主**那一個 session。
   *
   * 兩個都沒有就跳過（那間房沒有 session，仍然可以看歷史）。
   *
   * @returns 重建了幾筆。
   */
  async rebuildSessionBindings() {
    const chats = await this.listAllRooms()
    let rebuilt = 0
    for (const chat of chats) {
      const info = await this.readRoom(chat.host || chat.character, chat.room)
      const sessions =
        info.sessions !== null && typeof info.sessions === 'object' && !Array.isArray(info.sessions)
          ? info.sessions
          : {}
      const seen = new Set()
      for (const [character, sessionId] of Object.entries(sessions)) {
        if (typeof sessionId !== 'string' || SAFE_SESSION_ID.test(sessionId) === false) continue
        await this.bindSession(sessionId, { character, room: chat.room, chat: chat.name })
        seen.add(character)
        rebuilt += 1
      }
      // 房主那一格沒有房間紀錄時，才退回標頭（標頭只認得房主）。
      const host = chat.host || chat.character
      if (seen.has(host) === false) {
        const sessionId = await this.readChatSessionId(chat.character, chat.room)
        if (sessionId === null) continue
        await this.bindSession(sessionId, { character: host, room: chat.room, chat: chat.name })
        rebuilt += 1
      }
    }
    return rebuilt
  }

  /**
   * 讀一份對話的標頭，取出它綁的 session id。
   *
   * 只讀第一行——對話檔可能很大，沒有理由為了看標頭把整個檔案讀進來。
   */
  async readChatSessionId(character, chat) {
    const who = requireId(character, '角色 id')
    // 「chat」可能是房間 id 或顯示名稱（相容期）。找不到就回 `null`——**fail-soft**：
    // 這一支的用途是「盡量把索引長回來」，不是「檢查使用者有沒有弄錯」。
    let room
    try {
      room = await this.resolveRoom(who, chat)
    } catch (error) {
      return null
    }
    try {
      const handle = await open(join(this.roomDir(who, room), CHAT_FILE), 'r')
      try {
        const buffer = Buffer.alloc(64 * 1024)
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
        const firstLine = buffer.subarray(0, bytesRead).toString('utf8').split('\n', 1)[0]
        const header = JSON.parse(firstLine)
        const id = header?.chat_metadata?.dsh_session_id
        return typeof id === 'string' && SAFE_SESSION_ID.test(id) ? id : null
      } finally {
        await handle.close()
      }
    } catch {
      return null
    }
  }

  /**
   * 把 session id 寫進對話檔的標頭行。
   *
   * 標頭是檔案的第一行，改它就得重寫整個檔案。這裡用「讀進來、換掉第一行、
   * 原子寫回」——對話檔是 append-only，所以這不會打亂後面任何一則訊息。
   *
   * @returns 有沒有改到東西。
   */
  async stampChatSessionId(character, chat, sessionId) {
    const id = requireSessionId(sessionId)
    return this.writeChatSessionId(character, chat, id)
  }

  /**
   * 把對話檔標頭裡的 session id **拿掉**（搬家時用，2.26）。
   *
   * 為什麼要拿掉：`rebuildSessionBindings` 會用這個標頭把綁定救回來。
   * 房子搬了、舊 session 已經作廢，標頭還留著的話，下一次「重建」就會把它
   * 復活——然後開房間又會把舊資料夾建回來。
   *
   * @returns 有沒有改到東西。
   */
  async clearChatSessionId(character, chat) {
    return this.writeChatSessionId(character, chat, '')
  }

  /**
   * `stampChatSessionId` 與 `clearChatSessionId` 共用的那一段。
   *
   * @param sessionId - 合法的 session id，或空字串＝把 `chat_metadata.dsh_session_id` 刪掉。
   */
  async writeChatSessionId(character, chat, sessionId) {
    const who = requireId(character, '角色 id')
    const id = typeof sessionId === 'string' ? sessionId : ''
    // 「chat」現在可能是房間 id，也可能是顯示名稱（相容期，同 `resolveRoom`）。
    // 找不到就回 `false`——**維持原本的 fail-soft**：這一步是加分項，
    // 不該讓 `session.bind` 整個失敗（以前是「檔案讀不到就回 false」）。
    let room
    try {
      room = await this.resolveRoom(who, chat)
    } catch (error) {
      return false
    }
    const path = join(this.roomDir(who, room), CHAT_FILE)

    let raw
    try {
      raw = await readFile(path, 'utf8')
    } catch {
      return false
    }
    const newline = raw.indexOf('\n')
    if (newline < 0) return false

    let header
    try {
      header = JSON.parse(raw.slice(0, newline))
    } catch {
      return false
    }
    if (header === null || typeof header !== 'object' || Array.isArray(header)) return false
    const metadata = header.chat_metadata !== null && typeof header.chat_metadata === 'object' ? header.chat_metadata : {}
    const before = typeof metadata.dsh_session_id === 'string' ? metadata.dsh_session_id : ''
    if (before === id) return false
    if (id === '') {
      const next = { ...metadata }
      delete next.dsh_session_id
      header.chat_metadata = next
    } else {
      header.chat_metadata = { ...metadata, dsh_session_id: id }
    }

    await atomicWrite(path, `${JSON.stringify(header)}${raw.slice(newline)}`)
    return true
  }

  /* ------------------------------ 插圖 ------------------------------ */

  /**
   * 某個實體的插圖狀態（清單 + 目前的主圖）。
   * @param kind - `character` / `worldbook` / `chat` / `tavern`
   * @param id - 人物卡／世界書的檔名；對話是 `角色/對話名`；`tavern` 省略
   * @param prefetched - 已經讀好的 `tavern.json`（批次列舉時避免每個實體重讀一次）
   */
  async describeEntityAssets(kind, id, prefetched) {
    const owner = parseAssetOwner(kind, id)
    const settings = prefetched === undefined ? await this.readSettings() : prefetched
    const described = await describeAssets(this.root, kind, owner, settings)
    /**
     * **PNG 卡本身就是她的立繪**：沒有另外的插圖時，卡片那張圖就是頭像／海報。
     *
     * 做法是把卡片當成一個「虛擬的插圖項目」加進清單（`source: 'card'`）——
     * 客戶端不必為了 PNG 卡多一條路徑，`findAssetUrl(assets, primary)` 直接就能用。
     *
     * ⚠️ 它**只加在後面**：`items` 的順序就是「檔名排序」，而 `pickPrimary` 在沒有指定
     * 主圖時取第一張——所以既有插圖永遠優先，卡片只是後備（使用者上傳了圖就以圖為準）。
     * 也因為它不是真的插圖，客戶端**不給刪**（`source: 'card'`）。
     */
    const items = described.items.slice()
    if (kind === 'character') {
      const found = await this.cardFileOf(owner.id)
      if (found !== null && found.ext === 'png') {
        const name = cardAssetName(owner.id)
        if (!items.some((item) => item.name === name)) {
          const info = await stat(this.resolveWithin('characters', found.file)).catch(() => undefined)
          items.push({
            name,
            bytes: info === undefined ? 0 : info.size,
            mtimeMs: info === undefined ? 0 : info.mtimeMs,
            url: cardUrl(owner.id),
            source: 'card',
          })
        }
      }
    }
    // 對外只回面板要用的：清單、主圖、擁有者名稱（主圖設定需要它當 key）。
    const primary =
      described.primary === null && items.length > 0 ? items[0].name : described.primary
    // `notes`（`art/notes.json` 的描述）要一起回去：模型與 `image` 節點靠它挑圖。
    return { items, primary, owner: described.name, notes: described.notes }
  }

  /**
   * 指定某個實體的主圖。
   * @param name - 檔名（必須是這個實體現有的圖）
   * @returns 更新後的 `tavern.json`
   */
  async setPrimaryAsset(kind, id, name) {
    await this.ensure()
    const owner = parseAssetOwner(kind, id)
    const listed = await this.describeEntityAssets(kind, id)
    if (!listed.items.some((item) => item.name === name)) {
      throw new Error(`這個實體沒有這張圖：${String(name)}`)
    }
    const current = await this.readSettings()
    const next = nextPrimaryMap(readPrimaryMap(current), kind, owner.name, name)
    return this.writeSettings({ assets: next })
  }

  /**
   * 取消指定主圖（回到「檔名排序的第一張」）。
   * @returns 更新後的 `tavern.json`
   */
  async clearPrimaryAsset(kind, id) {
    await this.ensure()
    const owner = parseAssetOwner(kind, id)
    const current = await this.readSettings()
    const next = nextPrimaryMap(readPrimaryMap(current), kind, owner.name, null)
    return this.writeSettings({ assets: next })
  }
}

/* ------------------------------ 卡片信封 ------------------------------ */

/** 從 `{spec, data}` 信封取出卡片資料；不是信封就原樣回傳。 */
/**
 * 兩張卡的**資料**是不是同一份（鍵的順序不算不同）。
 *
 * ⚠️ 用逐字比對而不是版本號：版本號要我們自己維護，而且使用者手改了內容之後
 * 版本號還是舊的 ⇒ 會被誤判成原版而被蓋掉。這一條是「沒改過才升級」的判斷依據
 * （跟 `seedFormatBook` 同一條規矩）。
 */
export function sameCardData(left, right) {
  const stable = (value) => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']'
    const keys = Object.keys(value).sort()
    return '{' + keys.map((key) => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}'
  }
  return stable(left) === stable(right)
}

export function unwrapCard(parsed) {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const data = parsed.data
  if (typeof parsed.spec === 'string' && data !== null && typeof data === 'object' && !Array.isArray(data)) {
    return { ...data }
  }
  return { ...parsed }
}

/** 包成 SillyTavern 相容信封（v2：最通用的版本）。 */
export function toCardEnvelope(card) {
  return { spec: 'chara_card_v2', spec_version: '2.0', data: { ...card } }
}

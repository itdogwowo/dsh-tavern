/**
 * dsh-tavern 的 **Agent 面**。
 *
 * ────────────────────────────────────────────────────────────────────────
 * 這一面跟前兩面（宿主半、瀏覽器半）最大的不同：**它只在 preset 裡面跑**。
 *
 *   ~/.dsh/.agent-presets/dsh-tavern/agent.cordis.yml
 *     - id: tavern-agent
 *       name: '<絕對路徑>/lib/agent.js'
 *
 * 所以它**不在 `dsh web` 的啟動路徑上**——它是在「有人用酒館模式開一個對話」
 * 的時候才被載入的。這一面的程式碼壞掉，只有那個對話開不起來，DSH 本身沒事。
 * 風險比另外兩面低一個數量級，所以**能放這裡的東西就不要放宿主半**。
 * ────────────────────────────────────────────────────────────────────────
 *
 * 它做的事只有一件：**在每一次模型請求之前，回答「這個 session 是誰」。**
 *
 *   dsh-agent-loop 的 preStep
 *     └─ ctx.systemPrompt.assemble()
 *          └─ 我們註冊的 provider 被呼叫，收到 { agent }
 *               └─ 讀角色卡 → 回傳全文 → 那就是這個 session 的系統提示
 *
 * 為什麼可以是動態的：`PromptSection.text` 的型別是
 * `string | ((context: AssembleContext) => string)`——**每次組裝時才呼叫**
 * （`dsh-system-prompt/lib/types/index.d.ts:60`）。
 *
 * 為什麼這比「每個角色寫一個 preset 檔」好：
 *   - 一份 preset 服務所有角色，而且**永遠不用改寫**（沒有世代洩漏的問題）
 *   - **改了卡片，下一輪就生效**——跟 SillyTavern 一樣（它也是每輪重讀卡片）
 *   - 模式選單只多一筆「酒館模式」，不是每個角色一筆
 *
 * @module dsh-tavern/agent
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { collectLore, groupByPosition, prependLore, textOfEntries, textOfMessages } from './worldbook.js'
import { resolveSamplers, samplerRequestFields } from './samplers.js'
import { RENDER_MODES, normalizeRender, renderDirective } from './render.js'
import {
  memoryIdFromFile,
  normalizeMemory,
  normalizeMemorySettings,
  parseMemoryFile,
  renderMemoryByPosition,
} from './memory.js'
import { readVectorConfig, retrieveContext } from './vector.js'
import { readCardFromPng } from './pngcard.js'
import { normalizeState, stateBrief } from './state.js'
import { gameBrief, normalizeGame } from './game.js'
import { normalizeStory, storyBrief } from './story.js'

/** 這一面的版本標記，跟另外兩面分開（三面各自演化）。 */
export const AGENT_BUILD = 'tavern-agent-2.33.0'
/** Cordis 外掛名。 */
export const name = 'dsh-tavern-agent'

/**
 * 我們需要的服務。
 *
 * `systemPrompt` 對這一面是**硬依賴**——沒有它，這一面存在的理由就消失了。
 * 所以照 Cordis 的正規做法放進 `inject`（而不是 `ctx.get()`）。
 */
export const inject = ['systemPrompt']

/**
 * 提示詞變數的名字。
 *
 * ⚠️ **這是整個設計裡最容易踩的坑**：`renderPrompt` 對**任何**它不認得的
 * `{{...}}` 直接丟錯，而且 `dsh-system-prompt/README.md:173` 明講
 * 「沒有跳脫字面大括号的語法」。而角色卡裡到處都是 `{{char}}` 和 `{{user}}`。
 *
 * 解法就是這裡：**卡片放進變數**，section 只寫 `{{tavern_card}}`。
 * 替換進去的值不會再被掃描一次（`lib/index.js:171-172`），所以卡片裡的
 * 大括号安全。這一條在 `test-agent.mjs` 有一條測試專門餵含 `{{char}}` 的卡。
 */
const CARD_VARIABLE = 'tavern_card'

/** section 的名字。用 `:` 分命名空間，避免跟別人的 section 撞名。 */
const CARD_SECTION = 'tavern:card'

/**
 * 卡片快取：檔案路徑 → `{ stamp, text }`。
 *
 * 為什麼要有它：provider 是**同步**的（`lib/index.js:336-343` 直接呼叫，沒有 await），
 * 所以只能 `statSync` ＋ `readFileSync`。快取避免「同一個檔案每一輪都重新解析」。
 *
 * ⚠️ 這**不是**「快取起來就不再看」：每一輪都還是會 `statSync` 比對 mtime，
 * 不一樣就重讀。所以改了卡片下一輪就生效（mtime 只在真的改動時變）。
 * 命中率在實際使用中接近 100%，而沒命中的成本只是一次 `statSync`（微秒級）。
 */
const cache = new Map()

/** 世界書的快取：檔案路徑 → `{ stamp, data }`（`data` 是 `null` ＝ 不像世界書）。 */
const bookCache = new Map()

/** 快取上限：避免使用者逛過幾百張卡之後記憶體一直長。 */
const CACHE_LIMIT = 128

/** 沒設定時的使用者名稱。SillyTavern 的 `{{user}}` 對應到這個。 */
const DEFAULT_USER = '你'

/** 對照表所在的資料夾名（跟 `lib/workspace.js` 的 `SESSIONS_DIR` 必須一致）。 */
const SESSIONS_DIR = '.sessions'

/** 讀 `<dir>/.sessions/<id>.json`；讀不到／壞掉回 `null`。 */
function readBindingFile(root, sessionId) {
  try {
    const parsed = JSON.parse(readFileSync(join(root, SESSIONS_DIR, `${sessionId}.json`), 'utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed
  } catch (error) {
    return null
  }
}

/**
 * 從 Agent 身上找出「這個 session 是哪一間酒館的哪個角色」。
 *
 * ────────────────────────────────────────────────────────────────────────
 * 兩種佈局（2.26 起）：
 *
 *   **A. 住在酒館街裡（新的預設）**
 *      `session.header.cwd` ＝**街**（`<街>`），所有酒館共用一個 `cwd`——這是
 *      「一個工作區」唯一可行的做法（DSH 的工作區判定是 `cwd` 完全相等）。
 *      所以「哪一間酒館」不再能從 `cwd` 推出來，改成讀街那層的指標：
 *        `<街>/.sessions/<sessionId>.json` → `{ tavern: '<slug>' }`
 *      酒館根目錄 ＝ `<街>/taverns/<slug>`；完整綁定在
 *        `<酒館>/.sessions/<sessionId>.json`（真相）。
 *      街外匯入的酒館記的是絕對路徑 `{ tavernPath }`。
 *
 *   **B. 舊佈局（沒有設定過街）**
 *      `cwd` ＝酒館資料夾，直接讀 `<cwd>/.sessions/<sessionId>.json`。
 *
 *   兩個資訊的來源都沒有變：`SessionHeader.cwd` 是 DSH 給的（不可變），
 *   綁定是酒館開對話時寫下的（`lib/workspace.js` 的 `bindSession`）。
 *
 * ⚠️ 這一條在**每一次模型請求**裡被呼叫，所以：
 *   - 全部同步（provider 不能 await）
 *   - 任何一步失敗都**回 null**，不丟錯
 * ────────────────────────────────────────────────────────────────────────
 *
 * @param agent - `AssembleContext.agent`（可能沒有，例如診斷用的組裝）。
 * @returns `{ root, character, room, chat }`，或 `null`。
 */
export function resolveBinding(agent) {
  const sessionId = typeof agent?.id === 'string' ? agent.id : ''
  if (sessionId === '') return null
  const cwd = typeof agent?.session?.header?.cwd === 'string' ? agent.session.header.cwd : ''
  if (cwd === '') return null

  const street = readBindingFile(cwd, sessionId)
  if (street === null) return null

  /**
   * 街那層的指標：`tavern`（住街裡）或 `tavernPath`（匯入的）。兩個都沒有
   * ＝舊佈局，`cwd` 就是酒館資料夾。
   */
  const hasTavern = typeof street.tavern === 'string' && street.tavern !== ''
  const slug = hasTavern && !/[\\/]/.test(street.tavern) ? street.tavern : ''
  // `tavern` 有值卻帶了路徑分隔符 ⇒ 壞掉的綁定，不要退回「cwd＝酒館」硬猜。
  if (hasTavern && slug === '') return null
  const external = typeof street.tavernPath === 'string' && street.tavernPath !== '' ? street.tavernPath : ''
  const root = slug !== '' ? join(cwd, 'taverns', slug) : external !== '' ? external : ''

  if (root === '') {
    if (typeof street.character !== 'string' || street.character === '') return null
    // `room` 是新的（房間＝資料夾），`chat` 是舊的（對話＝一個檔）。兩個都帶出去：
    // 客戶端切換的過程中舊綁定還在，認不得的那個會是 undefined。
    return { root: cwd, character: street.character, room: street.room, chat: street.chat }
  }

  // 酒館自己那一份是真相；街那層只是指標（找不到就退回指標上的欄位）。
  const own = readBindingFile(root, sessionId)
  const source = own !== null ? own : street
  if (typeof source.character !== 'string' || source.character === '') return null
  return { root, character: source.character, room: source.room, chat: source.chat }
}

/**
 * 決定「這個 session 要讀哪一張卡」。
 *
 * 優先序：
 *   1. **session 的綁定**（`<cwd>/.sessions/<id>.json`）——正常情況走這條，
 *      所以一份 preset 服務所有角色，而且每份對話記得自己是誰。
 *   2. **preset 那一列的 `card` 設定**——退路。給「還沒綁定的 session」
 *      （例如使用者直接在 DSH 開一個酒館模式的空白 session）一個能用的身分。
 *
 * @returns 卡片的絕對路徑，或 `''`（兩個都沒有）。
 */
export function resolveCardFile(agent, fallbackCard) {
  const binding = resolveBinding(agent)
  if (binding !== null) {
    /**
     * ⚠️ **`.json` 與 `.png` 都是卡**（PNG 卡的提示詞住在 `ccv3`／`chara` 區塊）。
     *
     * 以前這裡寫死 `.json`，於是「預設的老闆娘」與所有匯入的 PNG 卡在 Agent 面
     * **讀不到提示詞**——畫面一切正常，模型卻只拿到一段空白的人格。
     * 同名時 `.json` 優先（與 `TavernWorkspace.cardFileOf` 同一條規矩）。
     */
    const dir = join(binding.root, 'characters')
    const json = join(dir, `${binding.character}.json`)
    if (existsSync(json)) return json
    const png = join(dir, `${binding.character}.png`)
    if (existsSync(png)) return png
    return json
  }
  return typeof fallbackCard === 'string' ? fallbackCard : ''
}

/**
 * 讀酒館 `tavern.json`（**每次重讀，不快取**）。
 *
 * 卡片路徑固定是 `<酒館>/characters/<id>.json`，所以 `tavern.json` 就在上一層。
 * 讀不到、壞掉、或不是物件都回**空物件**——**不丟錯**：這些設定不該有辦法讓
 * 一整輪對話失敗。
 *
 * ⚠️ **`dirname` 一定要是 import 進來的那一個**（2.6.47 修）。它以前不在
 * `node:path` 的解構清單裡，於是這支函式**每一次都丟 `ReferenceError`**、
 * 被底下的 `catch` 吃掉、永遠回空字串——整條 `tavern.json` 的讀取路徑都是死的，
 * 而 `node --check` 看不出來（那是執行期才爆）。改這一帶之前先看
 * `test-agent.mjs` 第 10、11 節。
 *
 * ⚠️ **刻意不快取**（跟卡片、世界書不一樣）。理由：
 *   1. 這個檔案 < 1KB，`readFileSync` ＋ `JSON.parse` 是微秒級，而它一輪被讀
 *      幾次（persona／店規／工具等級／生成參數）——加起來遠小於一次 `statSync`
 *      之外的任何成本，更不用說跟一次模型呼叫比。
 *   2. 快取鍵只能是「路徑 ＋ mtime」，而 **mtime 的解析度比「使用者按兩次儲存」
 *      還粗**：同一毫秒內寫兩次會拿到舊的內容。那個 bug 的症狀是「改了設定，
 *      這一輪沒生效、下一輪才生效」——最難診斷的那一種。
 *   3. 卡片與世界書值得那樣的取捨（它們可能很大）；這一支不值得。
 */
function tavernJson(cardFile) {
  return readJsonObject(join(dirname(cardFile), '..', 'tavern.json'))
}

/** 讀酒館裡的一個字串欄位（沒有／型別不對／只有空白都當作沒有）。 */
function tavernField(cardFile, key) {
  const value = tavernJson(cardFile)[key]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 讀一個 JSON 檔並保證拿到物件（讀不到／壞掉／是陣列都回空物件）。
 *
 * 這是 `tavernJson` 與 `roomJson` 共用的那一行——**永遠不丟錯**，
 * 因為呼叫它的地方都在每一次模型請求的路徑上。
 */
function readJsonObject(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && Array.isArray(parsed) === false ? parsed : {}
  } catch (error) {
    return {}
  }
}

/** `{{user}}` 要換成什麼。 */
function tavernUserName(cardFile) {
  return tavernField(cardFile, 'userName')
}

/**
 * `{{char}}` 要換成什麼（v3 的 `nickname` 優先，留空才退回 `name`）。
 *
 * 抽成純函式是為了**一份真相**：`renderCard` 與 `tavernExtras` 兩邊都要這個值，
 * 各自算一次的話，改了一邊就會出現「同一份提示詞裡兩個名字不一樣」。
 */
export function charNameOf(card) {
  return field(card, 'nickname') || field(card, 'name') || '角色'
}

/** `{{user}}` 要換成什麼（留空 → `DEFAULT_USER`，也就是「你」）。 */
export function userNameOf(userName) {
  return typeof userName === 'string' && userName.trim() !== '' ? userName.trim() : DEFAULT_USER
}

/**
 * 這一間酒館的**回覆格式指令**（`<酒館>/render.json` → 提示詞）。
 *
 * ────────────────────────────────────────────────────────────────────────
 * ⚠️ **這是「指定」而不是「解碼」，而它以前完全不存在。**
 *
 * 客戶端早就有 `parseStructuredLine`／`parseMarkedRegions`（讀得懂結構化的一行
 * 與標記），但**沒有任何一份提示詞告訴模型要那樣寫**——所以實際跑起來永遠是
 * 「模型寫小說 → 我們在後面猜」，而 `choices`／`data`／`thought` 這些 kind
 * 一次都沒有出現過。`docs/reply-format.md` §1 寫的是「結構化是主線」，
 * 這一支就是那條主線的前半段。
 *
 * ⚠️ **`plain` 模式回空字串**——那時提示詞一個字都不加，與以前一字不差。
 * 這條是「既有對話的行為不變」的實作方式，不要改成「plain 也講一句」。
 *
 * ⚠️ 讀不到 `render.json` ⇒ 走預設（＝`plain`）⇒ 回空字串。**不丟錯**：
 * 格式設定壞掉不該讓一輪對話失敗。
 * ────────────────────────────────────────────────────────────────────────
 *
 * @param cardFile - 拿來找酒館資料夾（卡片在 `characters/` 底下）。
 * @returns 一段提示詞文字，或 `''`。
 */
export function renderDirectiveFor(cardFile, modeOverride) {
  try {
    const raw = readJsonObject(join(dirname(cardFile), '..', 'render.json'))
    const render = normalizeRender(raw).render
    /**
     * ⚠️ **房間層只蓋「模式」**（2.18）：標記／引號／括號是「這間店怎麼讀訊息」的
     * 定義，分散到每一間房會讓同一句話在 A 房是台詞、B 房是旁白。房間能決定的是
     * 「這一場要不要用格式」以及用哪一種。
     *
     * 不認得的值（舊檔／手改打錯）一律當「沒有指定」——落回酒館那一層。
     */
    if (RENDER_MODES.includes(modeOverride)) render.mode = modeOverride
    return renderDirective(render)
  } catch (error) {
    return ''
  }
}

/**
 * 這一間酒館額外要帶進去的兩段：**你是誰（persona）** ＋ **這間店的規則**。
 *
 * 兩者都**接在角色卡後面**，不是取代它。使用者要的是「按預設就好，只要讓用戶能設」
 * ——所以它們留空時回空字串，提示詞與以前一字不差。
 *
 * ⚠️ **這兩段也要跑一次 `substitute`**（2.6.47 修）。以前沒有，於是同一份提示詞裡
 * 卡片被換、這兩段沒被換，最明顯的就是**標題本身**——`# 關於 {{user}}` 原樣送到
 * 模型。使用者自己在 persona 裡寫 `{{char}}` 也一樣：卡片的會被換、他的不會。
 *
 * @param cardFile - 拿來找 `tavern.json`（它就在上一層）。
 * @param names - `readCardNames()` 的那一組名字；**不要在這裡自己算**。
 */
function tavernExtras(cardFile, names) {
  const persona = tavernField(cardFile, 'userPersona')
  const rules = tavernField(cardFile, 'tavernPrompt')
  if (persona === '' && rules === '') return ''

  const sub = (text) => substitute(text, names.charName, names.user)
  const parts = []
  if (persona !== '') parts.push(sub('# 關於 {{user}}\n' + persona))
  if (rules !== '') parts.push(sub('# 這間店的規則\n' + rules))
  return parts.join('\n\n')
}

/**
 * 讀一間房（`chats/<角色>/<roomId>/room.json`）。
 *
 * 房間的設定**蓋過**酒館的——這是「有些設定適合精細化設定而不適合全域設定」的落地。
 * `allowTools` 用 `inherit` 表示「聽酒館的」（房間的預設值），其餘值才是這間房自己的選擇。
 *
 * ⚠️ 讀不到一律回**空物件**（**不丟錯**）：房間設定不該有辦法讓一整輪對話失敗。
 * 而且綁定可能還是舊形狀（只有 `chat`），那就當作「沒有房間設定」——回到酒館那一層。
 */
function roomJson(binding) {
  if (binding === null || binding === undefined) return {}
  const room = typeof binding.room === 'string' && binding.room !== '' ? binding.room : binding.chat
  if (typeof room !== 'string' || room === '') return {}
  // 2.8：房間在 `rooms/<roomId>`，**跟角色無關**（成員也可以是房主以外的角色）。
  const next = join(binding.root, 'rooms', room, 'room.json')
  if (existsSync(next)) return readJsonObject(next)
  // 遷移前／遷移失敗時的退路：舊的 `chats/<角色>/<roomId>`。
  if (typeof binding.character === 'string' && binding.character !== '') {
    const legacy = join(binding.root, 'chats', binding.character, room, 'room.json')
    if (existsSync(legacy)) return readJsonObject(legacy)
  }
  return {}
}

/** 讀一間房裡的一個字串欄位。 */
function roomField(binding, key) {
  const value = roomJson(binding)[key]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 合成角色的前綴：`__judge__`、`__sys-<節點 id>`。
 *
 * 這些不是人物卡——它們是工作流的「系統角色」（裁定者、旁白、世界反應）。
 * 一律用 `__` 開頭，是因為它不可能是使用者替角色取的名字（`requireId`
 * 允許底線，但匯入卡片時沒人會用兩個底線當前缀），而且一眼看得出來
 * 「這個 session 不是某個人物」。
 */
export const SYSTEM_ROLE_PREFIX = '__'

/**
 * 內建的系統角色卡。
 *
 * ⚠️ 它**不是**使用者的人物卡，也不會被寫進 `characters/`。它只是讓
 * 「這個 session 沒有卡片」時，系統提示不是一片空白：模型要知道自己現在
 * 是裁判／旁白，而不是某個角色。
 *
 * 使用者如果要更精細的控制，可以在 `characters/` 放一張同名（`__judge__.json`）
 * 的卡——`resolveCardFile` 會優先用它（見下面的 `isSystemRole` 判斷）。
 */
const SYSTEM_CARD = {
  name: '系統',
  system_prompt:
    '你現在是這間酒館的「系統角色」，不是任何一張人物卡。' +
    '你的工作只有一個：根據使用者的指示，產生那一輪需要的內容（旁白、規則、裁定、世界的反應…）。' +
    '不要自稱是某個人物、不要編造你沒有的工具、不要複述這段指示。',
  description: '系統角色：負責旁白、裁定與世界的反應。',
}

/** 這個角色 id 是不是合成角色（不是人物卡）。 */
export function isSystemRole(character) {
  return typeof character === 'string' && character.startsWith(SYSTEM_ROLE_PREFIX)
}

/** 把內建系統卡渲染成系統提示（給測試與 `CARD_VARIABLE` 用）。 */
export function renderSystemCard(userName) {
  return renderCard(SYSTEM_CARD, userName)
}

/**
 * 一間房的某個附屬路徑（`rooms/<room>/<name>`）。
 *
 * 跟 `roomJson` 同一條退路：2.8 以前是 `chats/<角色>/<roomId>/`。
 * 回傳的路徑**不一定存在**——呼叫端自己處理讀不到的情況。
 */
function roomAuxPath(binding, name, preferLegacy) {
  if (binding === null || binding === undefined) return ''
  const room = typeof binding.room === 'string' && binding.room !== '' ? binding.room : binding.chat
  if (typeof room !== 'string' || room === '') return ''
  const next = join(binding.root, 'rooms', room, name)
  if (preferLegacy !== true) return next
  if (existsSync(next)) return next
  if (typeof binding.character === 'string' && binding.character !== '') {
    return join(binding.root, 'chats', binding.character, room, name)
  }
  return next
}

/** 這一間房目前的狀態（讀不到＝空的狀態，不丟錯）。 */
function roomStateOf(binding) {
  const file = roomAuxPath(binding, 'state.json', true)
  if (file === '') return normalizeState({}).state
  return normalizeState(readJsonObject(file)).state
}

/** 這一間房目前的裝備／數值（讀不到＝空的遊戲資料，不丟錯）。 */
function roomGameOf(binding) {
  const file = roomAuxPath(binding, 'game.json', true)
  if (file === '') return normalizeGame({}).game
  return normalizeGame(readJsonObject(file)).game
}

/** 這一間房目前的劇本（讀不到＝空的劇本，不丟錯）。 */
function roomStoryOf(binding) {
  const file = roomAuxPath(binding, 'story.json', true)
  if (file === '') return normalizeStory({}).story
  return normalizeStory(readJsonObject(file)).story
}

/** 房間插圖的資料夾（`rooms/<room>/art`，舊佈局有退路）。 */
function roomArtDir(binding) {
  return roomAuxPath(binding, 'art', true)
}

/**
 * 這一間房可以放進對話的圖片清單（給模型看）。
 *
 * 描述來自 `art/notes.json`（可選、手改）；沒有描述就只列檔名——模型至少
 * 知道有這張圖，而檔名本身通常就是線索。
 *
 * @returns 提示詞片段；沒有圖時回 `''`（呼叫端就不注入）。
 */
function roomArtCatalog(binding) {
  const dir = roomArtDir(binding)
  if (dir === '') return ''
  let names
  try {
    names = readdirSync(dir)
      .filter((name) => /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name))
      .sort((left, right) => left.localeCompare(right, 'zh-Hant'))
  } catch (error) {
    return ''
  }
  if (names.length === 0) return ''
  const notes = readJsonObject(join(dir, 'notes.json'))
  const rows = names.slice(0, 60).map((name) => {
    const note = typeof notes[name] === 'string' ? notes[name].trim() : ''
    return note === '' ? `- ${name}` : `- ${name}：${note}`
  })
  return [
    '# 這一場可以放的圖',
    ...rows,
    '',
    '要放圖時在回覆裡寫 [[img:檔名]]（要含副檔名；只可以用上面列出來的檔名）。',
    '**由你自己判斷**：只有當這一輪的場景、情緒或動作真的適合時才放；不需要就不要放，也不要每句都放。',
  ].join('\n')
}

/**
 * 這一輪要接在最新使用者訊息前面的「現場」。
 *
 * 兩個東西：
 *   1. **這個角色現在的狀態**（`state.json`）——只有人物卡角色才有；
 *      合成角色由客戶端的節點提示詞自己帶（裁定者要看全部角色，不是自己）。
 *   2. **房間圖片清單**——讓模型知道什麼時候可以放圖。
 *
 * ⚠️ 為什麼不進系統提示：狀態每一輪都可能被裁定節點改。塞進系統提示會讓
 *    KV 快取的前綴每輪失效（見 `roomMemories` 上面那一大段說明）。
 */
function roomContextTail(binding) {
  if (binding === null || binding === undefined) return ''
  const parts = []
  /**
   * 劇本層（2.31）：角色只看到「這一幕的目標」，系統角色看到導演版
   * （梗概、節拍、備註）。跟 state／game 一樣接在最新訊息前面，不進系統提示，
   * 免得每一輪都讓 KV 快取的前綴失效。
   */
  const story = storyBrief(roomStoryOf(binding), { director: isSystemRole(binding.character) })
  if (story !== '') parts.push(story)
  if (isSystemRole(binding.character) === false) {
    const brief = stateBrief(roomStateOf(binding), { card: binding.character })
    if (brief !== '') parts.push(brief)
    /**
     * 裝備／數值（2.28）：跟狀態同一條路（接在最新訊息前面）。
     * 它是「現在」而不是「這一場的氣氛」，所以緊接在狀態後面。
     */
    const sheet = gameBrief(roomGameOf(binding), { card: binding.character })
    if (sheet !== '') parts.push(sheet)
  }
  const art = roomArtCatalog(binding)
  if (art !== '') parts.push(art)
  return parts.join('\n\n')
}

/**
 * 從 `{ spec, spec_version, data }` 信封取出卡片本體。
 *
 * 跟 `lib/workspace.js` 的 `unwrapCard()` 同一個規則，但這裡刻意**不 import 它**
 * ——Agent 面是獨立的一面，不該為了三個欄位把整個資料層拉進來
 * （也讓它可以被單獨測試）。
 */
function unwrapCard(parsed) {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const data = parsed.data
  if (data !== null && typeof data === 'object' && Array.isArray(data) === false) return data
  return parsed
}

/** 安全地取一個字串欄位（缺欄位、型別錯、只有空白都當作沒有）。 */
function field(card, key) {
  const value = card[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : ''
}

/**
 * 把 `{{char}}` / `{{user}}` 換掉。
 *
 * SillyTavern 的巨集比這個多得多（`{{persona}}`、`{{scenario}}`…），
 * 但那些是**它自己的模板系統**在送出去之前處理的。我們只做這兩個，
 * 因為它們是角色卡裡最常見、而且**不換掉整張卡就讀不通**的兩個。
 *
 * 刻意**不支援**其他巨集：認不得的就原樣留著，讓使用者看得見，
 * 而不是被我們默默吃掉。
 */
function substitute(text, charName, userName) {
  return text.replace(/\{\{char\}\}/gi, charName).replace(/\{\{user\}\}/gi, userName)
}

/**
 * 把一張卡組成系統提示的文字。
 *
 * **欄位順序照 SillyTavern 的預設 Prompt Manager 順序**（`openai.js` 的
 * `promptManagerDefaultPromptOrder`）：main → description → personality →
 * scenario → dialogueExamples。理由不是崇拜它，是那個順序是**被驗證過的**
 * ——社群調出來的最佳順序，我們沒有理由自己發明一套。
 *
 * @param card - 卡片本體（已經過 `unwrapCard`）。
 * @param userName - `{{user}}` 要換成什麼。
 * @returns 要當成系統提示的文字。
 */
export function renderCard(card, userName) {
  // v3 的 `nickname` **優先**：規格說 `{{char}}` 應該替換成它而不是 `name`
  // （`name` 是這張卡的標題，`nickname` 是店裡的人怎麼叫她）。留空就退回 `name`，
  // 所以 v2 的卡片行為完全不變。
  // ⚠️ 這兩個名字走 `charNameOf`／`userNameOf`——`tavernExtras` 用的是同一組，
  //    抄一份在這裡就會出現「同一份提示詞裡兩個名字不一樣」。
  const charName = charNameOf(card)
  const user = userNameOf(userName)
  const sub = (text) => substitute(text, charName, user)

  const blocks = []

  // 1. 主提示。SillyTavern 的預設就是這一句；卡片自己有 system_prompt 就整段取代它
  //    （ST 的 `prefer_character_prompt` 預設開啟，行為是「取代」不是「附加」）。
  const cardSystem = field(card, 'system_prompt')
  blocks.push(
    sub(cardSystem !== '' ? cardSystem : "Write {{char}}'s next reply in a fictional chat between {{char}} and {{user}}."),
  )

  // 2-4. 卡片的三個主要欄位。ST 送出去的是**原文**，沒有加任何標題或包裝；
  //      但那是因為它把每個欄位當成獨立的 system 訊息送。
  //      我們只有一條系統提示，所以需要標題把段落分開——這是**為了合併而加的**，
  //      不是抄錯。
  const description = field(card, 'description')
  if (description !== '') blocks.push('# 人設\n' + sub(description))

  const personality = field(card, 'personality')
  if (personality !== '') blocks.push('# 性格\n' + sub(personality))

  const scenario = field(card, 'scenario')
  if (scenario !== '') blocks.push('# 場景\n' + sub(scenario))

  // 5. 對話示範。ST 把它切成 `<START>` 區塊、每行變成一條 system 訊息並跳過第一行；
  //    我們是純文字，所以只做「跳過第一行」那件事的等價處理：
  //    第一行慣例上是「This is how X should talk」的說明，不是示範本身。
  const example = field(card, 'mes_example')
  if (example !== '') blocks.push('# 對話示範\n' + sub(stripExampleHeaders(example)))

  // 6. 開場白。
  //
  // ⚠️ 這一條是**我們的模型跟 ST 不一樣**的地方，必須誠實標記：
  //    ST 把 first_mes 當成對話的第 0 則訊息（角色說的），跟著歷史一起送進去，
  //    所以模型知道「我剛剛講過這句」。但 DSH 的 `session.prompt()` **只能加
  //    使用者訊息**，加不了「角色說過的話」。
  //    所以我們把它寫進系統提示，讓模型知道自己的開場白是什麼。
  const firstMes = field(card, 'first_mes')
  if (firstMes !== '') blocks.push('# 你對使用者說的第一句話\n' + sub(firstMes))

  return blocks.join('\n\n')
}

/** 去掉 `mes_example` 裡慣例性的說明行（ST 也是跳過第一行）。 */
function stripExampleHeaders(example) {
  const lines = example.split(/\r?\n/)
  if (lines.length > 1 && /^\s*<START>\s*$/i.test(lines[0]) === false) {
    const looksLikeHeader = /^\s*(this is how|以下是|底下是)/i.test(lines[0])
    if (looksLikeHeader) return lines.slice(1).join('\n').trim()
  }
  return example
}

/**
 * 讀一張卡，必要時重讀。
 *
 * @param file - 卡片 JSON 的**絕對路徑**。
 * @param userName - 給 `{{user}}` 用。
 * @returns 卡片文字；讀不到時回空字串（**不丟錯**）。
 *
 * 為什麼讀不到不丟錯：provider 是在**每一次模型請求**裡被呼叫的。
 * 在這裡丟錯等於「卡片檔被搬到別的地方 → 每一輪都失敗」，而且錯誤會以
 * 很難懂的形式冒出來。回空字串的話，section 是空的、系統提示只剩我們的
 * 最小內容，對話仍然可以繼續，而且使用者看得見「角色不見了」。
 *
 * ⚠️ **快取鍵要連名字一起比**（2.6.47 修）。`{{user}}` 是**渲染出來的內容**，
 * 所以「名字」是這份快取的一部分。以前只比 `mtime`，於是使用者在 ⚙️ 設定
 * 改了自己的名字之後，卡片**不會重畫**——症狀是「改了名字，提示詞裡還是舊的」，
 * 而且只有去動卡片檔（或重啟）才會好。`renderCard` 的結果同時取決於
 * (檔案內容, userName)，快取鍵就必须是那兩個。
 */
export function readCard(file, userName) {
  if (typeof file !== 'string' || file === '') return ''
  const user = userNameOf(userName)
  let stamp
  try {
    stamp = statSync(file).mtimeMs
  } catch (error) {
    cache.delete(file)
    return ''
  }
  const hit = cache.get(file)
  if (hit !== undefined && hit.stamp === stamp && hit.user === user) return hit.text

  let card = null
  let text = ''
  try {
    const bytes = readFileSync(file)
    card = unwrapCard(/\.png$/i.test(file) ? readCardFromPng(bytes).card : JSON.parse(bytes.toString('utf8')))
    text = renderCard(card, user)
  } catch (error) {
    // 壞掉的 JSON 也算「這個檔案現在不能用」，但下一次 mtime 一變就會重試。
    card = null
    text = ''
  }
  if (cache.size >= CACHE_LIMIT) cache.clear()
  cache.set(file, { stamp, user, text, card })
  return text
}

/**
 * 這一輪的兩個名字（`{{char}}` 與 `{{user}}` 各要換成什麼）。
 *
 * 為什麼要一起拿：`renderCard`、`tavernExtras`、房間的「這一場」三段都要這兩個值。
 * 各自從卡片檔算一次的話，同一份提示詞裡就可能出現兩個不同的名字。
 *
 * ⚠️ 走 `readCard` 的**同一份快取**，所以不會多讀一次檔。回傳的一定是
 * 跟 `readCard(file, userName)` 那一次渲染**同一組**名字。
 */
export function readCardNames(file, userName) {
  const user = userNameOf(userName)
  readCard(file, userName)
  const hit = cache.get(file)
  // 讀不到卡片（檔案不在／JSON 壞掉）→ 名字退回預設，但那兩段額外的文字
  // **照樣送出去**（persona 是使用者寫的，不該因為卡片檔壞掉就消失）。
  const card = hit === undefined || hit.card === null ? {} : hit.card
  return { charName: charNameOf(card), user: user }
}

/**
 * 把「**繼承來的**全域工具」全部擋掉。
 *
 * ────────────────────────────────────────────────────────────────────────
 * 為什麼需要這一條（spike 實測發現的）：
 *
 * `complete: true` 讓系統提示只剩角色卡，**但不會**讓工具消失。DSH 自己的
 * 工具是「掛在 preset 裡」的（出貨的 web 組合把它們在主機平面停用、移到 preset
 * 後面），所以不掛就沒有。**但第三方插件不一定要遵守那個慣例**——實測時
 * 有一個第三方插件把工具註冊在**全域**，於是酒館模式的 session 照樣看得到
 * 一整套它的工具，而且**真的呼叫得動**（模型成功執行了其中一個，拿到真實回傳）。
 *
 * 對角色扮演來說那是災難：模型會開始報工具清單、想開瀏覽器、直接出戲。
 *
 * 解法用 DSH 自己的機制（`ctx.tools.restrict`，`dsh-tools/lib/index.js:2790`）：
 * 它是「**per-scope 的全域工具遮罩**」，而且**不影響 scope 自己註冊的工具**
 * （`Restrictions intersect and do not affect scoped registrations`）。
 * 所以：
 *   - 繼承來的全域工具（別人的）→ 擋掉
 *   - 我們自己掛的酒館工具（未來）→ 不受影響
 *   - 使用者要塞回來 → 之後可以用 preset 的 config 開放特定幾個
 * ────────────────────────────────────────────────────────────────────────
 *
 * @param ctx - 已經拿到 `tools` 的 context。
 * @returns 取消註冊的函式；沒東西要擋時回 `null`。
 */
function denyInheritedTools(ctx) {
  let globalNames
  try {
    // 省略 scope ＝ **全域視圖**（`schemas(scope?)` 的文件：omitted = the global view）。
    // 我們要的正是「不是我們掛的、而是繼承來的那一份」。
    globalNames = ctx.tools
      .schemas()
      .map((schema) => (schema !== null && typeof schema === 'object' ? schema.name : undefined))
      .filter((name) => typeof name === 'string' && name !== '')
      // `run_code` 是 PTC 模式的保留呈現通道，`restrict()` 明講不可以指名它。
      .filter((name) => name !== 'run_code')
  } catch (error) {
    // 拿不到清單就不要擋——**擋錯比不擋嚴重**（可能把使用者真的要用的工具擋掉）。
    return null
  }
  if (globalNames.length === 0) return null
  // ⚠️ `restrict({})`（空篩選）會丟錯，所以上面先確認不是空的。
  return ctx.tools.restrict({ deny: globalNames })
}

/**
 * 讀一間酒館裡所有的世界書。
 *
 * 跟卡片用同一套快取策略（`statSync` 比 mtime，變了才重讀重解析），
 * 因為這個函式也是**每一個模型步驟**都會被呼叫。
 *
 * @param root - 酒館資料夾。
 * @returns `[{ id, data }]`；讀不到任何東西時回空陣列（**不丟錯**）。
 */
function readWorldbooks(root) {
  if (typeof root !== 'string' || root === '') return []
  const dir = join(root, 'worldbooks')
  let files
  try {
    // 每一輪都重新列一次目錄：使用者在對話途中丟一本新書進來也該立刻生效，
    // 成本是一次 readdir（幾微秒）。
    files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort()
  } catch (error) {
    return []
  }

  const books = []
  for (const file of files) {
    const path = join(dir, file)
    let stamp
    try {
      stamp = statSync(path).mtimeMs
    } catch (error) {
      bookCache.delete(path)
      continue
    }
    const hit = bookCache.get(path)
    if (hit !== undefined && hit.stamp === stamp) {
      if (hit.data !== null) books.push({ id: file.slice(0, -'.json'.length), data: hit.data })
      continue
    }
    let data = null
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      // 不像世界書的檔案（沒有 entries）就當作沒有——跟匯入時的判準一致。
      data = parsed !== null && typeof parsed === 'object' && parsed.entries !== undefined ? parsed : null
    } catch (error) {
      data = null
    }
    if (bookCache.size >= CACHE_LIMIT) bookCache.clear()
    bookCache.set(path, { stamp, data })
    if (data !== null) books.push({ id: file.slice(0, -'.json'.length), data })
  }
  return books
}

/**
 * 掛上這一面。
 *
 * @param ctx - 這個 preset 的 scope context（**不是** `dsh web` 的根 context）。
 * @param config - 來自 preset 那一列的 `config`。
 */
export function apply(ctx, config) {
  const settings = config !== null && typeof config === 'object' ? config : {}
  const file = typeof settings.card === 'string' ? settings.card : ''
  const user = typeof settings.user === 'string' ? settings.user : ''
  const loreOptions = {
    caseSensitive: settings.worldbookCaseSensitive === true,
    matchWholeWords: settings.worldbookWholeWords === true,
    budgetChars: typeof settings.worldbookBudgetChars === 'number' ? settings.worldbookBudgetChars : undefined,
    /**
     * ⚠️ **酒館層的預設位置**（每一輪從 `tavern.json` 重讀，不快取）。
     *
     * 這一格是「這一間酒館的書預設放哪裡」；每一本書自己的 `position`
     * 蓋過它（見 `positionOf`）。預設值刻意是「沒有」⇒ `positionOf` 會回
     * `'in-chat'`，也就是 2.6.65 以前的行為。
     */
    defaultPosition: '',
  }

  /**
   * 工具權限的套用器（由底下的 `ctx.inject(['tools'])` 填入）。
   *
   * ⚠️ **一定要宣告在 `apply()` 裡面，不能放模組層級**：這個 agent 面是**每個
   * agent 各掛一次**的（同一份 preset 服務所有角色、所有酒館），模組層級的變數
   * 會被所有 session 共用——A 店選「只讀」就會蓋掉 B 店的「全關」。
   */
  let toolLevelApplier = null

  /**
   * 這一輪要掃描的文字（給**系統提示裡**的世界書條目觸發關鍵字用）。
   *
   * ⚠️ **為什麼需要這個**：`system-before`／`system-after` 的條目住在**系統提示**
   * 裡，而那是在 `systemPrompt.assemble()` 時算出來的——那時候我們**看不到
   * messages**（那是 `agent/pre-step` 的東西）。但 `pre-step` 就在同一個回合裡、
   * 而且**比 assembly 早**（順序：`agent/pre-step` → `agent/request` → 送出去），
   * 所以把 `pre-step` 看到的文字留在這裡，assembly 就用得到**同一輪**的它。
   *
   * ⚠️ **key 是 agent id**（不能只放一個模組層級的字串）：同一份 preset 服務
   * 所有 session，共用一格會讓 A 房的關鍵字觸發 B 房的條目。
   */
  const scanCache = new Map()

  /**
   * 從快取拿這一輪的掃描文字；沒有就回空字串（＝只有 `constant` 條目會出現）。
   */
  function scanTextOf(agent) {
    const id = typeof agent?.id === 'string' ? agent.id : ''
    return id === '' ? '' : scanCache.get(id) ?? ''
  }

  /**
   * 世界書裡**要進系統提示**的那兩堆（`system-before`／`system-after`）。
   *
   * ⚠️ 這是 `CARD_VARIABLE` 的取值函式在用的，而它**每一輪**都會跑一次
   * （那是「改卡片下一輪就生效」的機制）——所以成本要小：`readWorldbooks()`
   * 有 mtime 快取，`collectLore()` 是純字串比對，micro 級。
   *
   * 任何一步失敗都回 `null`（**不丟錯**）：世界書是加分項，不該讓提示詞算不出來。
   *
   * @param cardFile - 拿來找酒館資料夾（世界書在 `worldbooks/`）。
   * @param agent - 用來拿這一輪的掃描文字（`agent/pre-step` 留下的）。
   * @returns `groupByPosition()` 的結果，或 `null`。
   */
  function systemLore(cardFile, agent) {
    try {
      const root = join(dirname(cardFile), '..')
      const books = readWorldbooks(root)
      if (books.length === 0) return null
      const binding = resolveBinding(agent)
      const lore = collectLore(books, scanTextOf(agent), {
        ...loreOptions,
        // ⚠️ 系統提示那一條路也要給最近的訊息：`scanDepth` 的條目放在
        // `system-before`／`system-after` 時，掃描範圍不可以跟訊息尾巴那一邊不一樣。
        scanMessages: scanMessagesOf(agent, []),
        defaultPosition: worldbookPositionOf(root),
        // ⚠️ 房間那一層（位置 ＋ 逐書覆寫）在這裡也要傳——**這是系統提示那一條路**，
        // 少了它，房間把一本書關掉、或把位置改到系統提示，都不會生效。
        roomPosition: roomPositionOf(binding),
        bookOverrides: bookOverridesOf(binding),
        // ⚠️ 條目層的優先序（2.6.71）也要傳：只傳一邊的症狀是**同一輪裡兩堆
        // 條目的順序不一樣**（訊息尾巴照房間的、系統提示照書自己的）。
        entryOverrides: entryOverridesOf(binding),
      })
      if (lore.entries.length === 0) return null
      return groupByPosition(lore.entries)
    } catch (error) {
      return null
    }
  }

  /**
   * 給「跨輪掃描」用的最近訊息（`scanDepth`，2.18）。
   *
   * ⚠️ **`scanDepth` 需要「最近 N 則」的完整文字**，而 `agent/pre-step` 只看得到
   * 這一輪的批次。整份歷史從 `agent.session.deriveMessages()` 拿——那是 DSH
   * 已經投影好、有快取的那一份（`docs/worldbook-plan.md` §2.1 那個「簽章會動」
   * 的坑就是這個：`collectLore()` 不能只收一個合併字串）。
   *
   * 只收 `user`／`assistant`：系統提示與工具結果不是「對話」，掃它們只會讓
   * 關鍵字命中一些使用者沒說過的話。
   */
  function scanMessagesOf(agent, batch) {
    const out = []
    const seen = new Set()
    const push = (one) => {
      const role = typeof one?.role === 'string' ? one.role : ''
      if (role !== 'user' && role !== 'assistant') return
      const text = textOfMessages([one])
      if (text.trim() === '') return
      const id = typeof one?.id === 'string' ? one.id : ''
      if (id !== '') {
        if (seen.has(id)) return
        seen.add(id)
      }
      out.push({ role, text })
    }
    try {
      const derived =
        typeof agent?.session?.deriveMessages === 'function' ? agent.session.deriveMessages() : []
      for (const one of Array.isArray(derived) ? derived : []) push(one)
    } catch {
      /* 拿不到歷史就退回「只有這一輪」——scanDepth 退化成 0，不要丟錯 */
    }
    for (const one of Array.isArray(batch) ? batch : []) push(one)
    return out
  }

  /** 這一間酒館的世界書預設位置（`tavern.json` 的 `worldbookPosition`）。 */
  function worldbookPositionOf(root) {
    const value = readJsonObject(join(root, 'tavern.json')).worldbookPosition
    return typeof value === 'string' ? value : ''
  }

  /**
   * 這一間**房**的世界書預設位置（`room.json` 的 `worldbookPosition`）。
   *
   * ⚠️ **三態**：`null`／`''` ⇒ 回空字串（＝聽酒館的）——那是房間的預設值，
   * 所以既有房間的行為不變。
   */
  function roomPositionOf(binding) {
    const value = roomJson(binding).worldbookPosition
    return typeof value === 'string' ? value : ''
  }

  /**
   * 這一間房的回覆格式模式（`room.json` 的 `renderMode`，2.18）。
   *
   * 空字串／不認得的值＝**聽酒館的**（`render.json` 的 `mode`）。這是房間的
   * 預設值，所以既有房間的行為一個字都不變。
   */
  function roomRenderModeOf(binding) {
    const value = roomJson(binding).renderMode
    return RENDER_MODES.includes(value) ? value : ''
  }

  /**
   * 這一間房對**個別世界書**的覆寫（`room.json` 的 `worldbookOverrides`）。
   *
   * ⚠️ 形狀是 `{ "<書的 id>": { enabled, position } }`，**沒列到的書照酒館那一層**
   * （所以既有房間的行為不變）。回 `{}` 時 `collectLore` 完全不會多做工。
   */
  function bookOverridesOf(binding) {
    const value = roomJson(binding).worldbookOverrides
    return value !== null && typeof value === 'object' && Array.isArray(value) === false ? value : {}
  }

  /**
   * 這一間房對**個別條目 `order`** 的覆寫（`room.json` 的 `worldbookEntryOverrides`）。
   *
   * ⚠️ 形狀是 `{ "<書的 id>": { "<條目的鍵>": { order } } }`，**沒列到的條目照
   * 書自己的值**（所以既有房間一字不差）。回 `{}` 時 `collectLore` 不會多做工。
   *
   * ⚠️ **兩條路都要傳**（訊息尾巴 ＋ 系統提示）：只傳一邊的症狀是**同一輪裡
   * 兩堆條目的順序不一樣**，而那是安靜的（畫面看不出來）。
   */
  function entryOverridesOf(binding) {
    const value = roomJson(binding).worldbookEntryOverrides
    return value !== null && typeof value === 'object' && Array.isArray(value) === false ? value : {}
  }

  /**
   * 這一間房的記憶（`rooms/<room>/memory/*.md`）→ 三堆要放進提示詞的文字。
   *
   * ⚠️ **記憶是「這一場已經發生的事」，不是世界書**：
   *   - 世界書：酒館層、關鍵字觸發（提到才出現）
   *   - 記憶：房間層、永遠注入（沒提也記得）
   * 所以它**不看 `scanText`**——掃不到關鍵字不代表這一場沒有發生過那件事。
   *
   * ⚠️ 兩條路（`agent/pre-step` 的訊息尾巴、系統提示的 head／tail）都要用
   * **同一份**結果，否則同一輪裡「畫面說記得、提示詞說沒有」。
   * 檔案很少（幾十條），每一輪重讀是可以接受的成本；不要為了省那一點做快取，
   * 快取會讓「剛存的記憶這一輪沒生效」變成一個安靜的 bug。
   *
   * 任何一步失敗都回空的（**不丟錯**）：記憶是加分項，不該讓提示詞算不出來。
   */
  function roomMemories(binding) {
    const empty = {
      texts: { 'in-chat': '', 'system-before': '', 'system-after': '' },
      used: 0,
      count: 0,
      skipped: 0,
      budget: 0,
      roomPosition: 'in-chat',
      resolved: [],
    }
    try {
      if (binding === null || binding === undefined) return empty
      const room = typeof binding.room === 'string' && binding.room !== '' ? binding.room : binding.chat
      if (typeof room !== 'string' || room === '') return empty
      const settings = normalizeMemorySettings(roomJson(binding))
      if (settings.memoryEnabled === false) return empty
      const dir = join(binding.root, 'rooms', room, 'memory')
      if (existsSync(dir) === false) return empty
      const entries = []
      for (const name of readdirSync(dir)) {
        if (name.toLowerCase().endsWith('.md') === false) continue
        try {
          const parsed = parseMemoryFile(readFileSync(join(dir, name), 'utf8'))
          entries.push(normalizeMemory({ ...parsed.data, body: parsed.body }, { id: memoryIdFromFile(name) }).memory)
        } catch {
          /* 壞掉的一條跳過：不要一條壞檔讓整個對話沒有記憶 */
        }
      }
      if (entries.length === 0) return empty
      return renderMemoryByPosition(entries, {
        roomPosition: settings.memoryPosition,
        budgetChars: settings.memoryBudgetChars,
      })
    } catch (error) {
      return empty
    }
  }

  /**
   * 最近的 N 則訊息文字（向量檢索的查詢）。
   *
   * ⚠️ 只看 `role !== 'system'` 的訊息、而且**倒著拿**：越新的越重要，湊滿 N 則
   * 就停。同一則裡的多個文字區塊接成一段（分開會讓 embedding 看到破碎的句子）。
   */
  function recentTextsOf(messages, count) {
    if (Array.isArray(messages) === false) return []
    const wanted = Number.isFinite(Number(count)) && Number(count) > 0 ? Math.floor(Number(count)) : 2
    const texts = []
    for (let index = messages.length - 1; index >= 0 && texts.length < wanted; index -= 1) {
      const message = messages[index]
      if (message?.role === 'system') continue
      if (Array.isArray(message?.content) === false) continue
      const parts = []
      for (const block of message.content) {
        if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
          if (block.text.trim() !== '') parts.push(block.text)
        }
      }
      if (parts.length > 0) texts.unshift(parts.join('\n'))
    }
    return texts
  }

  /**
   * 向量記憶（2.21）：拿最近幾則訊息去向量索引裡找「很久以前但相關」的片段。
   *
   * ⚠️ 全部包在 try/catch 裡、而且**預設是關的**：這是一條會打網路（embedding
   * 來源）的路，任何失敗（來源沒開、逾時、金鑰錯）都只回空字串——向量是加分項，
   * 不該讓一輪對話跑不起來。`AbortSignal.timeout` 是為了不要卡住生成。
   */
  async function vectorTailFor(binding, messages) {
    try {
      if (binding === null || binding === undefined) return ''
      const config = readVectorConfig(binding.root)
      if (config.enabled !== true) return ''
      const room = typeof binding.room === 'string' && binding.room !== '' ? binding.room : binding.chat
      if (typeof room !== 'string' || room === '') return ''
      const texts = recentTextsOf(messages, config.retrieval.queryMessages)
      if (texts.length === 0) return ''
      const signal =
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(12000)
          : undefined
      const result = await retrieveContext({
        tavernDir: binding.root,
        room,
        queryTexts: texts,
        config,
        signal,
      })
      return typeof result.text === 'string' ? result.text : ''
    } catch (error) {
      return ''
    }
  }

  /**
   * 卡片放**變數**，section 只放參照。
   *
   * ⚠️ 順序很重要：`variable()` 必須在 `assemble()` 之前就註冊好，而
   * `renderPrompt` 對「引用了一個沒有註冊的變數」是**丟錯**的。
   * 兩個都在 `apply` 裡同步註冊，所以不會有中間狀態。
   */
  ctx.effect(
    () =>
      ctx.systemPrompt.variable(CARD_VARIABLE, (assembly) => {
        // `{{user}}` 的來源，優先序：agent 面的 `settings.user`（這一輪對話的覆寫）
        // → 酒館的 `tavern.json` 的 `userName`（「我是誰」）→ `renderCard` 裡的預設「你」。
        const binding = resolveBinding(assembly?.agent)
        const cardFile = resolveCardFile(assembly?.agent, file)
        const wantedUser = user === '' ? tavernUserName(cardFile) : user
        /**
         * **合成角色**（2.27）：`__judge__`／`__sys-<節點>` 沒有自己的卡片檔。
         *
         * 這時候給它一張**內建的系統卡**，而不是讓系統提示一片空白。
         * 如果使用者真的在 `characters/` 放了一張同名的卡（`__judge__.json`），
         * 那就照正常的路走——他想自己寫裁定者的人格，我們不擋。
         */
        const synthetic = binding !== null && isSystemRole(binding.character) && existsSync(cardFile) === false
        const card = synthetic ? renderSystemCard(wantedUser) : readCard(cardFile, wantedUser)
        // ⚠️ 名字只算一次（走上面那份快取），三段文字共用——各自算就會出現
        //    「同一份提示詞裡兩個名字」。
        const names = synthetic
          ? { charName: '系統', user: userNameOf(wantedUser) }
          : readCardNames(cardFile, wantedUser)
        // 工具權限：**房間蓋過酒館**（`inherit`＝聽酒館的，那是房間的預設值）。
        const roomLevel = roomField(binding, 'allowTools')
        const level = roomLevel !== '' && roomLevel !== 'inherit' ? roomLevel : tavernToolLevel(cardFile)
        if (toolLevelApplier !== null) toolLevelApplier(level)
        // 酒館的兩段（你是誰 ＋ 這間店的規則）＋ **這一場的指示**。
        // 全部留空時原樣回傳，所以「按預設」的提示詞與以前一字不差。
        const parts = []
        /**
         * ⚠️ **回覆格式指令放在最前面**（就在卡片後面、persona 與店規之前）。
         *
         * 為什麼是這個位置：`render.json` 的 `structured`／`marked` 模式是
         * **這一間酒館怎麼運作**的一部分，比「你是誰」與「這家店的規矩」更基礎
         * ——它是「請你這樣回答」而不是「故事背景」。放在後面會被店規那一段
         * 蓋過注意力，而模型對**最後**那一段的遵從度最低（那是 §5.2 講的
         * 「格式掉光」的成因之一）。
         *
         * `plain` 模式回空字串 ⇒ 這一行等於沒有，提示詞與 2.6.65 一字不差。
         */
        const format = renderDirectiveFor(cardFile, roomRenderModeOf(binding))
        if (format !== '') parts.push(format)
        const tavernPart = tavernExtras(cardFile, names)
        if (tavernPart !== '') parts.push(tavernPart)
        const roomPrompt = roomField(binding, 'roomPrompt')
        // 「這一場」跟 tavernExtras 一樣要換巨集（2.6.47）：使用者在這一欄寫
        // 「{{user}} 剛走進來」是很自然的寫法。
        if (roomPrompt !== '') {
          parts.push(substitute('# 這一場\n' + roomPrompt, names.charName, names.user))
        }
        /**
         * ⚠️ **世界書的另外兩個位置（2.6.65）**：`system-before` 貼在角色卡
         * **前面**、`system-after` 貼在**後面**（也就是 `parts` 之後）。
         *
         * 兩者都在**系統提示**裡，所以：
         *   - 遵從度比接在使用者訊息裡高（那是格式／規則該去的地方）
         *   - ⚠️ **代價**：系統提示每輪變一次 ⇒ **KV 快取的前綴失效**。
         *     實測第 2 輪起 77～82% 命中是靠「只動尾端」換來的，而這一條
         *     會把它抵銷。所以**預設仍然是 `in-chat`**（見 `positionOf`）。
         *
         * 掃描文字來自 `agent/pre-step`（同一個回合、比 assembly 早）。
         * ⚠️ 拿不到時只有 `constant` 條目會出現——那是安全的降級：**不會**
         * 讓關鍵字條目在不知道對話內容的情況下亂觸發。
         */
        const grouped = settings.useWorldbook === false ? null : systemLore(cardFile, assembly?.agent)
        const loreHead = grouped === null ? '' : textOfEntries(grouped['system-before'])
        const loreTail = grouped === null ? '' : textOfEntries(grouped['system-after'])
        /**
         * **記憶**（2.16）：房間層、永遠注入。它跟世界書的位置共用那一組
         * （`system-before`／`system-after`／`in-chat`），但**不受 `useWorldbook`
         * 影響**——那是兩個不同的東西（「這個世界」vs「這一場發生過什麼」）。
         *
         * ⚠️ 記憶放**前面**（比世界書更靠近角色卡）：它是這一場的前提，
         * 世界書是補充設定。放在後面會被店規與這一場指示蓋過去。
         */
        const memory = roomMemories(binding)
        const head = [memory.texts['system-before'], loreHead].filter((one) => one !== '').join('\n\n')
        const tail = [loreTail, memory.texts['system-after']].filter((one) => one !== '').join('\n\n')
        const body = parts.length === 0 ? card : card + '\n\n' + parts.join('\n\n')
        const withAfter = tail === '' ? body : body + '\n\n' + tail
        return head === '' ? withAfter : head + '\n\n' + withAfter
      }),
    'dsh-tavern: card variable',
  )

  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: CARD_SECTION,
        // 放在 persona prefix 的位置（`SECTION_ORDERS.DEPLOYMENT_PERSONA_PREFIX = 0`）。
        order: 0,
        text: '{{' + CARD_VARIABLE + '}}',
        // 這一段就是**全部**的系統提示：harness 身分、工具說明、部署 persona
        // 全部不會出現。這正是我們要的——那個 session 只認得這張卡。
        // 注意：同一個 scope 只能有一個 complete section，所以這個 preset
        // **不可以**再掛 `@deepseek-ai/dsh-persona`（它也會註冊 complete）。
        complete: true,
      }),
    'dsh-tavern: card section',
  )

  // 關掉執行環境快照（沙箱政策、審批政策、委派…那些會以 user 訊息的形式
  // 出現在歷史裡）。角色扮演不需要它們，而且它們會讓對話看起來很亂。
  ctx.effect(() => ctx.systemPrompt.suppressRuntimeContext(), 'dsh-tavern: no runtime context')

  /**
   * 生成參數（`temperature`／`maxTokens`／`stop`）：**每一個請求之前**算一次。
   *
   * ────────────────────────────────────────────────────────────────────────
   * 這條 hook 的形狀是讀 `dsh-agent` 自己的實作抄來的
   * （`dsh-agent/lib/index.js` 的 `installModelSelection`）：`agent/request` 是
   * 一個 **waterfall**，`payload` 是 `{ turn, step, signal }`，而 `next()` 回傳
   * **已經解析好的 `LlmCallConfig`**（`{provider, model, reasoningEffort?, maxTokens?}`）。
   * 要改就「呼叫 `next()`，再回一份蓋過欄位的新物件」。
   *
   * ⚠️ 三個一定要知道的事：
   *
   * 1. **`next()` 一定要呼叫、而且只呼叫一次。** 這是 waterfall，跳過 `next()`
   *    就等於把其他人的決定（例如 DSH 自己的模型選擇）全部吃掉——症狀會是
   *    「選了模型卻沒生效」，而且看起來像 DSH 壞了。
   * 2. **只蓋自己有值的欄位。** 兩層都沒設（`null`）時我們**原樣回傳**，
   *    不塞任何預設值。塞了會改變既有對話的行為，而且會在 `request/header`
   *    留下一次沒人要求過的 `change`（見 `call-config.d.ts` 對快取復用的說明）。
   * 3. **`top_p` 不存在。** DSH 的 `LlmCallConfig` 沒有那個欄位，所以這裡也不做
   *    ——理由寫在 `lib/samplers.js` 的檔頭。
   *
   * ⚠️ `stop` 走的是**同一條路**（`samplerRequestFields` 一起展開），所以它不需
   * 要在這裡多寫一行：會有第二條路的欄位就是「只改了這一半」的開始。
   * ────────────────────────────────────────────────────────────────────────
   */
  ctx.effect(
    () =>
      ctx.on('agent/request', async (payload, next) => {
        const resolved = await next()
        const agent = payload?.agent
        const cardFile = resolveCardFile(agent, file)
        const binding = resolveBinding(agent)
        const fields = samplerRequestFields(resolveSamplers(tavernJson(cardFile), roomJson(binding)))
        // 什麼都沒設 → **原樣回傳同一個物件**（identity 一樣，下游看得出「沒動」）。
        if (Object.keys(fields).length === 0) return resolved
        return { ...resolved, ...fields }
      }),
    'dsh-tavern: sampling params',
  )

  /**
   * 世界書：**每一個模型步驟之前**重新掃描一次。
   *
   * 為什麼是這裡而不是系統提示（R4／R5）：世界書要不要出現取決於**你這句話講到
   * 什麼關鍵字**，所以它是動態的那一半。系統提示每輪變一次會讓 KV 快取的整段
   * 前綴失效；接在最新的使用者訊息前面只會動到尾端。
   */
  /**
   * ⚠️ **不再用 `useWorldbook` 包住整個 hook**（2.16）：記憶也走這一條路，
   * 而「關掉世界書」不該連記憶一起關掉——它們是兩個不同的東西。世界書那一段
   * 在下面自己看 `settings.useWorldbook`。
   */
  ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      // 別人的 waterfall 可能已經拒絕這一步——那就不要多事。
      if (decision === null || decision === undefined || decision.kind !== 'enter') return decision
      // 任何一步失敗都原樣放行：世界書是加分項，不是對話能不能跑的前提。
      try {
        const binding = resolveBinding(payload?.agent)
        if (binding === null) return decision
        const scanText = textOfMessages(decision.messages)
        /**
         * ⚠️ **把這一輪的文字留下來給系統提示那一邊用。**
         *
         * `system-before`／`system-after` 的條目要在 `CARD_VARIABLE` 裡算，
         * 而那時候看不到 messages——這裡（同一個回合、比 assembly 早）把它存起來，
         * 讓那一邊能對**同一輪**的內容觸發關鍵字。
         */
        const agentId = typeof payload?.agent?.id === 'string' ? payload.agent.id : ''
        if (agentId !== '') scanCache.set(agentId, scanText)
        /**
         * **記憶（2.16）不走 `scanText`：** 它是「這一場已經發生的事」，不是
         * 「你這句提到什麼」。所以關鍵字掃不到、甚至這一輪沒有文字，它都要在。
         */
        const memoryTail = roomMemories(binding).texts['in-chat']
        /**
         * **這一場的現在**（2.27）：角色狀態 ＋ 房間圖片清單。
         *
         * 跟記憶／世界書／向量走同一條路（接在最新使用者訊息前面）。
         * 合成角色（`__judge__`／`__sys-…`）**不注入角色狀態**——它們的節點提示詞
         * 自己會帶「全部角色的狀態」；注入「你自己的狀態」對它們沒有意義。
         */
        const contextTail = roomContextTail(binding)
        /**
         * **向量記憶（2.21）**：跟記憶／世界書一樣走「接在最新使用者訊息前面」
         * 這一條路（`in-chat`）。它跟另外兩堆的差別只有一個：它會打一次網路
         * （算查詢的 embedding）——所以預設關閉，而且失敗就當沒有。
         */
        const vectorTail = await vectorTailFor(binding, decision.messages)
        if (scanText.trim() === '') {
          const early = [memoryTail, contextTail, vectorTail].filter((one) => one !== '').join('\n\n')
          return early === '' ? decision : { ...decision, messages: prependLore(decision.messages, early) }
        }
        const lore =
          settings.useWorldbook === false
            ? { entries: [] }
            : collectLore(readWorldbooks(binding.root), scanText, {
                ...loreOptions,
                // `scanDepth`（2.18）：每條條目自己決定要掃最近幾則訊息。
                scanMessages: scanMessagesOf(payload?.agent, decision.messages),
                defaultPosition: worldbookPositionOf(binding.root),
                // ⚠️ 房間那一層蓋過酒館（由窄到寬）——沒有它，「同一本書、這一場
                // 想讀得不一樣」就做不到。
                roomPosition: roomPositionOf(binding),
                bookOverrides: bookOverridesOf(binding),
                // ⚠️ 條目層的優先序（2.6.71）：房間調的「哪一條先注入」要在這裡生效。
                entryOverrides: entryOverridesOf(binding),
              })
        const loreTail = lore.entries.length === 0 ? '' : textOfEntries(groupByPosition(lore.entries)['in-chat'])
        /**
         * ⚠️ **依位置分成三堆，只有 `in-chat` 那一堆接在這裡**（2.6.65）。
         *
         * 另外兩堆（`system-before`／`system-after`）走的是**系統提示**那一條路
         * ——它們在 `CARD_VARIABLE` 裡算出來（見上面 `ctx.systemPrompt.variable`），
         * 而不是改這裡的 messages。
         *
         * ⚠️ 兩個地方**必須用同一份 `collectLore` 的結果**：各算一次會出現
         * 「關鍵字命中一次、位置卻對不上」（而且多一次 readdir ＋ parse）。
         * 所以系統提示那一邊也是**每一個模型步驟**重算一次（cost 是微秒級）。
         */
        // 記憶在前、世界書其次、向量檢索最後：越後面越接近「這一刻」。
        // 記憶在前、世界書其次、向量檢索再次，**這一刻的狀態與圖最後**：
        // 越靠近訊息尾端，模型越會把它當成「現在」。
        const tail = [memoryTail, loreTail, vectorTail, contextTail].filter((one) => one !== '').join('\n\n')
        if (tail === '') return decision
        return { ...decision, messages: prependLore(decision.messages, tail) }
      } catch (error) {
        return decision
      }
  })

  /**
   * 擋掉繼承來的全域工具。
   *
   * ⚠️ 用 `ctx.inject` 而不是把它寫進 `inject` 陣列：這一條是**可選**的。
   * 萬一某個組合裡沒有 `tools` 服務，這一面的核心功能（角色卡）不該跟著陪葬。
   * 這是 Cordis 自己的機制（`ctx.plugin({inject, apply})` 的簡寫），不是我們發明的。
   */
  if (settings.denyGlobalTools !== false) {
    /**
     * 工具權限：**每一間酒館自己選**，預設「全關」——跟原本的行為一樣。
     *
     * DSH 的 `tools.restrict()` 是 **per-agent** 的（它要求 `agent.ctx`，在全域
     * context 會直接丟錯；DSH 自己的註解寫著「要擋就擋那個 agent，不要擋全部」），
     * 所以「這一間店的角色能不能讀檔」做得到，而且是每個 session 各自算。
     *
     * 用 `{ allow: [...] }` 白名單而不是自己列舉全部工具名去 `deny`：一來不必知道
     * DSH 現在有哪些工具，二來**漏列＝關著**（fail closed）。
     *
     * ⚠️ `restrict()` 的限制是**交集**，重複套用只會越縮越緊（先套 `read` 再套
     * `none` 之後就回不去了）。所以記住 `applied`，等級變了才換，換之前先解除舊的。
     */
    ctx.inject(['tools'], (scoped) => {
      // 測試與降級環境的假 `tools` 服務不一定有 `restrict`——沒有就整段跳過。
      // 這一條是可選的，不該讓角色卡那個核心功能陪葬。
      if (typeof scoped.tools?.restrict !== 'function') return

      let applied = null
      let disposer = null

      const applyLevel = (level) => {
        if (level === applied) return
        applied = level
        if (disposer !== null) {
          disposer()
          disposer = null
        }
        const allow = TOOL_LEVELS[level]
        if (allow === null) return // 'all'＝完全放行
        // `none` 走**原本那條路**（`denyInheritedTools`）：它自己會排除保留的
        // `run_code`——`restrict()` 拒收那個名字，而 `test-agent.mjs` 有一條
        // 就在釘這件事（「不可以包含保留的 run_code」）。
        if (level === 'none') {
          disposer = denyInheritedTools(scoped)
          return
        }
        // 其餘等級用白名單：不必知道 DSH 現在有哪些工具，而且**漏列＝關著**。
        try {
          disposer = scoped.tools.restrict({ allow })
        } catch (error) {
          // 清單裡有 DSH 不認識的名字（版本差異）→ **關到底**，不要默默放行。
          applied = 'none'
          disposer = denyInheritedTools(scoped)
        }
      }

      // 預設先關著：還沒讀到酒館設定之前，狀態就是「什麼都沒有」。
      applyLevel('none')

      scoped.effect(
        () => () => {
          if (disposer !== null) disposer()
        },
        'dsh-tavern: tool restrictions',
      )

      toolLevelApplier = applyLevel
    })
  }
}

/** 酒館可以選的工具等級（`tavern.json` 的 `allowTools`）。預設 `none`。 */
export const TOOL_LEVELS = {
  none: [],
  read: ['read', 'glob', 'grep'],
  write: ['read', 'glob', 'grep', 'write', 'edit'],
  web: ['read', 'glob', 'grep', 'web_search', 'web_fetch'],
  all: null, // null＝不套任何限制
}

/**
 * 這間酒館選了哪一級。讀不到、值不在表上、或檔案壞掉 → `none`（**fail closed**）。
 *
 * ⚠️ 讀的那一端也要 fail closed：`workspace.js` 寫入時已經擋掉不明的值，這裡是
 * 第二道——檔案是可以手改的。
 */
function tavernToolLevel(cardFile) {
  const level = tavernField(cardFile, 'allowTools')
  return Object.prototype.hasOwnProperty.call(TOOL_LEVELS, level) ? level : 'none'
}

/** 給測試用：把快取清掉，讓每一條測試都從乾淨的狀態開始。 */
export function __clearCache() {
  cache.clear()
  bookCache.clear()
}

/** 給測試用：直接讀一間酒館的世界書（不必先開 session）。 */
export function __readWorldbooks(root) {
  return readWorldbooks(root)
}

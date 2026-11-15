/**
 * 插件自己安裝「酒館模式」的 preset。
 *
 * ────────────────────────────────────────────────────────────────────────
 * 為什麼這件事要由插件做，而不是叫使用者手動放檔案：
 *
 * 酒館模式的 session 靠一份 preset 才有身分（`lib/agent.js` 是那一列指名的模組）。
 * 那份 preset 在舊版 DSH 是 `~/.dsh/.agent-presets/dsh-tavern/` 的一個資料夾；
 * **DSH 0.2 起改成「`agentPresets` 服務名冊上的一列」**，舊資料夾不再被讀取
 * ——所以現在的正路是 `registerAgentPreset()`，那個資料夾只是舊版 DSH 的退路。
 * 手動放＝「裝好插件之後還要再看一份說明才能用」，而這正好是這個專案一直在避免的。
 *
 * ## 兩個刻意的地方
 *
 * 1. **不在啟動時做。** 插件掛載時什麼都不做（既有的硬規則），所以是
 *    「使用者第一次要開對話」的時候才呼叫 `ensure()`。
 * 2. **不覆蓋使用者改過的東西。** 如果那份檔案已經存在、而且**不是我們寫的**
 *    （沒有我們的標記），就原樣留著並回報 `foreign`，讓上層可以告訴使用者。
 *    只有「是我們的、但內容過期了」才更新。
 * ────────────────────────────────────────────────────────────────────────
 */
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { atomicWrite } from './write.js'
import { resolveDshHome } from './workspace.js'

/** preset 的 id——同時是資料夾名。**只能是英數與連字號**（DSH 的規則）。 */
export const PRESET_ID = 'dsh-tavern'

/** 我們寫的檔案一定帶著這一行，用來分辨「這是我們的」與「使用者改過的」。 */
const MARKER = '# generated-by: dsh-tavern'

/** 固定不變的部分：只掛我們的 agent 面，沒有 persona、沒有任何工具。 */
const CAUTION = `# ⚠️ 同一個 scope 只能有一個 \`complete: true\` 的 section，
#    所以這裡**不可以**再掛 @deepseek-ai/dsh-persona（它也會註冊 complete），
#    否則系統提示的組裝會直接失敗。
#
# ⚠️ 也不要加任何 tool-* 一列。繼承來的全域工具由 lib/agent.js 的
#    denyInheritedTools() 負責遮掉。`

/**
 * 算出 Agent 面的絕對路徑。
 *
 * preset 的一列接受 `.` 相對路徑（相對於 preset 目錄）、`file:` URL、
 * 絕對路徑、以及套件名。**套件名對第三方插件不可靠**——它從 harness 的安裝基底
 * 解析，而我們的套件裝在 profile 的 `node_modules` 底下。所以用絕對路徑。
 *
 * @param moduleUrl - 這個模組自己的 URL（呼叫端傳 `import.meta.url`）。
 */
export function agentEntryPath(moduleUrl) {
  return fileURLToPath(new URL('./agent.js', moduleUrl))
}

/**
 * 包成 YAML 的單引號字串。
 *
 * ⚠️ **單引號 style 裡反斜線是字面上的**——YAML 唯一的跳脫是「兩個單引號代表一個」。
 * 所以 Windows 路徑**不要**把 `\` 寫成 `\\`：那會產生一條真的不存在的路徑
 * （`C:\\Users\\...` 對檔案系統來說就是兩個反斜線）。
 * 第一版就是畫蛇添足地把反斜線加倍，`test-preset.mjs` §2 抓到的。
 */
function yamlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

/**
 * 產生 `agent.cordis.yml` 的內容。
 *
 * @param entry - Agent 面的絕對路徑。
 * @param config - 選用：`{ card, user }`（沒綁定 session 時的退路）。
 */
export function renderComposition(entry, config) {
  const lines = [
    '# dsh-tavern 的 Agent 面',
    '#',
    '# 這一列是**唯一**決定「酒館模式的 session 長什麼樣」的東西：',
    '#   - 只掛我們的 agent 面（它自己會回答「我是誰」）',
    '#   - 角色卡從 session 的綁定動態讀取（`<酒館>/.sessions/<sessionId>.json`）',
    '#   - 改了卡片，下一個模型步驟就生效——不需要新開對話',
    '#',
    CAUTION,
    '#',
    MARKER,
    '- id: tavern-agent',
    `  name: ${yamlQuote(entry)}`,
  ]
  const card = typeof config?.card === 'string' && config.card !== '' ? config.card : ''
  const user = typeof config?.user === 'string' && config.user !== '' ? config.user : ''
  if (card !== '' || user !== '') {
    lines.push('  config:')
    // 退路用：還沒綁定的 session（例如使用者直接在 DSH 開一個酒館模式的空白 session）。
    if (card !== '') lines.push(`    card: ${yamlQuote(card)}`)
    if (user !== '') lines.push(`    user: ${yamlQuote(user)}`)
  }
  return lines.join('\n') + '\n'
}

/** 產生 `preset.yml`（顯示用；`order` 讓它在模式選單墊底）。 */
export function renderMetadata() {
  return [
    'name: 酒館模式',
    'description: 角色卡就是系統提示，沒有任何工具（dsh-tavern）',
    'order: 900',
    '',
  ].join('\n')
}

/**
 * 一份 preset 定義——**給 `agentPresets` 服務用的形狀**（`@deepseek-ai/dsh-agent-preset`
 * 的 `config` 一字不差）。
 *
 * ⚠️ **子外掛那一列的 `name` 一定要是 `file://` 絕對路徑。**
 * `agentPresets.register()` 掛載子外掛時用的是**它自己的 baseUrl**（`activate()` 裡的
 * `scope.ctx.extend({ baseUrl: record.context.baseUrl })`），不是我們的套件目錄、也不是
 * 呼叫端的路徑。所以 `./lib/agent.js`（相對於誰？）與 `dsh-tavern/agent`（從哪個
 * node_modules 解析？）都會走散，而失敗是**安靜的**：preset 出現在名冊上、標成 broken，
 * 直到有人開對話才發現它開不起來。同一台機器上的嘉立創模式踩過這一條。
 *
 * @param entry - `lib/agent.js` 的絕對路徑。
 * @param config - 選用：`{ card, user }`（還沒綁定 session 時的退路）。
 */
export function renderPresetDefinition(entry, config) {
  const row = { id: 'tavern-agent', name: pathToFileURL(entry).href }
  const card = typeof config?.card === 'string' && config.card !== '' ? config.card : ''
  const user = typeof config?.user === 'string' && config.user !== '' ? config.user : ''
  if (card !== '' || user !== '') {
    row.config = {}
    if (card !== '') row.config.card = card
    if (user !== '') row.config.user = user
  }
  return {
    id: PRESET_ID,
    name: '酒館模式',
    description: '角色卡就是系統提示，沒有任何工具（dsh-tavern）',
    order: 900,
    plugins: [row],
  }
}

/**
 * 把 preset 註冊到**執行中的** `agentPresets` 服務（DSH 0.2 之後的唯一正解）。
 *
 * ⚠️ **為什麼不能只寫 `~/.dsh/.agent-presets/<id>/`**：DSH 0.2 起 preset 是
 * 「bundle patch 宣告、loader 掛載」的列，舊目錄**沒有任何程式在讀**。
 * 寫成功但沒人讀＝`session.create({ agentPreset })` 找不到 preset ⇒
 * **酒館對話開不起來**；而回覆格式、世界書、角色卡提示詞**全部**掛在那份 agent 面上，
 * 所以使用者看到的會是「酒館模式整個沒有作用」。失敗是安靜的，因為那一支回
 * `{ action: 'created' }`、畫面一切正常。
 *
 * 註冊是**冪等**的：名冊上已經有 `dsh-tavern` 就什麼都不做
 * （`register()` 對同一個 id 直接丟 `Duplicate agent preset`，而那不是錯誤）。
 *
 * @param options - `{ agentPresets, entry, config }`。
 * @returns `{ ok, via, action, reason }`。
 *   `via: 'registry'`＝真的是 DSH 0.2 那條路；`via: 'none'`＝這台 DSH 沒有那個服務
 *   （呼叫端要退回舊目錄那一條）。
 */
/**
 * 註冊完之後**再問一次名冊**：`agentPresets.register()` 對「mount 失敗」是
 * **不丟錯**的（它把原因記在 `record.broken`，要問 `resolve()` 才看得到）。
 * 不看這一格，症狀會是「`preset.ensure` 回成功、開房卻失敗」——那正是 2.14.1
 * 當時補上 `resolve()` 的理由。
 *
 * @returns 失敗原因；空的＝沒問題（或這台服務沒有 `resolve`）。
 */
async function brokenReasonOf(service) {
  if (service === null || service === undefined || typeof service.resolve !== 'function') return ''
  try {
    const resolved = await service.resolve(PRESET_ID)
    if (resolved !== null && typeof resolved === 'object' && typeof resolved.broken === 'string') {
      return resolved.broken
    }
    return ''
  } catch (error) {
    return String(error?.message ?? error)
  }
}

export async function registerAgentPreset(options) {
  const service = options?.agentPresets
  if (service === undefined || service === null || typeof service.register !== 'function') {
    return { ok: false, via: 'none', action: 'unavailable', reason: 'no-service', dir: '' }
  }
  let rows = []
  if (typeof service.list === 'function') {
    try {
      const listed = await service.list()
      rows = Array.isArray(listed) ? listed : []
    } catch {
      // 名冊讀不到就往下試註冊——重複註冊會丟錯，下面會把它回報出去。
      rows = []
    }
  }
  if (rows.some((one) => one !== null && typeof one === 'object' && one.id === PRESET_ID)) {
    // 名冊上有、但 mount 壞掉 ⇒ 那是真的失敗，要回報原因（不然開房才爆）。
    const broken = await brokenReasonOf(service)
    if (broken !== '') return { ok: false, via: 'registry', action: 'broken', reason: broken, dir: '' }
    return { ok: true, via: 'registry', action: 'unchanged', reason: '', dir: '' }
  }
  try {
    await service.register(renderPresetDefinition(options?.entry, options?.config))
    const broken = await brokenReasonOf(service)
    if (broken !== '') return { ok: false, via: 'registry', action: 'broken', reason: broken, dir: '' }
    return { ok: true, via: 'registry', action: 'created', reason: '', dir: '' }
  } catch (error) {
    const reason = String(error?.message ?? error)
    /**
     * ⚠️ **「重複」不是失敗**：兩個呼叫同時進來（例如連點兩次開房）時，兩邊都可能
     * 讀到一份空名冊、然後都去註冊，第二個就會拿到 `Duplicate agent preset`。
     * 那一刻名冊上已經有了，所以對使用者來說是成功——不要在這裡把開房擋下來。
     */
    if (/duplicate agent preset/i.test(reason)) {
      const broken = await brokenReasonOf(service)
      if (broken !== '') return { ok: false, via: 'registry', action: 'broken', reason: broken, dir: '' }
      return { ok: true, via: 'registry', action: 'unchanged', reason: '', dir: '' }
    }
    return { ok: false, via: 'registry', action: 'failed', reason, dir: '' }
  }
}

/** preset 資料夾的絕對路徑。 */
export function presetDir(dshHome) {
  return join(typeof dshHome === 'string' && dshHome !== '' ? dshHome : resolveDshHome(), '.agent-presets', PRESET_ID)
}

/** 讀一個檔案，讀不到回 `null`。 */
async function readOrNull(path) {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

/**
 * 確保 preset 存在而且是我們要的內容。
 *
 * @param options - `{ dshHome, entry, config }`。
 * @returns `{ dir, action, reason }`——`action` 是：
 *   - `'unchanged'`：已經是對的，什麼都沒做
 *   - `'created'`：原本不存在，建立了
 *   - `'updated'`：原本是我們的但內容過期，更新了
 *   - `'foreign'`：**存在但不是我們寫的**（使用者自己放或改過的），原樣留著
 */
export async function ensurePreset(options) {
  const dir = presetDir(options?.dshHome)
  const composition = join(dir, 'agent.cordis.yml')
  const metadata = join(dir, 'preset.yml')
  const wanted = renderComposition(options?.entry, options?.config)
  const wantedMeta = renderMetadata()

  const before = await readOrNull(composition)

  if (before === null) {
    // 資料夾存在但沒有 composition：DSH 會把它當成「壞掉的 preset」列出來。
    // 那是我們的目錄（同名），所以補上——但先確認裡面沒有別人的東西。
    await mkdir(dir, { recursive: true })
    await atomicWrite(composition, wanted)
    if ((await readOrNull(metadata)) === null) await atomicWrite(metadata, wantedMeta)
    return { dir, action: 'created', reason: '' }
  }

  if (before.includes(MARKER) === false) {
    // 不是我們寫的 → 不碰。可能是使用者自己手寫了一份同名的。
    return { dir, action: 'foreign', reason: 'agent.cordis.yml 已存在，而且不是 dsh-tavern 產生的' }
  }

  if (before === wanted && (await readOrNull(metadata)) === wantedMeta) {
    return { dir, action: 'unchanged', reason: '' }
  }

  await atomicWrite(composition, wanted)
  await atomicWrite(metadata, wantedMeta)
  return { dir, action: 'updated', reason: '' }
}

/**
 * 移除我們裝的 preset（給「完全解除安裝」用）。
 *
 * **只在自己確認是我們的檔案時才動手**——使用者改過的一律留著。
 */
export async function removePreset(options) {
  const dir = presetDir(options?.dshHome)
  const composition = await readOrNull(join(dir, 'agent.cordis.yml'))
  if (composition === null) return { dir, removed: false, reason: '沒有這個 preset' }
  if (composition.includes(MARKER) === false) {
    return { dir, removed: false, reason: '不是 dsh-tavern 產生的，不動它' }
  }
  await rm(dir, { recursive: true, force: true })
  return { dir, removed: true, reason: '' }
}

/** preset 現況（給診斷／面板顯示用）。 */
export async function describePreset(options) {
  const dir = presetDir(options?.dshHome)
  const composition = await readOrNull(join(dir, 'agent.cordis.yml'))
  const exists = (await stat(dir).catch(() => undefined)) !== undefined
  return {
    dir,
    exists,
    ours: composition !== null && composition.includes(MARKER),
    hasComposition: composition !== null,
  }
}

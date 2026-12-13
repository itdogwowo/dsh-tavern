/**
 * 機制插件：`<酒館>/plugins/<id>.mjs` 的驗證與結果清洗。
 *
 * ────────────────────────────────────────────────────────────────────────
 * ## 這是什麼（以及為什麼不是 DSH bundle）
 *
 * 使用者（2026-12-08）：
 *
 *   > 目標是模擬角色扮演遊戲，可能會寫劇本可能會寫機制…框架七七八八了，
 *   > 但中間的機制沒有連接得很好，工作流就是這裏欠缺的地方。需要…動態轉用
 *   > 模型的能力、**寫插件的能力**等等。
 *
 * DSH 的插件（bundle）是 **profile 級**的東西：裝一次、要重啟、影響所有
 * session。但「機制」是一間酒館／一條 campaign 的資產——它應該跟 `game.json`、
 * `worldbook` 一樣，**住在酒館資料夾裡、改一個檔案就生效**。所以這裡的「插件」
 * 不是 DSH 的 bundle，而是一個**資料夾裡的一個 `.mjs`**：
 *
 *     <酒館>/plugins/骰池.mjs
 *     <酒館>/plugins/信任觸發.mjs
 *
 * 工作流多一種節點 `plugin`：它**不呼叫模型**，而是把「這一輪發生的事」交給
 * 那個模組，模組回傳文字與變更（state patch／game 動作），由宿主半套用。
 * 這就補上了「數值／狀態只能被描述，不能被當成因果」的那一塊——
 * 條件、骰池、經濟、關係，全部可以寫成插件。
 *
 * ## 為什麼宿主半載入、不在瀏覽器半
 *
 * 瀏覽器半是手寫的 `__ModuleLoader__` bundle（沒有 ESM、不能 import 使用者的
 * 檔案），而且 `state.json`／`game.json` 的套用邏輯在宿主半。插件的 `run()`
 * 因此**在 DSH 行程裡執行**——這代表它以使用者的權限執行，**沒有沙箱、不經
 * 審批**。安全性是一條產品線，不是一個隱藏細節：寫在這裡，也寫在
 * `docs/plugin-plan.md` §6。
 *
 * ## 這個檔的邊界
 *
 * 純函式、零 import（跟 `workflow.js`／`game.js` 同一條規矩）：檔名驗證、
 * `notes.json` 清洗、`run()` 回傳值的清洗全部可以單獨測
 * （`test-plugin.mjs`）。**載入模組**（動態 `import()`）與**套用變更**
 * （`applyRoomState`／`applyRoomGame`）留在宿主半 `lib/index.js`——那兩件事
 * 都需要檔案系統與 workspace，不是純函式。
 * ────────────────────────────────────────────────────────────────────────
 *
 * @module dsh-tavern/plugin
 */

/** 插件住在酒館根目錄底下的這個資料夾（跟 `characters/`／`worldbooks/` 同一層）。 */
export const PLUGIN_DIR = 'plugins'

/**
 * 只收 `.mjs`。
 *
 * ⚠️ **不是 `.js`**：酒館資料夾通常不在任何 `package.json` 的 `type: module`
 * 範圍內，`.js` 會被 Node 當成 CommonJS（`export` 直接語法錯誤）。收 `.mjs`
 * 讓「模組格式」由副檔名決定，不依賴使用者的資料夾裡有什麼設定檔。
 */
export const PLUGIN_EXT = '.mjs'

/** 可選的說明檔（`{ "<id>": "一句話" }`；只給人看，壞掉就忽略）。 */
export const PLUGIN_NOTES = 'notes.json'

/**
 * 上限（防手改的檔案把畫面或提示詞撐爆；**不是安全邊界**）。
 *
 * `timeoutMs` 是唯一跟執行有關的一條：插件是使用者自己的程式，同步的
 * `while(true)` 我們救不回來，但**非同步的無限等待**可以。5 秒對「骰子＋
 * 改幾個數值」是極寬鬆的界線。
 */
export const PLUGIN_LIMITS = {
  idLength: 40,
  textLength: 20000,
  inputLength: 60000,
  actions: 24,
  logLines: 20,
  logLength: 300,
  patchBytes: 32768,
  timeoutMs: 5000,
}

/**
 * 插件 id 的合法字元（與 `workflow.js` 的節點 id、`workspace.js` 的
 * `SAFE_SEGMENT` 同一個字集：中文、英數、`_`、`.`、`-`）。
 *
 * ⚠️ `.` 是允許的（`骰池.v2.mjs` 是合理的檔名），所以**不能用「去副檔名」
 * 的結果反推**——要用完整檔名比對（見 `pluginIdOf`）。
 */
const PLUGIN_ID = /^[\w\u4e00-\u9fff.-]+$/

/** 一個「單純的物件」（不是陣列、不是 null）。 */
function plainObject(value) {
  return typeof value === 'object' && value !== null && Array.isArray(value) === false
}

/** 一個安全字串：去頭尾空白、截斷；不是字串就回 `''`。 */
function text(value, limit) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, limit)
}

/**
 * 檔名 → 插件 id。
 *
 * @param name - `plugins/` 底下的檔名（含副檔名）或使用者填的 id。
 * @returns 合法的 id；不合法回 `''`。
 */
export function pluginIdOf(name) {
  if (typeof name !== 'string') return ''
  const raw = name.trim()
  if (raw === '') return ''
  // 使用者可能直接填了 `<id>.mjs`（面板／手改 JSON 都會發生）。
  const base = raw.toLowerCase().endsWith(PLUGIN_EXT) ? raw.slice(0, -PLUGIN_EXT.length) : raw
  if (base === '' || base.length > PLUGIN_LIMITS.idLength) return ''
  // `notes.json`（說明檔）與任何 `.json` 都不是插件 id——就算有人把副檔名打出來，
  // 也不要讓它變成一個「找不到檔案」的節點設定。
  if (base.toLowerCase().endsWith('.json')) return ''
  if (PLUGIN_ID.test(base) === false) return ''
  // 前後空白與開頭的點：檔名會變隱藏檔，而且 Windows 不穩。
  if (base.startsWith('.') || base.endsWith('.')) return ''
  return base
}

/** 一個字串是不是合法的插件 id（給工作流驗證／測試用）。 */
export function isPluginId(id) {
  return typeof id === 'string' && pluginIdOf(id) === id
}

/**
 * 清洗 `notes.json`（`{ "<id>": "一句話" }`）。
 *
 * 壞掉的值**丟掉並回報**，不丟錯——它只是一份給人看的說明，不該讓插件
 * 清單打不開（跟 `room.json` 同一個原則）。
 *
 * @param raw - `JSON.parse` 的結果（任何東西）。
 * @returns `{ notes, dropped }`。
 */
export function normalizePluginNotes(raw) {
  const notes = {}
  const dropped = []
  if (plainObject(raw) === false) {
    if (raw !== undefined && raw !== null) dropped.push(`${PLUGIN_NOTES} 不是一個物件`)
    return { notes, dropped }
  }
  for (const [key, value] of Object.entries(raw)) {
    const id = pluginIdOf(key)
    if (id === '') {
      dropped.push(`${PLUGIN_NOTES} 的鍵「${String(key)}」不是合法的插件 id`)
      continue
    }
    if (typeof value !== 'string') {
      dropped.push(`${PLUGIN_NOTES} 的「${id}」不是字串（已忽略）`)
      continue
    }
    const line = text(value, PLUGIN_LIMITS.logLength)
    if (line === '') continue
    notes[id] = line
  }
  return { notes, dropped }
}

/**
 * 一個檔案在插件清單上的樣子。
 *
 * @param name - `plugins/` 底下的檔名。
 * @param stats - `stat()` 的結果（可能沒有：列出時檔案剛被刪）。
 * @returns `{ id, file, size, mtime }` 或 `null`（不是插件檔）。
 */
export function pluginEntry(name, stats) {
  if (typeof name !== 'string' || name.toLowerCase().endsWith(PLUGIN_EXT) === false) return null
  const id = pluginIdOf(name)
  if (id === '') return null
  return {
    id,
    file: name,
    size: typeof stats?.size === 'number' ? Math.max(0, Math.round(stats.size)) : 0,
    mtime: typeof stats?.mtimeMs === 'number' ? Math.round(stats.mtimeMs) : 0,
  }
}

/** `state` patch 只認這兩個鍵（跟 `applyStatePatch` 的形狀一致）。 */
const PATCH_KEYS = ['scene', 'characters']

/**
 * 清洗 `run()` 的回傳值。
 *
 * 接受兩種形狀：
 *   - 一個物件 `{ text?, state?, game?, log? }`
 *   - 一個字串（＝只有 `text`）
 *
 * **壞掉的部分丟掉並回報**（`dropped` 是給 run log／面板看的中文句子），
 * 不丟錯：插件是使用者手寫的，一個手誤不該讓整輪對話消失。
 * 但**不合法到看不懂**（例如回傳一個數字、一個陣列）＝這一顆節點失敗，
 * 因為「它到底想幹什麼」沒有人猜得出來。
 *
 * @param raw - `run()` 的回傳值。
 * @returns `{ ok, text, state, game, log, dropped, error }`。
 */
export function normalizePluginReturn(raw) {
  try {
    return normalizePluginReturnUnsafe(raw)
  } catch (error) {
    // 回傳值可能是 Proxy／getter 會丟錯的物件。這是使用者的程式，不是資料——
    // 讓它變成「這一顆節點失敗」，而不是一個沒有插件名字的例外穿到 RPC 層。
    return {
      ok: false,
      text: '',
      state: null,
      game: [],
      log: [],
      dropped: [],
      error: '讀取回傳值時出錯：' + String(error?.message ?? error),
    }
  }
}

/** `normalizePluginReturn()` 的本體（外層那一支只負責接住 getter 的錯誤）。 */
function normalizePluginReturnUnsafe(raw) {
  const dropped = []
  if (raw === undefined || raw === null) return { ok: true, text: '', state: null, game: [], log: [], dropped, error: '' }
  if (typeof raw === 'string') {
    return { ok: true, text: raw.trim().slice(0, PLUGIN_LIMITS.textLength), state: null, game: [], log: [], dropped, error: '' }
  }
  if (plainObject(raw) === false) {
    return {
      ok: false,
      text: '',
      state: null,
      game: [],
      log: [],
      dropped,
      error: '插件要回傳一個物件（{ text, state, game, log }）或一段字串',
    }
  }

  const out = { ok: true, text: '', state: null, game: [], log: [], dropped, error: '' }

  if (raw.text !== undefined && raw.text !== null) {
    if (typeof raw.text === 'string') out.text = raw.text.trim().slice(0, PLUGIN_LIMITS.textLength)
    else dropped.push('text 不是字串（已忽略）')
  }

  if (raw.state !== undefined && raw.state !== null) {
    if (plainObject(raw.state) === false) {
      dropped.push('state 不是一個物件（已忽略）')
    } else {
      const patch = {}
      for (const key of PATCH_KEYS) {
        const value = raw.state[key]
        if (value === undefined) continue
        if (plainObject(value) === false) {
          dropped.push(`state.${key} 不是一個物件（已忽略）`)
          continue
        }
        patch[key] = value
      }
      /**
       * 不知道的鍵（例如把 patch 寫成 `{ tension: 0.5 }`）不是錯，但也不會有效果
       * ——說出來比默默丟掉好。
       *
       * ⚠️ **只報前幾條**：`dropped` 會被放進 RPC 回應、run log 與畫面，幾萬個
       * 鍵就是幾萬行（實測 20 萬個鍵＝9MB）。上限跟 `PLUGIN_LIMITS` 其他數字
       * 同一個用意：防手改把畫面撐爆，不是安全邊界。
       */
      const unknown = Object.keys(raw.state).filter((key) => PATCH_KEYS.includes(key) === false)
      const shown = unknown.slice(0, 8)
      for (const key of shown) dropped.push(`state.${key} 不是 patch 的鍵（只認 scene／characters）`)
      if (unknown.length > shown.length) dropped.push(`state 還有 ${String(unknown.length - shown.length)} 個不認識的鍵（已忽略）`)
      if (Object.keys(patch).length > 0) {
        let bytes = 0
        try {
          bytes = JSON.stringify(patch).length
        } catch {
          bytes = PLUGIN_LIMITS.patchBytes + 1
        }
        if (bytes > PLUGIN_LIMITS.patchBytes) dropped.push('state patch 太大（已忽略）')
        else out.state = patch
      }
    }
  }

  if (raw.game !== undefined && raw.game !== null) {
    if (Array.isArray(raw.game) === false) {
      dropped.push('game 不是一個陣列（已忽略）')
    } else {
      /**
       * ⚠️ 先切再迭代：`game: new Array(200000)` 這種回傳值如果照原樣跑迴圈，
       * 光是「每一格都不是物件」就會 push 20 萬行 dropped。
       */
      if (raw.game.length > PLUGIN_LIMITS.actions) {
        dropped.push(`game 動作超過 ${String(PLUGIN_LIMITS.actions)} 個（多的已忽略）`)
      }
      const list = raw.game.slice(0, PLUGIN_LIMITS.actions + 8)
      /** 「不是物件」的動作最多報 8 條（`new Array(50000)` 這種稀疏陣列會全部中）。 */
      let badCount = 0
      for (const one of list) {
        if (out.game.length >= PLUGIN_LIMITS.actions) break
        if (plainObject(one) === false) {
          badCount += 1
          if (badCount <= 8) dropped.push('game 裡有一個不是物件的動作（已忽略）')
          continue
        }
        out.game.push(one)
      }
      if (badCount > 8) dropped.push(`game 裡還有 ${String(badCount - 8)} 個不是物件的動作（已忽略）`)
    }
  }

  if (raw.log !== undefined && raw.log !== null) {
    if (Array.isArray(raw.log) === false) dropped.push('log 不是一個陣列（已忽略）')
    else {
      for (const one of raw.log) {
        if (out.log.length >= PLUGIN_LIMITS.logLines) break
        const line = text(one, PLUGIN_LIMITS.logLength)
        if (line !== '') out.log.push(line)
      }
    }
  }

  return out
}

/**
 * 把「使用者填的 id」變成磁碟上的檔名。
 *
 * 一律由 id 組回檔名（不信任呼叫端傳來的檔名），再交給宿主半的
 * `resolveWithin`——兩層保險，插件只能載入 `plugins/` 裡面的檔案。
 */
export function pluginFileName(id) {
  const clean = pluginIdOf(id)
  return clean === '' ? '' : clean + PLUGIN_EXT
}

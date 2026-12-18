/**
 * dsh-tavern 宿主半（v2：只有檔案）。
 *
 * 這裡**只做兩件事**：
 *   1. 酒館街的註冊表（有哪些酒館、目前在哪一間）
 *   2. 面板要用的檔案 API（人物卡／世界書／對話／設定檔的讀寫）
 *
 * 刻意移除的東西（v1 有，v2 全部拿掉）：
 *   - `settings` 命名空間與 schema（啟動時不再碰 settings 服務）
 *   - `agent/request` 覆寫與 `systemPrompt` 注入（不再介入模型請求）
 *   - `agents` 接管（不再掃描／掛載任何 agent）
 *   - 舊資料遷移、自動認養資料夾、顯示層正則引擎
 *
 * 為什麼：這些都是「DSH 一啟動就要跟核心服務打交道」的東西，任何一個卡住都會讓
 * 整個 `dsh web` 開不起來（使用者回報在 macOS 上安裝後 DSH 完全卡死）。
 * 現在宿主半只**注入** `webServer` 一個服務，其餘全是檔案 I/O；少數必要的核心
 * 服務（`workspaceController`／`sessions`／`agentPresets`／`directoryPicker`）走
 * lazy `ctx.get()`，拿不到就安靜跳過——不在 `inject` 裡，所以不會拖住啟動。
 *
 * 所以：**任何需要模型／提示詞／agent 的功能，都應該做成另一個插件**，
 * 而不是塞回這裡。
 */
import { readFile, readdir, realpath, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { TavernRegistry } from './registry.js'
import { SUBDIRS, TavernWorkspace, resolveDshHome, unwrapCard, requireId, segmentFromName } from './workspace.js'
import { isInside, removeStreetSession, removeStreetSessionsOf, slugOfStreetPath } from './street.js'
import { buildSearchIndex, searchStatus, searchTavern } from './search.js'
import {
  buildRoomVectors,
  effectiveModel,
  embedTexts,
  mergeVectorConfig,
  publicVectorConfig,
  purgeRoomVectors,
  readVectorConfig,
  retrieveContext,
  vectorStatus,
  writeVectorConfig,
} from './vector.js'
import { ensureServer, neuralStatus, removeNeural, startDownload, stopServer, writeNeuralSelection } from './neural.js'
import { isPng, readCardFromPng } from './pngcard.js'
import { PRESET_ID, agentEntryPath, describePreset, ensurePreset, registerAgentPreset, removePreset } from './preset.js'
import {
  ASSET_KINDS,
  IMAGE_TYPES,
  MAX_ASSET_BYTES,
  extensionOf,
  parseAssetOwner,
  deleteAsset,
  resolveAssetPath,
  writeAsset,
} from './assets.js'
import { fullTokens } from './theme.js'
import {
  PLUGIN_DIR,
  PLUGIN_EXT,
  PLUGIN_LIMITS,
  PLUGIN_NOTES,
  normalizePluginNotes,
  normalizePluginReturn,
  pluginEntry,
  pluginFileName,
  pluginIdOf,
} from './plugin.js'
import {
  MAX_ROOM_FILE_BYTES,
  deleteRoomFile,
  isInlineMedia,
  listRoomFiles,
  mimeTypeOf,
  resolveRoomFilePath,
  roomFileUrl,
  writeRoomFile,
} from './roomfiles.js'

/** 插件名稱。 */
export const name = 'dsh-tavern'

/** 宿主半只需要 webServer（要掛兩條 HTTP 路由）。 */
export const inject = ['webServer']

/**
 * 建置標記。
 *
 * 用途：DSH 的 client bundle 是**行程啟動時的快照**，所以「頁面上看到的是新是舊」
 * 很難判斷。把這個字串同時放在宿主半與 client 半，就能用 `tavern.list` 讀出宿主
 * 那半的版本，再跟磁碟上的值比對。
 */
export const TAVERN_BUILD = 'tavern-2.33.0'

/** 面板 RPC 路由。 */
const TAVERN_RPC_PATH = '/api/dsh-tavern/rpc'

/**
 * 插圖的讀取路由（`<img src>` 直接指這裡）。
 *
 * ⚠️ **結尾不可以有斜線。** `webServer` 的 prefix 比對是
 * `pathname === prefix || pathname.startsWith(prefix + '/')`；
 * 這裡若寫成 `/api/dsh-tavern/assets/`，比對就變成 `startsWith('...assets//')`，
 * 於是**永遠不成立**——路由註冊成功、卻一張圖都送不出去，
 * 而請求會落到 DSH 自己的 404（`text/plain`），看起來像「圖不存在」。
 *
 * 瀏覽器端要串 URL 用的前綴在 `assets.js` 的 `ASSET_ROUTE_PREFIX`，
 * 那個**必須**帶斜線。兩者刻意不同，不要合併。
 */
const TAVERN_ASSET_PATH = '/api/dsh-tavern/assets'

/**
 * 房間附件（`<room>/files/`）的讀取路由。
 *
 * 與 {@link TAVERN_ASSET_PATH} 同一個形狀、同一個理由（**結尾不可以有斜線**），
 * 差別只在它服務的是任意檔案而不是圖片。瀏覽器端要串 URL 用的前綴在
 * `roomfiles.js` 的 `ROOM_FILE_ROUTE_PREFIX`（那個**必須**帶斜線）。
 */
const TAVERN_FILE_PATH = '/api/dsh-tavern/files'

/**
 * **PNG 卡本體**的讀取路由（`characters/<角色 id>.png`）。
 *
 * 為什麼需要它：PNG 卡是「卡」不是插圖——它不在 `art/` 底下，可是它的圖**同時是
 * 這張卡的立繪**（沒有另外上傳插圖時，頭像與海報牆用的就是它）。瀏覽器端要串的
 * 前綴在 `assets.js` 的 `CARD_ROUTE_PREFIX`（那個帶斜線，這裡不帶）。
 */
const TAVERN_CARD_PATH = '/api/dsh-tavern/card'

/**
 * 請求 body 上限（JSON 面板請求）。 */
const MAX_BODY_BYTES = 2_000_000

/**
 * 上傳圖片的上限，比 {@link MAX_ASSET_BYTES} 寬一點（表頭也要算進去），
 * 真正的檔案大小限制在 assets.js 裡判斷。
 */
const MAX_UPLOAD_BYTES = MAX_ASSET_BYTES + 100_000

/**
 * 這個位址字串是不是「本機」。
 *
 * 要處理的變體很多：`127.0.0.1`、`::1`、IPv4-mapped 的 `::ffff:127.0.0.1`
 * 與十六進位寫法 `::ffff:7f00:1`、以及使用者可能直接打 `localhost`。
 * 全部都是迴圈位址，所以都可以接受。
 */
function isLoopbackAddress(value) {
  const address = String(value ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (address === '') return false
  if (address === 'localhost' || address === '::1') return true
  if (address.startsWith('127.')) return true
  // IPv4-mapped IPv6：可能是點分十進位，也可能是十六進位（::ffff:7f00:1）。
  if (address.startsWith('::ffff:')) {
    const tail = address.slice('::ffff:'.length)
    if (tail.startsWith('127.')) return true
    if (tail.startsWith('7f')) return true
  }
  return false
}

/**
 * 來源圍籬：只接受「同一台機器、同一個來源」的請求。
 *
 * 為什麼需要它：DSH 的 `webServer` 服務**本身沒有任何來源檢查**（它只負責路由分派），
 * 所以 `POST /api/dsh-tavern/rpc` 預設是「任何連得到這個 port 的東西都能打」。
 * 而我們的 op 會**建立檔案**（`tavern.add`，路徑由呼叫端決定）、
 * **寫入檔案**（`assets.write`）、**刪除檔案**（`assets.delete`）。
 * 綁 `127.0.0.1` 只擋掉遠端，擋不掉「使用者自己開的另一個網頁」。
 *
 * 四項都檢查（照 dsh-portable-tavern 的 guard 做法），少一項就留一個繞過的縫：
 *   1. 連線來源必須是迴圈位址（這是最關鍵的一項——網頁沒辦法定這個）
 *   2. `Host` 也必須是迴圈位址（擋 DNS rebinding）
 *   3. `Sec-Fetch-Site` 不可以是 `cross-site`
 *   4. 有 `Origin` 時，它的 host 必須與 `Host` 相符
 *
 * **刻意留的遠端出口**：有些人真的會透過區網或 `dsh-webui-auth` 之類的插件從別的
 * 機器開這個介面，那時前三項必然不成立。設 `DSH_TAVERN_ALLOW_REMOTE=1` 可以放行
 * 非本機來源，但**第 3、4 項仍然有效**——也就是說別的網頁還是打不進來。
 * 這不是「關掉防護」，是「把防護從『只有本機』放寬成『只有同源』」。
 *
 * @returns 不通過時回傳原因字串，通過時回傳 null。
 */
export function originFenceFailure(req) {
  // 第 3、4 項不分遠近一律檢查。
  const site = String(req.headers?.['sec-fetch-site'] ?? '')
  if (site === 'cross-site') return '跨站請求被拒絕'

  const host = String(req.headers?.host ?? '')
  const origin = String(req.headers?.origin ?? '')
  if (origin !== '') {
    let parsed
    try {
      parsed = new URL(origin)
    } catch {
      return `Origin 無法解析（${origin}）`
    }
    if (parsed.host !== host) return 'Origin 與 Host 不相符'
  }

  // 同源已經確認過了；沒有要求「必須是本機」時就到這裡為止。
  if (String(process.env.DSH_TAVERN_ALLOW_REMOTE ?? '').trim() === '1') return null

  const remote = req.socket?.remoteAddress ?? req.connection?.remoteAddress ?? ''
  if (!isLoopbackAddress(remote)) {
    return `只接受本機連線（來源 ${remote === '' ? '未知' : remote}）；若你刻意從別的機器連，設 DSH_TAVERN_ALLOW_REMOTE=1`
  }

  const hostName = host.startsWith('[') ? host.slice(1, host.indexOf(']')) : host.split(':')[0]
  if (!isLoopbackAddress(hostName)) {
    return `Host 必須是本機位址（收到 ${host === '' ? '空的' : host}）`
  }

  if (origin !== '') {
    const originHostName = new URL(origin).hostname
    if (!isLoopbackAddress(originHostName)) return 'Origin 與 Host 不相符'
  }
  return null
}

/**
 * 掛載宿主半。
 * @param ctx - cordis context（已注入 webServer）
 */
export function apply(ctx) {
  const registry = TavernRegistry.fromEnv()

  /* ------------------------------ 小工具 ------------------------------ */

  const readBody = (req, options) =>
    new Promise((resolve, reject) => {
      const limit = typeof options?.limit === 'number' ? options.limit : MAX_BODY_BYTES
      const asBuffer = options?.binary === true
      const chunks = []
      let total = 0
      let done = false
      const finish = (fn, value) => {
        if (done) return
        done = true
        fn(value)
      }
      const finishReject = (error) => finish(reject, error)
      // 先看 content-length：大檔不必先收進記憶體才拒絕。
      const declared = Number(req.headers?.['content-length'] ?? '')
      if (Number.isFinite(declared) && declared > limit) {
        finishReject(new Error(`body too large（${String(declared)} > ${String(limit)}）`))
        req.destroy()
        return
      }
      req.on('data', (chunk) => {
        total += chunk.length
        if (total > limit) {
          finishReject(new Error(`body too large（超過 ${String(limit)} bytes）`))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        const buffer = Buffer.concat(chunks)
        finish(resolve, asBuffer ? buffer : buffer.toString('utf8'))
      })
      req.on('error', (error) => finishReject(error))
      // 連線被 client 中途關掉時也要收尾，否則這個 Promise 永遠不會 settle。
      req.on('close', () => finishReject(new Error('request aborted')))
    })

  const sendJson = (res, status, payload) => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify(payload))
  }

  /** 從查詢字串取一個參數（資產上傳用；body 是二進位，參數只能放 query）。 */
  const queryValue = (req, key) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const value = url.searchParams.get(key)
    return value === null ? '' : value
  }

  /** 把 `?kind=` 收斂成合法的資產種類。 */
  const assetKind = (req) => {
    const kind = queryValue(req, 'kind')
    if (!Object.prototype.hasOwnProperty.call(ASSET_KINDS, kind)) {
      throw new Error(`不認得的資產種類：${kind === '' ? '(空的)' : kind}`)
    }
    return kind
  }

  /** 同上，但给 JSON 請求用（種類放在 args 裡）。 */
  const requireAssetKind = (value) => {
    if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(ASSET_KINDS, value)) {
      throw new Error(`不認得的資產種類：${typeof value === 'string' && value !== '' ? value : '(空的)'}`)
    }
    return value
  }

  /** 讀一個 JSON body（面板請求都是 JSON）。 */
  const readJsonBody = async (req) => {
    const raw = await readBody(req)
    if (raw === '') return undefined
    return JSON.parse(raw)
  }

  /* ------------------------------ 插圖上傳 ------------------------------ */

  /**
   * 收下上傳的圖片並寫進 `art/`。
   *
   * 圖片用**二進位 body** 傳（不是 base64 JSON）：一張圖常常好幾 MB，
   * base64 會再多 33%，而且面板得先把整張圖轉成字串。種類、擁有者、檔名走
   * query string，因為 body 已經被檔案內容佔滿了。
   */
  const writeAssetFromRequest = async (req, args) => {
    const kind = assetKind(req)
    const owner = queryValue(req, 'owner')
    const found = await registry.requireById(args?.id)
    // 先看「本來有幾張圖」，再寫入——順序反過來的話這個判斷永遠是 false。
    const before = await found.workspace.describeEntityAssets(kind, owner)
    const bytes = await readBody(req, { binary: true, limit: MAX_UPLOAD_BYTES })
    const written = await writeAsset(found.workspace.root, kind, parseAssetOwner(kind, owner), {
      bytes,
      wantedName: queryValue(req, 'name'),
      overwrite: queryValue(req, 'overwrite') === '1',
    })
    // 只有「本來一張圖都沒有」時才自動指定主圖，不然上傳第二張會把主圖搶走。
    if (before.items.length === 0) {
      await found.workspace.setPrimaryAsset(kind, owner, written.name)
    }
    const listed = await found.workspace.describeEntityAssets(kind, owner)
    return { ...listed, written: written.name, renamed: written.renamed }
  }

  /**
   * 匯入角色卡（PNG 或 JSON）。
   *
   * 為什麼要有這條：真實世界的酒館卡**大多是一個 `.png`**，資料藏在 tEXt chunk 裡。
   * 只吃 JSON 等於「使用者從社群下載十張卡，十張都要先自己想辦法轉檔」。
   *
   * 檔案用二進位 body 傳（跟圖片上傳同一條路），因為 PNG 卡同時是圖片也是資料。
   *
   * 行為（使用者：「**PNG 卡直接就是卡**，讀得到、寫得回去」）：
   *   - **PNG**：位元組**原封不動**存成 `characters/<id>.png`——這張 PNG 就是那張卡
   *     （提示詞住在它的 `ccv3` 區塊裡），而且它同時是這張卡的立繪。
   *     ⚠️ **不轉檔、不再留 `originals/`**：原版就是卡片本身，留第二份只會多一個會走樣的真相。
   *     以前這裡會「PNG → JSON ＋ originals ＋ art」三份，現在一份。
   *   - **JSON**：寫成 `characters/<id>.json`（沒有圖的卡）。
   */
  const importCardFromRequest = async (req, args) => {
    const found = await registry.requireById(args?.id)
    const bytes = await readBody(req, { binary: true, limit: MAX_UPLOAD_BYTES })
    if (bytes.length === 0) throw new Error('沒有收到檔案內容')

    const wantedName = queryValue(req, 'name')
    const sourceIsPng = isPng(bytes)

    let card
    let keyword = ''
    if (sourceIsPng) {
      const parsed = readCardFromPng(bytes)
      card = unwrapCard(parsed.card)
      keyword = parsed.keyword
    } else {
      let parsed
      try {
        parsed = JSON.parse(bytes.toString('utf8'))
      } catch (error) {
        throw new Error(
          `這個檔案既不是 PNG 也不是合法 JSON（${String(error?.message ?? error)}）`,
        )
      }
      card = unwrapCard(parsed)
    }
    if (card.name === undefined || card.name === null || card.name === '') {
      // 沒有名字就沒有 id 可用；用檔名當後備，讓使用者至少能匯入。
      const fallback = queryValue(req, 'name').replace(/\.(png|json)$/i, '')
      if (fallback === '') throw new Error('這張卡沒有 name 欄位，也無法從檔名推導')
      card.name = fallback
    }

    // PNG 卡：整份位元組存進去（卡片就是這張圖）。
    const id = sourceIsPng
      ? await found.workspace.writeCardPng('', card.name, bytes)
      : await found.workspace.writeCharacter('', card)

    return {
      id,
      name: typeof card.name === 'string' ? card.name : id,
      source: sourceIsPng ? `png:${keyword}` : 'json',
      // PNG 卡的原版就是卡片本身（沒有另外一份 `originals/`）；JSON 的文字就是資料。
      // 兩個欄位留著是為了不讓客戶端的舊訊息壞掉，值都據實回報。
      originalKept: sourceIsPng,
      cardFile: sourceIsPng ? `${id}.png` : `${id}.json`,
      artAdded: null,
      requestedName: wantedName,
    }
  }

  /**
   * 匯入世界書檔案（`.json`）。
   *
   * 為什麼要這條：人物卡有「📥 匯入卡片」，世界書卻只能「＋ 新增世界書」生一本
   * 空白的——但世界書格式很多種（SillyTavern 的 uid 物件、卡內嵌的陣列、自訂），
   * 使用者手上通常已經有一本，手動貼進編輯器很折磨。跟卡片一樣走二進位 body。
   *
   * **不做任何欄位轉換**：解析成物件就原樣寫入，這是「原始 JSON 編輯器」的同一條原則。
   */
  const importWorldbookFromRequest = async (req, args) => {
    const found = await registry.requireById(args?.id)
    const bytes = await readBody(req, { binary: true, limit: MAX_UPLOAD_BYTES })
    if (bytes.length === 0) throw new Error('沒有收到檔案內容')

    let data
    try {
      data = JSON.parse(bytes.toString('utf8'))
    } catch (error) {
      throw new Error(`這不是合法 JSON（${String(error?.message ?? error)}）`)
    }
    if (data === null || typeof data !== 'object') throw new Error('世界書必須是 JSON 物件或陣列')
    // 陣列或 `{entries:…}` 才算世界書；其他形狀幾乎都是丟錯檔案，早點講清楚。
    const looksLikeBook =
      Array.isArray(data) || (data.entries !== undefined && data.entries !== null)
    if (!looksLikeBook) {
      throw new Error('這不像世界書（既不是陣列，也沒有 entries 欄位）')
    }

    // id 由**檔名**推導，不是由 `data.name`。
    //
    // `worldbook.write` 的內建推導會看 `data.name`，但那是 SillyTavern **內嵌**方言
    // 的欄位；**原生**世界書沒有 `name`（只有 `entries`），所以照那個走會得到
    // `worldbook-<時間>` 這種爛名字。檔名才是使用者認得的東西。
    const requested = queryValue(req, 'name').replace(/\.json$/i, '')
    const id = await found.workspace.writeWorldbook(segmentFromName(requested) || '', data)
    return { id, requestedName: queryValue(req, 'name') }
  }

  /**
   * 收下一個**附件**（使用者丟進對話裡的檔案或圖片）並寫進房間的 `files/`。
   *
   * 為什麼要存一份普通的：送給模型的那一份住在 DSH 的附件服務裡（使用者看不到、
   * 帶不走），而酒館的立場是「帶走這個資料夾就好」。所以同一份位元組在房間裡
   * 再放一份，訊息用 `extra.media` 指向它——重新整理之後畫得出來靠的就是它。
   *
   * 跟插圖上傳同一條路：**二進位 body**（base64 會再多 33%），參數放 query string，
   * 因為 body 已經被檔案內容佔滿了。
   */
  const writeRoomFileFromRequest = async (req, args) => {
    // ⚠️ 二進位 op 的 `args` 是 **undefined**（body 被檔案佔滿了），所以身分參數
    // 只能從 query string 讀——跟 `assets.write` 的 `kind`／`owner` 同一條規矩。
    const found = await registry.requireById(queryValue(req, 'id'))
    const character = queryValue(req, 'character')
    const room = await found.workspace.resolveRoom(character, queryValue(req, 'room'))
    const bytes = await readBody(req, { binary: true, limit: MAX_ROOM_FILE_BYTES + 100_000 })
    const written = await writeRoomFile(found.workspace.roomDir(character, room), {
      bytes,
      wantedName: queryValue(req, 'name'),
      overwrite: queryValue(req, 'overwrite') === '1',
    })
    return {
      character,
      room,
      name: written.name,
      bytes: written.bytes,
      renamed: written.renamed,
      url: roomFileUrl(character, room, written.name),
    }
  }

  /** 刪圖時，如果刪掉的正好是主圖，順手把主圖設定清掉（不留下指向空氣的設定）。 */
  const deleteAssetAndFixPrimary = async (args) => {
    const kind = typeof args?.kind === 'string' ? args.kind : ''
    if (!Object.prototype.hasOwnProperty.call(ASSET_KINDS, kind)) {
      throw new Error(`不認得的資產種類：${kind === '' ? '(空的)' : kind}`)
    }
    const ownerId = typeof args?.owner === 'string' ? args.owner : ''
    const name = typeof args?.name === 'string' ? args.name : ''
    const found = await registry.requireById(args?.id)
    const before = await found.workspace.describeEntityAssets(kind, ownerId)
    await deleteAsset(found.workspace.root, kind, parseAssetOwner(kind, ownerId), name)
    // 刪掉的正好是主圖時，把主圖改成還存在的那一張（而不是每次刪圖都寫一次設定）。
    //
    // ⚠️ 刪掉的是**最後一張**時 `after.primary` 是 `null`，這時要「清掉指定」而不是
    // 「指定 null」——後者會丟 `這個實體沒有這張圖：null`，而且是在**刪檔之後**才丟，
    // 於是檔案沒了、`tavern.json` 還指著它，面板繼續顯示一個不存在的主圖。
    // （這個 bug 是真的踩到的：用 API 刪掉店面圖之後 art/tavern/ 空了，
    //   tavern.json 的 assets 還留著檔名。）
    if (before.primary === name) {
      const after = await found.workspace.describeEntityAssets(kind, ownerId)
      if (typeof after.primary === 'string' && after.primary !== '') {
        await found.workspace.setPrimaryAsset(kind, ownerId, after.primary)
      } else {
        await found.workspace.clearPrimaryAsset(kind, ownerId)
      }
    }
    return found.workspace.describeEntityAssets(kind, ownerId)
  }

  /** session id 的安全形狀（跟 `workspace.js` 的 `SAFE_SESSION_ID` 同一條規矩）。 */
  const SAFE_SESSION_ID = /^session-[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/

  /**
   * 這幾個 session **現在還在記憶體裡嗎**（正在被用）。
   *
   * ⚠️ 為什麼要問：檔案刪掉之後，一個還活著的 session 會在下一次寫入時**又長出
   * 一個新的 `.jsonl`**——留下一個只有未來事件的空殼。那比留著完整紀錄更糟
   * （它看起來像一場對話，其實只有一半）。所以活著的一律**只封存、不刪檔**。
   */
  function liveSessionIds() {
    const store = ctx.get('sessions')
    const out = new Set()
    if (store === undefined || store === null || typeof store.list !== 'function') return out
    let list = []
    try {
      list = store.list()
    } catch {
      return out
    }
    for (const session of list) {
      // ⚠️ 只取葉子欄位（`Session` 是活的物件，不可以整包帶走）。
      const id = session !== null && typeof session === 'object' && typeof session.id === 'string' ? session.id : ''
      if (id !== '') out.add(id)
    }
    return out
  }

  /**
   * 把一個 session 在磁碟上的痕跡刪掉。
   *
   * ⚠️ **位置是「找出來」的，不是「算出來」的**：DSH 把紀錄放在
   * `~/.dsh/sessions/<cwd 的變形>/<sessionId>/`，而那個變形（非 ASCII 會被換掉）
   * 是 DSH 的內部規則——自己重算一份＝兩份會走散的真相，而且錯了會**刪到別人的
   * 資料夾**。所以只掃 `sessions/` 底下的一層，找到同名的那一個才動手。
   *
   * 兩個地方：
   *   1. `sessions/<...>/<sessionId>/`（`session.v3.jsonl.zstd` ＋ `session.lock`）
   *   2. `storages/session_projcache/sessions/<sessionId>.json`（投影快取，可重建）
   *
   * @param sessionId - 要刪的 session。
   * @returns 真的刪掉了幾個資料夾（0 ＝ 找不到）。
   */
  async function purgeSessionFiles(sessionId) {
    if (SAFE_SESSION_ID.test(sessionId) === false) return 0
    const home = resolveDshHome()
    const root = join(home, 'sessions')
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    let removed = 0
    for (const entry of entries) {
      if (entry.isDirectory() === false) continue
      const dir = join(root, entry.name, sessionId)
      const info = await stat(dir).catch(() => undefined)
      if (info === undefined || info.isDirectory() === false) continue
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      removed += 1
    }
    await rm(join(home, 'storages', 'session_projcache', 'sessions', `${sessionId}.json`), { force: true }).catch(
      () => undefined,
    )
    return removed
  }

  /**
   * 把幾個 session 從 DSH 的會話清單上收起來（**封存**）。
   *
   * ⚠️ **為什麼是「封存」不是「刪除」**：DSH 沒有刪除 session 這種事——它原生的
   * 選單只有「改名／分支／**封存**」（`dsh-client-ui-workspace`），而封存就是
   * 「從清單上收起來」（`archivedSessionIds`）。酒館的每一場對話都對應一個 DSH
   * session，而刪掉房間之後那個 session 已經**沒有任何東西對應**——留著它只會在
   * DSH 的側邊欄多一列「未分組」的孤兒（使用者回報的正是這個）。
   *
   * ⚠️ **做在宿主半的理由**：刪除有三個入口（包廂清單、側邊欄 ⋯ 選單、
   * `tavern.remove`），寫在 op 這一層＝只有一份。
   *
   * ⚠️ 用 **lazy `ctx.get()`**（跟 `tavern.pick` 的 `directoryPicker` 同一條規矩，
   * 不是 `inject`）：這個部署沒有那個服務時**安靜地跳過**——收不起來只是清單多一列，
   * 不該讓「刪除」整件事失敗。
   *
   * ⚠️ **不要碰封存以外的東西**：`session.create({sessionId})`（酒館恢復對話走的路）
   * 不看 `archivedSessionIds`，所以封存**不會**讓已經綁好的對話打不開。
   *
   * @param ids - 要收起來的 session id（`room.delete` 回的 `unbound`）。
   * @returns 真的收起來的數量（0 ＝ 這個部署沒有那個服務，或全部失敗）。
   */
  async function archiveDshSessions(ids) {
    const list = (Array.isArray(ids) ? ids : []).filter((one) => typeof one === 'string' && one !== '')
    if (list.length === 0) return 0
    const controller = ctx.get('workspaceController')
    if (controller === undefined || controller === null || typeof controller.archiveSession !== 'function') {
      return 0
    }
    let done = 0
    for (const sessionId of list) {
      try {
        await controller.archiveSession({ sessionId })
        done += 1
      } catch {
        /* 收不起來不影響刪除：那一列還留著而已 */
      }
    }
    return done
  }

  /**
   * 讓 DSH 把**酒館資料夾**當成一個工作區（＝側邊欄那個分組）。
   *
   * ────────────────────────────────────────────────────────────────────────
   * ⚠️ **為什麼要有這一支**：酒館的每一間房都是一個真的 DSH session，而 session
   * 只帶 `cwd`；DSH 的分組單位是**工作區**——`cwd` 不屬於任何工作區的 session
   * 會落到「未分組」。使用者選了資料夾開酒館，期待的顯然是「那個資料夾就是它
   * 的工作區」，而不是先在別的地方開一個再把對話丟進去。
   *
   * ⚠️ **`create` 是冪等的**（`WorkspaceRegistry.create` 的文件：同一個正規化
   * 路徑再叫一次會回既有那一筆，`created: false`），而且**已登記的不會被改名**
   * （`title` 只在建立時使用）。所以「加酒館」「綁 session」「開房間」都可以
   * 放心呼叫，不必自己記狀態。
   *
   * ⚠️ 用 **lazy `ctx.get()`**（同 `archiveDshSessions`）：舊版 DSH 沒有這個
   * 服務時**安靜跳過**。工作區只是分組，少了它對話照樣跑得起來——這一件事
   * 不該讓「加酒館」或「送訊息」失敗。
   * ────────────────────────────────────────────────────────────────────────
   *
   * @param root - 酒館資料夾的絕對路徑。
   * @returns `{ ok, created, workspaceId, reason }`；`ok: false` 時 `reason` 說明原因。
   */
  async function ensureDshWorkspace(root) {
    const path = typeof root === 'string' ? root.trim() : ''
    if (path === '') return { ok: false, created: false, workspaceId: '', reason: 'no-path' }
    const controller = ctx.get('workspaceController')
    if (controller === undefined || controller === null || typeof controller.create !== 'function') {
      return { ok: false, created: false, workspaceId: '', reason: 'no-service' }
    }
    try {
      const value = await controller.create({ path })
      const one = value !== null && typeof value === 'object' ? value : {}
      const workspace = one.workspace !== null && typeof one.workspace === 'object' ? one.workspace : {}
      return {
        ok: true,
        created: one.created === true,
        workspaceId: typeof workspace.id === 'string' ? workspace.id : '',
        reason: '',
      }
    } catch {
      // 資料夾不見了、路徑是相對的、權限…：分組失敗不是致命錯誤（理由見上）。
      return { ok: false, created: false, workspaceId: '', reason: 'failed' }
    }
  }

  /**
   * 這一間酒館的 session 要登記成**哪一個**工作區（2.26）。
   *
   * 有酒館街 → 街；沒有（舊安裝）→ 酒館資料夾。兩者都只是側邊欄的分組，
   * 但決定了使用者在 DSH 看到幾個分組：一個還是 N 個。
   */
  function workspaceRootOf(record, street) {
    if (street !== null && street !== undefined && typeof street.path === 'string' && street.path !== '') return street.path
    return record !== null && record !== undefined && typeof record.path === 'string' ? record.path : ''
  }

  /** 正規化路徑（工作區存的是 realpath；macOS 的 `/var` → `/private/var` 就在這裡對齊）。 */
  async function canonicalPath(path) {
    try {
      return await realpath(path)
    } catch {
      return resolve(path)
    }
  }

  /**
   * 找出「哪一個 DSH 工作區登記在這個路徑上」。
   *
   * ⚠️ 用 `ctx.get('workspaceRegistry')`（lazy）：舊版 DSH 沒有這個服務時回 `null`，
   * 呼叫端當成「本來就沒有」——不要讓清理舊工作區變成搬家失敗的原因。
   *
   * @returns `{ id, path }` 或 `null`。
   */
  async function findDshWorkspace(path) {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined || registry === null || typeof registry.list !== 'function') return null
    const raw = resolve(path)
    const target = await canonicalPath(path)
    let list = []
    try {
      list = registry.list()
    } catch {
      return null
    }
    for (const item of list) {
      const one = item !== null && typeof item === 'object' ? item : {}
      const where = typeof one.path === 'string' ? one.path : ''
      // `where` 在真的 DSH 裡是 realpath；測試／舊資料可能是原始路徑——兩種都比。
      if (where === '' || (resolve(where) !== target && resolve(where) !== raw)) continue
      const id = typeof one.id === 'string' ? one.id : String(one.id ?? '')
      if (id === '') return null
      return { id, path: where }
    }
    return null
  }

  /**
   * 把一間酒館的舊工作區登記刪掉（搬進街之後）。
   *
   * ⚠️ **只刪登記，不刪目錄、不刪 session**（DSH 的 `workspaceRegistry.delete`
   * 就是這樣定義的）。所以呼叫端一定**先封存 session**：留著未封存的 session 再刪
   * 工作區，它們會變成側邊欄的「未分組」——那正是使用者要收掉的東西。
   *
   * @returns `{ ok, reason }`；找不到／沒有服務都算「本來就沒有」（`ok: false` 但不致命）。
   */
  async function deleteDshWorkspace(path) {
    const found = await findDshWorkspace(path)
    if (found === null) return { ok: false, reason: 'not-found' }
    const controller = ctx.get('workspaceController')
    if (controller === undefined || controller === null || typeof controller.delete !== 'function') {
      return { ok: false, reason: 'no-service' }
    }
    try {
      await controller.delete({ workspaceId: found.id })
      return { ok: true, reason: '' }
    } catch {
      return { ok: false, reason: 'failed' }
    }
  }

  /**
   * **收起來 ＋ 真的刪掉檔案**——刪除房間／移除酒館時走這一條。
   *
   * 兩件事的差別（使用者問過「封存是什麼概念」）：
   *   - **封存**＝DSH 從清單上收起來（`archivedSessionIds`），**檔案還在**、可逆。
   *   - **刪檔**＝把 `~/.dsh/sessions/<...>/<id>/` 與投影快取真的刪掉，**不可逆**。
   *
   * ⚠️ 還在記憶體裡的 session **只封存不刪檔**（理由見 `liveSessionIds`），
   * 並在回應裡回報 `skipped`——使用者才不會以為「刪了但空間沒少」是 bug。
   *
   * @param ids - 要處理的 session id。
   * @returns `{ archived, purged, skipped }`。
   */
  async function disposeDshSessions(ids) {
    const list = (Array.isArray(ids) ? ids : []).filter((one) => typeof one === 'string' && one !== '')
    if (list.length === 0) return { archived: 0, purged: 0, skipped: 0 }
    const archived = await archiveDshSessions(list)
    const live = liveSessionIds()
    let purged = 0
    let skipped = 0
    // 街那層的指標也要收掉：留著指向已刪房間／不存在的 session 的檔案只會誤導。
    const street = await registry.street().catch(() => null)
    if (street !== null) {
      for (const sessionId of list) await removeStreetSession(street.path, sessionId).catch(() => false)
    }
    for (const sessionId of list) {
      if (live.has(sessionId)) {
        skipped += 1
        continue
      }
      const removed = await purgeSessionFiles(sessionId)
      if (removed > 0) purged += 1
    }
    return { archived, purged, skipped }
  }

  /* ------------------------------ 機制插件 ------------------------------ */

  /**
   * 已載入的插件模組（`檔案路徑 → { mtimeMs, module }`）。
   *
   * ⚠️ **用 mtime 當快取鍵**：使用者改一個字、存檔、再跑一次，就應該是新版
   * ——不必重啟 `dsh web`。`import()` 的 ESM 快取是靠 URL 分身的，所以
   * 載入時把 mtime 接在 query string（`?v=<mtime>`）；同一版只多一個 entry。
   *
   * 這個 Map 只會隨「改過的插件」長大，數量等於使用者真的改過幾次檔案；
   * 換頁／重啟就清空。
   */
  const pluginModules = new Map()

  /**
   * 同一間房的「讀 → 改 → 寫」鎖。
   *
   * ⚠️ **工作流的同一層是可以並聯的**：兩顆 `plugin` 節點（或一顆 plugin ＋
   * 一顆 `game`）同一輪跑，`applyRoomState`／`applyRoomGame` 都是
   * 「讀整份 → 改 → 寫整份」——沒有鎖的話，後寫的那一顆會把先寫的整份蓋掉，
   * 而兩顆都會回報「成功」。這不是理論風險：工作流的節點就是這樣被設計成
   * 可以並聯的（`docs/workflow-plan.md` §6.2）。
   *
   * 鎖的粒度是（酒館根目錄 ＋ 房間）：不同房間互不等待，這是刻意的。
   */
  const roomWriteLocks = new Map()

  /**
   * 排進同一間房的寫入佇列（前一個失敗也照跑——失敗的是它，不是下一個）。
   *
   * @param key - 寫入身分（`<root>\n<room>`）。
   * @param run - 真的要跑的 async 函式。
   */
  function withRoomWriteLock(key, run) {
    const previous = roomWriteLocks.get(key) ?? Promise.resolve()
    const current = previous.then(() => run(), () => run())
    const settled = current.then(() => undefined, () => undefined)
    roomWriteLocks.set(key, settled)
    settled.then(() => {
      // 佇列空了就把 key 收掉：地圖不該隨著房間數長大（而且 rooms 會搬家）。
      if (roomWriteLocks.get(key) === settled) roomWriteLocks.delete(key)
    })
    return current
  }

  /**
   * 載入一個插件模組。
   *
   * ⚠️ **動態 `import()` 是這個 repo 唯一的例外**：`verify.mjs` 的零依賴檢查
   * 掃的是**靜態** import 與**字面量**的動態 import（引號裡直接寫死的路徑）；
   * 這裡的 specifier 是由
   * `pathToFileURL()` 產生的變數，不會在啟動時解析（DSH loader 掛不起來的
   * 風險與它無關）。但這也代表它**不受那個檢查保護**——所以路徑一定先經過
   * `workspace.resolveWithin()`，而且只准出現在這一支（見 `docs/plugin-plan.md`
   * §6）。
   *
   * @param file - 絕對路徑（已經由 `resolveWithin` 保證在 `plugins/` 裡）。
   * @param mtimeMs - `stat()` 的 mtime（快取鍵）。
   */
  async function loadPluginModule(file, mtimeMs) {
    /**
     * ⚠️ **不要四捨五入**：`mtimeMs` 在有些檔案系統上是小數，兩次存檔可能落在
     * 同一毫秒內（編輯器快速存檔）。取整會讓「改了但沒生效」變成偶發的怪事。
     */
    const key = typeof mtimeMs === 'number' ? String(mtimeMs) : 't' + String(Date.now())
    const cached = pluginModules.get(file)
    if (cached !== undefined && cached.key === key) return cached.module
    let module
    try {
      module = await import(pathToFileURL(file).href + '?v=' + encodeURIComponent(key))
    } catch (error) {
      throw new Error('載入插件失敗：' + String(error?.message ?? error))
    }
    pluginModules.set(file, { key, module })
    return module
  }

  /**
   * 真的跑一顆插件節點：載入模組 → 組 `ctx` → 等 `run()` → 套用變更。
   *
   * 由 `plugin.run` 在「同一間房的寫入鎖」裡呼叫；它自己不碰鎖（鎖是節點層的事）。
   */
  async function runPluginNode({ workspace, character, room, plugin, file, args }) {
    const info = await stat(file).catch(() => null)
    if (info === null || info.isFile() !== true) {
      throw new Error(`找不到插件：${PLUGIN_DIR}/${plugin}${PLUGIN_EXT}`)
    }
    /**
     * 讀這一輪的兩份現場（**唯讀複本**交給插件）。
     *
     * ⚠️ 一定要給複本：插件是使用者手寫的程式，直接把手上的物件交出去，
     * 它改一改就等於繞過 `applyStatePatch` 的清洗。要改就回傳 patch。
     */
    const stateRead = await workspace.readRoomState(character, room)
    const gameRead = await workspace.readRoomGame(character, room)
    const clone = (value) => {
      try {
        return JSON.parse(JSON.stringify(value ?? {}))
      } catch {
        return {}
      }
    }
    const rawConfig =
      args?.config !== null && typeof args?.config === 'object' && Array.isArray(args?.config) === false ? args.config : {}
    const limit = (value) => (typeof value === 'string' ? value.slice(0, PLUGIN_LIMITS.inputLength) : '')
    const context = {
      input: limit(args?.input),
      upstream: limit(args?.upstream),
      config: clone(rawConfig),
      state: clone(stateRead.state),
      game: clone(gameRead.game),
      character,
      room,
      now: new Date().toISOString(),
    }
    const started = Date.now()
    let raw
    let timer = null
    try {
      /**
       * ⚠️ **載入也算在逾時裡面**：模組的 top-level `await`（例如頂層去 fetch
       * 一個不回話的主機）也是使用者的程式；只包 `run()` 的話，卡在載入時
       * `plugin.run` 會永遠不 settle，而客戶端那一邊只會看到自己的 15 秒逾時。
       */
      raw = await Promise.race([
        (async () => {
          const module = await loadPluginModule(file, info.mtimeMs)
          if (typeof module.run !== 'function') {
            throw new Error(`插件「${plugin}」沒有 export function run(ctx)`)
          }
          return module.run(context)
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`超過 ${String(PLUGIN_LIMITS.timeoutMs)} ms（載入或執行）`))
          }, PLUGIN_LIMITS.timeoutMs)
          // 不要讓計時器拖住行程結束（Node 的 timer 有 unref）。
          if (typeof timer.unref === 'function') timer.unref()
        }),
      ])
    } catch (error) {
      throw new Error(`插件「${plugin}」失敗：${String(error?.message ?? error)}`)
    } finally {
      // 插件先跑完時把計時器收掉：不然它會在 5 秒後才醒來、對一個已經結束的
      // race 丟 reject（不會炸，但沒有必要留著）。
      if (timer !== null) clearTimeout(timer)
    }
    const ms = Date.now() - started
    const normalized = normalizePluginReturn(raw)
    if (normalized.ok !== true) throw new Error(`插件「${plugin}」失敗：${normalized.error}`)

    const dropped = [...stateRead.dropped, ...gameRead.dropped, ...normalized.dropped]
    let stateChanged = 0
    let gameChanged = 0
    let results = []
    /** 套用後的 state（給客戶端更新它手上的快照用；沒有 patch 時是 null）。 */
    let stateAfter = null
    /**
     * 套用變更：**失敗不吞掉文字**（跟裁定節點的寫檔失敗同一條規矩）。
     * 文字是這一輪的敘事，檔案是旁支；旁支壞掉不該讓整段消失。
     */
    try {
      if (normalized.state !== null) {
        const applied = await workspace.applyRoomState(character, room, normalized.state)
        stateChanged = applied.changed
        stateAfter = applied.state === undefined ? null : applied.state
        dropped.push(...applied.dropped)
      }
      if (normalized.game.length > 0) {
        const applied = await workspace.applyRoomGame(character, room, normalized.game)
        gameChanged = applied.changed
        results = Array.isArray(applied.results) ? applied.results : []
        dropped.push(...applied.dropped)
      }
    } catch (error) {
      dropped.push('套用變更失敗：' + String(error?.message ?? error))
    }
    /**
     * ⚠️ **動作的結果不能消失。**
     *
     * 插件可以只回 `game` 動作、不回文字（例如 `check` 判定）。那時下游只看得到
     * 空白，使用者完全不知道骰了幾點、成功還是失敗——所以這裡把每個動作的
     * 結果文字接成 `text`／`dropped`。
     */
    const resultLines = results
      .map((one) => (one !== null && typeof one === 'object' && typeof one.text === 'string' ? one.text.trim() : ''))
      .filter((line) => line !== '')
    const failedLines = results
      .filter((one) => one !== null && typeof one === 'object' && one.ok === false)
      .map((one) => (typeof one.text === 'string' && one.text.trim() !== '' ? one.text.trim() : '動作失敗'))
    if (failedLines.length > 0) dropped.push('動作失敗：' + failedLines.join('；'))
    let text = normalized.text
    if (text === '') {
      if (resultLines.length > 0) {
        // 判定／穿脫的結果本身就是這一顆節點的輸出（插件沒寫台詞時）。
        text = resultLines.join('；')
      } else if (stateChanged > 0 || gameChanged > 0) {
        // 插件只改數值、不寫文字時，下游還是要看得到「發生了什麼」。
        text = `（插件「${plugin}」套用了 ${String(stateChanged + gameChanged)} 項變更）`
      }
    }
    return {
      plugin,
      text,
      stateChanged,
      gameChanged,
      results,
      state: stateAfter,
      log: normalized.log,
      dropped,
      ms,
      room,
    }
  }

  /* ------------------------------ 路由表 ------------------------------ */

  const routes = {
    /* 酒館街 */
    'tavern.list': async () => {
      const listed = await registry.list()
      return { ...listed, build: TAVERN_BUILD, registryFile: registry.file, layout: SUBDIRS }
    },
    /** 街頁：每間酒館的卡片（計數＋最近三間房）。讀取只讀。 */
    'street.cards': async () => ({ ...(await registry.cards()), build: TAVERN_BUILD }),
    'tavern.add': async (args) => {
      const path = typeof args?.path === 'string' ? args.path.trim() : ''
      if (path === '') throw new Error('請提供資料夾路徑')
      const result = await registry.add(path, args?.name)
      /**
       * 2.26：有酒館街就把**街**登記成工作區（而不是這間酒館）。
       * 匯入的酒館住在外面的話，它的 session 還是用街當 `cwd`，
       * 所以側邊欄只有一個分組。
       */
      const state = await registry.read()
      const dshWorkspace = await ensureDshWorkspace(workspaceRootOf(result.tavern, state.street))
      return {
        ...(await registry.list()),
        created: result.created,
        skeleton: result.skeleton,
        added: result.tavern,
        dshWorkspace,
      }
    },
    /**
     * 在酒館街裡開一間新酒館（2.26 的「＋ 新增酒館」）。
     *
     * 跟 `tavern.add` 的差別：這一條**不必選資料夾**——街已經選過了，
     * 新酒館就是街裡的一個子資料夾（名稱由使用者輸入）。
     */
    'tavern.create': async (args) => {
      const result = await registry.create(args?.name)
      const state = await registry.read()
      const dshWorkspace = await ensureDshWorkspace(workspaceRootOf(result.tavern, state.street))
      return {
        ...(await registry.list()),
        created: result.created,
        skeleton: result.skeleton,
        added: result.tavern,
        dshWorkspace,
      }
    },
    /**
     * 設定酒館街（一次性）：選一個資料夾，把名冊上還在街外的酒館全部搬進去。
     *
     * ⚠️ **搬遷不能偷偷來**：搬完之後舊 session 的 `cwd` 就消失了，所以每一間
     * 搬之前先確認沒有對話在跑、封存舊 session、再刪掉舊的工作區登記，搬完把
     * 綁定作廢（`resetSessions`）。這些都在 hooks 裡，任何一步失敗就跳過那一間，
     * 回報原因（`failed`）。
     */
    'street.setup': async (args) => {
      const path = typeof args?.path === 'string' ? args.path.trim() : ''
      if (path === '') throw new Error('請提供酒館街的資料夾路徑')
      const archive = async (record) => {
        const workspace = new TavernWorkspace(record.path)
        const bindings = await workspace.listSessionBindings().catch(() => [])
        const ids = bindings.map((one) => one.sessionId).filter((id) => typeof id === 'string' && id !== '')
        const live = liveSessionIds()
        const running = ids.filter((id) => live.has(id))
        if (running.length > 0) {
          return { ok: false, reason: `有 ${running.length} 個對話正在使用中，等它跑完再搬這一間`, sessionIds: ids }
        }
        await archiveDshSessions(ids)
        const workspaceRemoved = await deleteDshWorkspace(record.path)
        return { ok: true, sessionIds: ids, archived: ids.length, workspaceRemoved }
      }
      const previous = await registry.street()
      const report = await registry.setupStreet(path, args?.name, {
        beforeMove: archive,
        afterMove: async (moved) => {
          const state = await registry.read()
          const street = state.street === null ? '' : state.street.path
          if (street !== '') {
            await removeStreetSessionsOf(street, { tavern: moved.slug, tavernPath: moved.from }).catch(() => 0)
          }
          await new TavernWorkspace(moved.path, { street }).resetSessions().catch(() => [])
        },
      })
      const dshWorkspace = report.street === null ? null : await ensureDshWorkspace(report.street.path)
      /**
       * 「換位置」（2.26.1）：舊街如果已經沒有登記的酒館了，就把它那個空的工作區
       * 登記收掉——不然側邊欄會留一個沒有對話的舊分組。
       * 舊資料夾**不刪**（只收工作區登記），要不要搬走由使用者自己決定。
       */
      let previousWorkspace = null
      if (previous !== null && report.street !== null && resolve(previous.path) !== resolve(report.street.path)) {
        const after = await registry.read()
        const stillUsed = after.taverns.some((one) => isInside(join(previous.path, 'taverns'), one.path))
        if (stillUsed === false) previousWorkspace = await deleteDshWorkspace(previous.path)
      }
      return { ...report, previousWorkspace, dshWorkspace, ...(await registry.list()) }
    },
    /**
     * 把某一間「街外」的酒館搬進街裡（2.26）。
     *
     * 搬完舊 session 一樣得作廢（`cwd` 不可變），所以流程與 `street.setup` 的
     * 單間版本相同：確認沒有對話在跑 → 封存 → 刪舊工作區 → 搬 → 作廢綁定。
     */
    'tavern.move': async (args) => {
      const found = await registry.requireById(args?.id)
      const street = found.street
      if (street === null) throw new Error('還沒有設定酒館街——先選一個資料夾當酒館街')
      /**
       * 已經在街裡 → 什麼都不做。**不要**往下走封存那一段：那會把一個好好的
       * 對話封存掉，只因為使用者按了一下（或連點兩下）「搬進街」。
       */
      const already = slugOfStreetPath(street.path, found.record.path)
      if (already !== '') {
        return { ...(await registry.list()), moved: { id: found.record.id, name: found.record.name, moved: false, path: found.record.path, slug: already } }
      }
      const bindings = await found.workspace.listSessionBindings().catch(() => [])
      const ids = bindings.map((one) => one.sessionId).filter((id) => typeof id === 'string' && id !== '')
      const live = liveSessionIds()
      const running = ids.filter((id) => live.has(id))
      if (running.length > 0) throw new Error('這間酒館有對話正在使用中——等它跑完再搬進街')
      await archiveDshSessions(ids)
      await deleteDshWorkspace(found.record.path)
      const moved = await registry.moveIntoStreet(found.record.id)
      await removeStreetSessionsOf(street.path, { tavern: moved.slug, tavernPath: found.record.path }).catch(() => 0)
      await new TavernWorkspace(moved.path, { street: street.path }).resetSessions().catch(() => [])
      await ensureDshWorkspace(street.path)
      return { ...(await registry.list()), moved }
    },

    'tavern.remove': async (args) => {
      /**
       * ⚠️ **先把綁定讀出來再移除酒館**（`registry.remove` 之後就拿不到那間酒館的
       * workspace 了）。整間酒館的所有對話都對應著 DSH 的 session——不收起來的話，
       * 使用者「把酒館從酒館街移除」之後會發現 DSH 的側邊欄多出一堆「未分組」。
       */
      let bound = []
      try {
        const found = await registry.requireById(args?.id)
        const rows = await found.workspace.listSessionBindings()
        bound = rows.map((one) => one.sessionId)
      } catch {
        /* 讀不到就算了：移除酒館本身不該被這件事擋住 */
      }
      // 街那層的指標也一起收掉（不然它會指向一個名冊上不存在的酒館）。
      try {
        const state = await registry.read()
        if (state.street !== null) {
          const record = state.taverns.find((item) => item.id === args?.id)
          if (record !== undefined) {
            await removeStreetSessionsOf(state.street.path, { tavern: record.slug, tavernPath: record.path })
          }
        }
      } catch {
        /* 清不掉指標不影響移除 */
      }
      await registry.remove(args?.id)
      await disposeDshSessions(bound)
      return registry.list()
    },
    'tavern.select': async (args) => {
      await registry.select(args?.id)
      return registry.list()
    },
    /**
     * 把這一間酒館的資料夾登記成 DSH 的工作區（＝側邊欄那個分組）。
     *
     * ⚠️ 為什麼需要一個**獨立的 op**：`tavern.add` 只涵蓋「新開的酒館」，
     * `session.bind` 只涵蓋「新開的 session」。既有的酒館／既有的對話要在
     * **打開房間**的那一刻就歸位，否則使用者看到的是「一堆未分組」——那正是
     * 他們回報的畫面。客戶端只在換酒館時問一次（見 `ChatPanel` 的
     * `workspaceAsked`），所以這不是一個會被反覆呼叫的熱路徑。
     *
     * 冪等：同一個資料夾再叫一次只會回既有那一筆（`created: false`）。
     *
     * ⚠️ 2.26 起登記的是**酒館街**（有街的話），不是酒館資料夾——所有酒館的
     * session 都用街當 `cwd`，所以側邊欄只該有一個分組。
     */
    'tavern.workspace': async (args) => {
      const found = await registry.requireById(args?.id)
      return ensureDshWorkspace(workspaceRootOf(found.record, found.street))
    },
    'tavern.update': async (args) => {
      await registry.update(args?.id, { name: args?.name, icon: args?.icon })
      return registry.list()
    },
    'tavern.rename': async (args) => {
      await registry.rename(args?.id, args?.name)
      return registry.list()
    },

    /**
     * 叫出作業系統的資料夾選擇器。
     * 只在「有人坐在這台機器前面」時可行（原生對話框）；遠端或沙箱擋住時
     * 回傳明確的訊息，面板會請使用者直接輸入路徑。
     */
    'tavern.pick': async () => {
      const picker = ctx.get('directoryPicker')
      if (picker === undefined) {
        return { path: null, reason: '這個部署沒有掛資料夾選擇器，請直接輸入路徑' }
      }
      let capability
      try {
        capability = picker.capability()
      } catch (error) {
        return { path: null, reason: `讀不到選擇器能力：${String(error?.message ?? error)}` }
      }
      if (capability?.kind !== 'native') {
        return { path: null, reason: '這個部署的選擇器不是原生對話框，請直接輸入路徑' }
      }
      try {
        const path = await capability.pick(new AbortController().signal)
        return { path: typeof path === 'string' && path !== '' ? path : null, reason: null }
      } catch (error) {
        return { path: null, reason: `開不了資料夾選擇器（${String(error?.message ?? error)}），請直接輸入路徑` }
      }
    },

    /* 目前酒館的概況 */
    workspace: async () => {
      const found = await registry.active()
      if (found === undefined) {
        const listed = await registry.list()
        return { root: '', name: '', exists: false, counts: {}, settings: null, render: null, formatBooks: [], layout: SUBDIRS, ...listed }
      }
      const summary = await found.workspace.summary()
      const settings = await found.workspace.readSettings()
      /**
       * ⚠️ 回覆格式（`render.json`）**也掛在這裡**，理由與 `settings` 一模一樣：
       * 客戶端讀一次概要就要拿到「這一間酒館現在怎麼運作」的全部。
       * 少一個欄位的症狀是**安靜的**——對話頁會一直用內建的 `plain` 設定，
       * 而畫面看起來完全正常（只是模型給的格式不被讀懂）。
       */
      const render = await found.workspace.readRender()
      /**
       * ⚠️ **哪幾本世界書「也在教回覆格式」**——這是「一個東西兩個來源」的警告來源。
       *
       * 格式指令可以有兩個老師：世界書（`constant` 條目，住在**訊息**裡）與
       * `render.json`（plugin 送進**系統提示**）。兩個同時開著就會給模型兩份
       * 規格（例如 `data` 一邊說用 `text`、一邊說用 `rows`），而設定頁要看得見
       * 那件事——不能靠使用者記得。
       *
       * 讀不到就回空陣列：那只是提示，不該讓整份概要讀不出來。
       */
      const formatBooks = await found.workspace.formatSpecBooks().catch(() => [])
      const listed = await registry.list()
      return { ...summary, settings, render, formatBooks, layout: SUBDIRS, ...listed }
    },

    /* 人物卡 */
    'character.list': async (args) => (await registry.requireById(args?.id)).workspace.listCharacters(),
    'character.read': async (args) => (await registry.requireById(args?.id)).workspace.readCharacter(args?.card),
    'character.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeCharacter(args?.card ?? '', args?.payload),
    'character.delete': async (args) => (await registry.requireById(args?.id)).workspace.deleteCharacter(args?.card),
    /**
     * 開一張新卡。
     *
     * 面板的「＋ 新增角色」走這條——以前面板直接呼叫不存在的 `character.create`，
     * 結果那顆按鈕永遠回 `unknown op "character.create"`。寫入邏輯本身就在
     * `writeCharacter`（id 留空＝由卡片名稱推導檔名），所以這裡只負責給一個名字。
     */
    'character.create': async (args) => {
      const found = await registry.requireById(args?.id)
      const name = typeof args?.name === 'string' && args.name.trim() !== '' ? args.name.trim() : '新角色'
      const id = await found.workspace.writeCharacter('', { name })
      return { id, name }
    },
    /** 匯入卡片檔（PNG 或 JSON）；檔案用二進位 body 傳。 */
    'character.import': (args, req) => importCardFromRequest(req, args),

    /* 世界書 */
    'worldbook.list': async (args) => (await registry.requireById(args?.id)).workspace.listWorldbooks(),
    'worldbook.read': async (args) => (await registry.requireById(args?.id)).workspace.readWorldbook(args?.book),
    'worldbook.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeWorldbook(args?.book ?? '', args?.payload),
    /**
     * 世界書的**注入位置**（2.6.65）——**讀**的那一半。
     *
     * 每一本書最後會被放在哪裡（酒館層的預設已經算進去，所以使用者看到的
     * 是「它會被放在哪」而不是「它寫了什麼」）。
     *
     * ⚠️ **寫**的那一半在 `worldbook.position`——只改那本書的 `position`
     * 一個欄位，不是整本送過來（理由寫在 `workspace.writeWorldbookPosition()`）。
     */
    'worldbook.positions': async (args) => (await registry.requireById(args?.id)).workspace.worldbookPositions(),
    /**
     * **這一間房**會把每一本世界書放在哪（書 → 房 → 酒館，三層一起算）。
     *
     * ⚠️ 與上面那一支分開是必要的：房間那一頁要顯示的是「**在這一間房裡**」
     * 的位置，而酒館那一支只算到酒館層。拿錯的那一支會顯示錯的位置
     * ——而那是**安靜的**：使用者看到一個位置、實際送去的是另一個。
     */
    'worldbook.roomPositions': async (args) =>
      (await registry.requireById(args?.id)).workspace.roomWorldbookPositions(args?.character, args?.room),
    /**
     * **這一間房裡**某一本書的每一條條目（含這一間房的優先序）。
     *
     * ⚠️ 條目的**鍵由宿主半算**（`entryKeyOf`）並隨回應回去——客戶端要送
     * 「某一條的覆寫」就得知道鍵，兩邊各算一份就是同一個東西兩個來源
     * （走散時是**安靜的**：覆寫存到不存在的鍵上、永遠不生效）。
     * 順便回內容給「▸ 內容」畫——**唯讀**，房間不改書。
     */
    'worldbook.roomEntries': async (args) =>
      (await registry.requireById(args?.id)).workspace.roomEntries(args?.character, args?.room, args?.book),
    /**
     * 改一本世界書的**注入位置**（2.6.59）。
     *
     * ⚠️ `where` 給 `null`／`''` ＝ **把書裡的 `position` 刪掉**（＝回到
     * 「跟著酒館預設」）。2.6.71 才有這個三態——在那之前畫面上寫著
     * 「請自己到原始 JSON 把 position 刪掉」，那是一個做不到的設定。
     */
    'worldbook.position': async (args) => ({
      position: await (await registry.requireById(args?.id)).workspace.writeWorldbookPosition(args?.book, args?.where),
    }),
    'worldbook.delete': async (args) => (await registry.requireById(args?.id)).workspace.deleteWorldbook(args?.book),
    /** 匯入世界書檔（.json）；檔案用二進位 body 傳。 */
    'worldbook.import': (args, req) => importWorldbookFromRequest(req, args),

    /* 酒館模式自己的 preset（使用者第一次要開對話時才裝，不在啟動時裝） */
    /**
     * 確保「酒館模式」這個 preset **在 DSH 的名冊上**。
     *
     * ⚠️ **DSH 0.2 起，preset 不再是 `~/.dsh/.agent-presets/<id>/` 那個資料夾**
     * ——它變成 `agentPresets` 服務上的一筆定義。舊資料夾**沒有任何程式在讀**，
     * 所以只寫那個資料夾的版本會回 `action: 'created'`、畫面一切正常，然後
     * `session.create({ agentPreset: 'dsh-tavern' })` 找不到 preset ⇒
     * **酒館對話開不起來**（回覆格式／世界書／卡片提示詞全部掛在那份 agent 面上）。
     *
     * 兩條路的分工：有 `agentPresets` 服務就走**執行期註冊**（正解）；
     * 沒有（舊版 DSH）才退回寫那個資料夾。**註冊失敗不要再寫資料夾**——
     * 那會回一個假的成功，而使用者看到的是「開不起來」。
     */
    'preset.ensure': async (args) => {
      const entry = agentEntryPath(import.meta.url)
      const presets = ctx.get('agentPresets')
      if (presets !== undefined && presets !== null) {
        return registerAgentPreset({ agentPresets: presets, entry, config: args?.config })
      }
      return ensurePreset({ dshHome: args?.dshHome, entry, config: args?.config })
    },
    /**
     * preset 現況。**舊目錄那一份與名冊那一份都回報**：
     * 只有舊目錄存在、名冊上沒有的話，那就是「裝了但開不起來」的狀態，
     * 面板要能說出來（見 `registerAgentPreset` 的檔頭）。
     */
    'preset.status': async (args) => {
      const legacy = await describePreset({ dshHome: args?.dshHome })
      const presets = ctx.get('agentPresets')
      let row = null
      if (presets !== null && presets !== undefined && typeof presets.list === 'function') {
        try {
          const rows = await presets.list()
          row = Array.isArray(rows) ? rows.find((one) => one !== null && typeof one === 'object' && one.id === PRESET_ID) ?? null : null
        } catch {
          row = null
        }
      }
      return {
        ...legacy,
        via: presets !== null && presets !== undefined ? 'registry' : 'legacy',
        registered: row !== null,
        broken: row !== null && typeof row.broken === 'string' ? row.broken : null,
      }
    },
    'preset.remove': async (args) => removePreset({ dshHome: args?.dshHome }),

    /* ------------------------------- 房間 -------------------------------
     *
     * 一間房＝一個資料夾（`chats/<角色>/<roomId>/`，見 `docs/room-layout.md`）。
     *
     * ⚠️ **這裡是唯一的一組**。2.6.46（6b）把 `chat.*` 那六個相容 op 拆掉了：
     * 它們與 `room.*` 是等價的別名，留著只是「同一個東西有兩組名字」。
     * 拆的順序刻意是「客戶端先切、op 後拆」——反過來的話中間那段時間介面是壞的。
     */
    /**
     * 列出房間。**帶角色就只列那個角色，不帶就列整間酒館的。**
     *
     * 為什麼讓角色參數可省略：客戶端要的那一份是「整間酒館的對話」（側邊欄／大廳／
     * 卡司的清單都是），而 `room.list` 原本只能按角色列——那正是 6b（拿掉 `chat.*`
     * 相容層）卡住的地方：沒有「列全部」的入口，客戶端就切不過去。
     *
     * ⚠️ 不帶角色時走的是 `listAllRooms()`（更早叫 `listChats`，已經改過名了）。
     */
    'room.list': async (args) => {
      const found = await registry.requireById(args?.id)
      return typeof args?.character === 'string' && args.character !== ''
        ? found.workspace.listRooms(args.character)
        : found.workspace.listAllRooms()
    },
    'room.create': async (args) =>
      (await registry.requireById(args?.id)).workspace.createRoom(args?.character, args?.name),
    'room.read': async (args) =>
      (await registry.requireById(args?.id)).workspace.readRoom(args?.character, args?.room),
    'room.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeRoom(
        args?.character,
        args?.room,
        args?.patch,
      ),
    'room.rename': async (args) =>
      (await registry.requireById(args?.id)).workspace.renameRoom(
        args?.character,
        args?.room,
        args?.name,
      ),
    'room.delete': async (args) => {
      const found = await registry.requireById(args?.id)
      const result = await found.workspace.deleteRoom(args?.character, args?.room)
      /**
       * 房間已經沒有了 → 它對應的 DSH session **收起來 ＋ 真的刪檔**。
       * 使用者（2026-09-27）：「封存 ＋ 真的刪檔（不可逆）」。
       */
      const disposed = await disposeDshSessions(result?.unbound)
      return { ...result, ...disposed }
    },
    /**
     * 讀一間房的訊息。
     *
     * ⚠️ **先 `resolveRoom`**（而不是直接 `readRoomMessages`）：那一支對不存在的房間
     * 回**空陣列**，於是「房間被刪掉了」會安靜地畫成一份空對話。舊的 `chat.messages`
     * 就是先解析再讀（送錯 id 會**明確報錯**），6b 拆掉相容層時把這個行為一起帶過來
     * ——否則 6b 就不是純改名，而是順手改了一個錯誤路徑的語意。
     */
    'room.messages': async (args) => {
      const found = await registry.requireById(args?.id)
      const room = await found.workspace.resolveRoom(args?.character, args?.room)
      return found.workspace.readRoomMessages(args?.character, room)
    },
    /** 追加訊息。同樣先 `resolveRoom`——理由與 `room.messages` 一字不差。 */
    'room.append': async (args) => {
      const found = await registry.requireById(args?.id)
      const room = await found.workspace.resolveRoom(args?.character, args?.room)
      return found.workspace.appendRoomMessages(args?.character, room, args?.messages)
    },

    /**
     * 每句一檔（`rooms/<room>/turns/`）——**投影**，不是真相。
     *
     * 使用者：「如果需要的話可以直接每句對話變成一個具體的文件」。所以這一個 op
     * 把 `chat.jsonl` 攤成「一則一檔」，給人看、給搜尋、給外面的 agent 讀；
     * `chat.jsonl` 一個字都不動（可重建、可整包刪掉）。
     *
     * ⚠️ 先 `resolveRoom`（同 `room.messages`）：送錯 id 要**明確報錯**，
     * 不要安靜地在一個不存在的房間裡生成 0 個檔案。
     */
    'room.turns': async (args) => {
      const found = await registry.requireById(args?.id)
      const room = await found.workspace.resolveRoom(args?.character, args?.room)
      return found.workspace.projectRoomTurns(args?.character, room)
    },

    /**
     * **這一場的狀態**（`rooms/<room>/state.json`，2.27.0）。
     *
     * 三個 op 刻意分開：
     *   - `state.read`：🪞 分頁與客戶端執行器讀。
     *   - `state.write`：🪞 分頁整份存。
     *   - `state.apply`：裁定節點只改它指到的欄位（不會蓋掉同時的手改）。
     *
     * ⚠️ 三個都先 `resolveRoom`：送錯房間 id 要**明確報錯**，不要在一個
     * 不存在的資料夾裡安靜地寫出一份狀態。
     */
    'state.read': async (args) =>
      (await registry.requireById(args?.id)).workspace.readRoomState(args?.character, args?.room),
    'state.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeRoomState(
        args?.character,
        args?.room,
        args?.state ?? {},
      ),
    'state.apply': async (args) =>
      (await registry.requireById(args?.id)).workspace.applyRoomState(
        args?.character,
        args?.room,
        args?.patch ?? {},
      ),

    /**
     * **裝備與數值**（`rooms/<room>/game.json`，2.28.0）。
     *
     * `game.apply` 接受 `actions` 陣列，依序套用；一個失敗不中斷其他動作。
     * 只有真的有變更才寫檔，所以 `read`／`check` 不會讓 mtime 亂跳。
     */
    'game.read': async (args) =>
      (await registry.requireById(args?.id)).workspace.readRoomGame(args?.character, args?.room),
    'game.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeRoomGame(
        args?.character,
        args?.room,
        args?.game ?? {},
      ),
    'game.apply': async (args) =>
      (await registry.requireById(args?.id)).workspace.applyRoomGame(
        args?.character,
        args?.room,
        args?.actions ?? [],
      ),

    /**
     * **劇本層**（`rooms/<room>/story.json`，2.31.0）。
     *
     * 三個 op 跟 state／game 同一組形狀：`read` 不建檔、`write` 整份清洗後存、
     * `activate` 是唯一有箭頭的地方——把這一幕的場景欄位寫進 `state.json`，
     * 讓模型讀到的「現在」和作者寫的「這一幕」不會各說各話。
     */
    'story.read': async (args) =>
      (await registry.requireById(args?.id)).workspace.readRoomStory(args?.character, args?.room),
    'story.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeRoomStory(
        args?.character,
        args?.room,
        args?.story ?? {},
      ),
    'story.activate': async (args) =>
      (await registry.requireById(args?.id)).workspace.activateRoomScene(
        args?.character,
        args?.room,
        args?.scene ?? '',
      ),

    /* --------------------------------- 記憶 ---------------------------------
     *
     * 一間房自己的長期記憶（`rooms/<room>/memory/*.md`）。**純檔案、零模型**：
     * 插件只負責存／讀／注入，摘要由外面的 agent 明確觸發（設計見
     * `docs/turns-memory-plan.md` §3）。
     *
     * ⚠️ 三個 op 都先 `resolveRoom`：送錯房間 id 要**明確報錯**，不要在一個
     * 不存在的資料夾裡安靜地寫出記憶。
     */
    'memory.list': async (args) => {
      const found = await registry.requireById(args?.id)
      const room = await found.workspace.resolveRoom(args?.character, args?.room)
      return found.workspace.listMemories(args?.character, room)
    },
    'memory.write': async (args) => {
      const found = await registry.requireById(args?.id)
      const room = await found.workspace.resolveRoom(args?.character, args?.room)
      return found.workspace.writeMemory(args?.character, room, args?.patch ?? {})
    },
    'memory.delete': async (args) => {
      const found = await registry.requireById(args?.id)
      const room = await found.workspace.resolveRoom(args?.character, args?.room)
      return found.workspace.deleteMemory(args?.character, room, args?.memoryId ?? args?.key)
    },

    /* --------------------------------- 搜尋 ---------------------------------
     *
     * 跨房搜尋（2.20.0）：**純檔案**。`chat.jsonl` 是唯一真相，索引只是
     * `~/.dsh/cache/dsh-tavern/` 裡一份可丟的 JSON（見 `lib/search.js` 與
     * `docs/storage-benchmark.md`）。
     *
     * ⚠️ `scope: 'room'` 先 `resolveRoom`：送錯房間 id 要**明確報錯**，
     * 不要在整間酒館裡安靜地搜一圈。
     */
    'search.query': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const rooms = await workspace.listRooms('')
      const scope = args?.scope === 'room' ? 'room' : 'tavern'
      let room = ''
      if (scope === 'room') {
        room = await workspace.resolveRoom(args?.character, args?.room)
      }
      return searchTavern({
        tavernDir: workspace.root,
        rooms,
        query: args?.query,
        scope,
        room,
        limit: args?.limit,
      })
    },
    /** 建立／重建 bigram 索引（快取）。回報文件數、詞表大小、檔案大小與耗時。 */
    'search.index': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const rooms = await workspace.listRooms('')
      return buildSearchIndex({ tavernDir: workspace.root, rooms })
    },
    /** 索引現況：存在嗎、有效嗎、哪幾間房變了（UI 那一列要顯示的東西）。 */
    'search.status': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const rooms = await workspace.listRooms('')
      return searchStatus({ tavernDir: workspace.root, rooms })
    },

    /* ------------------------------ 向量記憶 ------------------------------
     *
     * 2.21.0：可丟的向量索引（`~/.dsh/cache/dsh-tavern/<酒館>/vectors/`）＋
     * 使用者自己設定的 OpenAI 相容 embedding 來源。**索引不是真相**：
     * `chat.jsonl` 才是，刪掉索引只要重新向量化。
     *
     * 為什麼需要自己接 provider：DSH 官方只有 `ctx.llm` 的文字串流，沒有
     * embedding 端點；SillyTavern 官方也是要使用者自己選一個 provider
     * （本機 Transformers／Ollama／vLLM／OpenAI…）。設計見 `docs/vector-memory-plan.md`。
     */
    /* ---------------------------- 神經引擎（選用） ----------------------------
     *
     * 2.23.0：神經 embedding 的 runtime 與模型**由使用者按才下載**，插件本身
     * 不帶權重（下載到 `~/.dsh/cache/dsh-tavern/neural/`，可刪）。
     * 下載完由 llama.cpp 的 llama-server 提供 OpenAI 相容 `/v1/embeddings`。
     */
    'neural.status': async () => neuralStatus(),
    /**
     * 選擇要用的神經模型（只寫「選了哪個」，不下載）。
     * ⚠️ 模型是全 DSH 共用的：換模型之後索引要用新的重建（舊索引按舊模型留著）。
     */
    'neural.select': async (args) => {
      const model = typeof args?.model === 'string' ? args.model : ''
      writeNeuralSelection(process.env, model)
      return { selected: model, status: neuralStatus() }
    },
    /** 開始下載（背景）；立刻回狀態，前端輪詢 `neural.status` 看進度。 */
    'neural.download': async (args) => {
      // 下載會打網路＋吃磁碟：一定要使用者明確按（`confirm: true`），
      // 不能讓任何探測式的呼叫（例如冒煙測試）意外觸發。
      if (args?.confirm !== true) throw new Error('下載神經引擎需要明確確認（confirm: true）')
      startDownload().catch(() => {
        /* 錯誤已寫進 download status；輪詢會看到 */
      })
      return { started: true, status: neuralStatus() }
    },
    /** 啟動 llama-server（已跑就重用；第一次載入模型要幾秒）。 */
    'neural.start': async (args) => {
      if (args?.confirm !== true) throw new Error('啟動神經引擎需要明確確認（confirm: true）')
      return { ...(await ensureServer()), status: neuralStatus() }
    },
    'neural.stop': async () => ({ ...stopServer(), status: neuralStatus() }),
    /** 刪掉下載的 runtime／模型（釋放磁碟；索引還在，可以重建）。 */
    'neural.remove': async (args) => {
      if (args?.confirm !== true) throw new Error('刪除神經引擎需要明確確認（confirm: true）')
      return { ...removeNeural(), status: neuralStatus() }
    },

    'vector.read': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const room = await workspace.resolveRoom(args?.character, args?.room)
      const config = readVectorConfig(workspace.root)
      return {
        config: publicVectorConfig(config),
        status: vectorStatus({ tavernDir: workspace.root, room, config }),
      }
    },
    /**
     * 酒館層的向量引擎設定（不需要房間）：⚙️ 設定 分頁用。
     *
     * 層級：引擎／來源／模型是**這間酒館的設定**（所有房間共用）；
     * 神經引擎的權重／server 是**整個 DSH 共用**（neural.status）。
     */
    'vector.config': async (args) => {
      const found = await registry.requireById(args?.id)
      return {
        config: publicVectorConfig(readVectorConfig(found.workspace.root)),
        neural: neuralStatus(),
      }
    },

    /** 存設定。`patch.provider.apiKey` 省略／空字串＝保留原金鑰（見 mergeVectorConfig）。 */    /** 存設定。`patch.provider.apiKey` 省略／空字串＝保留原金鑰（見 mergeVectorConfig）。 */
    'vector.write': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const next = writeVectorConfig(workspace.root, mergeVectorConfig(readVectorConfig(workspace.root), args?.patch))
      return { config: publicVectorConfig(next) }
    },
    /** 建立／更新這一間房的向量索引（增量：hash 沒變的塊不重算）。 */
    'vector.build': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const room = await workspace.resolveRoom(args?.character, args?.room)
      const config = readVectorConfig(workspace.root)
      // 內建／神經引擎不用外部設定（神經要先下載＋在跑）；外部引擎才需要 baseUrl＋model。
      if (config.provider.engine === 'neural') await ensureServer()
      const ready =
        config.provider.engine === 'local' || config.provider.engine === 'neural'
          ? true
          : config.provider.baseUrl !== '' && config.provider.model !== ''
      if (!ready) throw new Error('還沒有設定外部 embedding 來源與模型（在 🔎 向量分頁）')
      const messages = await workspace.readRoomMessages(args?.character, room)
      const rows = messages.map((message, index) => ({ seq: index + 1, text: message.text }))
      const result = await buildRoomVectors({ tavernDir: workspace.root, room, messages: rows, config })
      return { ...result, status: vectorStatus({ tavernDir: workspace.root, room, config }) }
    },
    /** 清掉這一間房的向量索引（只動快取；對話不受影響）。 */
    'vector.purge': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const room = await workspace.resolveRoom(args?.character, args?.room)
      const result = purgeRoomVectors({ tavernDir: workspace.root, room, config: readVectorConfig(workspace.root) })
      return { ...result, status: vectorStatus({ tavernDir: workspace.root, room, config: readVectorConfig(workspace.root) }) }
    },
    /**
     * 「測試向量」：真的算一段文字，回引擎／模型／維度／耗時（不會寫任何東西）。
     * 內建引擎不需要連線；外部引擎這就是「測試連線」。
     */
    'vector.test': async (args) => {
      const found = await registry.requireById(args?.id)
      const config = readVectorConfig(found.workspace.root)
      if (config.provider.engine === 'neural') await ensureServer()
      const ready =
        config.provider.engine === 'local' || config.provider.engine === 'neural'
          ? true
          : config.provider.baseUrl !== '' && config.provider.model !== ''
      if (!ready) throw new Error('還沒有設定外部 embedding 來源與模型')
      const started = Date.now()
      const rows = await embedTexts({ config, texts: ['酒館的測試字串'] })
      return {
        engine: config.provider.engine,
        model: effectiveModel(config),
        dim: rows[0]?.length || 0,
        ms: Date.now() - started,
      }
    },
    /** 手動檢索（除錯／給外面用）：回命中的片段，不寫任何東西。 */
    'vector.query': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const room = await workspace.resolveRoom(args?.character, args?.room)
      const config = readVectorConfig(workspace.root)
      if (config.provider.engine === 'neural') await ensureServer()
      const result = await retrieveContext({
        tavernDir: workspace.root,
        room,
        queryTexts: [String(args?.query || '')],
        config,
      })
      return { ...result, config: publicVectorConfig(config) }
    },

    /* 對話 ↔ DSH session 的對照表（Agent 面靠它認出「這個 session 是誰」） */
    /**
     * 綁一個 session 到一間房。
     *
     * 兩個欄位的意思（**兩種形狀都收，但只有一種是對的**）：
     *   - `room`＝**房間 id**（資料夾名）。這是**身分**，agent 面靠它讀 `room.json`。
     *   - `chat`＝**顯示名稱**（可以重複、可以改，不當身分）。舊綁定只有這一格。
     *
     * ⚠️ **2.6.49 修**：以前這裡**根本沒有轉送 `args.room`**，所以每一筆綁定的
     * `room` 都是空的——agent 面只剩「拿 `chat` 當資料夾名」那一條路，而客戶端
     * 送的是**顯示名稱**，於是 `chats/<角色>/<顯示名稱>/room.json` 永遠不存在。
     * 症狀是**完全無聲**的：每房的工具權限、「這一場的指示」、生成參數全部不生效，
     * 而畫面看起來一切正常。
     */
    'session.bind': async (args) => {
      const found = await registry.requireById(args?.id)
      /**
       * ⚠️ **綁定的同時把酒館資料夾登記成工作區**：這一刻就是「這間酒館要開始用
       * DSH 的 session 了」，也就是使用者在 DSH 側邊欄第一次看到它的時候。晚一步
       * 登記，那些 session 就會先是「未分組」再被搬過去。
       *
       * 失敗不影響綁定（`ensureDshWorkspace` 自己吞錯）。
       *
       * 2.26：登記的是**酒館街**（有街的話）。session 的 `cwd` 也是街，
       * 所以「這條街＝那一個工作區」在兩個地方同時成立。
       */
      await ensureDshWorkspace(workspaceRootOf(found.record, found.street))
      const record = await found.workspace.bindSession(args?.sessionId, {
        character: args?.character,
        room: args?.room,
        chat: args?.chat,
      })
      // 順手把 session id 蓋進對話檔的標頭。這是**第二個地方記同一件事**，但是刻意的：
      // 對照表是索引（可以重建），對話檔裡的 `dsh_session_id` 才是跟著檔案走的那一份。
      // 蓋不進去不算失敗——有些對話檔是使用者從別的地方放進來的，格式不一定合。
      //
      // ⚠️ **要拿房間 id 去蓋，不是 `record.chat`**（2.6.49 修）：`stampChatSessionId`
      // 走的是 `resolveRoom`（**只認 id**），而 `record.chat` 是顯示名稱 → 它會丟錯、
      // 被下面的 `catch` 吃掉、回 `false`。所以 `chat.jsonl` 的 `dsh_session_id`
      // **從來沒有被寫進去過**，連帶讓 `session.rebuild`（靠標頭重建索引）無從重建。
      const stampTarget =
        typeof record.room === 'string' && record.room !== '' ? record.room : record.chat
      const stamped = await found.workspace
        .stampChatSessionId(record.character, stampTarget, record.sessionId)
        .catch(() => false)
      return { ...record, stamped }
    },
    'session.read': async (args) => (await registry.requireById(args?.id)).workspace.readSession(args?.sessionId),
    'session.list': async (args) => (await registry.requireById(args?.id)).workspace.listSessionBindings(),
    'session.unbind': async (args) => {
      const found = await registry.requireById(args?.id)
      return { removed: await found.workspace.unbindSession(args?.sessionId) }
    },
    /** 索引掉了就重建（真相在每個 `.jsonl` 的標頭裡）。 */
    'session.rebuild': async (args) => {
      const found = await registry.requireById(args?.id)
      return { rebuilt: await found.workspace.rebuildSessionBindings() }
    },

    /* 這間酒館的主題（theme.json）：整包帶走時外觀跟著走 */
    /**
     * 讀這間酒館的主題。
     *
     * 回應裡**附上完整的預設 token 表**（`defaults`）：客戶端 bundle 沒有 ESM
     * import，拿不到 `lib/theme.js`，所以預設值只能由宿主給——這樣「預設色票」
     * 就只有一個來源，不會有兩份走散。
     */
    'theme.read': async (args) => {
      const found = await registry.requireById(args?.id)
      const read = await found.workspace.readTheme()
      return {
        ...read,
        // 「裝修」的逃生口：token 改不到的形狀／材質寫在 custom.css。
        // 原樣送出，客戶端負責用 `@scope` 包起來（宿主不解析 CSS）。
        customCss: await found.workspace.readCustomCss(),
        defaults: fullTokens(read.theme.base),
        lightDefaults: fullTokens('light'),
      }
    },
    'theme.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeTheme(args?.patch),

    /* 店面（shop.json）：街上那張臉；顏色跟 theme.json 走 */
    'shop.read': async (args) => (await registry.requireById(args?.id)).workspace.readShop(),
    'shop.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeShop(args?.patch),

    /* 這間酒館的回覆格式（render.json）：我們怎麼告訴模型「請這樣回」 */
    /**
     * 讀回覆格式。
     *
     * ⚠️ 這一組**不像 `theme.read` 要附預設表**：`render.json` 的預設值
     * （模式清單、可用的 kind、內建標記）在 `lib/render.js` 裡，而客戶端需要的是
     * **它自己那一份投影**（`parseConfigFromRender` 的輸出形狀）——那是純資料，
     * 由客戶端自己從這一份算出來就好。多送一份預設表＝多一個會走散的來源。
     */
    'render.read': async (args) => (await registry.requireById(args?.id)).workspace.readRender(),
    'render.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeRender(args?.patch ?? {}),

    /* 這間酒館自己的設定檔（tavern.json） */
    'settings.read': async (args) => (await registry.requireById(args?.id)).workspace.readSettings(),
    'settings.write': async (args) => (await registry.requireById(args?.id)).workspace.writeSettings(args?.patch ?? {}),
    /**
     * 補上／更新**出貨的預設內容**（2.6.65）。
     *
     * ⚠️ 給**既有的**酒館用：新建的跑 `seed()`，而既有的永遠不會再跑一次——
     * 所以出貨內容的修正（例如新的格式說明）到不了它們手上。使用者按一下才會跑，
     * 而且**回報動了什麼**：讀取路徑寫檔是這個 repo 的硬規則所禁止的
     * （§2c：讀取順手補結構曾經讓「舊版殘留」的標記自己消失），所以不做成自動的。
     */
    'tavern.repair': async (args) => (await registry.requireById(args?.id)).workspace.repairDefaults(),
    /**
     * 建立「新手村試玩」示範遊戲（2.32）：NPC 卡＋房間＋劇本＋遊戲資料＋
     * 工作流＋開場白。都是普通檔案；已經有同名 NPC 卡時沿用、不覆蓋。
     */
    'tavern.demo': async (args) => (await registry.requireById(args?.id)).workspace.installDemoAdventure(),

    /* 工作流（節點圖）：一間房跑哪一張圖，以及圖本身的讀寫 */
    /** 這一間酒館有哪些圖（壞掉的也列出來，見 `listWorkflows`）。 */
    'workflow.list': async (args) => (await registry.requireById(args?.id)).workspace.listWorkflows(),
    /**
     * 讀一張圖。**兩種問法**（刻意合成一個 op，因為它們回答的是同一個問題
     * 「這張圖長什麼樣」）：
     *   - `{ workflow }`：讀 `workflows/<id>.json`（圖庫那一頁用）。
     *   - `{ character, room }`：**這一間房實際會跑的圖**——有綁就用綁的，
     *     沒有就**算一張預設圖**（使用者輸入 → 房主 → 輸出），而且不寫任何檔案。
     *     這是整個功能的入口：任何一間房打開工作流都已經有一張等價的圖可以拆。
     */
    'workflow.read': async (args) => {
      const found = await registry.requireById(args?.id)
      const character = typeof args?.character === 'string' ? args.character.trim() : ''
      const room = typeof args?.room === 'string' ? args.room.trim() : ''
      if (character !== '' && room !== '') return found.workspace.roomWorkflow(character, room)
      return found.workspace.readWorkflow(args?.workflow)
    },
    /** 整份寫入（跟 `theme.write`／`render.write` 同一條規矩）。 */
    'workflow.write': async (args) =>
      (await registry.requireById(args?.id)).workspace.writeWorkflow(args?.workflow, args?.graph ?? {}),
    'workflow.delete': async (args) => ({
      removed: await (await registry.requireById(args?.id)).workspace.deleteWorkflow(args?.workflow),
    }),

    /* 工作流的執行紀錄（`chats/<角色>/<roomId>/runs/<runId>.jsonl`） */
    /**
     * 追加一輪的執行紀錄。
     *
     * ⚠️ **追加而不是整份寫入**是刻意的：一輪是「一個節點一個節點完成」的，
     * 客戶端每完成一顆就送一行——這樣就算中途關掉頁面，已經跑完的那幾顆**還在**。
     * 反過來（跑完才整份寫）會讓「跑一半斷掉」變成什麼都沒留下，而那一輪通常
     * 正是使用者最想看的（它壞了）。
     */
    'run.append': async (args) =>
      (await registry.requireById(args?.id)).workspace.appendRunLines(
        args?.character,
        args?.room,
        args?.run,
        args?.lines,
      ),
    'run.list': async (args) =>
      (await registry.requireById(args?.id)).workspace.listRuns(args?.character, args?.room),
    'run.read': async (args) =>
      (await registry.requireById(args?.id)).workspace.readRun(args?.character, args?.room, args?.run),

    /* 機制插件（`plugins/<id>.mjs`，2.30.0）
     *
     * 工作流的 `plugin` 節點走 `plugin.run`：宿主半載入使用者的模組、把
     * 「這一輪發生的事」交給它、再套用它回傳的 state patch 與 game 動作。
     * 設計與安全邊界見 `docs/plugin-plan.md`。
     *
     * ⚠️ **`plugin.list` 不准載入模組**：載入＝執行使用者程式（頂層程式碼），
     *    列表頁不該有副作用。清單只讀檔名與 `notes.json`。
     */
    'plugin.list': async (args) => {
      const found = await registry.requireById(args?.id)
      const dir = found.workspace.resolveWithin(PLUGIN_DIR)
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch (error) {
        // 沒有 `plugins/` 資料夾＝還沒有任何插件（**讀取不建立資料夾**）。
        if (error?.code === 'ENOENT') return { dir: PLUGIN_DIR, exists: false, plugins: [], notes: {}, dropped: [] }
        throw error
      }
      const plugins = []
      const dropped = []
      for (const entry of entries) {
        if (entry.isFile() !== true) continue
        const item = pluginEntry(entry.name, await stat(join(dir, entry.name)).catch(() => null))
        if (item !== null) plugins.push(item)
      }
      plugins.sort((left, right) => left.id.localeCompare(right.id, 'zh'))
      let notes = {}
      try {
        const raw = JSON.parse(await readFile(join(dir, PLUGIN_NOTES), 'utf8'))
        const normalized = normalizePluginNotes(raw)
        notes = normalized.notes
        dropped.push(...normalized.dropped)
      } catch (error) {
        if (error?.code !== 'ENOENT') dropped.push(`${PLUGIN_NOTES} 壞掉了（已忽略）`)
      }
      return { dir: PLUGIN_DIR, exists: true, plugins, notes, dropped }
    },
    'plugin.run': async (args) => {
      const found = await registry.requireById(args?.id)
      const workspace = found.workspace
      const character = typeof args?.character === 'string' ? args.character : ''
      const room = await workspace.resolveRoom(character, args?.room)
      const plugin = pluginIdOf(args?.plugin)
      if (plugin === '') throw new Error(`${PLUGIN_DIR}/ 的插件 id 不合法（只收 <id>${PLUGIN_EXT}）`)
      const file = workspace.resolveWithin(PLUGIN_DIR, pluginFileName(plugin))
      /**
       * ⚠️ **整個「讀 state／game → 跑插件 → 寫回」都要在同一把鎖裡**
       * （見 `withRoomWriteLock`）：工作流同一層可以並聯，兩顆會寫資料的節點
       * 同時讀同一份舊快照的話，後寫的那一顆會把先寫的整份蓋掉，而兩顆都會
       * 回報成功——那種 bug 在畫面上完全看不出來。
       */
      return withRoomWriteLock(workspace.root + '\n' + room, () =>
        runPluginNode({ workspace, character, room, plugin, file, args }),
      )
    },

    /* 每個工作流節點自己的模型（2.30.0）
     *
     * ⚠️ **走宿主半而不是客戶端直接 `remote.session.selectModel`**：那一個方法
     * 會順手把選到的模型存成**使用者 profile 的預設模型**（DSH 的模型 chip
     * 就是這個行為）。工作流裡「裁定用強的、角色用便宜的」如果會把使用者的
     * 預設模型一路帶走，那是很糟的副作用——所以在這裡先記住目前的預設，
     * 選完再放回去（`agentDefaultModel` 的寫入是依提交順序序列化的，所以
     * 恢復一定會排在存檔之後）。
     */
    'model.select': async (args) => {
      const controller = ctx.get('sessionController')
      if (controller === null || controller === undefined || typeof controller.selectModel !== 'function') {
        throw new Error('這台 DSH 沒有提供會話模型切換（sessionController.selectModel）')
      }
      const sessionId = typeof args?.sessionId === 'string' ? args.sessionId.trim() : ''
      const provider = typeof args?.provider === 'string' ? args.provider.trim() : ''
      const model = typeof args?.model === 'string' ? args.model.trim() : ''
      const effort = typeof args?.effort === 'string' ? args.effort.trim() : ''
      if (sessionId === '' || provider === '' || model === '') {
        throw new Error('model.select 需要 sessionId／provider／model')
      }
      const request = { sessionId, provider, model }
      if (effort !== '') request.reasoningEffort = effort
      const defaults = ctx.get('agentDefaultModel')
      const before = typeof defaults?.currentSelection === 'function' ? defaults.currentSelection() : null
      let selected = null
      try {
        const result = await controller.selectModel(request)
        selected = result !== null && typeof result === 'object' && result.selected !== undefined ? result.selected : null
      } catch (error) {
        const code = error?.code !== undefined ? String(error.code) : ''
        throw new Error(
          '切換模型失敗' + (code !== '' ? '（' + code + '）' : '') + '：' + String(error?.message ?? error),
        )
      } finally {
        if (before !== null && before !== undefined && typeof defaults?.saveSelection === 'function') {
          await defaults.saveSelection(before).catch(() => undefined)
        }
      }
      return { selected }
    },

    /* 插圖：清單／指定主圖／刪除（上傳走 assets.write 那條二進位路徑） */
    'assets.list': async (args) => {
      const kind = requireAssetKind(args?.kind)
      const found = await registry.requireById(args?.id)
      return found.workspace.describeEntityAssets(kind, args?.owner)
    },
    'assets.write': (args, req) => writeAssetFromRequest(req, args),
    'assets.primary': async (args) => {
      const kind = requireAssetKind(args?.kind)
      const found = await registry.requireById(args?.id)
      const wanted = typeof args?.name === 'string' ? args.name : ''
      // 空字串＝清掉指定，回到「第一張」。一定要接住這個情況，不然面板就沒有
      // 任何方法取消主圖（而且會拿到一個看起來像 bug 的錯誤）。
      if (wanted !== '') await found.workspace.setPrimaryAsset(kind, args?.owner, wanted)
      else await found.workspace.clearPrimaryAsset(kind, args?.owner)
      return found.workspace.describeEntityAssets(kind, args?.owner)
    },
    'assets.delete': (args) => deleteAssetAndFixPrimary(args),

    /* 房間的附件（使用者丟進對話裡的檔案／圖片）——上傳走 file.write 那條二進位路徑 */
    'file.list': async (args) => {
      const found = await registry.requireById(args?.id)
      const character = typeof args?.character === 'string' ? args.character : ''
      const room = await found.workspace.resolveRoom(character, args?.room)
      const items = await listRoomFiles(found.workspace.roomDir(character, room))
      return items.map((item) => ({
        ...item,
        // 只有點陣圖算「圖片」（訊息裡畫得出來）；SVG 一律當檔案（下載，不 inline）。
        type: isInlineMedia(mimeTypeOf(item.name)) ? 'image' : 'file',
        url: roomFileUrl(character, room, item.name),
      }))
    },
    'file.write': (args, req) => writeRoomFileFromRequest(req, args),
    'file.delete': async (args) => {
      const found = await registry.requireById(args?.id)
      const character = typeof args?.character === 'string' ? args.character : ''
      const room = await found.workspace.resolveRoom(character, args?.room)
      return { name: await deleteRoomFile(found.workspace.roomDir(character, room), args?.name) }
    },
  }

  /* ------------------------------ 掛路由 ------------------------------ */

  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'exact',
      path: TAVERN_RPC_PATH,
      handler: async (req, res) => {
        // 圍籬先於一切：來源不對就直接拒絕，連 body 都不讀。
        const fenced = originFenceFailure(req)
        if (fenced !== null) {
          sendJson(res, 403, { ok: false, error: fenced })
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        const url = new URL(req.url ?? '/', 'http://localhost')
        const op = url.searchParams.get('op') ?? ''
        const handler = routes[op]
        if (handler === undefined) {
          sendJson(res, 404, { ok: false, error: `unknown op "${op}"` })
          return
        }
        try {
          // 這幾個 op 的 body 是檔案本身（圖片、PNG 卡、世界書檔、房間附件），
          // 不能先當 JSON 解析。
          const binary =
            op === 'assets.write' ||
            op === 'character.import' ||
            op === 'worldbook.import' ||
            op === 'file.write'
          const args = binary ? undefined : await readJsonBody(req)
          sendJson(res, 200, { ok: true, value: await handler(args, req) })
        } catch (error) {
          // 一律回 200 + ok:false：面板只要看 ok 欄位，不用分辨 HTTP 狀態。
          sendJson(res, 200, { ok: false, error: String(error?.message ?? error) })
        }
      },
    })
    return dispose
  }, 'dsh-tavern: rpc route')

  /* ------------------------------ 插圖讀取 ------------------------------ */

  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'prefix',
      path: TAVERN_ASSET_PATH,
      handler: async (req, res) => {
        // 讀圖也套圍籬：圖片是使用者的私人內容，不該被同機的其他網頁讀走。
        const fenced = originFenceFailure(req)
        if (fenced !== null) {
          sendJson(res, 403, { ok: false, error: fenced })
          return
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const segments = url.pathname
            .slice(TAVERN_ASSET_PATH.length)
            .split('/')
            .filter((part) => part !== '')
            .map((part) => decodeURIComponent(part))
          const active = await registry.active()
          if (active === undefined) {
            sendJson(res, 404, { ok: false, error: '還沒有選定酒館' })
            return
          }
          // 逐段驗證後才組路徑；`..` 之類的跳脫在 resolveAssetPath 裡被擋下，
          // 這裡拿到的絕對路徑保證在 art/ 底下。
          const absolute = resolveAssetPath(active.workspace.root, segments)
          const info = await stat(absolute).catch(() => undefined)
          if (info === undefined || !info.isFile()) {
            sendJson(res, 404, { ok: false, error: 'not found' })
            return
          }
          const extension = extensionOf(absolute)
          const type = IMAGE_TYPES[extension] ?? 'application/octet-stream'
          // etag 用大小 + mtime：換圖就換 URL 內容，前端可以直接沿用快取。
          const etag = `W/"${String(info.size)}-${String(Math.floor(info.mtimeMs))}"`
          if (req.headers?.['if-none-match'] === etag) {
            res.writeHead(304, { etag })
            res.end()
            return
          }
          res.writeHead(200, {
            'content-type': type,
            'content-length': String(info.size),
            'cache-control': 'private, max-age=0, must-revalidate',
            etag,
            // 圖片是使用者自己的檔案：不要讓瀏覽器猜型別（避免 SVG/HTML 被當文件執行）。
            'x-content-type-options': 'nosniff',
            'content-disposition': 'inline',
          })
          res.end(req.method === 'HEAD' ? undefined : await readFile(absolute))
        } catch (error) {
          sendJson(res, 404, { ok: false, error: String(error?.message ?? error) })
        }
      },
    })
    return dispose
  }, 'dsh-tavern: assets route')

  /* ------------------------------ PNG 卡的圖 ------------------------------ */

  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'prefix',
      path: TAVERN_CARD_PATH,
      handler: async (req, res) => {
        // 卡片的本體圖（使用者自己的角色卡）比照插圖：套圍籬。
        const fenced = originFenceFailure(req)
        if (fenced !== null) {
          sendJson(res, 403, { ok: false, error: fenced })
          return
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const segments = url.pathname
            .slice(TAVERN_CARD_PATH.length)
            .split('/')
            .filter((part) => part !== '')
            .map((part) => decodeURIComponent(part))
          if (segments.length !== 1) {
            sendJson(res, 404, { ok: false, error: 'PNG 卡的路徑是 /<角色 id>' })
            return
          }
          const active = await registry.active()
          if (active === undefined) {
            sendJson(res, 404, { ok: false, error: '還沒有選定酒館' })
            return
          }
          // id 逐字驗證（白名單），所以不會穿出 characters/。
          const absolute = active.workspace.resolveWithin('characters', `${requireId(segments[0], '角色 id')}.png`)
          const info = await stat(absolute).catch(() => undefined)
          if (info === undefined || !info.isFile()) {
            sendJson(res, 404, { ok: false, error: 'not found' })
            return
          }
          const etag = `W/"${String(info.size)}-${String(Math.floor(info.mtimeMs))}"`
          if (req.headers?.['if-none-match'] === etag) {
            res.writeHead(304, { etag })
            res.end()
            return
          }
          res.writeHead(200, {
            'content-type': 'image/png',
            'content-length': String(info.size),
            'cache-control': 'private, max-age=0, must-revalidate',
            etag,
            'x-content-type-options': 'nosniff',
            'content-disposition': 'inline',
          })
          res.end(req.method === 'HEAD' ? undefined : await readFile(absolute))
        } catch (error) {
          sendJson(res, 404, { ok: false, error: String(error?.message ?? error) })
        }
      },
    })
    return dispose
  }, 'dsh-tavern: card route')

  /* ------------------------------ 附件讀取 ------------------------------ */

  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'prefix',
      path: TAVERN_FILE_PATH,
      handler: async (req, res) => {
        // 附件是使用者的私人檔案，跟插圖同一條規矩：套圍籬，不讓同機的其他網頁讀走。
        const fenced = originFenceFailure(req)
        if (fenced !== null) {
          sendJson(res, 403, { ok: false, error: fenced })
          return
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const segments = url.pathname
            .slice(TAVERN_FILE_PATH.length)
            .split('/')
            .filter((part) => part !== '')
            .map((part) => decodeURIComponent(part))
          const active = await registry.active()
          if (active === undefined) {
            sendJson(res, 404, { ok: false, error: '還沒有選定酒館' })
            return
          }
          const absolute = resolveRoomFilePath(active.workspace.root, segments)
          const info = await stat(absolute).catch(() => undefined)
          if (info === undefined || !info.isFile()) {
            sendJson(res, 404, { ok: false, error: 'not found' })
            return
          }
          const type = mimeTypeOf(absolute)
          const etag = `W/"${String(info.size)}-${String(Math.floor(info.mtimeMs))}"`
          if (req.headers?.['if-none-match'] === etag) {
            res.writeHead(304, { etag })
            res.end()
            return
          }
          res.writeHead(200, {
            'content-type': type,
            'content-length': String(info.size),
            'cache-control': 'private, max-age=0, must-revalidate',
            etag,
            // ⚠️ 這裡是使用者丟進來的任意檔案（可能是 HTML 或 SVG）。`nosniff` 加上
            // 明確的 content-type 讓瀏覽器不會「猜」成文件去執行它；而且**只有點陣圖**
            // inline（`isInlineMedia`——SVG **不算**：它的 script 會在這個 origin 上跑），
            // 其餘一律下載。
            'x-content-type-options': 'nosniff',
            'content-disposition': isInlineMedia(type) ? 'inline' : 'attachment',
          })
          res.end(req.method === 'HEAD' ? undefined : await readFile(absolute))
        } catch (error) {
          sendJson(res, 404, { ok: false, error: String(error?.message ?? error) })
        }
      },
    })
    return dispose
  }, 'dsh-tavern: room files route')

  ctx.logger?.info?.('dsh-tavern: 酒館模式已載入（只有檔案與 UI，v2）')
}

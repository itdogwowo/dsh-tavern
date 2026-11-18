/**
 * 向量記憶（2.21.0）：本機的向量索引 ＋ 可設定的 embedding 來源。
 *
 * 為什麼要做、以及官方（SillyTavern）怎麼做，見 `docs/vector-memory-plan.md`。
 * 這一頁只講實作的三個決定：
 *
 *   1. **不引入向量資料庫套件**。索引就是「一份 manifest.json ＋ 一個 Float32
 *      little-endian 檔」，存的是 L2 正規化後的向量（所以餘弦＝點積）。10 萬條
 *      ×768 維在本機是 79 ms，酒館的記憶量級差好幾個數量級。
 *   2. **向量是快取，不是真相**。索引住 `~/.dsh/cache/dsh-tavern/<酒館>/vectors/`；
 *      `chat.jsonl` 才是對話的真相。刪掉索引只要重新向量化，對話一個字都不會動。
 *   3. **預設引擎是內建的**（`builtin-hash-v1`）：字元 n-gram 特徵哈希向量，
 *      純 JS 計算、零依賴、免安裝、免 API、完全在 DSH 行程裡跑。它不是神經
 *      語義模型，但它是一個**真的向量空間**（TF 哈希 → L2 正規化 → 餘弦），
 *      對中文的「同字詞／同片段」召回很有效，而且沒有外部東西要裝。
 *      進階使用者仍可選 `engine: 'openai'` 接外部 OpenAI 相容
 *      `POST <baseUrl>/embeddings`（Ollama／LM Studio／vLLM／SiliconFlow／OpenAI）
 *      ——那是選項，不是依賴。
 *
 * 零執行期依賴：只 import `node:` 與自己的相對檔案。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CHAT_FILE, ROOMS_DIR, resolveDshHome } from './workspace.js'
import { NEURAL_MODEL, neuralEndpointSync, neuralSelectedModel } from './neural.js'

export const VECTOR_CONFIG_FILE = 'vector.json'
export const VECTOR_SCHEMA = 1
export const DEFAULT_CHUNK_CHARS = 400
export const DEFAULT_BATCH_SIZE = 16
export const MAX_CHUNK_CHARS = 2000
export const MAX_QUERY_CACHE = 32

/**
 * 內建引擎。`builtin-hash-v1` 的「v1」是**特徵集與哈希公式的版本**：
 * 改了它，同一段文字算出來的向量就不一樣，所以索引要重建（模型的資料夾名
 * 會跟著變，舊索引自然被忽略）。
 */
export const LOCAL_ENGINE = 'local'
export const LOCAL_MODEL = 'builtin-hash-v1'
export const LOCAL_DIM = 1024
/** 選用引擎：下載 llama.cpp runtime ＋ 小 GGUF 模型之後，用它當本機 embedding。 */
export const NEURAL_ENGINE = 'neural'
export const NEURAL_MODEL_ID = NEURAL_MODEL

/** 檢索到片段之後注入的模板。`{{text}}` 是唯一的位置佔位符。 */
export const DEFAULT_TEMPLATE =
  '以下是對話中較久以前、與現在話題相關的片段（由向量檢索挑出，不是這一刻發生的事；需要時再引用）：\n{{text}}'

/** 預設設定：**內建引擎、不用設定任何外部東西**；只是預設關閉（要不要用你決定）。 */
export const DEFAULT_VECTOR_CONFIG = {
  version: 1,
  enabled: false,
  provider: { engine: LOCAL_ENGINE, baseUrl: '', model: '', apiKey: '', batchSize: DEFAULT_BATCH_SIZE },
  retrieval: { queryMessages: 2, topK: 3, minScore: 0.25, retain: 5, template: '' },
  chunk: { chars: DEFAULT_CHUNK_CHARS },
}

/* ------------------------------- 小工具 -------------------------------- */

function clampInt(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.floor(number)))
}

function clampNumber(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function textOf(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

function sha1(value) {
  return createHash('sha1').update(String(value)).digest('hex')
}

/** 這間酒館在快取裡的名字（酒館資料夾路徑的短雜湊，不含使用者名稱）。 */
export function tavernKey(tavernDir) {
  return sha1(resolve(tavernDir)).slice(0, 20)
}

/** 設定檔路徑（酒館資料夾裡的 `vector.json`——它是設定，不是索引）。 */
export function vectorConfigPath(tavernDir) {
  return join(resolve(tavernDir), VECTOR_CONFIG_FILE)
}

/** 某間房、某個模型的索引資料夾（住快取）。 */
export function vectorStoreDir(tavernDir, room, model, env = process.env) {
  return join(
    resolveDshHome(env),
    'cache',
    'dsh-tavern',
    tavernKey(tavernDir),
    'vectors',
    String(room),
    sha1(String(model)).slice(0, 12),
  )
}

/** 一間房的對話檔（與 `TavernWorkspace` 用的是同一個路徑）。 */
export function chatFilePath(tavernDir, room) {
  return join(resolve(tavernDir), ROOMS_DIR, String(room), CHAT_FILE)
}

/* ------------------------------- 設定 ---------------------------------- */

/** 把任意輸入收斂成合法設定（壞值落回預設，不丟錯——壞一個數字不該讓整頁打不開）。 */
export function normalizeVectorConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const provider = source.provider !== null && typeof source.provider === 'object' ? source.provider : {}
  const retrieval = source.retrieval !== null && typeof source.retrieval === 'object' ? source.retrieval : {}
  const chunk = source.chunk !== null && typeof source.chunk === 'object' ? source.chunk : {}
  /**
   * 引擎：`local`（預設）／`openai`。
   *
   * ⚠️ 舊設定（2.21.0，還沒有 `engine` 欄位）用「有沒有 baseUrl」推斷：
   * 填了外部來源＝openai，沒填＝local。這樣升級不會把使用者的設定解讀成
   * 「內建引擎」而安靜地換掉檢索結果。
   */
  const engineRaw = textOf(provider.engine)
  const engine =
    engineRaw === 'openai' || engineRaw === LOCAL_ENGINE || engineRaw === NEURAL_ENGINE
      ? engineRaw
      : textOf(provider.baseUrl) !== ''
        ? 'openai'
        : LOCAL_ENGINE
  return {
    version: VECTOR_SCHEMA,
    enabled: source.enabled === true,
    provider: {
      engine,
      baseUrl: engine === 'openai' ? textOf(provider.baseUrl) : '',
      // 內建引擎的「模型」是固定字串；神經引擎的模型是**全域選擇**
      // （neuralSelectedModel），這裡留空避免寫死一個會過期的值。
      model:
        engine === 'openai'
          ? textOf(provider.model)
          : engine === NEURAL_ENGINE
            ? ''
            : LOCAL_MODEL,
      apiKey: engine === 'openai' && typeof provider.apiKey === 'string' ? provider.apiKey : '',
      batchSize: clampInt(provider.batchSize, DEFAULT_BATCH_SIZE, 1, 128),
    },
    retrieval: {
      queryMessages: clampInt(retrieval.queryMessages, 2, 1, 10),
      topK: clampInt(retrieval.topK, 3, 1, 20),
      minScore: clampNumber(retrieval.minScore, 0.25, 0, 1),
      retain: clampInt(retrieval.retain, 5, 0, 1000),
      template: typeof retrieval.template === 'string' ? retrieval.template : '',
    },
    chunk: {
      chars: clampInt(chunk.chars, DEFAULT_CHUNK_CHARS, 80, MAX_CHUNK_CHARS),
    },
  }
}

/** 給瀏覽器半看的設定：金鑰只回「有沒有設」，不回內容。 */
export function publicVectorConfig(config) {
  const one = normalizeVectorConfig(config)
  return {
    ...one,
    provider: { ...one.provider, apiKey: '', apiKeySet: one.provider.apiKey !== '' },
  }
}

/**
 * 這個設定要用哪一個「模型」當索引資料夾的身分。
 * 內建引擎是固定字串；外部引擎用使用者填的 model（空白＝還沒設好）。
 */
export function effectiveModel(config, env = process.env) {
  const one = normalizeVectorConfig(config)
  if (one.provider.engine === LOCAL_ENGINE) return LOCAL_MODEL
  // 神經引擎：索引的身分跟著「目前選的模型」走；換模型＝換索引資料夾（不會混向量）。
  if (one.provider.engine === NEURAL_ENGINE) return neuralSelectedModel(env).id
  return one.provider.model
}

/** 目前有沒有能力向量化：內建引擎只要啟用；外部引擎還要 baseUrl＋model。 */
export function vectorConfigured(config) {
  const one = normalizeVectorConfig(config)
  if (one.enabled !== true) return false
  // 內建與神經引擎都不需要使用者填外部欄位（神經引擎需先下載，那是另一件事）。
  if (one.provider.engine === LOCAL_ENGINE || one.provider.engine === NEURAL_ENGINE) return true
  return one.provider.baseUrl !== '' && one.provider.model !== ''
}

/** 深合併一份 patch（只認已知欄位；`apiKey` 省略＝保留原本的）。 */
export function mergeVectorConfig(current, patch) {
  const base = normalizeVectorConfig(current)
  const source = patch !== null && typeof patch === 'object' ? patch : {}
  const providerPatch = source.provider !== null && typeof source.provider === 'object' ? source.provider : {}
  const retrievalPatch = source.retrieval !== null && typeof source.retrieval === 'object' ? source.retrieval : {}
  const chunkPatch = source.chunk !== null && typeof source.chunk === 'object' ? source.chunk : {}
  // ⚠️ provider／retrieval／chunk 要**逐層合併**：patch 常常只帶一兩個欄位
  //    （例如只切 engine），直接展開會把 baseUrl／model 洗掉。
  const next = normalizeVectorConfig({
    ...base,
    ...source,
    provider: { ...base.provider, ...providerPatch },
    retrieval: { ...base.retrieval, ...retrievalPatch },
    chunk: { ...base.chunk, ...chunkPatch },
  })
  // 金鑰語意：省略／空白＝保留原本（而且只在外部引擎）；非空＝覆蓋；clear＝清。
  next.provider.apiKey = next.provider.engine === 'openai' ? base.provider.apiKey : ''
  if (typeof providerPatch.apiKey === 'string' && providerPatch.apiKey.trim() !== '') {
    next.provider.apiKey = providerPatch.apiKey.trim()
  }
  if (providerPatch.clear === true) next.provider.apiKey = ''
  return next
}

const CONFIG_CACHE = new Map()

/** 讀設定（同步；檔案很小，每輪讀也沒關係，但用 mtime 快取避免一直 parse）。 */
export function readVectorConfig(tavernDir, env = process.env) {
  const path = vectorConfigPath(tavernDir)
  let info
  try {
    info = statSync(path)
  } catch {
    return normalizeVectorConfig(DEFAULT_VECTOR_CONFIG)
  }
  const key = resolve(tavernDir)
  const cached = CONFIG_CACHE.get(key)
  if (cached !== undefined && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.config
  let raw = null
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    raw = null
  }
  const config = normalizeVectorConfig(raw)
  CONFIG_CACHE.set(key, { mtimeMs: info.mtimeMs, size: info.size, config })
  return config
}

/** 寫設定（原子：先寫 `.tmp` 再 rename；失敗不留半份）。 */
export function writeVectorConfig(tavernDir, config) {
  const path = vectorConfigPath(tavernDir)
  const text = JSON.stringify(normalizeVectorConfig(config), null, 2) + '\n'
  const tmp = path + '.' + process.pid + '.tmp'
  writeFileSync(tmp, text)
  try {
    renameSync(tmp, path)
  } catch (error) {
    try {
      rmSync(path, { force: true })
      renameSync(tmp, path)
    } catch {
      rmSync(tmp, { force: true })
      throw error
    }
  }
  CONFIG_CACHE.delete(resolve(tavernDir))
  return readVectorConfig(tavernDir)
}

/** 測試用：清掉模組層級的快取。 */
export function forgetVectorCaches() {
  CONFIG_CACHE.clear()
  STORE_CACHE.clear()
  QUERY_CACHE.clear()
}

/* ------------------------------ 文字切塊 -------------------------------- */

const BOUNDARIES = ['\n\n', '\n', '。', '！', '？', '；', '. ', '! ', '? ', '，', ', ', ' ']

/**
 * 把一段文字切成 ≤ `maxChars` 的塊（盡量在自然的邊界切）。
 *
 * ⚠️ 這是 SillyTavern 的規則（預設 400 字、優先段落／換行／空白），不是我們
 * 發明的；改它之前先想「embedding 模型看到的是一段完整的話嗎」。
 */
export function chunkText(text, maxChars = DEFAULT_CHUNK_CHARS) {
  const source = typeof text === 'string' ? text : ''
  const limit = clampInt(maxChars, DEFAULT_CHUNK_CHARS, 80, MAX_CHUNK_CHARS)
  if (source.trim() === '') return []
  if (source.length <= limit) return [source]
  const out = []
  let rest = source
  while (rest.length > limit) {
    let cut = -1
    for (const boundary of BOUNDARIES) {
      // 從 `limit - 邊界長度` 往回找：整段邊界都要塞得進這一塊，
      // 否則切出來的塊會比上限多一兩個字元（測試量到的就是這個）。
      const from = limit - boundary.length
      if (from < 1) continue
      const at = rest.lastIndexOf(boundary, from)
      if (at > 0) {
        cut = at + boundary.length
        break
      }
    }
    if (cut <= 0) cut = limit
    out.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest !== '') out.push(rest)
  return out
}

/** 每一塊的指紋（模型換了就要重算：不同模型產生的向量不能混用）。 */
export function chunkHash(text, model) {
  return sha1(String(model) + '\u0000' + String(text))
}

/**
 * 訊息 → 待向量化的塊。
 * @param {{ seq: number, text: string }[]} messages
 */
export function buildChunks(messages, config, env = process.env) {
  const one = normalizeVectorConfig(config)
  const model = effectiveModel(one, env)
  const chunks = []
  for (const message of Array.isArray(messages) ? messages : []) {
    const seq = Number(message?.seq)
    if (!Number.isFinite(seq) || seq <= 0) continue
    const text = typeof message?.text === 'string' ? message.text : ''
    if (text.trim() === '') continue
    const pieces = chunkText(text, one.chunk.chars)
    for (let index = 0; index < pieces.length; index += 1) {
      const piece = pieces[index]
      chunks.push({ seq, index, text: piece, hash: chunkHash(piece, model) })
    }
  }
  return chunks
}

/* --------------------------- 內建引擎（純 JS） ---------------------------- */

/**
 * 內建 embedding：**字元 n-gram 特徵哈希（feature hashing）**。
 *
 * 一句話：把文字切成「拉丁字詞（≥2 字）」＋「中文連續字的 2-gram／3-gram」
 * ＋單字中文（只有一個字時），每一項用 FNV-1a 哈希到 `LOCAL_DIM` 維、隨機帶正負號，
 * TF 取 `1 + log(count)`，最後 L2 正規化。查詢與文件用**同一個函式**，所以
 * 點積就是餘弦相似度——是一套貨真價實的向量空間模型（VSM），只是它的「特徵」
 * 是字面片段而不是神經網路學到的語義。
 *
 * 為什麼是這個而不是神經 embedding：
 *   - 使用者要求**插件自己具備、不倚賴外部**：神經模型要嘛外接 API、要嘛
 *     幾百 MB 的 ONNX runtime＋權重（那是另一個插件／依賴）。
 *   - 純 JS、零依賴、免下載、離線可用，中文以字元為單位也不需要分詞器。
 *   - 對酒館記憶這種「同一批人名／地名／約定重複出現」的檢索很有效；
 *     但它**不懂同義詞**（「客棧」≠「旅店」）——這是誠實的限制，寫在文件裡。
 *
 * `v1` 是公式版本：改了特徵集或哈希常數，向量就變，索引要重建（資料夾名會變）。
 */
const CJK_CHAR = /[\u3400-\u9fff\uf900-\ufaff]/

function addCjkRun(run, add) {
  if (run.length === 1) {
    add('c:' + run)
    return
  }
  for (let index = 0; index + 1 < run.length; index += 1) add('b:' + run.slice(index, index + 2))
  for (let index = 0; index + 2 < run.length; index += 1) add('t:' + run.slice(index, index + 3))
}

/** 文字 → 特徵次數表（`Map<feature, count>`）。 */
export function localFeatures(text) {
  const counts = new Map()
  const add = (feature) => counts.set(feature, (counts.get(feature) ?? 0) + 1)
  const source = String(text ?? '').toLowerCase()
  // 拉丁字詞（含數字、底線；單字元不當特徵，雜訊太大）
  for (const match of source.matchAll(/[a-z0-9_]{2,}/g)) add('w:' + match[0])
  // 中文：連續的中文字當一段，段內取 2-gram／3-gram（單字段取單字）
  let run = ''
  for (const char of source) {
    if (CJK_CHAR.test(char)) {
      run += char
      continue
    }
    if (run !== '') {
      addCjkRun(run, add)
      run = ''
    }
  }
  if (run !== '') addCjkRun(run, add)
  return counts
}

/** FNV-1a 32-bit（在 JS 裡快、夠散；不是密碼學用途）。 */
function fnv1a(text) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 一段文字 → 內建向量（L2 正規化）。 */
export function localEmbed(text) {
  const vector = new Float32Array(LOCAL_DIM)
  for (const [feature, count] of localFeatures(text)) {
    const hash = fnv1a(feature)
    const index = hash % LOCAL_DIM
    const sign = ((hash >>> 16) & 1) === 0 ? 1 : -1
    vector[index] += sign * (1 + Math.log(count))
  }
  let norm = 0
  for (let index = 0; index < vector.length; index += 1) norm += vector[index] * vector[index]
  norm = Math.sqrt(norm)
  if (norm > 0) for (let index = 0; index < vector.length; index += 1) vector[index] /= norm
  return vector
}

/** 多段文字 → 內建向量（給 `embedTexts` 的 local 分支用）。 */
export function localEmbedTexts(texts) {
  return (Array.isArray(texts) ? texts : []).map((text) => localEmbed(text))
}

/* ------------------------------ embedding ------------------------------- */

function endpointOf(baseUrl) {
  const base = textOf(baseUrl).replace(/\/+$/, '')
  if (base === '') return ''
  return /\/embeddings$/i.test(base) ? base : base + '/embeddings'
}

function normalizeRows(rows, expected) {
  const out = []
  let dim = 0
  for (const row of rows) {
    const values = row
    if (Array.isArray(values) === false) throw new Error('embedding 回應的 data[].embedding 不是陣列')
    if (dim === 0) dim = values.length
    if (values.length !== dim) throw new Error('embedding 維度不一致（' + values.length + ' vs ' + dim + '）')
    const vector = new Float32Array(values.length)
    let norm = 0
    for (let i = 0; i < values.length; i += 1) {
      const value = Number(values[i])
      if (Number.isFinite(value) === false) throw new Error('embedding 含非數字')
      vector[i] = value
      norm += value * value
    }
    norm = Math.sqrt(norm)
    if (norm > 0) for (let i = 0; i < vector.length; i += 1) vector[i] /= norm
    out.push(vector)
  }
  if (out.length !== expected) throw new Error('embedding 回應數量不符（' + out.length + ' != ' + expected + '）')
  return out
}

/**
 * 呼叫 OpenAI 相容的 `/embeddings`。一次一批（預設 16 條），回傳 L2 正規化向量。
 *
 * @param {object} options `{ config, texts, fetchImpl?, signal? }`
 * @returns {Promise<Float32Array[]>}
 */
export async function embedTexts(options) {
  const config = normalizeVectorConfig(options.config)
  const texts = (Array.isArray(options.texts) ? options.texts : []).map((one) => String(one))
  // 內建引擎：不打網路、不用 fetch（這正是「插件自己具備」的那條路）。
  if (config.provider.engine === LOCAL_ENGINE) return localEmbedTexts(texts)
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('這個執行環境沒有 fetch，無法呼叫 embedding 來源')
  if (texts.length === 0) return []
  // 神經引擎：端點是「本機 llama-server」，位址由下載器／啟動器寫在 server.json；
  // 它一樣走 OpenAI 相容的 `/embeddings`，所以下面的客戶端邏輯完全重用。
  let baseUrl = config.provider.baseUrl
  let requestModel = config.provider.model
  if (config.provider.engine === NEURAL_ENGINE) {
    baseUrl = neuralEndpointSync(options.env)
    if (baseUrl === '') throw new Error('神經引擎沒有在跑（到 🔎 向量 分頁按「啟動神經引擎」）')
    // 神經引擎的模型是全域選擇（不是 vector.json 裡的欄位）。
    requestModel = effectiveModel(config, options.env)
  }
  const url = endpointOf(baseUrl)
  if (url === '') throw new Error('還沒有設定 embedding 來源（baseUrl 是空的）')
  if (config.provider.engine === 'openai' && config.provider.model === '') {
    throw new Error('還沒有設定 embedding 模型（model 是空的）')
  }
  const out = []
  for (let start = 0; start < texts.length; start += config.provider.batchSize) {
    const batch = texts.slice(start, start + config.provider.batchSize)
    let response
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(config.provider.apiKey !== '' ? { authorization: 'Bearer ' + config.provider.apiKey } : {}),
        },
        body: JSON.stringify({ model: requestModel, input: batch }),
        signal: options.signal,
      })
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error('embedding 來源逾時或已取消')
      throw new Error('連不上 embedding 來源：' + String(error?.message || error))
    }
    if (response === null || typeof response !== 'object' || typeof response.ok !== 'boolean') {
      throw new Error('embedding 來源回應不是 HTTP response')
    }
    if (response.ok !== true) {
      let detail = ''
      try {
        detail = String(await response.text()).slice(0, 200)
      } catch {
        detail = ''
      }
      throw new Error('embedding 來源回應 HTTP ' + response.status + (detail === '' ? '' : '：' + detail))
    }
    let json = null
    try {
      json = await response.json()
    } catch {
      throw new Error('embedding 來源回應不是 JSON')
    }
    const rows = Array.isArray(json?.data) ? json.data.map((entry) => entry?.embedding) : null
    if (rows === null) throw new Error('embedding 回應缺少 data[].embedding')
    out.push(...normalizeRows(rows, batch.length))
  }
  return out
}

/** 查詢字串的向量（同一段文字在同一輪裡只算一次）。 */
const QUERY_CACHE = new Map()

export async function embedQuery(options) {
  const config = normalizeVectorConfig(options.config)
  const text = (Array.isArray(options.texts) ? options.texts : []).map((one) => String(one)).join('\n')
  if (text.trim() === '') return null
  const key = sha1(effectiveModel(config, options.env) + '\u0000' + text)
  const cached = QUERY_CACHE.get(key)
  if (cached !== undefined) return cached
  const rows = await embedTexts({ ...options, config, texts: [text] })
  const vector = rows[0] ?? null
  if (vector !== null) {
    QUERY_CACHE.set(key, vector)
    if (QUERY_CACHE.size > MAX_QUERY_CACHE) {
      const oldest = QUERY_CACHE.keys().next()
      if (oldest.done !== true) QUERY_CACHE.delete(oldest.value)
    }
  }
  return vector
}

/* -------------------------------- 索引 --------------------------------- */

const STORE_CACHE = new Map()

function readVectorsFile(path) {
  const buffer = readFileSync(path)
  if (buffer.byteLength % 4 !== 0) throw new Error('向量檔大小不是 4 的倍數')
  const copy = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
  return new Float32Array(copy)
}

/**
 * 讀回一間房的索引（manifest ＋ 向量）。模組層級快取：manifest／bin 的
 * mtime＋size 沒變就不重讀（agent 面每一輪都會查一次，不能每次重讀幾十 MB）。
 */
export function readVectorStore(dir) {
  const manifestPath = join(dir, 'manifest.json')
  const binPath = join(dir, 'vectors.f32')
  let manifestInfo
  let binInfo
  try {
    manifestInfo = statSync(manifestPath)
    binInfo = statSync(binPath)
  } catch {
    return null
  }
  const cached = STORE_CACHE.get(dir)
  if (
    cached !== undefined &&
    cached.manifestMtimeMs === manifestInfo.mtimeMs &&
    cached.binMtimeMs === binInfo.mtimeMs &&
    cached.binSize === binInfo.size
  ) {
    return cached.store
  }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    return null
  }
  if (manifest?.schema !== VECTOR_SCHEMA || Array.isArray(manifest.chunks) !== true) return null
  if (manifest.model !== undefined && typeof manifest.model !== 'string') return null
  const dim = Number(manifest.dim)
  if (!Number.isFinite(dim) || dim <= 0) return null
  if (manifest.chunks.length * dim * 4 !== binInfo.size) return null
  const store = { manifest, vectors: readVectorsFile(binPath), dir }
  STORE_CACHE.set(dir, {
    manifestMtimeMs: manifestInfo.mtimeMs,
    binMtimeMs: binInfo.mtimeMs,
    binSize: binInfo.size,
    store,
  })
  return store
}

function writeVectorStore(dir, manifest, vectors) {
  mkdirSync(dir, { recursive: true })
  const binPath = join(dir, 'vectors.f32')
  const manifestPath = join(dir, 'manifest.json')
  const binTmp = binPath + '.' + process.pid + '.tmp'
  const manifestTmp = manifestPath + '.' + process.pid + '.tmp'
  writeFileSync(binTmp, Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength))
  writeFileSync(manifestTmp, JSON.stringify(manifest) + '\n')
  renameSync(binTmp, binPath)
  renameSync(manifestTmp, manifestPath)
  STORE_CACHE.delete(dir)
}

/**
 * 建立／更新一間房的向量索引（增量：內容 hash 沒變的塊直接沿用舊向量）。
 *
 * @param {object} options `{ tavernDir, room, messages, config, fetchImpl?, signal?, env? }`
 * @returns {Promise<{ embedded, reused, chunks, dim, bytes, ms }>}
 */
export async function buildRoomVectors(options) {
  const started = Date.now()
  const config = normalizeVectorConfig(options.config)
  const tavernDir = resolve(options.tavernDir)
  const room = String(options.room)
  const model = effectiveModel(config, options.env)
  if (model === '') throw new Error('還沒有設定 embedding 模型（model 是空的）')
  if (config.provider.engine === 'openai' && config.provider.baseUrl === '') {
    throw new Error('還沒有設定 embedding 來源（baseUrl 是空的）')
  }
  const chunks = buildChunks(options.messages, config, options.env)
  if (chunks.length === 0) {
    return { embedded: 0, reused: 0, chunks: 0, dim: 0, bytes: 0, ms: Date.now() - started }
  }
  const dir = vectorStoreDir(tavernDir, room, model, options.env)
  const old = readVectorStore(dir)
  const oldByHash = new Map()
  if (old !== null) {
    for (let row = 0; row < old.manifest.chunks.length; row += 1) {
      oldByHash.set(old.manifest.chunks[row].hash, row)
    }
  }
  const need = []
  for (const chunk of chunks) if (oldByHash.has(chunk.hash) === false) need.push(chunk)
  const fresh = need.length === 0 ? [] : await embedTexts({ ...options, config, texts: need.map((one) => one.text) })
  const dim = fresh.length > 0 ? fresh[0].length : Number(old?.manifest.dim || 0)
  if (dim <= 0) throw new Error('embedding 回應是空的（dim = 0）')
  const vectors = new Float32Array(chunks.length * dim)
  const freshByHash = new Map()
  for (let index = 0; index < need.length; index += 1) freshByHash.set(need[index].hash, fresh[index])
  for (let row = 0; row < chunks.length; row += 1) {
    const chunk = chunks[row]
    const base = row * dim
    if (oldByHash.has(chunk.hash)) {
      const oldRow = oldByHash.get(chunk.hash)
      vectors.set(old.vectors.subarray(oldRow * dim, oldRow * dim + dim), base)
    } else {
      vectors.set(freshByHash.get(chunk.hash), base)
    }
  }
  let sourceMtimeMs = 0
  try {
    sourceMtimeMs = statSync(chatFilePath(tavernDir, room)).mtimeMs
  } catch {
    sourceMtimeMs = 0
  }
  const manifest = {
    schema: VECTOR_SCHEMA,
    model,
    dim,
    chunkChars: config.chunk.chars,
    builtAt: new Date().toISOString(),
    sourceMtimeMs,
    maxSeq: chunks.reduce((max, one) => Math.max(max, one.seq), 0),
    chunks: chunks.map((one) => ({ seq: one.seq, index: one.index, hash: one.hash, text: one.text })),
  }
  writeVectorStore(dir, manifest, vectors)
  return {
    embedded: need.length,
    reused: chunks.length - need.length,
    chunks: chunks.length,
    dim,
    bytes: vectors.byteLength,
    ms: Date.now() - started,
    dir,
  }
}

/** 索引現況（不切塊、不呼叫模型，所以很快）。 */
export function vectorStatus(options) {
  const config = normalizeVectorConfig(options.config)
  const tavernDir = resolve(options.tavernDir)
  const room = String(options.room)
  const model = effectiveModel(config, options.env)
  if (model === '') {
    return { model: '', chunks: 0, dim: 0, bytes: 0, builtAt: '', stale: false, chatMtimeMs: 0, configured: false }
  }
  const dir = vectorStoreDir(tavernDir, room, model, options.env)
  const store = readVectorStore(dir)
  let chatMtimeMs = 0
  try {
    chatMtimeMs = statSync(chatFilePath(tavernDir, room)).mtimeMs
  } catch {
    chatMtimeMs = 0
  }
  if (store === null) {
    return {
      model,
      chunks: 0,
      dim: 0,
      bytes: 0,
      builtAt: '',
      stale: chatMtimeMs > 0,
      chatMtimeMs,
      configured: vectorConfigured(config),
    }
  }
  return {
    model: store.manifest.model,
    chunks: store.manifest.chunks.length,
    dim: store.manifest.dim,
    bytes: store.manifest.chunks.length * store.manifest.dim * 4,
    builtAt: store.manifest.builtAt || '',
    stale: chatMtimeMs > Number(store.manifest.sourceMtimeMs || 0) + 1,
    chatMtimeMs,
    configured: vectorConfigured(config),
  }
}

/** 清掉一間房的索引（只動快取）。 */
export function purgeRoomVectors(options) {
  const config = normalizeVectorConfig(options.config)
  const tavernDir = resolve(options.tavernDir)
  const room = String(options.room)
  const model = effectiveModel(config, options.env)
  if (model === '') return { removed: false }
  const dir = vectorStoreDir(tavernDir, room, model, options.env)
  const existed = existsSync(dir)
  rmSync(dir, { recursive: true, force: true })
  STORE_CACHE.delete(dir)
  return { removed: existed }
}

/* -------------------------------- 檢索 --------------------------------- */

/**
 * 在索引裡找最相關的塊（餘弦＝點積，向量已經正規化）。
 * `maxSeqExclusive`：不要碰最近的 N 則（SillyTavern 的 Retain 規則）。
 */
export function searchVectors(options) {
  const manifest = options.manifest
  const vectors = options.vectors
  const query = options.queryVector
  const topK = clampInt(options.topK, 3, 1, 20)
  const minScore = clampNumber(options.minScore, 0.25, 0, 1)
  const maxSeqExclusive = Number.isFinite(options.maxSeqExclusive) ? options.maxSeqExclusive : Infinity
  const dim = manifest.dim
  const chunks = manifest.chunks
  const best = []
  for (let row = 0; row < chunks.length; row += 1) {
    if (chunks[row].seq > maxSeqExclusive) continue
    const base = row * dim
    let dot = 0
    for (let d = 0; d < dim; d += 1) dot += query[d] * vectors[base + d]
    if (dot < minScore) continue
    if (best.length < topK) {
      best.push({ row, seq: chunks[row].seq, score: dot })
      best.sort((left, right) => right.score - left.score)
    } else if (dot > best[topK - 1].score) {
      best[topK - 1] = { row, seq: chunks[row].seq, score: dot }
      best.sort((left, right) => right.score - left.score)
    }
  }
  return best
}

/**
 * 給提示詞用的檢索結果：查詢最近的訊息 → 找相似的過去片段 → 套模板。
 * 任何一步失敗都回空字串（向量是加分項，不該讓一輪對話跑不起來）。
 *
 * @returns {Promise<{ text: string, hits: {seq:number, score:number}[], skipped: string, tookMs: number }>}
 */
export async function retrieveContext(options) {
  const started = Date.now()
  const config = normalizeVectorConfig(options.config)
  if (config.enabled !== true) return { text: '', hits: [], skipped: 'disabled', tookMs: 0 }
  if (vectorConfigured(config) !== true) {
    return { text: '', hits: [], skipped: 'unconfigured', tookMs: 0 }
  }
  const tavernDir = resolve(options.tavernDir)
  const room = String(options.room)
  const dir = vectorStoreDir(tavernDir, room, effectiveModel(config, options.env), options.env)
  const store = readVectorStore(dir)
  if (store === null) return { text: '', hits: [], skipped: 'no-vectors', tookMs: Date.now() - started }
  const query = await embedQuery({ ...options, config, texts: options.queryTexts })
  if (query === null) return { text: '', hits: [], skipped: 'empty-query', tookMs: Date.now() - started }
  if (query.length !== store.manifest.dim) {
    return { text: '', hits: [], skipped: 'dim-mismatch', tookMs: Date.now() - started }
  }
  const hits = searchVectors({
    manifest: store.manifest,
    vectors: store.vectors,
    queryVector: query,
    topK: config.retrieval.topK,
    minScore: config.retrieval.minScore,
    maxSeqExclusive: Number(store.manifest.maxSeq || 0) - config.retrieval.retain,
  })
  if (hits.length === 0) return { text: '', hits: [], skipped: 'no-match', tookMs: Date.now() - started }
  // 相關度低的放前面、高的放後面（SillyTavern 的「越相關越靠近現在」直覺）。
  const lines = [...hits]
    .sort((left, right) => left.score - right.score)
    .map((hit) => '[第 ' + hit.seq + ' 句] ' + store.manifest.chunks[hit.row].text.trim())
  const template = config.retrieval.template.trim() === '' ? DEFAULT_TEMPLATE : config.retrieval.template
  const text = template.includes('{{text}}')
    ? template.split('{{text}}').join(lines.join('\n'))
    : DEFAULT_TEMPLATE.split('{{text}}').join(lines.join('\n'))
  return {
    text,
    hits: hits.map((hit) => ({ seq: hit.seq, score: Number(hit.score.toFixed(4)) })),
    skipped: '',
    tookMs: Date.now() - started,
  }
}

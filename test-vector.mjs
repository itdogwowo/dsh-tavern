/**
 * `lib/vector.js` 的測試：內建向量引擎、外部 OpenAI 客戶端（選用）、索引、檢索。
 *
 * 守的是「安靜壞掉」的幾件事：
 *   1. **預設免安裝**：內建引擎（字元 n-gram 特徵哈希）純 JS 算得出向量、
 *      同字詞相似、不同字詞不像；把全域 fetch 藏起來也照樣能算。
 *   2. **索引不是真相**：只住 `DSH_HOME/cache`，酒館資料夾一個字都不動。
 *   3. **增量要真的增量**：內容 hash 沒變的塊不重算。
 *   4. **外部引擎的回應要驗**：HTTP 錯／不是 JSON／數量不符／維度不一致都報錯。
 *   5. **檢索要失敗得乾淨**：沒啟用／沒索引／外部未設定都回空字串。
 *
 * 用法：node test-vector.mjs
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_VECTOR_CONFIG,
  LOCAL_DIM,
  LOCAL_MODEL,
  NEURAL_MODEL_ID,
  buildChunks,
  buildRoomVectors,
  chunkHash,
  chunkText,
  effectiveModel,
  embedQuery,
  embedTexts,
  forgetVectorCaches,
  localEmbed,
  localFeatures,
  mergeVectorConfig,
  normalizeVectorConfig,
  publicVectorConfig,
  purgeRoomVectors,
  readVectorConfig,
  readVectorStore,
  retrieveContext,
  tavernKey,
  vectorConfigured,
  vectorStatus,
  vectorStoreDir,
  writeVectorConfig,
} from './lib/vector.js'

const root = await mkdtemp(join(tmpdir(), 'tavern-vector-'))
const env = { DSH_HOME: join(root, 'dsh-home') }
const tavernDir = join(root, 'tavern')
const room = 'r1'

function configOf(overrides = {}) {
  return normalizeVectorConfig({
    ...DEFAULT_VECTOR_CONFIG,
    enabled: true,
    retrieval: { queryMessages: 2, topK: 3, minScore: 0.25, retain: 0 },
    ...overrides,
  })
}
function openaiConfig(provider = {}) {
  return configOf({
    provider: { engine: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'test-embed', ...provider },
  })
}
function vectorFor(text) {
  const values = [0, 0, 0, 0, 0, 0, 0, 0]
  for (let index = 0; index < text.length; index += 1) values[index % 8] += text.charCodeAt(index)
  if (values.every((value) => value === 0)) values[0] = 1
  return values
}
function makeFetch(calls) {
  return async (url, options) => {
    calls.push({ url, options })
    const body = JSON.parse(options.body)
    const inputs = Array.isArray(body.input) ? body.input : [body.input]
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: inputs.map((text) => ({ embedding: vectorFor(String(text)) })) }),
      text: async () => '',
    }
  }
}
const dot = (left, right) => left.reduce((sum, value, index) => sum + value * right[index], 0)

async function writeChat(messages) {
  const dir = join(tavernDir, 'rooms', room)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'chat.jsonl'), messages.map((text) => JSON.stringify({ name: '甲', mes: text })).join('\n') + '\n')
}

try {
  /* 1. 設定 */
  {
    const defaults = normalizeVectorConfig(DEFAULT_VECTOR_CONFIG)
    assert.equal(defaults.enabled, false, '預設關閉')
    assert.equal(defaults.provider.engine, 'local', '預設引擎是內建的（免安裝、免 API）')
    assert.equal(defaults.provider.model, LOCAL_MODEL)
    assert.equal(defaults.provider.baseUrl, '')
    assert.equal(defaults.retrieval.minScore, 0.25)
    assert.equal(defaults.chunk.chars, 400)

    // 舊設定（沒有 engine）：有 baseUrl＝外部，沒有＝內建。
    assert.equal(
      normalizeVectorConfig({ provider: { baseUrl: 'http://x/v1', model: 'm' } }).provider.engine,
      'openai',
      '⚠️ 舊版填過外部來源的設定不可以被解讀成內建',
    )
    assert.equal(normalizeVectorConfig({ provider: {} }).provider.engine, 'local')

    const messy = normalizeVectorConfig({
      enabled: 'yes',
      provider: { engine: 'openai', baseUrl: '  http://x/v1  ', model: 'm', batchSize: 9999 },
      retrieval: { queryMessages: 0, topK: -3, minScore: 9, retain: -5 },
      chunk: { chars: 1 },
    })
    assert.equal(messy.enabled, false, '字串不算 true')
    assert.equal(messy.provider.baseUrl, 'http://x/v1')
    assert.equal(messy.provider.batchSize, 128)
    assert.equal(messy.retrieval.topK, 1)
    assert.equal(messy.retrieval.minScore, 1)
    assert.equal(messy.chunk.chars, 80)

    const base = normalizeVectorConfig({
      provider: { engine: 'openai', baseUrl: 'http://x/v1', model: 'm', apiKey: 'secret' },
    })
    assert.equal(mergeVectorConfig(base, {}).provider.apiKey, 'secret', '金鑰省略＝保留')
    assert.equal(mergeVectorConfig(base, { provider: { apiKey: '' } }).provider.apiKey, 'secret', '空白＝保留')
    assert.equal(mergeVectorConfig(base, { provider: { apiKey: ' next ' } }).provider.apiKey, 'next')
    assert.equal(mergeVectorConfig(base, { provider: { clear: true } }).provider.apiKey, '')
    const switched = mergeVectorConfig(base, { provider: { engine: 'local' } })
    assert.equal(switched.provider.engine, 'local')
    assert.equal(switched.provider.baseUrl, '', '切到內建不再需要外部來源')
    assert.equal(switched.provider.apiKey, '', '切到內建不保存外部金鑰')
    assert.equal(
      mergeVectorConfig(switched, { provider: { engine: 'openai', baseUrl: 'http://y/v1', model: 'm2' } }).provider.engine,
      'openai',
    )

    const publicOne = publicVectorConfig(base)
    assert.equal(publicOne.provider.apiKey, '', '⚠️ 回瀏覽器的設定不能帶金鑰')
    assert.equal(publicOne.provider.apiKeySet, true)

    assert.equal(vectorConfigured(configOf()), true, '內建：啟用＝可以向量化')
    assert.equal(vectorConfigured({ ...configOf(), enabled: false }), false)
    assert.equal(vectorConfigured(openaiConfig()), true)
    assert.equal(vectorConfigured(configOf({ provider: { engine: 'openai', baseUrl: '', model: '' } })), false, '外部缺設定＝不算')
    assert.equal(effectiveModel(configOf()), LOCAL_MODEL)
    assert.equal(effectiveModel(openaiConfig()), 'test-embed')
    // 神經引擎（選用下載）：引擎名額合法、不需要使用者填 baseUrl；沒下載／沒啟動時要明確報錯。
    const neural = configOf({ provider: { engine: 'neural' } })
    assert.equal(neural.provider.engine, 'neural')
    assert.equal(vectorConfigured(neural), true, '神經引擎：啟用＝設定完成（下載與否是另一件事）')
    assert.equal(effectiveModel(neural, env), NEURAL_MODEL_ID)
    await assert.rejects(embedTexts({ config: neural, texts: ['x'], env }), /神經引擎沒有在跑/, '沒啟動時要說清楚（不是靜靜回空）')
    console.log('1. 設定：內建預設／舊設定推斷／金鑰／切引擎 OK')
  }

  /* 2. 切塊與 hash */
  {
    const text = '。'.repeat(300) + '尾巴'
    const pieces = chunkText(text, 100)
    assert.ok(pieces.length > 1)
    assert.equal(pieces.join(''), text, '切完接回去要等於原文')
    assert.ok(pieces.every((piece) => piece.length <= 100))
    assert.equal(chunkText('短句', 400).length, 1)
    assert.deepEqual(chunkText('   ', 400), [])

    const chunks = buildChunks(
      [
        { seq: 1, text: '阿蘅在鯨落港等你' },
        { seq: 2, text: '' },
        { seq: 3, text: '燈塔的燈滅了。' },
        { seq: 0, text: '沒有序號' },
      ],
      configOf(),
    )
    assert.deepEqual(
      chunks.map((one) => [one.seq, one.index]),
      [
        [1, 0],
        [3, 0],
      ],
    )
    assert.notEqual(chunkHash(chunks[0].text, 'a'), chunkHash(chunks[0].text, 'b'), '換模型 hash 要變')
    console.log('2. 切塊與 hash OK')
  }

  /* 3. 內建引擎：純 JS、完全離線 */
  {
    const features = localFeatures('阿蘅在鯨落港等你，tavern night')
    assert.ok(features.has('b:阿蘅'), '中文 2-gram')
    assert.ok(features.has('t:鯨落港'), '中文 3-gram')
    assert.ok(features.has('w:tavern'), '拉丁字詞')
    assert.equal(features.has('w:a'), false, '單一拉丁字母不當特徵')

    const a = localEmbed('阿蘅在鯨落港等你')
    const same = localEmbed('阿蘅在鯨落港等你')
    const related = localEmbed('他提起阿蘅的事，說鯨落港的船不開')
    const unrelated = localEmbed('燈塔的燈滅了，油紙傘收在門後')
    assert.equal(a.length, LOCAL_DIM)
    assert.deepEqual(Array.from(a), Array.from(same), '同一段文字要可重現')
    assert.ok(Math.abs(Math.sqrt(dot(a, a)) - 1) < 1e-5, 'L2 正規化')
    assert.ok(dot(a, related) > dot(unrelated, a), '同字詞要比無關的高：' + dot(a, related).toFixed(3) + ' vs ' + dot(unrelated, a).toFixed(3))

    // 把全域 fetch 藏起來，內建引擎照樣算得出來（這就是「自己具備」）。
    const savedFetch = globalThis.fetch
    try {
      globalThis.fetch = undefined
      const rows = await embedTexts({ config: configOf(), texts: ['阿蘅', '燈塔'] })
      assert.equal(rows.length, 2)
      assert.equal(rows[0].length, LOCAL_DIM)
      assert.equal(rows[0].some((value) => value !== 0), true)
    } finally {
      globalThis.fetch = savedFetch
    }
    console.log('3. 內建引擎：特徵／正規化／相似度／完全離線 OK')
  }

  /* 4. 外部引擎（選用）客戶端 */
  {
    const calls = []
    const fetchImpl = makeFetch(calls)
    const config = openaiConfig()
    const rows = await embedTexts({ config, texts: ['阿蘅', '燈塔'], fetchImpl })
    assert.equal(rows.length, 2)
    assert.equal(rows[0].length, 8)
    assert.ok(Math.abs(Math.sqrt(Array.from(rows[0]).reduce((sum, value) => sum + value * value, 0)) - 1) < 1e-5)
    assert.equal(calls[0].url, 'http://127.0.0.1:9/v1/embeddings')
    assert.equal(JSON.parse(calls[0].options.body).model, 'test-embed')

    await embedTexts({ config: openaiConfig({ apiKey: 'k' }), texts: ['a'], fetchImpl })
    assert.equal(calls[calls.length - 1].options.headers.authorization, 'Bearer k')

    const batchCalls = []
    await embedTexts({ config: openaiConfig({ batchSize: 1 }), texts: ['a', 'b', 'c'], fetchImpl: makeFetch(batchCalls) })
    assert.equal(batchCalls.length, 3, 'batchSize 要遵守')

    await assert.rejects(
      embedTexts({ config, texts: ['a'], fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'bad key' }) }),
      /HTTP 401.*bad key/,
    )
    await assert.rejects(
      embedTexts({
        config,
        texts: ['a'],
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => {
            throw new Error('x')
          },
        }),
      }),
      /不是 JSON/,
    )
    await assert.rejects(
      embedTexts({
        config,
        texts: ['a', 'b'],
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: [{ embedding: [1] }] }) }),
      }),
      /數量不符/,
    )
    await assert.rejects(
      embedTexts({
        config,
        texts: ['a', 'b'],
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ data: [{ embedding: [1] }, { embedding: [1, 2] }] }),
        }),
      }),
      /維度不一致/,
    )

    const savedFetch = globalThis.fetch
    try {
      globalThis.fetch = undefined
      await assert.rejects(embedTexts({ config, texts: ['a'] }), /沒有 fetch/)
      assert.equal((await embedTexts({ config: configOf(), texts: ['a'] })).length, 1, '內建引擎不需要 fetch')
    } finally {
      globalThis.fetch = savedFetch
    }
    await assert.rejects(
      embedTexts({ config: configOf({ provider: { engine: 'openai', baseUrl: '', model: 'm' } }), texts: ['a'], fetchImpl }),
      /baseUrl/,
    )

    forgetVectorCaches()
    const queryCalls = []
    const queryFetch = makeFetch(queryCalls)
    await embedQuery({ config, texts: ['最近兩則'], fetchImpl: queryFetch })
    await embedQuery({ config, texts: ['最近兩則'], fetchImpl: queryFetch })
    assert.equal(queryCalls.length, 1, '同樣的查詢字串要快取')

    const localRows = await embedQuery({ config: configOf(), texts: ['阿蘅'] })
    assert.equal(localRows.length, LOCAL_DIM, '內建引擎的查詢也走同一條路')
    console.log('4. 外部引擎客戶端：批次／金鑰／錯誤／查詢快取 OK')
  }

  /* 5. 建索引（內建）：增量與位置 */
  {
    forgetVectorCaches()
    const chat = ['阿蘅在鯨落港等你', '燈塔的燈滅了', '他提起油紙傘的事。']
    await writeChat(chat)
    const messages = chat.map((text, index) => ({ seq: index + 1, text }))
    const config = configOf()

    const first = await buildRoomVectors({ tavernDir, room, messages, config, env })
    assert.equal(first.embedded, 3, '內建引擎第一次全部要算')
    assert.equal(first.chunks, 3)
    assert.equal(first.dim, LOCAL_DIM)

    const dir = vectorStoreDir(tavernDir, room, effectiveModel(config), env)
    assert.ok(dir.startsWith(join(env.DSH_HOME, 'cache')), '⚠️ 索引只住 DSH_HOME/cache')
    assert.equal(existsSync(join(tavernDir, 'vectors')), false, '⚠️ 索引不進酒館資料夾')
    const store = readVectorStore(dir)
    assert.ok(store !== null)
    assert.equal(store.manifest.model, LOCAL_MODEL)
    assert.equal(store.vectors.length, 3 * LOCAL_DIM)
    assert.ok(Math.abs(Math.hypot(...Array.from(store.vectors.subarray(0, LOCAL_DIM))) - 1) < 1e-5, '存進去的向量也是正規化的')

    const again = await buildRoomVectors({ tavernDir, room, messages, config, env })
    assert.equal(again.embedded, 0, '⚠️ 增量：沒變的塊不重算')
    assert.equal(again.reused, 3)

    const more = await buildRoomVectors({
      tavernDir,
      room,
      messages: messages.concat([{ seq: 4, text: '門口的燈籠晃了一下。' }]),
      config,
      env,
    })
    assert.equal(more.embedded, 1, '加一則只算一則')
    assert.equal(more.reused, 3)

    const changed = await buildRoomVectors({
      tavernDir,
      room,
      messages: [{ seq: 1, text: '阿蘅在鯨落港等你' }, { seq: 2, text: '燈塔的燈滅了' }, { seq: 3, text: '改成別的文字' }],
      config,
      env,
    })
    assert.equal(changed.embedded, 1, '改一則只重算一則')
    assert.equal(changed.reused, 2)

    const fresh = vectorStatus({ tavernDir, room, config, env })
    assert.equal(fresh.chunks, 3)
    assert.equal(fresh.dim, LOCAL_DIM)
    assert.equal(fresh.stale, false)

    const future = new Date(Date.now() + 5000)
    await utimes(join(tavernDir, 'rooms', room, 'chat.jsonl'), future, future)
    assert.equal(vectorStatus({ tavernDir, room, config, env }).stale, true, '⚠️ 對話更新要標過期')

    const purged = purgeRoomVectors({ tavernDir, room, config, env })
    assert.equal(purged.removed, true)
    assert.equal(existsSync(dir), false)
    assert.ok((await stat(join(tavernDir, 'rooms', room, 'chat.jsonl'))).size > 0, 'purge 不可以動對話')
    assert.equal(vectorStatus({ tavernDir, room, config, env }).chunks, 0)
    console.log('5. 建索引：增量／位置（cache）／過期／清除 OK')
  }

  /* 6. 檢索（內建）與失敗路徑 */
  {
    forgetVectorCaches()
    const messages = Array.from({ length: 10 }, (_, index) => ({
      seq: index + 1,
      text: index === 9 ? '阿蘅在鯨落港等你' : '第' + (index + 1) + '則的普通對話',
    }))
    await writeChat(messages.map((one) => one.text))
    const base = configOf({ retrieval: { queryMessages: 1, topK: 3, minScore: 0.99, retain: 0 } })
    await buildRoomVectors({ tavernDir, room, messages, config: base, env })

    const hit = await retrieveContext({ tavernDir, room, queryTexts: ['阿蘅在鯨落港等你'], config: base, env })
    assert.ok(hit.text.includes('第 10 句'), '要回出原文片段：' + hit.text)
    assert.ok(hit.text.includes('以下是對話中較久'), '要用預設模板')
    assert.equal(hit.skipped, '')

    const retained = await retrieveContext({
      tavernDir,
      room,
      queryTexts: ['阿蘅在鯨落港等你'],
      config: configOf({ retrieval: { queryMessages: 1, topK: 3, minScore: 0.99, retain: 5 } }),
      env,
    })
    assert.equal(retained.hits.length, 0, '⚠️ retain=5：最近一則不該被拉回來')
    assert.equal(retained.skipped, 'no-match')

    assert.equal((await retrieveContext({ tavernDir, room, queryTexts: ['x'], config: configOf({ enabled: false }), env })).skipped, 'disabled')

    purgeRoomVectors({ tavernDir, room, config: base, env })
    assert.equal((await retrieveContext({ tavernDir, room, queryTexts: ['x'], config: base, env })).skipped, 'no-vectors')
    assert.equal(
      (await retrieveContext({ tavernDir, room, queryTexts: ['x'], config: configOf({ provider: { engine: 'openai', baseUrl: '', model: '' } }), env })).skipped,
      'unconfigured',
    )

    await writeChat(messages.map((one) => one.text))
    await buildRoomVectors({ tavernDir, room, messages, config: base, env })
    const custom = await retrieveContext({
      tavernDir,
      room,
      queryTexts: ['阿蘅在鯨落港等你'],
      config: configOf({ retrieval: { queryMessages: 1, topK: 3, minScore: 0.99, retain: 0, template: '【過去】{{text}}' } }),
      env,
    })
    assert.ok(custom.text.startsWith('【過去】'), '自訂模板要生效')
    assert.ok(custom.text.includes('第 10 句'))
    console.log('6. 檢索：模板／retain／關閉／沒索引／外部未設定 OK')
  }

  /* 7. 設定檔 */
  {
    forgetVectorCaches()
    const empty = readVectorConfig(tavernDir, env)
    assert.equal(empty.provider.engine, 'local', '沒有 vector.json 時就是內建引擎')
    const written = writeVectorConfig(tavernDir, configOf())
    assert.equal(written.provider.engine, 'local')
    assert.ok(existsSync(join(tavernDir, 'vector.json')))
    assert.equal(readVectorConfig(tavernDir, env).provider.model, LOCAL_MODEL)
    assert.equal(tavernKey(tavernDir).length, 20)
    console.log('7. 設定檔讀寫 OK')
  }

  console.log('\n全部通過 ✅ 向量記憶：內建引擎免安裝（外部引擎選用）；索引＝可丟快取')
} finally {
  await rm(root, { recursive: true, force: true })
}

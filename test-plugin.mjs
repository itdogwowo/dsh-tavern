/**
 * 機制插件的純函式測試（`lib/plugin.js`）。
 *
 * 這一支刻意**不碰檔案系統、不載入任何 `.mjs`**：它只驗「名字對不對」與
 * 「`run()` 回傳的值怎麼被清洗」。真正載入模組、套用 state／game 的那一段
 * 在宿主半（`smoke.mjs` 用真的 HTTP 走一圈），工作流那一段在
 * `test-client.mjs`（假的 `plugin.run`）。
 *
 * 用法：node test-plugin.mjs
 */
import assert from 'node:assert/strict'
import {
  PLUGIN_DIR,
  PLUGIN_EXT,
  PLUGIN_LIMITS,
  PLUGIN_NOTES,
  isPluginId,
  normalizePluginNotes,
  normalizePluginReturn,
  pluginEntry,
  pluginFileName,
  pluginIdOf,
} from './lib/plugin.js'

/* ------------------------------- 1. 檔名／id ------------------------------- */

{
  assert.equal(PLUGIN_EXT, '.mjs', '只收 .mjs：酒館資料夾不在 type: module 的範圍內，.js 會被當 CJS')
  assert.equal(PLUGIN_DIR, 'plugins', '插件住在酒館根目錄的 plugins/')
  assert.equal(pluginIdOf('骰池'), '骰池', '中文 id 可以用')
  assert.equal(pluginIdOf('骰池.mjs'), '骰池', '使用者填了副檔名也要收')
  assert.equal(pluginIdOf('  trust.trigger.v2  '), 'trust.trigger.v2', '英數／點／連字號都可以')
  assert.equal(pluginIdOf(''), '', '空字串不是 id')
  assert.equal(pluginIdOf('a/b'), '', '路徑分隔不是 id（不然就逃出 plugins/ 了）')
  assert.equal(pluginIdOf('a b'), '', '空白不是 id')
  assert.equal(pluginIdOf('.hidden'), '', '開頭的點不收（會變成隱藏檔）')
  assert.equal(pluginIdOf('trailing.'), '', '結尾的點不收（Windows 不穩）')
  assert.equal(pluginIdOf('x'.repeat(PLUGIN_LIMITS.idLength + 1)), '', '太長的 id 不收')
  assert.equal(pluginIdOf('notes.json'), '', '.json 檔不是插件 id')
  assert.equal(pluginIdOf(undefined), '', '不是字串回空字串，不丟錯')
  assert.equal(pluginIdOf(42), '', '不是字串回空字串，不丟錯')

  assert.equal(isPluginId('骰池'), true)
  assert.equal(isPluginId('骰池.mjs'), false, 'isPluginId 只認「已經是 id」的字串')
  assert.equal(isPluginId('a/b'), false)

  assert.equal(pluginFileName('骰池'), '骰池.mjs', 'id → 檔名一律由這一支組（不信任呼叫端）')
  assert.equal(pluginFileName('../x'), '', '不合法 id 回空字串（呼叫端要自己停）')
  assert.equal(PLUGIN_NOTES, 'notes.json')

  console.log('1. 插件 id OK — 中文可以、路徑／空白／隱藏檔／超長都擋掉；檔名由 id 組回')
}

/* ------------------------------ 2. notes.json ------------------------------ */

{
  const ok = normalizePluginNotes({ 骰池: '2d6 判定', '骰池.v2': '舊版' })
  assert.deepEqual(ok.notes, { 骰池: '2d6 判定', '骰池.v2': '舊版' }, '合法的說明要留著')
  assert.deepEqual(ok.dropped, [])

  const bad = normalizePluginNotes({ 'a/b': '想逃出去', 骰池: 42, '': '空鍵' })
  assert.deepEqual(bad.notes, {}, '不合法的鍵／不是字串的值都要丟掉')
  assert.equal(bad.dropped.length, 3, '丟掉的東西要回報（' + bad.dropped.join('｜') + '）')

  assert.deepEqual(normalizePluginNotes(null).notes, {}, 'null 當作沒有 notes')
  assert.equal(normalizePluginNotes([1, 2]).dropped.length, 1, '陣列不是物件 → 回報一次')
  assert.equal(normalizePluginNotes(undefined).dropped.length, 0, 'undefined 不是錯（沒有這個檔）')

  console.log('2. notes.json OK — 壞鍵／壞值丟掉並回報，不清單打不開')
}

/* --------------------------- 3. 清單上的一個條目 --------------------------- */

{
  assert.deepEqual(
    pluginEntry('骰池.mjs', { size: 1200.4, mtimeMs: 1700000000000.6 }),
    { id: '骰池', file: '骰池.mjs', size: 1200, mtime: 1700000000001 },
    '條目要帶 id／檔名／大小／mtime',
  )
  assert.equal(pluginEntry('notes.json', {}), null, 'notes.json 不是插件')
  assert.equal(pluginEntry('a/b.mjs', {}), null, '路徑分隔不是插件')
  assert.equal(pluginEntry('x.js', {}), null, '不是 .mjs 不收')
  assert.deepEqual(pluginEntry('x.mjs', null).size, 0, 'stat 拿不到時 size 回 0（不丟錯）')

  console.log('3. 插件條目 OK — 只列 .mjs、大小與 mtime 取整；不是插件檔回 null')
}

/* ------------------------- 4. run() 回傳值的清洗 ------------------------- */

{
  // 字串（最陽春的寫法）＝只有 text
  const asText = normalizePluginReturn('  你成功了。  ')
  assert.equal(asText.ok, true)
  assert.equal(asText.text, '你成功了。', '字串回傳會去頭尾空白')
  assert.deepEqual(asText.game, [])

  // undefined／null＝什麼都沒做（不算錯）
  const nothing = normalizePluginReturn(undefined)
  assert.equal(nothing.ok, true, 'undefined 是合法的「什麼都沒做」')
  assert.equal(nothing.text, '')

  // 完整物件
  const full = normalizePluginReturn({
    text: '骰出 9',
    state: { scene: { tension: 0.8 }, characters: { 老闆娘: { trust: 0.6 } } },
    game: [{ action: 'adjust', card: '老闆娘', stat: 'hp', delta: -3 }],
    log: ['擲了 2d6', '', '成功'],
  })
  assert.equal(full.ok, true)
  assert.equal(full.text, '骰出 9')
  assert.deepEqual(full.state, { scene: { tension: 0.8 }, characters: { 老闆娘: { trust: 0.6 } } })
  assert.equal(full.game.length, 1)
  assert.deepEqual(full.log, ['擲了 2d6', '成功'], 'log 去掉空行')

  // 數字／陣列＝看不懂（這一顆節點要失敗，不要猜）
  const weird = normalizePluginReturn(42)
  assert.equal(weird.ok, false, '不是物件也不是字串 → 這一顆失敗')
  assert.ok(weird.error.includes('物件') || weird.error.includes('字串'), '錯誤訊息要說清楚')

  // 壞掉的欄位：丟掉並回報，不丟錯
  const messy = normalizePluginReturn({
    text: 42,
    state: { scene: '不是物件', characters: { A: {} }, 亂寫: 1 },
    game: [{ action: 'adjust' }, '不是物件', null],
    log: '不是陣列',
  })
  assert.equal(messy.ok, true)
  assert.equal(messy.text, '', 'text 不是字串 → 空字串')
  assert.deepEqual(messy.state, { characters: { A: {} } }, '壞的 scene 丟掉、好的 characters 留著')
  assert.equal(messy.game.length, 1, 'game 只留真的物件')
  assert.ok(messy.dropped.length >= 4, '每一個壞掉的欄位都要回報：' + messy.dropped.join('｜'))
  assert.ok(messy.dropped.some((line) => line.includes('不是 patch 的鍵')), '不認識的 state 鍵要說出來')

  // 上限
  const crowd = normalizePluginReturn({
    text: 'x'.repeat(PLUGIN_LIMITS.textLength + 500),
    game: Array.from({ length: PLUGIN_LIMITS.actions + 5 }, () => ({ action: 'turn' })),
    log: Array.from({ length: PLUGIN_LIMITS.logLines + 5 }, () => '一行'),
  })
  assert.equal(crowd.text.length, PLUGIN_LIMITS.textLength, '文字會被截斷')
  assert.equal(crowd.game.length, PLUGIN_LIMITS.actions, '動作數量會被夾住')
  assert.equal(crowd.log.length, PLUGIN_LIMITS.logLines, 'log 行數會被夾住')
  assert.ok(crowd.dropped.some((line) => line.includes('超過')), '夾住要回報')

  console.log('4. run() 回傳清洗 OK — 字串／物件／undefined 都收；壞欄位丟掉回報、看不懂的才失敗；上限會夾')
}

/* ------------------------------ 5. 路徑安全 ------------------------------ */

{
  // 這一節是「第二層保險」的文件化：宿主半仍然會再過一次 `resolveWithin`。
  assert.equal(pluginFileName('../../etc/passwd'), '', '上跳路徑組不出檔名')
  assert.equal(pluginFileName('C:\\Windows\\x'), '', 'Windows 路徑組不出檔名')
  assert.equal(pluginFileName('骰池'), '骰池.mjs', '正常 id 照樣組得出來')

  // 上限與惡意形狀：**dropped 本身也要有上限**（它會進 RPC 回應與 run log）
  const manyKeys = { state: {} }
  for (let i = 0; i < 50000; i += 1) manyKeys.state['未知鍵' + String(i)] = i
  const t0 = Date.now()
  const huge = normalizePluginReturn(manyKeys)
  const elapsed = Date.now() - t0
  assert.ok(huge.dropped.length <= 10, '不認識的 state 鍵最多只報幾條：' + String(huge.dropped.length))
  assert.ok(elapsed < 1000, '五萬個鍵也要很快回報（實際 ' + String(elapsed) + 'ms）')

  const sparse = normalizePluginReturn({ game: new Array(50000) })
  assert.ok(sparse.dropped.length <= 10, '稀疏的 game 陣列不要吐五萬行 dropped：' + String(sparse.dropped.length))

  // getter 丟錯：變成「這一顆失敗」，不要讓例外穿出去
  const liar = {}
  Object.defineProperty(liar, 'text', {
    enumerable: true,
    get() {
      throw new Error('getter 壞了')
    },
  })
  const caught = normalizePluginReturn(liar)
  assert.equal(caught.ok, false, 'getter 丟錯要當成看不懂的回傳值')
  assert.ok(caught.error.includes('getter 壞了'), '錯誤要保留原始原因：' + caught.error)

  console.log('5. 路徑安全 OK — 檔名只能由合法 id 組出，上跳／磁碟路徑一律回空')
}

assert.ok(PLUGIN_LIMITS.timeoutMs > 0 && PLUGIN_LIMITS.timeoutMs <= 30000, 'timeout 要在合理範圍')

console.log('全部通過 ✅ 機制插件的純函式層都對')

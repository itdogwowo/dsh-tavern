/**
 * `lib/memory.js` 的測試——**純函式**，不碰磁碟、不碰 DSH。
 *
 * 這一支守的是記憶管理器最容易安靜壞掉的幾件事：
 *   1. front matter 的手改欄位**不可以被洗掉**（`extras` 原樣接回去）
 *   2. 壞值要**落回預設並回報**，不是默默吞掉
 *   3. 預算是**逐條放、放不下就跳過**（不切一半），而且要回報跳過幾條
 *   4. `inherit` 的位置真的會落到房間的預設
 *
 * 用法：node test-memory.mjs
 */
import assert from 'node:assert/strict'
import {
  DEFAULT_MEMORY_BUDGET_CHARS,
  DEFAULT_MEMORY_ORDER,
  DEFAULT_MEMORY_POSITION,
  MEMORY_BUDGET_LIMITS,
  MEMORY_KINDS,
  MEMORY_POSITIONS,
  groupMemoryByPosition,
  isMemoryId,
  memoryIdFromFile,
  newMemoryId,
  normalizeMemory,
  normalizeMemoryBudget,
  normalizeMemoryOrder,
  normalizeMemoryPosition,
  normalizeMemorySettings,
  normalizeMemorySource,
  parseMemoryFile,
  renderMemory,
  renderMemoryByPosition,
  renderMemoryFile,
} from './lib/memory.js'

/* ------------------------------ 1. id 與預設 ------------------------------ */
{
  const id = newMemoryId()
  assert.equal(isMemoryId(id), true, '新產生的 id 要合法：' + id)
  assert.equal(isMemoryId('../escape'), false, '路徑跳脫不可以當 id')
  assert.equal(isMemoryId(''), false, '空字串不可以')
  assert.equal(isMemoryId('有中文'), false, 'id 是我們產生的，只收英數與 -')

  assert.deepEqual(MEMORY_KINDS, ['canon', 'summary', 'thread', 'note'], '分類要固定（畫面與檔案共用）')
  assert.equal(MEMORY_POSITIONS.includes('inherit'), true, '要留 inherit 這一格')
  assert.equal(DEFAULT_MEMORY_POSITION, 'in-chat', '預設位置與世界書相同（KV 快取最友善）')
  assert.equal(normalizeMemoryBudget(undefined), DEFAULT_MEMORY_BUDGET_CHARS)
  assert.equal(normalizeMemoryBudget('3000'), 3000, '字串數字也要收（表單送過來的是字串）')
  assert.equal(normalizeMemoryBudget(1), MEMORY_BUDGET_LIMITS.min, '太小要夾到下限')
  assert.equal(normalizeMemoryBudget(999999), MEMORY_BUDGET_LIMITS.max, '太大要夾到上限')
  assert.equal(normalizeMemoryBudget('x'), DEFAULT_MEMORY_BUDGET_CHARS, '壞值落回預設')

  assert.equal(normalizeMemoryPosition(null), '', 'null＝沒有指定（用房間的預設）')
  assert.equal(normalizeMemoryPosition('inherit'), 'inherit')
  assert.equal(normalizeMemoryPosition('nonsense'), '', '不認得的位置＝沒有指定')
  assert.equal(normalizeMemoryOrder(undefined), DEFAULT_MEMORY_ORDER)
  assert.equal(normalizeMemoryOrder(-3), -3)
  assert.equal(normalizeMemoryOrder('7'), 7)


  // 手寫檔沒有 id 時，檔名要推一個**穩定**的 id（讀兩次不可以不一樣）。
  const fromFile = memoryIdFromFile('阿玉的口頭禪.md')
  assert.equal(isMemoryId(fromFile), true, '推出來的 id 也要合法：' + fromFile)
  assert.equal(memoryIdFromFile('阿玉的口頭禪.md'), fromFile, '⚠️ 同一個檔名永遠同一個 id')
  assert.equal(memoryIdFromFile('note.md'), memoryIdFromFile('note.md'))
  assert.equal(memoryIdFromFile('abc-123.md'), 'abc-123', '檔名本來就是合法 id 時直接用')
  assert.notEqual(memoryIdFromFile('甲.md'), memoryIdFromFile('乙.md'), '不同檔名不該撞號')

  console.log('1. id、分類與預設 OK — 範圍、壞值、空值都說得出來')
}

/* ------------------------- 2. front matter 往返 -------------------------- */
{
  const memory = {
    id: 'm-test-0001',
    title: '阿玉的「口頭禪」: 急什麼，酒又不會跑',
    kind: 'canon',
    enabled: false,
    order: 20,
    position: 'system-after',
    source: [3, 7, 8],
    createdAt: '2026-11-13T13:40:00.000Z',
    updatedAt: '2026-11-13T13:41:00.000Z',
    body: '她每次不耐煩就會說：\n「急什麼，酒又不會跑。」\n\n---\n（連分隔線都要原樣留在正文裡）\n',
  }
  // 使用者手寫的欄位（不是我們認識的）要原樣保留。
  const extras = [{ key: 'mood', raw: '"salty"' }, { key: '', raw: '# 這是一行註解' }]
  const text = renderMemoryFile(memory, extras)
  assert.match(text, /^---\nid: "m-test-0001"\n/, 'front matter 要從第一行開始')
  assert.ok(text.includes('title: "阿玉的「口頭禪」: 急什麼，酒又不會跑"'), '標題裡的冒號與引號要跳脫：' + text)
  assert.ok(text.includes('source: [3,7,8]'), '來源是 JSON 陣列')
  assert.ok(text.includes('enabled: false'), '布林照原樣')
  assert.ok(text.includes('mood: "salty"'), '不認得的鍵要留著')
  assert.ok(text.includes('# 這是一條註解') || text.includes('# 這是一行註解'), '沒有 key 的註解行也要留著')

  const parsed = parseMemoryFile(text)
  assert.equal(parsed.data.id, memory.id)
  assert.equal(parsed.data.title, memory.title, '⚠️ 標題要一字不差地回來（冒號不是分隔符）')
  assert.equal(parsed.data.enabled, false)
  assert.deepEqual(parsed.data.source, [3, 7, 8])
  assert.equal(parsed.body, memory.body, '⚠️ 正文一字不動（含 `---` 與結尾換行）')
  // ⚠️ 不認得的鍵**不進 data**，要原樣留在 extras（重存時才寫得回去）。
  assert.equal(parsed.extras.length, 2, '兩行 extras 都要留著：' + JSON.stringify(parsed.extras))
  assert.equal(parsed.extras[0].key, 'mood')
  assert.equal(parsed.extras[0].raw, '"salty"')
  assert.equal(parsed.extras[1].raw, '# 這是一行註解', '沒有 key 的註解行整行留著')
  assert.equal('mood' in parsed.data, false, '不認得的鍵不該混進 known data')

  // 沒有 front matter（使用者丟一個純文字檔進來）→ 整份都是正文，不要炸。
  const bare = parseMemoryFile('只是一段文字\n第二行')
  assert.deepEqual(bare.data, {})
  assert.equal(bare.body, '只是一段文字\n第二行')
  // 有開頭、沒有結尾 → 一樣當純正文（不要吃掉整份檔案）。
  const broken = parseMemoryFile('---\ntitle: "x"\n沒有結束')
  assert.equal(broken.body, '---\ntitle: "x"\n沒有結束')
  // CRLF 也要吃得下（Windows 手改過的檔案）。
  const crlf = parseMemoryFile('---\r\ntitle: "窗邊"\r\n---\r\n正文\r\n')
  assert.equal(crlf.data.title, '窗邊')
  assert.equal(crlf.body, '正文\r\n')

  console.log('2. front matter 往返 OK — 冒號／引號／正文分隔線都活得下來、extras 不被洗掉')
}

/* ----------------------------- 3. 正規化 -------------------------------- */
{
  const made = normalizeMemory(
    {
      title: '  還欠你一頓飯  ',
      kind: 'nonsense',
      enabled: false,
      order: '300',
      position: 'nonsense',
      source: [7, 3, 3, -1, 'x'],
      body: '她說下次你來不用付錢。',
    },
    { id: 'm-fixed-0001', now: '2026-11-13T00:00:00.000Z' },
  )
  assert.equal(made.memory.id, 'm-fixed-0001', '沒有 id 時用呼叫端給的')
  assert.equal(made.memory.title, '還欠你一頓飯', '標題要去頭尾空白')
  assert.equal(made.memory.kind, 'note', '壞掉的 kind 落回 note')
  assert.equal(made.memory.enabled, false, 'false 不可以被當成「沒有設」')
  assert.equal(made.memory.order, 300)
  assert.equal(made.memory.position, 'inherit', '不認得的位置＝inherit（跟著房間）')
  assert.deepEqual(made.memory.source, [3, 7], '來源去重、排序、丟掉負數')
  assert.equal(made.memory.createdAt, '2026-11-13T00:00:00.000Z')
  assert.equal(made.dropped.length, 4, 'kind／position／兩個壞 source 都要回報：' + made.dropped.join('、'))

  // 空標題 → 看得懂的預設，不要讓一條記憶沒有名字。
  const untitled = normalizeMemory({ body: '只有正文' })
  assert.equal(untitled.memory.title, '未命名記憶')
  assert.equal(untitled.memory.body, '只有正文')
  assert.equal(isMemoryId(untitled.memory.id), true, '還是要有一個合法 id')

  // `text` 是表單／API 常用的名字，要吃得下（與 body 同一件事）。
  assert.equal(normalizeMemory({ text: '用 text 送的' }).memory.body, '用 text 送的')

  const source = normalizeMemorySource(['3', 5, 0, null])
  assert.deepEqual(source.source, [3, 5])
  assert.equal(source.dropped.length, 2, '0 與 null 要回報')

  console.log('3. 正規化 OK — 壞值落回預設並回報、enabled:false 不被吞、來源去重排序')
}

/* --------------------------- 4. 渲染與預算 ------------------------------ */
{
  const entries = [
    { id: 'a', title: '第一條', order: 100, enabled: true, body: '內容一' },
    { id: 'b', title: '第二條', order: 10, enabled: true, body: '內容二' },
    { id: 'c', title: '關掉的', order: 1, enabled: false, body: '不該出現' },
    { id: 'd', title: '空的', order: 20, enabled: true, body: '   ' },
  ]
  const rendered = renderMemory(entries, { budgetChars: 2000 })
  assert.ok(rendered.text.startsWith('# 記憶\n\n'), '要有標題')
  assert.ok(rendered.text.indexOf('第二條') < rendered.text.indexOf('第一條'), '⚠️ order 小的先（10 < 100）')
  assert.equal(rendered.text.includes('不該出現'), false, '關掉的不可以注入')
  assert.equal(rendered.text.includes('空的'), false, '空的正文不要佔一個標題')
  assert.equal(rendered.count, 2)
  // ⚠️ `skipped` 只算「開啟著、但這次沒放進去」的（空的／放不下）。
  //    關掉的是**使用者的決定**，不是失敗——清單那一邊另外算。
  assert.equal(rendered.skipped, 1, '只有那條空正文算 skipped：' + rendered.skipped)

  // 預算：只放得下第一條時，第二條整個跳過（不切一半）。
  // ⚠️ 預算有下限 200（見 `MEMORY_BUDGET_LIMITS`），所以用「長正文」逼它爆。
  const long = [
    { id: 'a', title: '第一條', order: 100, enabled: true, body: '甲'.repeat(150) },
    { id: 'b', title: '第二條', order: 10, enabled: true, body: '乙'.repeat(150) },
  ]
  const tight = renderMemory(long, { budgetChars: 200 })
  assert.ok(tight.text.includes('第二條'), 'order 小的先放：' + tight.text.slice(0, 30))
  assert.equal(tight.text.includes('第一條'), false, '放不下的整條跳過')
  assert.equal(tight.count, 1)
  assert.equal(tight.skipped, 1, '放不下的一條')

  // 完全沒有東西 → 空字串（不要只送一個 `# 記憶`）。
  assert.equal(renderMemory([], {}).text, '')
  assert.equal(renderMemory([{ body: '' }], {}).text, '')

  console.log('4. 渲染 OK — order 排序、關掉不注入、預算整條放不切一半、空集合不送標題')
}

/* ------------------------ 5. 位置與共用預算 ----------------------------- */
{
  const entries = [
    { id: 'a', title: '甲', order: 1, position: 'inherit', enabled: true, body: '一句' },
    { id: 'b', title: '乙', order: 2, position: 'system-after', enabled: true, body: '兩句' },
    { id: 'c', title: '丙', order: 3, position: 'system-before', enabled: true, body: '三句' },
    { id: 'd', title: '丁', order: 4, position: 'in-chat', enabled: true, body: '四句' },
  ]
  const grouped = groupMemoryByPosition(entries, 'in-chat')
  assert.equal(grouped.groups['in-chat'].length, 2, 'inherit 要落到房間的 in-chat（甲＋丁）')
  assert.equal(grouped.groups['system-after'].length, 1)
  assert.equal(grouped.groups['system-before'].length, 1)
  assert.equal(grouped.resolved.find((one) => one.id === 'a').position, 'in-chat')

  // 房間的預設位置也有作用。
  const byRoom = groupMemoryByPosition(entries, 'system-before')
  assert.equal(byRoom.groups['system-before'].length, 2, 'inherit 跟著房間換位置')

  const all = renderMemoryByPosition(entries, { roomPosition: 'in-chat', budgetChars: 20000 })
  assert.equal(all.count, 4)
  assert.ok(all.texts['in-chat'].includes('甲') && all.texts['in-chat'].includes('丁'))
  assert.ok(all.texts['system-after'].includes('乙'))
  assert.ok(all.texts['system-before'].includes('丙'))
  assert.ok(all.texts['in-chat'].startsWith('# 記憶'), '每一堆都要有標題（提示詞裡才看得懂）')

  /**
   * ⚠️ 三堆**共用同一個預算**：拉高一條的 order，它就會先被放進去，
   * 不管它最後放在哪一堆。這是「優先序」真正的意思。
   */
  // ⚠️ 預算有下限 200，所以用長正文逼它只放得下一條。
  const priority = entries.map((one) => ({
    ...one,
    body: one.body + '。' + '長'.repeat(150),
    order: one.id === 'c' ? 0 : one.order,
  }))
  const tight = renderMemoryByPosition(priority, { roomPosition: 'in-chat', budgetChars: 200 })
  assert.ok(tight.texts['system-before'].includes('丙'), '⚠️ order 最小的先放（即使它在別堆）：' + JSON.stringify(tight.texts))
  assert.equal(tight.count, 1)
  assert.equal(tight.skipped, 3)

  // 一間房沒有記憶時三堆都是空的，而且 used=0。
  const none = renderMemoryByPosition([], { roomPosition: 'in-chat' })
  assert.deepEqual(none.texts, { 'in-chat': '', 'system-before': '', 'system-after': '' })
  assert.equal(none.used, 0)

  console.log('5. 位置與共用預算 OK — inherit 落房間、三堆共用預算、order 跨位置優先')
}

/* ----------------------------- 6. 房間設定 ------------------------------ */
{
  const defaults = normalizeMemorySettings(null)
  assert.equal(defaults.memoryEnabled, true)
  assert.equal(defaults.memoryPosition, 'in-chat')
  assert.equal(defaults.memoryBudgetChars, 2000)

  const custom = normalizeMemorySettings({ memoryEnabled: false, memoryPosition: 'system-after', memoryBudgetChars: 500 })
  assert.equal(custom.memoryEnabled, false, 'false 是明確的決定（不是沒設）')
  assert.equal(custom.memoryPosition, 'system-after')
  assert.equal(custom.memoryBudgetChars, 500)

  const broken = normalizeMemorySettings({ memoryPosition: 'nonsense', memoryBudgetChars: 'x' })
  assert.equal(broken.memoryPosition, 'in-chat', '壞位置落回預設')
  assert.equal(broken.memoryBudgetChars, 2000, '壞預算落回預設')

  console.log('6. 房間設定 OK — 預設、明確關掉、壞值落回預設')
}

console.log('\n全部通過 ✅')

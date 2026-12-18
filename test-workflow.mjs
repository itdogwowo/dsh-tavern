/**
 * 工作流（節點圖）的測試。
 *
 * 這一塊最怕的四件事：
 *   1. **預設圖與現在的行為不一致**——使用者打開工作流看到的那張圖，跑起來必須
 *      **就是**他現在的單人對話。不一致＝他以為自己在看自己的對話，其實不是。
 *   2. **壞掉的圖讓人打不開**——圖是使用者會手改的檔案（跟 `room.json` 一樣），
 *      為了一個打錯的字讓整頁炸掉是最糟的失敗方式。所以清洗要**丟掉並回報**。
 *   3. **既有房間被改到**——2.6.72 以前的房間沒有 `workflow` 鍵，行為必須一字不差。
 *   4. **有環的圖在執行時才卡死**——那時使用者已經送出一句話了。
 *
 * 用法：node test-workflow.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  LAYOUT,
  NODE_TYPES,
  WORKFLOW_DIR,
  WORKFLOW_VERSION,
  defaultWorkflow,
  normalizeWorkflow,
  parseCastList,
  planRun,
  summarizeWorkflow,
  topoOrder,
  uniqueNodeId,
  validateWorkflow,
} from './lib/workflow.js'
import {
  RUN_KEEP,
  SUBDIRS,
  TavernWorkspace,
  defaultRoom,
  membersOf,
  normalizeMessageCard,
} from './lib/workspace.js'
import {
  STATE_FILE,
  applyStatePatch,
  diffState,
  normalizeState,
  parseStateBlock,
  stateBrief,
  stateIsEmpty,
} from './lib/state.js'
import {
  applyGameAction,
  applyGameActions,
  characterSheet,
  derivedStats,
  gameBrief,
  normalizeGame,
} from './lib/game.js'
import { STORY_FILE, emptyStory } from './lib/story.js'

/* --------------------------- 1. 預設圖＝現在的行為 ------------------------- */

{
  const graph = defaultWorkflow({ card: '老闆娘' })

  assert.equal(graph.version, WORKFLOW_VERSION)
  assert.deepEqual(
    graph.nodes.map((node) => node.type),
    ['input', 'cast', 'output'],
    '預設圖就是使用者說的那三個：使用者輸入 → 角色 → 輸出',
  )
  assert.deepEqual(
    graph.edges.map((edge) => `${edge.from}→${edge.to}`),
    ['input→cast', 'cast→output'],
    '一條路，沒有分岔——現在的單人對話就是這樣',
  )
  // 這一條是整個功能的根：**卡 id 寫在 cast 節點裡**，執行時不去猜。
  assert.equal(graph.nodes[1].config.card, '老闆娘', '角色節點要知道是哪一張卡')

  const check = validateWorkflow(graph)
  assert.equal(check.ok, true, '預設圖一定要是合法的：' + check.errors.join('｜'))
  assert.deepEqual(check.warnings, [], '而且沒有任何警告')

  const order = topoOrder(graph)
  assert.equal(order.ok, true)
  assert.deepEqual(order.layers, [['input'], ['cast'], ['output']], '三個節點三層，順序固定')

  // 排版：三個節點橫向排開，中間的距離就是 LAYOUT.dx（客戶端要畫得一樣）
  assert.equal(graph.nodes[0].at[0], LAYOUT.x0)
  assert.equal(graph.nodes[1].at[0] - graph.nodes[0].at[0], LAYOUT.dx)
  assert.equal(graph.nodes[2].at[0] - graph.nodes[1].at[0], LAYOUT.dx)

  // 沒有卡時也要生得出來（新酒館還沒有房主的那一瞬間）
  const blank = defaultWorkflow({})
  assert.equal(validateWorkflow(blank).ok, true, '沒有卡的預設圖仍然是合法的')
  assert.equal(blank.nodes[1].config.card, undefined, '沒有卡就不要編一個出來')
  assert.equal(validateWorkflow(blank).warnings.length, 1, '但要警告「還沒選角色卡」')

  const summary = summarizeWorkflow(graph)
  assert.deepEqual(
    { nodes: summary.nodes, edges: summary.edges, cards: summary.cards, broken: summary.broken },
    { nodes: 3, edges: 2, cards: ['老闆娘'], broken: false },
  )

  console.log('1. 預設圖 OK — 使用者輸入 → 角色（老闆娘） → 輸出，合法、三層、位置照 LAYOUT')
}

/* ------------------------------ 2. id 讓路 ------------------------------- */

{
  assert.equal(uniqueNodeId('cast', []), 'cast')
  assert.equal(uniqueNodeId('cast', ['cast']), 'cast-2', '第二個同名節點要讓路')
  assert.equal(uniqueNodeId('cast', ['cast', 'cast-2']), 'cast-3')
  assert.equal(uniqueNodeId('', []), 'node', '空字串不要變成空 id')
  assert.equal(uniqueNodeId('!!', []), 'node', '不合法的字元要換掉')
  assert.equal(uniqueNodeId('演出', []), '演出', '中文 id 可以（跟資料夾名的規則一致）')

  console.log('2. 節點 id OK — 重複／非法都會讓路，中文可以')
}

/* ---------------------------- 3. 清洗（壞掉的圖） -------------------------- */

{
  const cases = [
    {
      what: '不認得的型別',
      raw: { nodes: [{ id: 'x', type: 'teleport' }] },
      expect: '節點型別不認得：teleport',
    },
    {
      what: '接不到的線',
      raw: { nodes: [{ id: 'a', type: 'input' }], edges: [{ from: 'a', to: 'ghost' }] },
      expect: '線 a → ghost：接不到的節點，已忽略',
    },
    {
      what: '自己接自己',
      raw: { nodes: [{ id: 'a', type: 'input' }], edges: [{ from: 'a', to: 'a' }] },
      expect: '線 a → a：自己接自己，已忽略',
    },
    {
      what: '重複的線',
      raw: { nodes: [{ id: 'a', type: 'input' }, { id: 'b', type: 'output' }], edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'b' }] },
      expect: '線 a → b 重複，已忽略',
    },
    {
      what: 'config 裡有巢狀的東西',
      raw: { nodes: [{ id: 'a', type: 'cast', config: { card: 'x', deep: { nope: 1 } } }] },
      expect: 'a.config.deep：只接受字串／數字／布林／null',
    },
  ]
  for (const one of cases) {
    const { workflow, dropped } = normalizeWorkflow(one.raw)
    assert.ok(dropped.includes(one.expect), `${one.what}：要回報「${one.expect}」，實際 ${JSON.stringify(dropped)}`)
    // 丟掉壞的東西之後，剩下的仍然是一張形狀正確的圖（不會整張消失）
    assert.ok(Array.isArray(workflow.nodes) && Array.isArray(workflow.edges), one.what + '：清洗後仍然是圖')
  }

  // 重複的 id：後來的讓路，而且**線要跟著改**（不然線會接錯人）
  const dup = normalizeWorkflow({
    nodes: [
      { id: 'cast', type: 'cast', config: { card: 'A' } },
      { id: 'cast', type: 'cast', config: { card: 'B' } },
      { id: 'out', type: 'output' },
    ],
    edges: [{ from: 'cast', to: 'out' }],
  })
  assert.equal(dup.workflow.nodes[1].id, 'cast-2', '第二顆同名節點要改名')
  assert.equal(dup.workflow.nodes[1].config.card, 'B', '改名不可以把 config 弄丟')
  assert.ok(dup.dropped.some((line) => line.includes('重複或非法')), '要回報改了名字')

  // 整個檔案不是物件（例如使用者打了一個陣列）
  const array = normalizeWorkflow([1, 2, 3])
  assert.equal(array.workflow.nodes.length, 0, '不是物件時回一張空圖（不是丟錯）')
  assert.ok(array.dropped.some((line) => line.includes('不是一個物件')), '要說出來')

  // 不認得的版本：照讀，不要擋
  const future = normalizeWorkflow({ version: 99, nodes: [{ id: 'a', type: 'input' }] })
  assert.equal(future.workflow.version, WORKFLOW_VERSION, '版本一律寫回我們認得的這一個')
  assert.equal(future.workflow.nodes.length, 1, '未來的版本照讀')
  assert.ok(future.dropped.some((line) => line.includes('99')), '但要提一句')

  console.log('3. 清洗 OK — 五種壞掉的情況都有中文回報，剩下的仍然是一張圖')
}

/* --------------------------- 4. 驗證：錯誤 vs 警告 ------------------------ */

{
  const noInput = validateWorkflow(normalizeWorkflow({ nodes: [{ id: 'o', type: 'output' }] }).workflow)
  assert.equal(noInput.ok, false)
  assert.ok(noInput.errors.some((line) => line.includes('沒有「使用者輸入」')), '沒有起點＝錯誤')

  const noOutput = validateWorkflow(normalizeWorkflow({ nodes: [{ id: 'i', type: 'input' }] }).workflow)
  assert.equal(noOutput.ok, false, '沒有輸出＝錯誤')

  // ⚠️ 編輯到一半的圖（cast 還沒選卡）**不能是錯誤**，否則存不下去。
  const halfDone = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'c', type: 'cast' },
      { id: 'o', type: 'output' },
    ],
    edges: [{ from: 'i', to: 'c' }, { from: 'c', to: 'o' }],
  }).workflow
  const check = validateWorkflow(halfDone)
  assert.equal(check.ok, true, '還沒選卡仍然可以存')
  assert.ok(check.warnings.some((line) => line.includes('還沒選角色卡')), '但要警告')

  // 有環：錯誤（執行時會卡死，所以要在存檔／執行前就說）
  const cyclic = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'a', type: 'cast', config: { card: 'x' } },
      { id: 'b', type: 'cast', config: { card: 'y' } },
      { id: 'o', type: 'output' },
    ],
    edges: [{ from: 'i', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'b', to: 'o' }],
  }).workflow
  const cycleCheck = validateWorkflow(cyclic)
  assert.equal(cycleCheck.ok, false, '有環＝錯誤')
  assert.ok(cycleCheck.errors.some((line) => line.includes('循環')), '要說出是循環')
  const cycleOrder = topoOrder(cyclic)
  assert.equal(cycleOrder.ok, false)
  assert.deepEqual(cycleOrder.layers, [], '拓撲排序失敗時不要回一半的順序')

  console.log('4. 驗證 OK — 沒有起點／沒有輸出／有環是錯誤，還沒選卡只是警告')
}

/* --------------------------- 5. 並聯＝同一層 ----------------------------- */

{
  const parallel = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'a', type: 'cast', config: { card: 'A' } },
      { id: 'b', type: 'cast', config: { card: 'B' } },
      { id: 'c', type: 'cast', config: { card: 'C' } },
      { id: 'o', type: 'output' },
    ],
    edges: [
      { from: 'i', to: 'a' },
      { from: 'i', to: 'b' },
      { from: 'i', to: 'c' },
    ],
  }).workflow
  const order = topoOrder(parallel)
  assert.equal(order.ok, true)
  // ⚠️ 這一條就是「並聯」的全部：三個角色節點在**同一層**。
  assert.deepEqual(order.layers[1].sort(), ['a', 'b', 'c'], '三個角色節點要落在同一層（＝同時跑）')
  // ⚠️ 沒有上游的節點都在第 0 層——包括那顆**沒有接線**的 output。
  //    這是刻意的：跑一張還沒接完的圖時，「沒有人餵東西給它」的節點就是沒有輸入，
  //    不是錯誤（編輯到一半的圖一定會這樣）。
  assert.equal(order.layers.length, 2, '兩層：沒有上游的那兩顆 → 三個角色節點')
  assert.deepEqual(order.layers[0].sort(), ['i', 'o'], '沒有上游的節點都在第 0 層')
  assert.equal(validateWorkflow(parallel).ok, true, '有 input 與 output，即使沒接線也合法')

  console.log('5. 拓撲 OK — 三個角色節點同一層＝並聯，不需要額外的機制')
}

/* ---------------------------- 6. 檔案層（workspace） ---------------------- */

{
  const root = mkdtempSync(join(tmpdir(), 'dsh-tavern-workflow-'))
  try {
    const ws = new TavernWorkspace(root)
    await ws.ensure()
    assert.ok(SUBDIRS.includes(WORKFLOW_DIR), 'workflows/ 要是酒館結構的一部分')
    assert.ok(readFileSync(join(root, 'README.txt'), 'utf8').length > 0, 'ensure() 還是要寫說明檔')

    // 既有的房間（沒有 workflow 鍵）→ 預設值必須是空字串，行為一字不差
    assert.equal(defaultRoom('x').workflow, '', '舊房間的預設值＝沒有綁圖')

    const created = await ws.createRoom('老闆娘', '初次見面')
    const roomId = created.room
    const inferred = await ws.roomWorkflow('老闆娘', roomId)
    assert.equal(inferred.source, 'default', '還沒綁圖時回**算出來的**預設圖')
    assert.equal(inferred.dangling, false)
    assert.equal(inferred.workflow.nodes[1].config.card, '老闆娘', '預設圖的 cast 節點＝房主')
    // ⚠️ 讀取只讀：問一次圖不可以生出任何檔案（`docs/plan.md` 的硬規則）
    assert.deepEqual(await ws.listWorkflows(), [], '問預設圖不可以寫檔')

    const written = await ws.writeWorkflow('演出', {
      name: '演出',
      nodes: [
        { id: 'i', type: 'input' },
        { id: 'c', type: 'cast', config: { card: '老闆娘' } },
        { id: 'o', type: 'output' },
      ],
      edges: [{ from: 'i', to: 'c' }, { from: 'c', to: 'o' }],
    })
    assert.equal(written.id, '演出', '圖的 id 可以由名稱推導（中文可以）')
    assert.deepEqual(written.errors, [])
    const onDisk = JSON.parse(readFileSync(join(root, WORKFLOW_DIR, '演出.json'), 'utf8'))
    assert.equal(onDisk.id, '演出', '檔案裡的 id ＝檔名（身分以檔名為準）')
    assert.equal(onDisk.nodes.length, 3)

    await ws.writeRoom('老闆娘', roomId, { workflow: written.id })
    const bound = await ws.roomWorkflow('老闆娘', roomId)
    assert.equal(bound.source, 'file', '綁了圖就跑那一張')
    assert.equal(bound.id, '演出')

    // 圖被刪掉 → 退回預設並回報 dangling（**不丟錯**：整頁打不開是最糟的）
    await ws.deleteWorkflow(written.id)
    const dangling = await ws.roomWorkflow('老闆娘', roomId)
    assert.equal(dangling.source, 'default')
    assert.equal(dangling.dangling, true, '要說「你原本用的圖不見了」')
    assert.equal(dangling.workflow.nodes[1].config.card, '老闆娘', '退回的預設圖仍然是這一房的')

    // 非法 id／路徑跳脫：不可以寫進 room.json，而且**原本的值要留著**
    // （這跟生成參數那條規矩一樣：壞值回報 `dropped`，不覆蓋原本的設定）
    const before = (await ws.readRoom('老闆娘', roomId)).workflow
    const bad = await ws.writeRoom('老闆娘', roomId, { workflow: '../evil' })
    assert.ok(Array.isArray(bad.dropped) && bad.dropped.some((line) => line.includes('workflow')), '要回報不合法')
    const after = (await ws.readRoom('老闆娘', roomId)).workflow
    assert.equal(after, before, '不合法的值不可以落地，原本的綁定也不可以被清掉')
    assert.notEqual(after, '../evil')

    // 解綁（三態的第三態）
    await ws.writeRoom('老闆娘', roomId, { workflow: '演出' })
    await ws.writeRoom('老闆娘', roomId, { workflow: '' })
    assert.equal((await ws.roomWorkflow('老闆娘', roomId)).source, 'default', '解綁＝回到預設圖')

    // 有環的圖**照樣存**（使用者正在編輯），但回報錯誤——執行那一端才擋
    const saved = await ws.writeWorkflow('壞掉', {
      nodes: [
        { id: 'i', type: 'input' },
        { id: 'c', type: 'cast', config: { card: 'x' } },
        { id: 'o', type: 'output' },
      ],
      edges: [{ from: 'i', to: 'c' }, { from: 'c', to: 'o' }, { from: 'o', to: 'c' }],
    })
    assert.ok(saved.errors.some((line) => line.includes('循環')), '要回報循環')
    assert.ok((await ws.listWorkflows()).some((row) => row.id === '壞掉'), '但圖要留在磁碟上（不要丟掉使用者的編輯）')

    // 壞掉的 JSON 要被列出來（不是消失）
    writeFileSync(join(root, WORKFLOW_DIR, '手改壞的.json'), '{ 這不是 JSON')
    const listed = await ws.listWorkflows()
    const brokenRow = listed.find((row) => row.id === '手改壞的')
    assert.ok(brokenRow !== undefined, '壞掉的檔案不可以從清單上消失')
    assert.equal(brokenRow.broken, true)
    assert.equal(brokenRow.summary, null, '壞掉的圖不要給一份看起來正常的摘要')
    const readBroken = await ws.readWorkflow('手改壞的')
    assert.equal(readBroken.broken, true)
    assert.deepEqual(readBroken.workflow.nodes, [], '壞掉時回一張空圖，不丟錯')

    // 不存在的圖：exists:false（而且不丟錯）
    const missing = await ws.readWorkflow('沒有這張')
    assert.equal(missing.exists, false)
    assert.equal(missing.broken, false)

    console.log('6. 檔案層 OK — 預設圖不落地、綁定／解綁／dangling、壞檔照列、有環照存但回報')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/* --------------------------- 6b. 執行計畫（宿主算、客戶端跑） ---------------- */

{
  const graph = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'a', type: 'cast', config: { card: 'A' } },
      { id: 'b', type: 'cast', config: { card: 'B' } },
      { id: 'o', type: 'output' },
    ],
    edges: [
      { from: 'i', to: 'a' },
      { from: 'i', to: 'b' },
      { from: 'a', to: 'o' },
      { from: 'b', to: 'o' },
    ],
  }).workflow
  const planned = planRun(graph)
  assert.equal(planned.ok, true, '合法的圖要有計畫')
  assert.deepEqual(planned.layers[0].map((one) => one.id), ['i'])
  assert.deepEqual(planned.layers[1].map((one) => one.id), ['a', 'b'], '同一層＝同時跑')
  assert.deepEqual(planned.layers[2].map((one) => one.id), ['o'])

  // ⚠️ `from` 的順序＝**拉線的順序**（不是字母序）：那是使用者唯一能表達先後的東西。
  const sink = planned.layers[2][0]
  assert.deepEqual(sink.from, ['a', 'b'], '上游要照 edges 的順序排')
  assert.equal(sink.type, 'output')
  assert.deepEqual(planned.layers[1][0].config, { card: 'A' }, 'config 要跟著節點進計畫')

  // 有環 → 沒有計畫（而且**不要回一半的順序**：跑一半的圖比不跑更難查）
  const cyclic = normalizeWorkflow({
    nodes: [{ id: 'i', type: 'input' }, { id: 'o', type: 'output' }],
    edges: [{ from: 'i', to: 'o' }, { from: 'o', to: 'i' }],
  }).workflow
  const refused = planRun(cyclic)
  assert.equal(refused.ok, false)
  assert.deepEqual(refused.layers, [], '沒有計畫時不要回一半的層')
  assert.ok(refused.error.includes('循環'))

  console.log('6b. 執行計畫 OK — 分層、上游照拉線順序、有環就沒有計畫')
}

/* --------------------------- 6c. 執行紀錄（runs/） ------------------------- */

{
  const root = mkdtempSync(join(tmpdir(), 'dsh-tavern-runs-'))
  try {
    const ws = new TavernWorkspace(root)
    await ws.ensure()
    const created = await ws.createRoom('老闆娘', '紀錄房')
    const roomId = created.room

    assert.deepEqual(await ws.listRuns('老闆娘', roomId), [], '還沒有跑過＝空的')

    await ws.appendRunLines('老闆娘', roomId, 'run-a', [
      { node: 'input', type: 'input', at: '2026-09-28T10:00:00.000Z', ms: 1, out: '哈囉' },
      {
        node: 'cast',
        type: 'cast',
        at: '2026-09-28T10:00:02.000Z',
        ms: 2000,
        out: '（她抬起頭）',
        // ⚠️ 這一顆鍵不是單純的值 → 要**丟掉**（這一列是證據，不是小資料庫）
        nested: { nope: true },
        // ⚠️ 超長的字要截斷（模型輸出可能很長，而它會被寫成一行）
        huge: 'x'.repeat(30000),
      },
    ])
    await ws.appendRunLines('老闆娘', roomId, 'run-a', [
      { node: 'output', type: 'output', at: '2026-09-28T10:00:02.500Z', ms: 3, failed: true },
    ])

    const one = await ws.readRun('老闆娘', roomId, 'run-a')
    assert.equal(one.lines.length, 3, '追加的每一行都要在（同一個 run 分兩次送）')
    assert.equal(one.broken, 0)
    assert.equal(one.lines[1].nested, undefined, '不是單純值的鍵要被丟掉')
    assert.ok(one.lines[1].huge.length < 30000, '過長的字要截斷')
    assert.ok(one.lines[1].huge.includes('已截斷'), '而且要說它被截斷了')

    const summary = (await ws.listRuns('老闆娘', roomId)).find((row) => row.run === 'run-a')
    assert.equal(summary.nodes, 3)
    assert.equal(summary.failed, 1, '有失敗的節點要算出來（清單上要看得到）')
    assert.equal(summary.ms, 2004, '時間要加總')
    assert.equal(summary.at, '2026-09-28T10:00:00.000Z', '時間軸的第一個時間＝這一輪的開始')

    // 壞掉的行要跳過但**要說**（安靜地少幾行比壞掉更糟）
    writeFileSync(join(root, 'rooms', roomId, 'runs', 'run-a.jsonl'), '{ 壞行\n', { flag: 'a' })
    const withBroken = await ws.readRun('老闆娘', roomId, 'run-a')
    assert.equal(withBroken.lines.length, 3, '壞掉的行不進 lines')
    assert.equal(withBroken.broken, 1, '但要回報有幾行壞掉')

    // 上限：只留最新的 RUN_KEEP 份
    for (let n = 0; n < RUN_KEEP + 3; n += 1) {
      await ws.appendRunLines('老闆娘', roomId, `keep-${String(n)}`, [{ node: 'input', ms: 1 }])
    }
    const kept = await ws.listRuns('老闆娘', roomId)
    assert.ok(kept.length <= RUN_KEEP, `最多留 ${String(RUN_KEEP)} 份，實際 ${String(kept.length)}`)
    assert.ok(kept.length > 0)

    // 讀不到＝可行動的錯誤（帶相對路徑）
    await assert.rejects(() => ws.readRun('老闆娘', roomId, '沒有這一份'), /runs\//)

    console.log(`6c. 執行紀錄 OK — 追加、摘要、截斷、壞行回報、上限 ${String(RUN_KEEP)} 份`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/* ------------------------- 6d. 多人房間（cast 與預設圖） -------------------- */

{
  // ── 預設圖：成員一人一顆角色節點，並聯接去輸出 ──
  const many = defaultWorkflow({ card: '老闆娘', cast: ['老闆娘', '酒保', '常客'] })
  assert.deepEqual(
    many.nodes.map((node) => `${node.id}:${node.type}`),
    ['input:input', 'cast:cast', 'cast-2:cast', 'cast-3:cast', 'output:output'],
    '三個成員＝三顆角色節點',
  )
  assert.deepEqual(
    many.nodes.slice(1, 4).map((node) => node.config.card),
    ['老闆娘', '酒保', '常客'],
    '⚠️ 順序照 cast（那是有意義的：預設圖的節點順序）',
  )
  assert.deepEqual(
    many.edges.map((edge) => `${edge.from}→${edge.to}`),
    ['input→cast', 'cast→output', 'input→cast-2', 'cast-2→output', 'input→cast-3', 'cast-3→output'],
    '⚠️ 預設是**並聯**（每個成員各自看使用者的輸入），不是串聯',
  )
  const layers = topoOrder(many)
  assert.deepEqual(layers.layers[1], ['cast', 'cast-2', 'cast-3'], '三顆成員節點同一層＝同時跑')
  assert.equal(validateWorkflow(many).ok, true, '多人的預設圖也要合法')
  // 輸入與輸出要在成員的**垂直中間**（不然圖會歪一邊）
  assert.equal(many.nodes[0].at[1], 300, '輸入要置中（三顆成員＝中間那一顆的 y）')
  assert.equal(many.nodes[4].at[1], 300, '輸出也一樣')

  // 一個成員都沒有時：還是留一顆**沒有卡**的角色節點（看得見的「還沒選人」）
  const empty = defaultWorkflow({ cast: [] })
  assert.equal(empty.nodes.length, 3, '沒有成員時仍然是三個節點')
  assert.equal(empty.nodes[1].config.card, undefined, '而且不編一個卡 id 出來')
  assert.equal(
    validateWorkflow(empty).warnings.length,
    1,
    '⚠️ 要警告「還沒選角色卡」——不然那張圖會把你說的話當成角色的回覆寫進紀錄',
  )

  // `membersOf`：**唯一**算成員名單的地方
  assert.deepEqual(membersOf({ cast: [] }, '房主'), ['房主'], '空名單＝單人房（既有房間的行為）')
  assert.deepEqual(membersOf({}, '房主'), ['房主'], '沒有那個鍵也一樣')
  assert.deepEqual(membersOf({ cast: ['B', 'B', ' A ', ''] }, '房主'), ['B', 'A'], '去重、去空白')
  assert.deepEqual(membersOf({ cast: ['B'] }, '房主'), ['B'], '⚠️ 房主不一定在 cast 裡')

  const root = mkdtempSync(join(tmpdir(), 'dsh-tavern-cast-'))
  try {
    const ws = new TavernWorkspace(root)
    await ws.ensure()
    // 兩張卡（`character.create` 需要卡物件；這裡用「寫一個空殼」的最小形狀）
    await ws.writeCharacter('老闆娘', { name: '老闆娘' })
    await ws.writeCharacter('酒保', { name: '酒保' })
    const created = await ws.createRoom('老闆娘', '群聊房')
    const roomId = created.room

    // 沒有指定過 → 成員就是房主
    const rows = await ws.listRooms('老闆娘')
    assert.deepEqual(rows[0].cast, ['老闆娘'], '清單要帶成員（客戶端畫那個膠囊列）')
    assert.equal(rows[0].castDeclared, false)

    const saved = await ws.writeRoom('老闆娘', roomId, { cast: ['老闆娘', '酒保', '不存在的人'] })
    assert.deepEqual(saved.cast, ['老闆娘', '酒保'], '⚠️ 只收認得的卡（打錯的名字不可以留下來）')
    assert.ok(
      Array.isArray(saved.dropped) && saved.dropped.some((line) => line.includes('不存在的人')),
      '不認得的要回報：' + JSON.stringify(saved.dropped),
    )

    // 這一間房的工作流預設圖要照成員畫
    const graph = await ws.roomWorkflow('老闆娘', roomId)
    assert.equal(graph.source, 'default')
    assert.deepEqual(
      graph.workflow.nodes.filter((node) => node.type === 'cast').map((node) => node.config.card),
      ['老闆娘', '酒保'],
      '⚠️ 多人房間打開工作流＝看到「這一間房有誰」',
    )

    // 空陣列＝回到單人房
    await ws.writeRoom('老闆娘', roomId, { cast: [] })
    assert.deepEqual((await ws.listRooms('老闆娘'))[0].cast, ['老闆娘'], '清空＝回到房主一個人')
    assert.equal((await ws.listRooms('老闆娘'))[0].castDeclared, false)

    // 壞形狀：不是陣列 → 回報，而且**原本的成員要留著**
    await ws.writeRoom('老闆娘', roomId, { cast: ['老闆娘', '酒保'] })
    const bad = await ws.writeRoom('老闆娘', roomId, { cast: '酒保' })
    assert.ok(
      Array.isArray(bad.dropped) && bad.dropped.some((line) => line.includes('cast')),
      '要回報形狀不對',
    )
    assert.deepEqual((await ws.listRooms('老闆娘'))[0].cast, ['老闆娘', '酒保'], '壞值不覆蓋原本的成員')

    console.log('6d. 多人房間 OK — cast 只收認得的卡、空＝房主、預設圖照成員畫（並聯）')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/* ----------------------- 6e. 這一場的狀態（state.json） --------------------- */

{
  // ── 清洗：壞掉的值丟掉、夾住 0–1、不接受系統角色 ──
  const normalized = normalizeState({
    scene: { location: '酒館大廳', tension: 1.7, mood: '緊繃', extra: 'x' },
    characters: {
      A: { mood: '警戒', trust: -1, intent: '試探', deep: { nope: 1 } },
      __judge__: { mood: '不該存在' },
      'bad id!': { mood: 'x' },
    },
    updatedAt: '2026-11-29T00:00:00.000Z',
  })
  assert.equal(normalized.state.scene.location, '酒館大廳')
  assert.equal(normalized.state.scene.tension, 1, '張力要夾在 0–1')
  assert.equal(normalized.state.characters.A.trust, 0, '信任要夾在 0–1')
  assert.equal(normalized.state.characters.A.mood, '警戒')
  assert.equal(normalized.state.characters.__judge__, undefined, '系統保留的 id 不可以進狀態')
  assert.equal(normalized.state.characters['bad id!'], undefined, '不合法的 id 要丟掉')
  assert.ok(normalized.dropped.some((line) => line.includes('scene.extra')), '不認得的場景欄位要回報')
  assert.ok(normalized.dropped.some((line) => line.includes('deep')), '巢狀欄位要回報')

  assert.equal(stateIsEmpty(normalizeState({}).state), true, '空狀態要認得出來')
  assert.equal(stateIsEmpty(normalized.state), false)

  // ── 提示詞：角色只看自己、裁定看全部 ──
  const own = stateBrief(normalized.state, { card: 'A' })
  assert.ok(own.includes('這一場的狀態'), '要有場景')
  assert.ok(own.includes('心情：警戒'), '要有這個角色的狀態')
  assert.ok(own.includes('你現在') || own.includes('你現在的狀態'), '標題要說是「你」')
  assert.equal(stateBrief(normalized.state, { card: 'B' }), stateBrief(normalized.state, {}), '沒狀態的角色只看場景')
  const all = stateBrief(normalized.state, { all: true })
  assert.ok(all.includes('## A'), '裁定者要看到全部角色')
  assert.ok(all.includes('心情：警戒'))
  assert.equal(stateBrief({}, { card: 'A' }), '', '空狀態不要注入一段空話')

  // ── 區塊解析：正文與狀態分開、null 刪欄位、壞行只丟該行 ──
  const parsed = parseStateBlock(
    '（她抬起頭）\n\n[[state]]\nscene.tension: 0.6\nscene.mood: 一觸即發\nA.mood: 動搖\nA.trust: 0.4\nA.flags.sawLetter: true\nA.intent: null\n看不懂的一行\nB.mood: 沒有這個角色\n[[/state]]\n',
    { characters: ['A'] },
  )
  assert.equal(parsed.found, true)
  assert.equal(parsed.text, '（她抬起頭）', '狀態區塊要從正文移除')
  assert.equal(parsed.patch.scene.tension, 0.6)
  assert.equal(parsed.patch.scene.mood, '一觸即發')
  assert.equal(parsed.patch.characters.A.mood, '動搖')
  assert.equal(parsed.patch.characters.A.trust, 0.4)
  assert.equal(parsed.patch.characters.A.flags.sawLetter, true)
  assert.equal(parsed.patch.characters.A.intent, null, 'null＝刪掉這個欄位')
  assert.ok(parsed.dropped.some((line) => line.includes('看不懂')), '壞行要回報')
  assert.ok(parsed.dropped.some((line) => line.includes('B.mood')), '不在名單上的角色要回報')

  const missingClose = parseStateBlock('正文\n[[state]]\nA.mood: x')
  assert.equal(missingClose.found, false, '沒有收尾就不算區塊')
  assert.equal(missingClose.text, '正文\n[[state]]\nA.mood: x', '而且正文要原樣留著（看得出來模型壞了）')

  // ── 套用：不改傳進來的物件、null 真的刪掉 ──
  const before = normalizeState({ scene: { tension: 0.2 }, characters: { A: { mood: '平靜', intent: '觀察' } } }).state
  const frozen = JSON.stringify(before)
  const applied = applyStatePatch(before, parsed.patch)
  assert.equal(JSON.stringify(before), frozen, '不可以改到傳進來的狀態')
  assert.equal(applied.state.scene.tension, 0.6)
  assert.equal(applied.state.characters.A.mood, '動搖')
  assert.equal(applied.state.characters.A.intent, undefined, 'null 要真的刪掉')
  assert.ok(applied.changed >= 4, '要算得出來變了幾項：' + String(applied.changed))
  const diff = diffState(before, applied.state)
  assert.ok(diff.some((one) => one.path === 'scene.tension' && one.before === 0.2 && one.after === 0.6))
  assert.ok(diff.some((one) => one.path === 'A.mood'))

  console.log('6e. 狀態模型 OK — 清洗／夾值／只看自己或全部、區塊解析、null 刪欄位、套用不改原物件')
}

/* ------------------- 6f. 狀態檔與合卡（workspace 檔案層） ------------------ */

{
  const root = mkdtempSync(join(tmpdir(), 'dsh-tavern-state-'))
  try {
    const ws = new TavernWorkspace(root)
    await ws.ensure()
    const created = await ws.createRoom('老闆娘', '狀態房')
    const roomId = created.room

    // 讀取不建檔（跟 room.json 同一條規矩）
    const missing = await ws.readRoomState('老闆娘', roomId)
    assert.equal(missing.exists, false)
    assert.equal(stateIsEmpty(missing.state), true)
    assert.equal(existsSync(join(root, 'rooms', roomId, STATE_FILE)), false, '讀取不可以生出 state.json')

    const saved = await ws.writeRoomState('老闆娘', roomId, {
      scene: { location: '酒館大廳', tension: 0.3 },
      characters: { 老闆娘: { mood: '警戒', intent: '試探' } },
    })
    assert.equal(saved.state.scene.location, '酒館大廳')
    assert.equal(typeof saved.state.updatedAt, 'string', '寫入要補 updatedAt')
    assert.equal(existsSync(join(root, 'rooms', roomId, STATE_FILE)), true)

    const read = await ws.readRoomState('老闆娘', roomId)
    assert.equal(read.exists, true)
    assert.equal(read.state.characters['老闆娘'].mood, '警戒')

    // patch 只改指到的欄位（不會蓋掉同時的手改）
    const patched = await ws.applyRoomState('老闆娘', roomId, {
      scene: { tension: 0.8 },
      characters: { 老闆娘: { intent: null, trust: 0.5 } },
    })
    assert.equal(patched.changed >= 2, true, '要回報變了幾項')
    assert.equal(patched.state.scene.tension, 0.8)
    assert.equal(patched.state.scene.location, '酒館大廳', '沒指到的場景欄位要留著')
    assert.equal(patched.state.characters['老闆娘'].intent, undefined, 'null 要刪欄位')
    assert.equal(patched.state.characters['老闆娘'].trust, 0.5)

    // 壞掉的 JSON：回空狀態 ＋ 一句回報，不丟錯
    writeFileSync(join(root, 'rooms', roomId, STATE_FILE), '{ 壞掉')
    const broken = await ws.readRoomState('老闆娘', roomId)
    assert.equal(broken.exists, true)
    assert.equal(stateIsEmpty(broken.state), true)
    assert.ok(broken.dropped.some((line) => line.includes('JSON')), '要回報壞檔')

    // ── 合卡：append 寫進 extra.card、read 讀得回來、空的不寫 ──
    await ws.writeRoomState('老闆娘', roomId, { scene: { location: '吧檯' } })
    const card = {
      version: 1,
      title: '這一輪',
      pieces: [
        { name: '老闆娘', text: '你終於來了。' },
        { name: '酒保', text: '要喝什麼？' },
      ],
    }
    const count = await ws.appendRoomMessages('老闆娘', roomId, [
      { name: '你', isUser: true, text: '我回來了。' },
      { name: '老闆娘', isUser: false, text: '老闆娘：你終於來了。\n\n酒保：要喝什麼？', card: card },
    ])
    assert.equal(count, 2)
    const messages = await ws.readRoomMessages('老闆娘', roomId)
    assert.equal(messages.length, 2)
    assert.equal(messages[1].card.title, '這一輪')
    assert.deepEqual(
      messages[1].card.pieces.map((one) => one.name),
      ['老闆娘', '酒保'],
      '卡片裡的分段要活過重新整理',
    )
    // 壞掉的卡片：read 時回 null（退回一般氣泡），不是讓整則訊息消失
    const emptyCard = normalizeMessageCard({ pieces: [] })
    assert.equal(emptyCard, null, '沒有段落就不算卡片')
    const badCard = normalizeMessageCard({ pieces: [{ name: 'A' }, { name: 'B', text: '有字' }] })
    assert.deepEqual(badCard.pieces, [{ name: 'B', text: '有字' }], '沒有正文的段要丟掉')

    // 房間圖的描述（`art/notes.json`）要隨著 `assets.list` 回去——模型與 image 節點靠它。
    const artDir = join(root, 'rooms', roomId, 'art')
    mkdirSync(artDir, { recursive: true })
    writeFileSync(join(artDir, '雨夜.png'), 'x')
    writeFileSync(join(artDir, 'notes.json'), JSON.stringify({ '雨夜.png': '雨夜的酒館' }))
    const described = await ws.describeEntityAssets('chat', roomId)
    assert.deepEqual(
      described.items.map((one) => one.name),
      ['雨夜.png'],
      '房間圖要出現在資產清單裡',
    )
    assert.equal(described.notes['雨夜.png'], '雨夜的酒館', 'notes.json 的描述要跟著清單回去')

    console.log('6f. 狀態檔與合卡 OK — 讀不建檔、patch 不合併錯、壞檔不炸、extra.card／圖片描述活得過重讀')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/* ----------------- 6f2. 劇本層與換幕（2.31，workspace 檔案層） ---------------- */

{
  const root = mkdtempSync(join(tmpdir(), 'dsh-tavern-story-'))
  try {
    const ws = new TavernWorkspace(root)
    await ws.ensure()
    const created = await ws.createRoom('老闆娘', '劇本房')
    const roomId = created.room

    // 讀取不建檔：沒有劇本就是空劇本，而且不幫你生出 story.json
    const missing = await ws.readRoomStory('老闆娘', roomId)
    assert.equal(missing.exists, false)
    assert.deepEqual(missing.story, emptyStory())
    assert.equal(existsSync(join(root, 'rooms', roomId, STORY_FILE)), false, '讀劇本不可以建立 story.json')

    // 先放一份角色狀態：換幕只動 scene，不可以洗掉角色的心情／秘密。
    await ws.writeRoomState('老闆娘', roomId, {
      scene: { location: '街上', mood: '平靜', plot: '舊的劇情走向' },
      characters: { 老闆娘: { mood: '警戒', intent: '試探' } },
    })

    const saved = await ws.writeRoomStory('老闆娘', roomId, {
      title: '雨夜借宿',
      premise: '暴雨之夜，有人敲門。',
      scenes: [
        {
          id: 's1',
          title: '進店',
          summary: '推門而入',
          goal: '說服老闆娘讓你留宿',
          location: '酒館大廳',
          time: '深夜',
          weather: '雨',
          mood: '緊繃',
          tension: 0.4,
          beats: ['敲門', '試探'],
          cast: ['老闆娘'],
          notes: '她今天心情不好',
        },
        { id: 's2', title: '後巷', location: '後巷', tension: 0.7 },
      ],
    })
    assert.equal(saved.story.title, '雨夜借宿')
    assert.equal(saved.story.scenes.length, 2)
    assert.equal(typeof saved.story.updatedAt, 'string', '寫入要補 updatedAt')
    assert.equal(existsSync(join(root, 'rooms', roomId, STORY_FILE)), true)

    const read = await ws.readRoomStory('老闆娘', roomId)
    assert.equal(read.exists, true)
    assert.equal(read.story.activeSceneId, '', '沒指定目前場景就是空的')

    // 設為目前場景：activeSceneId ＋ state.json 的 scene（goal → plot）
    const activated = await ws.activateRoomScene('老闆娘', roomId, 's1')
    assert.equal(activated.story.activeSceneId, 's1')
    assert.equal(activated.story.scenes[0].title, '進店')
    assert.equal(activated.state.scene.location, '酒館大廳')
    assert.equal(activated.state.scene.time, '深夜')
    assert.equal(activated.state.scene.weather, '雨')
    assert.equal(activated.state.scene.mood, '緊繃')
    assert.equal(activated.state.scene.tension, 0.4)
    assert.equal(activated.state.scene.plot, '說服老闆娘讓你留宿', '目標要成為模型的劇情走向')
    assert.equal(activated.state.characters['老闆娘'].mood, '警戒', '換幕不可以洗掉角色狀態')
    assert.equal(activated.state.characters['老闆娘'].intent, '試探', '角色的連續性要留著')
    assert.ok(activated.changed >= 1)

    const readAgain = await ws.readRoomStory('老闆娘', roomId)
    assert.equal(readAgain.story.activeSceneId, 's1', '目前場景要存回 story.json')
    assert.ok(readAgain.brief.includes('這一幕的目標：說服老闆娘讓你留宿'), '角色版摘要要包含目標')
    assert.equal(readAgain.brief.includes('敲門'), false, '角色版摘要不可以先暴雷節拍')
    assert.ok(readAgain.directorBrief.includes('場景梗概：推門而入'), '導演版摘要要包含梗概')
    assert.ok(readAgain.directorBrief.includes('1. 敲門'), '導演版摘要要包含節拍')

    // 不存在的場景：明確失敗，不要安靜地當成換幕成功
    await assert.rejects(
      () => ws.activateRoomScene('老闆娘', roomId, 'nope'),
      /找不到這一幕/,
    )
    // 錯了也不該動目前場景
    assert.equal((await ws.readRoomStory('老闆娘', roomId)).story.activeSceneId, 's1')

    // 壞掉的 JSON：回空劇本 ＋ 一句回報，不丟錯
    writeFileSync(join(root, 'rooms', roomId, STORY_FILE), '{ 壞掉')
    const broken = await ws.readRoomStory('老闆娘', roomId)
    assert.equal(broken.exists, true)
    assert.deepEqual(broken.story, emptyStory())
    assert.ok(broken.dropped.some((line) => line.includes('JSON')), '要回報壞檔')

    console.log('6f2. 劇本層 OK — 讀不建檔、整份清洗、換幕寫 state.scene 不洗角色、壞檔不炸')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/* ------------- 6f3. 新手村示範遊戲（2.32，workspace 安裝流程） ------------- */

{
  const root = mkdtempSync(join(tmpdir(), 'dsh-tavern-demo-'))
  try {
    const ws = new TavernWorkspace(root)
    await ws.ensure()
    const demo = await ws.installDemoAdventure()

    assert.equal(demo.demo, true)
    assert.equal(demo.npc, '村長阿福')
    assert.equal(demo.story.scenes, 2)
    assert.equal(demo.cardCreated, true)
    assert.deepEqual(demo.items.sort(), ['木劍', '粗布衣', '新手藥水'].sort())
    assert.equal(existsSync(join(root, 'characters', '村長阿福.json')), true, '要建立 NPC 卡')
    assert.equal(existsSync(join(root, 'rooms', demo.room, 'story.json')), true)
    assert.equal(existsSync(join(root, 'rooms', demo.room, 'game.json')), true)

    const story = await ws.readRoomStory(demo.character, demo.room)
    assert.equal(story.story.title, '新手村的第一關')
    assert.deepEqual(
      story.story.scenes.map((one) => one.title),
      ['新手村', '第一關：迷霧林道'],
    )
    assert.equal(story.story.activeSceneId, 'scene-village')
    assert.ok(story.story.scenes[0].notes.includes('活動範圍：新手村'), '示範要清楚標出 NPC 的活動範圍')
    assert.deepEqual(story.story.scenes[0].cast, ['村長阿福'])
    assert.deepEqual(story.story.scenes[1].cast, [], '第一關沒有村長——範圍有邊界')

    const state = await ws.readRoomState(demo.character, demo.room)
    assert.equal(state.state.scene.location, '新手村·村口廣場', '要自動套用第一幕的場景欄位')
    assert.equal(state.state.scene.plot, '向村長阿福問清楚迷霧林道的事，並準備好補給')
    assert.equal(state.state.characters['村長阿福'].mood, '和氣但保留')

    const game = await ws.readRoomGame(demo.character, demo.room)
    assert.equal(Object.keys(game.game.items).length, 3)
    assert.equal(game.game.characters['村長阿福'].equipment.weapon, '木劍')
    assert.equal(game.sheets[0].stats.atk, 6, '村長的攻擊要包含木劍 +2')

    const room = await ws.readRoom(demo.character, demo.room)
    assert.equal(room.host, '村長阿福')
    assert.equal(room.workflow, demo.workflow)
    const workflow = await ws.readWorkflow(room.workflow)
    assert.equal(workflow.workflow.name, '新手村試玩')
    assert.deepEqual(workflow.workflow.nodes.map((one) => one.type), ['input', 'cast', 'output'])
    assert.equal(workflow.workflow.nodes[1].config.card, '村長阿福')

    const messages = await ws.readRoomMessages(demo.character, demo.room)
    assert.equal(messages.length, 1, '要寫入一則開場白')
    assert.equal(messages[0].name, '村長阿福')
    assert.ok(messages[0].text.includes('新手村'))

    // 已經有同名 NPC 卡時**不覆蓋**：改過的卡沿用到第二次示範。
    const custom = await ws.readCharacter('村長阿福')
    await ws.writeCharacter('村長阿福', { ...custom, description: '我自己改過的村長。' })
    const second = await ws.installDemoAdventure()
    assert.equal(second.cardCreated, false, '第二次要沿用已有的卡')
    assert.notEqual(second.room, demo.room, '每次示範都是一間新房')
    assert.notEqual(second.workflow, demo.workflow, '工作流 id 帶房間後綴，不蓋舊的')
    assert.equal((await ws.readCharacter('村長阿福')).description, '我自己改過的村長。', '不可以蓋掉使用者的改動')

    console.log('6f3. 新手村示範 OK — NPC 卡／兩幕劇本／物品數值／工作流／開場白，重開不覆蓋')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/* ----------------------- 6g. 2.27 的新節點（圖層） ------------------------- */

{
  assert.deepEqual(
    NODE_TYPES,
    ['input', 'cast', 'discuss', 'dispatch', 'judge', 'game', 'plugin', 'system', 'image', 'output'],
    '節點型別是契約：這一份清單改了，客戶端與文件都要一起改',
  )
  assert.deepEqual(parseCastList('A, B、C  A'), ['A', 'B', 'C'], '逗號／頓號／空白都收，去重保序')
  assert.deepEqual(parseCastList(['A', 3, '', 'B']), ['A', 'B'], '陣列也收，不是字串的丟掉')

  const graph = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'talk', type: 'discuss', config: { cast: 'A,B', rounds: 2 } },
      { id: 'judge', type: 'judge', config: { state: true, apply: true } },
      { id: 'gear', type: 'game', config: { action: 'equip', item: '鐵劍', card: 'A' } },
      { id: 'narrator', type: 'system', config: { name: '旁白', prompt: '只寫環境' } },
      { id: 'pic', type: 'image', config: { mode: 'auto' } },
      { id: 'o', type: 'output', config: { mode: 'card' } },
    ],
    edges: [
      { from: 'i', to: 'talk' },
      { from: 'talk', to: 'judge' },
      { from: 'i', to: 'narrator' },
      { from: 'judge', to: 'o' },
      { from: 'narrator', to: 'o' },
      { from: 'pic', to: 'o' },
    ],
  }).workflow
  assert.equal(graph.nodes.length, 7)
  const check = validateWorkflow(graph)
  assert.equal(check.ok, true, '新節點的圖要合法：' + check.errors.join('｜'))
  assert.deepEqual(check.warnings, [], '設定都齊全時不該有警告：' + check.warnings.join('｜'))
  const planned = planRun(graph)
  assert.equal(planned.ok, true)
  assert.deepEqual(planned.layers[0].map((one) => one.id).sort(), ['gear', 'i', 'pic'], '沒有上游的節點在第 0 層')
  assert.deepEqual(planned.layers[1].map((one) => one.id).sort(), ['narrator', 'talk'], '互不依賴的同一層')
  assert.deepEqual(planned.layers[2].map((one) => one.id), ['judge'])
  assert.deepEqual(planned.layers[3].map((one) => one.id), ['o'])
  // config 要跟著進計畫（客戶端只認計畫，不再讀圖）
  assert.equal(planned.layers[1].find((one) => one.id === 'talk').config.rounds, 2)

  const summary = summarizeWorkflow(graph)
  assert.deepEqual(summary.cards.sort(), ['A', 'B'], '摘要要認得 discuss 的成員')

  // 設定不完整 → 警告（不是錯誤：編輯到一半的圖一定要存得下去）
  const half = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'talk', type: 'discuss', config: { rounds: 99 } },
      { id: 'sys', type: 'system' },
      { id: 'pic', type: 'image', config: { mode: 'fixed' } },
      { id: 'gear', type: 'game', config: { action: 'equip' } },
      { id: 'o', type: 'output', config: { mode: 'weird' } },
    ],
  }).workflow
  const halfCheck = validateWorkflow(half)
  assert.equal(halfCheck.ok, true, '半成品仍然是合法的圖')
  assert.ok(halfCheck.warnings.some((line) => line.includes('1–6')), '輪數超出範圍要警告')
  assert.ok(halfCheck.warnings.some((line) => line.includes('系統角色')), '系統角色沒有指令要警告')
  assert.ok(halfCheck.warnings.some((line) => line.includes('沒有填檔名')), '指定模式沒有檔名要警告')
  assert.ok(halfCheck.warnings.some((line) => line.includes('mode 不認得')), '輸出的未知模式要警告')
  assert.ok(halfCheck.warnings.some((line) => line.includes('equip 沒有填物品')), '裝備節點缺物品要警告')

  // 預設圖不可以被新節點污染
  const plain = defaultWorkflow({ card: '老闆娘' })
  assert.deepEqual(plain.nodes.map((node) => node.type), ['input', 'cast', 'output'], '預設圖仍然是三顆')

  console.log('6g. 新節點 OK — discuss／judge／system／image／card 都在圖層、半成品只警告不擋存')
}

/* ------------- 6g2. 機制插件節點與每節點模型（2.30） ------------- */

{
  // ── plugin 節點：config 只有 plugin，清洗後要留著、計畫要帶到 ──
  const graph = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'dice', type: 'plugin', config: { plugin: '骰池' }, at: [300, 200] },
      { id: 'o', type: 'output', config: {} },
    ],
    edges: [
      { from: 'i', to: 'dice' },
      { from: 'dice', to: 'o' },
    ],
  }).workflow
  const check = validateWorkflow(graph)
  assert.equal(check.ok, true, '插件節點是合法節點：' + check.errors.join('｜'))
  assert.deepEqual(check.warnings, [], '有填插件時不該有警告：' + check.warnings.join('｜'))
  const planned = planRun(graph)
  assert.deepEqual(
    planned.layers.map((layer) => layer.map((one) => one.id)),
    [['i'], ['dice'], ['o']],
    '插件節點照圖的順序跑',
  )
  assert.equal(planned.layers[1][0].config.plugin, '骰池', 'plugin 的 config 要進計畫（客戶端只認計畫）')

  // 沒填插件 → 警告（不是錯誤：編輯到一半的圖一定要存得下去）
  const empty = validateWorkflow(
    normalizeWorkflow({ nodes: [{ id: 'i', type: 'input' }, { id: 'p', type: 'plugin' }, { id: 'o', type: 'output' }] }).workflow,
  )
  assert.equal(empty.ok, true)
  assert.ok(empty.warnings.some((line) => line.includes('插件節點')), '沒填插件要警告：' + empty.warnings.join('｜'))

  // 不合法的插件 id（路徑分隔、空白、超長）→ 警告（宿主半還會再擋一次）
  const badId = validateWorkflow(
    normalizeWorkflow({
      nodes: [
        { id: 'i', type: 'input' },
        { id: 'p', type: 'plugin', config: { plugin: '../逃出去' } },
        { id: 'o', type: 'output' },
      ],
    }).workflow,
  )
  assert.ok(badId.warnings.some((line) => line.includes('不合法')), '不合法 id 要警告：' + badId.warnings.join('｜'))

  // ── 每節點模型：合法格式不吵 ──
  const modelled = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'a', type: 'cast', config: { card: '老闆娘', model: 'deepseek/deepseek-chat' } },
      { id: 'j', type: 'judge', config: { model: 'deepseek/deepseek-reasoner', effort: 'high' } },
      { id: 'o', type: 'output' },
    ],
    edges: [
      { from: 'i', to: 'a' },
      { from: 'a', to: 'j' },
      { from: 'j', to: 'o' },
    ],
  }).workflow
  const modelledCheck = validateWorkflow(modelled)
  assert.equal(modelledCheck.ok, true)
  assert.deepEqual(modelledCheck.warnings, [], '模型設定合法時不該有警告：' + modelledCheck.warnings.join('｜'))

  // 只寫模型 id → 警告（同名模型多於一個會失敗）
  const onlyId = validateWorkflow(
    normalizeWorkflow({
      nodes: [
        { id: 'i', type: 'input' },
        { id: 'a', type: 'cast', config: { card: 'A', model: 'deepseek-chat' } },
        { id: 'o', type: 'output' },
      ],
    }).workflow,
  )
  assert.ok(onlyId.warnings.some((line) => line.includes('只寫了模型 id')), '只有模型 id 要警告')

  // 有空白／不是模型節點／effort 沒 model → 都要警告
  const odd = validateWorkflow(
    normalizeWorkflow({
      nodes: [
        { id: 'i', type: 'input', config: { model: 'x/y' } },
        { id: 'a', type: 'cast', config: { card: 'A', model: 'a b' } },
        { id: 'b', type: 'cast', config: { card: 'B', effort: 'high' } },
        { id: 'o', type: 'output' },
      ],
    }).workflow,
  )
  assert.ok(odd.warnings.some((line) => line.includes('不會呼叫模型')), 'input 填 model 要警告')
  assert.ok(odd.warnings.some((line) => line.includes('不能有空白')), 'model 有空白要警告')
  assert.ok(odd.warnings.some((line) => line.includes('沒有填模型')), 'effort 沒有 model 要警告')

  // 同一張卡在圖上被指定兩個不同模型 → 同一輪會互相蓋掉，要警告
  const clash = validateWorkflow(
    normalizeWorkflow({
      nodes: [
        { id: 'i', type: 'input' },
        { id: 'a', type: 'cast', config: { card: '老闆娘', model: 'deepseek/deepseek-chat' } },
        { id: 'b', type: 'cast', config: { card: '老闆娘', model: 'deepseek/deepseek-reasoner' } },
        { id: 'o', type: 'output' },
      ],
      edges: [
        { from: 'i', to: 'a' },
        { from: 'i', to: 'b' },
        { from: 'a', to: 'o' },
        { from: 'b', to: 'o' },
      ],
    }).workflow,
  )
  assert.ok(
    clash.warnings.some((line) => line.includes('不同模型')),
    '同一張卡兩個模型要警告：' + clash.warnings.join('｜'),
  )

  // 插件 id 的「有寫副檔名」：執行時收（pluginIdOf 會 strip），驗證也要收
  const withExt = validateWorkflow(
    normalizeWorkflow({
      nodes: [
        { id: 'i', type: 'input' },
        { id: 'p', type: 'plugin', config: { plugin: '骰池.mjs' } },
        { id: 'o', type: 'output' },
      ],
    }).workflow,
  )
  assert.ok(
    withExt.warnings.every((line) => line.includes('插件節點') === false),
    'plugin 寫成 <id>.mjs 時驗證與執行要同一種答案：' + withExt.warnings.join('｜'),
  )

  /**
   * ⚠️ 這三種是**最常見但最容易漏警告**的形狀：session 身分不是節點 id
   * ——無卡 judge 共用 `__judge__`、無 cast discuss 共用房間成員。
   * 驗證端跟執行端推得一致，警告才會在真正會互相蓋掉時出現。
   */
  const twoJudges = validateWorkflow(
    normalizeWorkflow({
      nodes: [
        { id: 'i', type: 'input' },
        { id: 'j1', type: 'judge', config: { model: 'deepseek/deepseek-chat' } },
        { id: 'j2', type: 'judge', config: { model: 'deepseek/deepseek-reasoner' } },
        { id: 'o', type: 'output' },
      ],
      edges: [
        { from: 'i', to: 'j1' },
        { from: 'i', to: 'j2' },
        { from: 'j1', to: 'o' },
        { from: 'j2', to: 'o' },
      ],
    }).workflow,
  )
  assert.ok(
    twoJudges.warnings.some((line) => line.includes('不同模型')),
    '兩顆無卡裁定共用 __judge__，不同模型要警告：' + twoJudges.warnings.join('｜'),
  )

  const twoDiscussions = validateWorkflow(
    normalizeWorkflow({
      nodes: [
        { id: 'i', type: 'input' },
        { id: 'd1', type: 'discuss', config: { model: 'deepseek/deepseek-chat' } },
        { id: 'd2', type: 'discuss', config: { model: 'deepseek/deepseek-reasoner' } },
        { id: 'o', type: 'output' },
      ],
      edges: [
        { from: 'i', to: 'd1' },
        { from: 'i', to: 'd2' },
        { from: 'd1', to: 'o' },
        { from: 'd2', to: 'o' },
      ],
    }).workflow,
  )
  assert.ok(
    twoDiscussions.warnings.some((line) => line.includes('不同模型')),
    '兩顆無成員的多輪交談會用同一批房間成員，不同模型要警告：' + twoDiscussions.warnings.join('｜'),
  )

  console.log('6g2. 插件與每節點模型 OK — plugin 進計畫、半成品只警告；模型格式／同卡撞模型都有警告')
}

/* ------------------------- 6h. 裝備與數值（game.json） ---------------------- */

{
  const raw = {
    items: {
      鐵劍: { slot: 'weapon', mods: { atk: 2 } },
      皮甲: { slot: 'armor', mods: { def: 2, agi: -1 } },
      治療藥水: { slot: '', use: { hp: 5 } },
    },
    characters: {
      老闆娘: {
        base: { maxHp: 20, hp: 18, atk: 5, def: 3, agi: 4, luck: 1, gold: 30 },
        equipment: { weapon: '鐵劍' },
        inventory: { 皮甲: 1, 治療藥水: 2 },
        effects: [{ id: 'poison', stat: 'hp', delta: -1, turns: 2, desc: '中毒' }],
      },
    },
  }
  const { game, dropped } = normalizeGame(raw)
  assert.deepEqual(dropped, [], '正常資料不該有 dropped：' + dropped.join('；'))
  const derived = derivedStats(game, '老闆娘')
  assert.equal(derived.stats.atk, 7, '攻擊＝base 5 ＋ 鐵劍 2')
  assert.equal(derived.stats.def, 3, '皮甲在背包裡，還沒穿上')
  const noMax = normalizeGame({ characters: { A: { base: { hp: 18 } } } }).game
  assert.equal(derivedStats(noMax, 'A').maxHp, 18, '沒寫 maxHp 時上限＝hp（不要被預設 10 夾掉）')
  const brief = gameBrief(game, { card: '老闆娘' })
  assert.ok(brief.includes('生命：18／20'))
  assert.ok(brief.includes('攻擊：7'))
  assert.ok(brief.includes('武器：鐵劍'))
  assert.ok(brief.includes('背包：皮甲×1'))
  assert.ok(brief.includes('中毒'))

  // 穿脫與物品守恆
  const equipped = applyGameAction(game, { action: 'equip', card: '老闆娘', item: '皮甲' })
  assert.equal(equipped.result.ok, true, equipped.result.text)
  assert.equal(derivedStats(equipped.game, '老闆娘').stats.def, 5, '3 + 2')
  assert.equal(derivedStats(equipped.game, '老闆娘').stats.agi, 3, '4 - 1')
  assert.equal(equipped.game.characters['老闆娘'].inventory['皮甲'], undefined)
  const unequipped = applyGameAction(equipped.game, { action: 'unequip', card: '老闆娘', slot: 'armor' })
  assert.equal(unequipped.result.ok, true, unequipped.result.text)
  assert.equal(derivedStats(unequipped.game, '老闆娘').stats.def, 3, '脫下要還原')
  assert.equal(unequipped.game.characters['老闆娘'].inventory['皮甲'], 1, '物品回背包')

  // 使用消耗品：夾在 maxHp
  const used = applyGameAction(game, { action: 'use', card: '老闆娘', item: '治療藥水' })
  assert.equal(used.result.ok, true, used.result.text)
  assert.equal(derivedStats(used.game, '老闆娘').stats.hp, 20, '18 + 5 夾在 20')
  assert.equal(used.game.characters['老闆娘'].inventory['治療藥水'], 1)

  // 判定：固定 roll，總和＝派生數值＋roll
  const check = applyGameAction(game, { action: 'check', card: '老闆娘', stat: 'atk', dc: 10, roll: 5 })
  assert.equal(check.result.data.total, 12, '7 + 5')
  assert.equal(check.result.data.success, true)

  // 回合效果：三回合扣血、到期移除
  const turn1 = applyGameAction(game, { action: 'turn', card: '老闆娘' })
  const turn2 = applyGameAction(turn1.game, { action: 'turn', card: '老闆娘' })
  const turn3 = applyGameAction(turn2.game, { action: 'turn', card: '老闆娘' })
  assert.equal(derivedStats(turn3.game, '老闆娘').stats.hp, 16, '18 - 3（中毒兩回合＋第三回合到期）')
  assert.equal(turn3.game.characters['老闆娘'].effects.length, 0, '到期要移除')

  // 一個動作失敗不中斷其他動作
  const multi = applyGameActions(game, [
    { action: 'equip', card: '老闆娘', item: '不存在' },
    { action: 'adjust', card: '老闆娘', stat: 'hp', delta: -3 },
  ])
  assert.equal(multi.results.length, 2)
  assert.equal(multi.results[0].ok, false)
  assert.equal(multi.results[1].ok, true)
  assert.equal(derivedStats(multi.game, '老闆娘').stats.hp, 15)

  // 檔案層：讀取不建檔、寫入、套用、壞檔不炸
  const root = mkdtempSync(join(tmpdir(), 'dsh-tavern-game-'))
  try {
    const ws = new TavernWorkspace(root)
    await ws.ensure()
    await ws.writeCharacter('老闆娘', { name: '老闆娘' })
    const createdRoom = await ws.createRoom('老闆娘', '裝備房')
    const roomId = createdRoom.room
    assert.equal((await ws.readRoomGame('老闆娘', roomId)).exists, false, '讀取不建檔')
    assert.equal(existsSync(join(root, 'rooms', roomId, 'game.json')), false)
    const saved = await ws.writeRoomGame('老闆娘', roomId, raw)
    assert.equal(saved.game.characters['老闆娘'].base.atk, 5)
    assert.equal(existsSync(join(root, 'rooms', roomId, 'game.json')), true)
    const applied = await ws.applyRoomGame('老闆娘', roomId, [
      { action: 'equip', card: '老闆娘', item: '皮甲' },
      { action: 'check', card: '老闆娘', stat: 'atk', dc: 10, roll: 5 },
    ])
    assert.equal(applied.results[0].ok, true, applied.text)
    assert.equal(applied.results[1].data.total, 12)
    assert.equal((await ws.readRoomGame('老闆娘', roomId)).game.characters['老闆娘'].equipment.armor, '皮甲', '要寫回檔案')
    writeFileSync(join(root, 'rooms', roomId, 'game.json'), '{ 壞掉')
    const broken = await ws.readRoomGame('老闆娘', roomId)
    assert.equal(broken.exists, true)
    assert.equal(Object.keys(broken.game.characters).length, 0, '壞檔回空遊戲，不丟錯')
    assert.ok(broken.dropped.some((line) => line.includes('JSON')))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }

  console.log('6h. 裝備與數值 OK — 派生值／穿脫守恆／消耗品／判定／回合效果／檔案層')
}

/* ------------------- 6i. 複雜工作流：裝備→判定→裁定→輸出 ------------------ */

{
  // 這一張就是示範房「裝備測試」用的圖：六層、五顆真正做事的節點。
  const graph = normalizeWorkflow({
    id: '裝備與判定',
    name: '裝備與判定',
    nodes: [
      { id: 'input', type: 'input' },
      { id: 'tick', type: 'game', config: { action: 'turn', card: '老闆娘' } },
      { id: 'equip', type: 'game', config: { action: 'equip', card: '老闆娘', item: '鐵劍' } },
      { id: 'check', type: 'game', config: { action: 'check', card: '老闆娘', stat: 'atk', dc: 10, dice: '1d20' } },
      { id: 'judge', type: 'judge', config: { name: '旁白', state: true, apply: true } },
      { id: 'output', type: 'output', config: { mode: 'card' } },
    ],
    edges: [
      { from: 'input', to: 'tick' },
      { from: 'tick', to: 'equip' },
      { from: 'equip', to: 'check' },
      { from: 'tick', to: 'judge' },
      { from: 'equip', to: 'judge' },
      { from: 'check', to: 'judge' },
      { from: 'judge', to: 'output' },
    ],
  }).workflow
  const check = validateWorkflow(graph)
  assert.equal(check.ok, true, '複雜工作流要合法：' + check.errors.join('｜'))
  const plan = planRun(graph)
  assert.equal(plan.ok, true)
  assert.deepEqual(
    plan.layers.map((layer) => layer.map((one) => one.id)),
    [['input'], ['tick'], ['equip'], ['check'], ['judge'], ['output']],
    '六層：回合→裝備→判定→裁定→輸出',
  )
  assert.equal(plan.layers[5][0].type, 'output')
  assert.equal(plan.layers[5][0].config.mode, 'card')

  // 把三顆 game 動作照順序真的套一次（跟示範房同一份初始資料）。
  let game = normalizeGame({
    items: { 鐵劍: { slot: 'weapon', mods: { atk: 2 } } },
    characters: {
      老闆娘: {
        base: { maxHp: 20, hp: 18, atk: 5, def: 3, agi: 4, gold: 30 },
        equipment: {},
        inventory: { 鐵劍: 1 },
        effects: [{ id: 'poison', stat: 'hp', delta: -1, turns: 3, desc: '中毒' }],
      },
    },
  }).game
  const trace = []
  for (const layer of plan.layers) {
    for (const node of layer) {
      if (node.type !== 'game') continue
      const applied = applyGameActions(game, [{ ...node.config }], { defaultCard: '老闆娘' })
      game = applied.game
      trace.push(applied.text)
      assert.equal(applied.results[0].ok, true, applied.text)
    }
  }
  assert.equal(derivedStats(game, '老闆娘').stats.hp, 17, '中毒 18-1=17')
  assert.equal(derivedStats(game, '老闆娘').stats.atk, 7, '鐵劍 5+2=7')
  assert.ok(trace[0].includes('中毒'), '回合效果：' + trace[0])
  assert.ok(trace[1].includes('裝備了 鐵劍'), '裝備：' + trace[1])
  assert.ok(trace[2].includes('判定'), '判定：' + trace[2])
  assert.equal(game.characters['老闆娘'].inventory['鐵劍'], undefined, '裝備從背包拿出來')
  console.log('6i. 複雜工作流 OK — turn→equip→check→judge→output 六層，數值真的變')
}

/* --------------------------- 7. 節點型別沒有走散 -------------------------- */

/* ------------------- 6j. 智能分派節點（2.33，圖層） ---------------------- */

{
  const normalized = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'dispatch', type: 'dispatch', config: { cast: 'A,B', maxSteps: 2, model: 'p/small', prompt: '被點名才回應' } },
      { id: 'o', type: 'output' },
    ],
    edges: [
      { from: 'i', to: 'dispatch' },
      { from: 'dispatch', to: 'o' },
    ],
  })
  assert.equal(normalized.dropped.length, 0, '合法的智能分派圖不該被丟東西')
  assert.equal(normalized.workflow.nodes[1].type, 'dispatch')
  assert.equal(normalized.workflow.nodes[1].config.maxSteps, 2)
  assert.equal(normalized.workflow.nodes[1].config.model, 'p/small')
  const check = validateWorkflow(normalized.workflow)
  assert.equal(check.ok, true)
  assert.equal(
    check.warnings.some((one) => one.includes('不會呼叫模型')),
    false,
    'dispatch 會呼叫路由模型，model 是有意義的',
  )
  const plan = planRun(normalized.workflow)
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.layers[1].map((one) => one.type), ['dispatch'], '分派節點會進計畫')
  assert.deepEqual(summarizeWorkflow(normalized.workflow).cards, ['A', 'B'], '清單摘要要算到分派的角色')

  const bad = normalizeWorkflow({
    nodes: [
      { id: 'i', type: 'input' },
      { id: 'dispatch', type: 'dispatch', config: { maxSteps: 99 } },
      { id: 'o', type: 'output' },
    ],
    edges: [
      { from: 'i', to: 'dispatch' },
      { from: 'dispatch', to: 'o' },
    ],
  }).workflow
  const badCheck = validateWorkflow(bad)
  assert.ok(
    badCheck.warnings.some((one) => one.includes('maxSteps')),
    '超出 1–8 的 maxSteps 要警告（執行時會夾住）',
  )
  console.log('6j. 智能分派節點 OK — 圖層／模型欄／maxSteps 警告／清單角色都對得上')
}

/* --------------------------- 7. 節點型別沒有走散 -------------------------- */

{
  // 這一份清單是**契約**：`type` 只有這幾種，別的地方（客戶端、文件）都靠它。
  const unique = []
  for (const type of NODE_TYPES) {
    assert.equal(unique.includes(type), false, '節點型別不可以重複：' + type)
    unique.push(type)
  }
  console.log('7. 節點型別 OK —', NODE_TYPES.join('／'))
}

console.log('\n全部通過 ✅ 工作流的圖層與檔案層都對')

/**
 * `lib/preset.js` 的測試——插件自己安裝「酒館模式」preset。
 *
 * 這一塊最怕的兩件事：
 *   1. **覆蓋掉使用者的東西**（他的 `~/.dsh/.agent-presets/dsh-tavern/` 可能被他改過）
 *   2. **寫出 DSH 不接受的内容**（id 不合規則、YAML 壞掉）→ 那個 preset 會變成
 *      「壞掉的一列」，而使用者不會知道為什麼
 *
 * 用法：node test-preset.mjs
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { PRESET_ID, agentEntryPath, describePreset, ensurePreset, presetDir, registerAgentPreset, removePreset, renderComposition, renderMetadata, renderPresetDefinition } =
  await import('./lib/preset.js')
const { pathToFileURL } = await import('node:url')

/** DSH 對 preset id 的規則（`dsh-agent-presets/lib/index.js:105`）。 */
const PRESET_ID_RULE = /^[a-z0-9][a-z0-9-]*$/

/* ------------------------------ id 與路徑 -------------------------------- */

{
  assert.match(PRESET_ID, PRESET_ID_RULE, 'preset id 就是資料夾名，必須合 DSH 的規則')
  const dir = presetDir('C:\\dsh-home')
  assert.equal(dir, join('C:\\dsh-home', '.agent-presets', PRESET_ID), 'preset 要放在 DSH home 底下')

  // Agent 面的路徑要是絕對路徑（研究：第三方插件用套件名不可靠，
  // 因為套件名從 harness 的安裝基底解析，而我們裝在 profile 的 node_modules）
  const entry = agentEntryPath(new URL('./lib/preset.js', import.meta.url).href)
  assert.ok(/^[A-Za-z]:\\/.test(entry) || entry.startsWith('/'), '要算出絕對路徑：' + entry)
  assert.ok(entry.endsWith('agent.js'), '要指到 agent.js：' + entry)

  console.log('1. id 與路徑 OK —', dir)
}

/* ------------------------------ 產生的內容 ------------------------------- */

{
  const text = renderComposition('C:\\x\\agent.js', { card: 'C:\\cards\\a.json', user: '阿明' })

  // 這一條最要緊：**不可以**掛 dsh-persona（兩個 complete section 會讓組裝失敗）。
  assert.equal(/dsh-persona/.test(text.replace(/^#.*$/gm, '')), false, '不可以真的掛 dsh-persona（只可以在註解裡提到）')
  assert.equal(/^\s*name:\s*'@deepseek-ai\/dsh-persona'/m.test(text), false, '同上')
  assert.equal(/tool-/.test(text.replace(/^#.*$/gm, '')), false, '不可以掛任何工具')

  assert.ok(text.includes(PRESET_ID === 'dsh-tavern' ? 'generated-by' : 'never'), '要有我們的標記，才能分辨是不是我們寫的')
  assert.ok(text.includes("- id: tavern-agent"), '要有那一列')
  assert.ok(text.includes("name: 'C:\\x\\agent.js'"), '要指到 agent 面：' + text)

  // 單引號在 YAML 裡要寫成兩個
  const quoted = renderComposition("C:\\it's\\agent.js", {})
  assert.ok(quoted.includes("'C:\\it''s\\agent.js'"), '路徑裡的單引號要跳脫')

  // 沒有 config 時不要產生空的 config 區塊（YAML 的空物件會讓 DSH 的 schema 抱怨）
  assert.equal(/^\s*config:/m.test(renderComposition('C:\\x\\agent.js', {})), false, '沒有設定時不要產生 config 區塊')
  assert.equal(/^\s*config:/m.test(renderComposition('C:\\x\\agent.js', { card: '' })), false, '空的 card 也算沒有')

  const meta = renderMetadata()
  assert.ok(meta.includes('name: 酒館模式'), '顯示名可以是中文')
  assert.ok(meta.includes('order: 900'), 'order 讓它在模式選單墊底')

  console.log('2. 產生的內容 OK — 沒有 persona、沒有工具、有標記、YAML 跳脫正確')
}

/* ---------------------- 執行期註冊（DSH 0.2 的正路） --------------------- */

{
  // ⚠️ 這一組守的是「酒館模式開不起來」那個事故的形狀：
  //    DSH 0.2 起 preset 只認 `agentPresets` 服務的名冊，舊目錄沒人讀。
  //    所以這裡驗的是「真的呼叫了 register、而且子外掛是 file:// 絕對路徑」。
  const entry = '/somewhere/lib/agent.js'
  const calls = []
  const live = {
    list: async () => [],
    register: async (definition) => {
      calls.push(definition)
      return () => {}
    },
  }
  const created = await registerAgentPreset({ agentPresets: live, entry, config: { user: '阿明' } })
  assert.equal(created.ok, true, '註冊要成功：' + created.reason)
  assert.equal(created.via, 'registry', '要走的是名冊那一條')
  assert.equal(created.action, 'created')
  assert.equal(calls.length, 1, '要真的呼叫 register 一次')

  const definition = calls[0]
  assert.equal(definition.id, PRESET_ID, 'id 要與 session 指名的相同')
  assert.equal(definition.order, 900, 'order 讓它在模式選單墊底')
  assert.equal(definition.name, '酒館模式')
  assert.equal(/dsh-persona/.test(JSON.stringify(definition)), false, '不可以掛 dsh-persona')
  assert.equal(Array.isArray(definition.plugins) && definition.plugins.length, 1, '只掛一列 agent 面')
  assert.equal(definition.plugins[0].id, 'tavern-agent')
  // ⚠️ 一定要是 file:// 絕對路徑：register 掛載子外掛時用的是它自己的 baseUrl，
  //    相對路徑／套件名會走散，而失敗是安靜的（preset 在名冊上、標成 broken）。
  assert.equal(definition.plugins[0].name, pathToFileURL(entry).href, '子外掛要用 file:// URL')
  assert.equal(definition.plugins[0].config.user, '阿明', 'config 要原樣傳給 agent 面')

  // 名冊上已經有 ⇒ 不要再註冊（register 對同一個 id 會丟錯，而那不是失敗）。
  let registeredAgain = 0
  const already = await registerAgentPreset({
    agentPresets: {
      list: async () => [{ id: PRESET_ID }],
      register: async () => {
        registeredAgain += 1
      },
    },
    entry,
  })
  assert.equal(already.ok, true, '已經在名冊上也是成功')
  assert.equal(already.action, 'unchanged')
  assert.equal(registeredAgain, 0, '不要重複註冊')

  // 沒有這個服務 ⇒ 明確回報（呼叫端要退回舊目錄那一條），不要假裝成功。
  const absent = await registerAgentPreset({ entry })
  assert.equal(absent.ok, false)
  assert.equal(absent.via, 'none', '沒有服務時要講出來')
  assert.equal(absent.reason, 'no-service')

  // 註冊失敗 ⇒ ok:false 並帶著原因（舊目錄那一條不會被當成退路）。
  const failed = await registerAgentPreset({
    agentPresets: {
      list: async () => [],
      register: async () => {
        throw new Error('agent preset mount failed: boom')
      },
    },
    entry,
  })
  assert.equal(failed.ok, false, '註冊失敗不可以回成功')
  assert.match(failed.reason, /boom/, '原因要傳出來')

  // 「重複」不算失敗：兩個呼叫同時註冊時，第二個會拿到 Duplicate——
  // 名冊上已經有了，對使用者來說就是成功（不要因此擋住開房）。
  const raced = await registerAgentPreset({
    agentPresets: {
      list: async () => [],
      register: async () => {
        throw new Error('Duplicate agent preset: dsh-tavern')
      },
    },
    entry,
  })
  assert.equal(raced.ok, true, 'Duplicate 要當成「已經在了」')
  assert.equal(raced.action, 'unchanged')

  // ⚠️ 註冊完要**再問名冊一次**：`register()` 對 mount 失敗不丟錯，只看它會
  //    「回成功、開房才爆」。2.14.1 當時補的就是這個 resolve()。
  const broken = await registerAgentPreset({
    agentPresets: {
      list: async () => [],
      register: async () => () => {},
      resolve: async () => ({ id: PRESET_ID, broken: 'mount failed: agent.js 壞了' }),
    },
    entry,
  })
  assert.equal(broken.ok, false, 'mount 壞掉要回失敗')
  assert.equal(broken.action, 'broken')
  assert.match(broken.reason, /mount failed/, '真正的原因要帶出來')

  // 定義本身也要獨立可驗（不經過服務）。
  const plain = renderPresetDefinition('/x/lib/agent.js', {})
  assert.equal(plain.plugins[0].name.startsWith('file://'), true, '沒有 config 時也要是 file://')

  console.log('2b. 執行期註冊 OK — register 真的被叫到、子外掛是 file://、重複與失敗都說得出來')
}

/* ---------------------------- 安裝／更新／不覆蓋 -------------------------- */

{
  const home = mkdtempSync(join(tmpdir(), 'dsh-tavern-preset-'))
  const options = { dshHome: home, entry: 'C:\\x\\agent.js', config: { user: '阿明' } }

  // 一開始不存在
  const before = await describePreset(options)
  assert.equal(before.exists, false, '一開始不該存在')

  // 建立
  const created = await ensurePreset(options)
  assert.equal(created.action, 'created')
  assert.equal(readFileSync(join(created.dir, 'agent.cordis.yml'), 'utf8').includes('tavern-agent'), true)
  assert.equal(readFileSync(join(created.dir, 'preset.yml'), 'utf8').includes('酒館模式'), true)

  // 再跑一次：內容一樣 → 什麼都不做（**不要每次開對話都重寫**，
  // 因為 DSH 的 preset 世代不會回收）
  const again = await ensurePreset(options)
  assert.equal(again.action, 'unchanged', '內容一樣時不該重寫')

  // 設定的東西變了 → 更新
  const updated = await ensurePreset({ ...options, config: { user: '小美' } })
  assert.equal(updated.action, 'updated', '設定變了要更新')
  assert.ok(readFileSync(join(updated.dir, 'agent.cordis.yml'), 'utf8').includes('小美'))

  // ⚠️ 使用者自己改過的（沒有我們的標記）→ **原樣留著**
  writeFileSync(join(created.dir, 'agent.cordis.yml'), '# 我自己寫的\n- id: mine\n  name: ./mine.js\n')
  const foreign = await ensurePreset(options)
  assert.equal(foreign.action, 'foreign', '不是我們寫的就不碰')
  assert.ok(
    readFileSync(join(created.dir, 'agent.cordis.yml'), 'utf8').includes('我自己寫的'),
    '使用者的內容一個字都不能動',
  )

  // 移除：也不是我們的 → 不動
  const kept = await removePreset(options)
  assert.equal(kept.removed, false, '不是我們的就不刪')

  // 換回我們的內容 → 可以更新，也可以移除
  writeFileSync(join(created.dir, 'agent.cordis.yml'), renderComposition('C:\\x\\agent.js', {}))
  assert.equal((await ensurePreset(options)).action, 'updated', '是我們的就更新')
  const removed = await removePreset(options)
  assert.equal(removed.removed, true, '是我們的就可以移除')
  assert.equal((await describePreset(options)).exists, false, '移除之後不該存在')

  rmSync(home, { recursive: true, force: true })
  console.log('3. 安裝流程 OK — 建立／不重複寫／更新／不覆蓋使用者的／可移除')
}

/* ------------------------------ 壞掉的目錄 ------------------------------- */

{
  const home = mkdtempSync(join(tmpdir(), 'dsh-tavern-preset-bad-'))
  // 資料夾存在但沒有 composition：DSH 會把它列成「壞掉的 preset」。
  // 那是我們的目錄名，所以要補上。
  mkdirSync(presetDir(home), { recursive: true })
  const fixed = await ensurePreset({ dshHome: home, entry: 'C:\\x\\agent.js' })
  assert.equal(fixed.action, 'created', '空目錄要補上 composition')
  assert.equal((await describePreset({ dshHome: home })).hasComposition, true)
  rmSync(home, { recursive: true, force: true })
  console.log('4. 空目錄 OK — 補上 composition，不留一個「壞掉的一列」')
}

console.log('\n全部通過 ✅')

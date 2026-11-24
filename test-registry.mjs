/**
 * 酒館街（註冊表）的測試。
 *
 * 驗證：加入時建立資料夾結構、重複路徑不重複加、切換、改名／圖示、
 * 移除只動清單不刪檔案、壞檔容錯、以及**不會自動冒出酒館**。
 *
 * 用法：node test-registry.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TavernRegistry } from './lib/registry.js'

const home = mkdtempSync(join(tmpdir(), 'tavern-home-'))
const shop = mkdtempSync(join(tmpdir(), 'tavern-shop-'))
const other = mkdtempSync(join(tmpdir(), 'tavern-shop-'))

try {
  const registry = new TavernRegistry(home)

  /* --- 1. 一開始是空的 -------------------------------------------------- */
  {
    const listed = await registry.list()
    assert.deepEqual(listed.taverns, [], '全新環境不應該有任何酒館')
    assert.equal(listed.activeId, '')
    const active = await registry.active()
    assert.equal(active, undefined, '沒有選中任何酒館')
    let message = ''
    try {
      await registry.requireActive()
    } catch (error) {
      message = error.message
    }
    assert.ok(message.includes('酒館街'), '錯誤訊息要可行動：' + message)
    console.log('1. 空清單 OK — 不自動建立，錯誤訊息可行動')
  }

  /* --- 2. 加入＝建立結構 ＋ 預設內容 ------------------------------------ */
  let first
  {
    const result = await registry.add(shop)
    assert.equal(result.created, true)
    // 骨架（四個目錄 ＋ tavern.json ＋ README.txt）之後才是預設內容。
    const seededRoom = result.skeleton.filter((item) => /^rooms\//.test(item))
    assert.equal(seededRoom.length, 1, '新酒館要附一間可以直接聊的房間：' + result.skeleton.join(' '))
    assert.match(seededRoom[0], /^rooms\/[a-z0-9]+-[a-z0-9]+\/chat\.jsonl$/, seededRoom[0])
    assert.deepEqual(
      result.skeleton.filter((item) => !/^rooms\//.test(item)).sort(),
      ['characters/老闆娘.png', 'custom.css', 'worldbooks/輸出格式.json', 'worldbooks/酒館.json'],
      'skeleton 只回報「這次建立了什麼」：預設內容（PNG 卡）＋ 裝修的 custom.css 範本',
    )
    assert.equal(existsSync(join(shop, 'custom.css')), true, '裝修的範本也要建立（整份註解掉）')
    for (const part of ['characters', 'worldbooks', 'rooms', 'art']) {
      assert.equal(existsSync(join(shop, part)), true, `應該建立 ${part}/`)
    }
    assert.equal(existsSync(join(shop, 'tavern.json')), true)
    assert.equal(existsSync(join(shop, 'README.txt')), true, '說明檔也要建立')
    assert.equal(existsSync(join(shop, 'characters', '老闆娘.png')), true, '要附一張老闆娘（PNG 卡）')
    assert.equal(existsSync(join(shop, 'worldbooks', '酒館.json')), true, '要附一本世界書')
    const listed = await registry.list()
    assert.equal(listed.taverns.length, 1)
    assert.equal(listed.activeId, listed.taverns[0].id, '加入後自動選中')
    assert.equal(listed.taverns[0].exists, true)
    first = result
    console.log('2. 加入酒館 OK — 骨架已建立、自動選中')
  }

  /* --- 3. 重複路徑 ------------------------------------------------------ */
  {
    const again = await registry.add(shop)
    assert.equal(again.created, false, '同一條路徑不重複加入')
    assert.equal(again.tavern.id, first.tavern.id, '直接切換到既有那筆')
    assert.equal((await registry.list()).taverns.length, 1)
    console.log('3. 重複路徑 OK — 不重複加入，直接切換過去')
  }

  /* --- 4. 兩間酒館的內容互不影響 ---------------------------------------- */
  let second
  {
    second = await registry.add(other)
    const summaryFirst = await registry.byId(first.tavern.id)
    const summarySecond = await registry.byId(second.tavern.id)
    // 新建酒館會附一位老闆娘，所以基準不是 0——用「相對」比對才不會被預設內容綁死。
    const beforeFirst = (await summaryFirst.workspace.listCharacters()).length
    const beforeSecond = (await summarySecond.workspace.listCharacters()).length
    assert.equal(beforeFirst, 1, '第一間應該只有預設的老闆娘')
    assert.equal(beforeSecond, 1, '第二間也應該只有預設的老闆娘')

    writeFileSync(join(shop, 'characters', 'a.json'), '{"name":"a"}', 'utf8')
    assert.equal(
      (await summaryFirst.workspace.listCharacters()).length,
      beforeFirst + 1,
      '加一張卡到第一間 → 第一間多一張',
    )
    assert.equal(
      (await summarySecond.workspace.listCharacters()).length,
      beforeSecond,
      '第二間不受影響',
    )
    console.log('4. 內容隔離 OK — 兩間酒館的角色卡互不影響')
  }

  /* --- 5. 每間酒館自己的設定檔 ------------------------------------------ */
  {
    const found = await registry.byId(first.tavern.id)
    await found.workspace.writeSettings({ name: '鯨落', note: '只有這間' })
    const again = await registry.byId(second.tavern.id)
    assert.equal((await again.workspace.readSettings()).note, '', '第二間沒有被寫到')
    assert.equal(JSON.parse(readFileSync(join(shop, 'tavern.json'), 'utf8')).note, '只有這間')
    console.log('5. 每間酒館自己的設定 OK — 存在資料夾裡的 tavern.json')
  }

  /* --- 6. 移除只動清單 -------------------------------------------------- */
  {
    const removed = await registry.remove(first.tavern.id)
    assert.equal(removed.removed, true)
    assert.equal((await registry.list()).taverns.length, 1)
    assert.equal(existsSync(join(shop, 'characters', 'a.json')), true, '檔案要留著')
    assert.equal(existsSync(join(shop, 'tavern.json')), true)
    console.log('6. 移除只動清單 OK — 資料夾與設定檔都保留')
  }

  /* --- 7. 邊界情況 ------------------------------------------------------ */
  {
    const missing = await registry.remove('no-such-id')
    assert.equal(missing.removed, false, '移除不存在的 id 不會炸掉')
    let failed = false
    try {
      await registry.select('no-such-id')
    } catch {
      failed = true
    }
    assert.equal(failed, true, '選不存在的 id 要丟錯')
    assert.equal(await registry.byId('no-such-id'), undefined)
    console.log('7. 邊界情況 OK — 不存在的 id 不會炸掉註冊表')
  }

  /* --- 8. 改名與圖示 ---------------------------------------------------- */
  {
    await registry.rename(second.tavern.id, '鯨落酒館')
    let listed = await registry.list()
    assert.equal(listed.taverns[0].name, '鯨落酒館')
    assert.equal(listed.taverns[0].path, second.tavern.path, '只改顯示名稱，路徑不動')

    assert.equal(listed.taverns[0].icon, '', '預設圖示是空字串（面板用內建燈籠）')
    await registry.update(second.tavern.id, { icon: '🍺' })
    listed = await registry.list()
    assert.equal(listed.taverns[0].icon, '🍺')
    assert.equal(listed.taverns[0].name, '鯨落酒館', '更新圖示不影響名稱')
    await registry.update(second.tavern.id, { icon: '' })
    assert.equal((await registry.list()).taverns[0].icon, '', '空字串＝回到預設')
    console.log('8. 改名與圖示 OK — 只改註冊表，路徑不動')
  }

  /* --- 9. 壞檔容錯 ------------------------------------------------------ */
  {
    const brokenHome = mkdtempSync(join(tmpdir(), 'tavern-broken-'))
    writeFileSync(join(brokenHome, 'taverns.json'), '{ not json at all', 'utf8')
    const broken = new TavernRegistry(brokenHome)
    assert.deepEqual((await broken.list()).taverns, [], '壞掉的註冊表退化成空清單')
    rmSync(brokenHome, { recursive: true, force: true })
    console.log('9. 壞檔容錯 OK — 註冊表壞掉時退化成空清單')
  }

  /* --- 10. 酒館街（2.26） ------------------------------------------------ */
  {
    const streetHome = mkdtempSync(join(tmpdir(), 'tavern-street-home-'))
    const streetDir = mkdtempSync(join(tmpdir(), 'tavern-street-'))
    const shopA = mkdtempSync(join(tmpdir(), 'tavern-a-'))
    const shopB = mkdtempSync(join(tmpdir(), 'tavern-b-'))
    try {
      const streetRegistry = new TavernRegistry(streetHome)
      assert.equal(await streetRegistry.street(), null, '一開始沒有街')
      let refused = ''
      try {
        await streetRegistry.create('先開一間')
      } catch (error) {
        refused = error.message
      }
      assert.match(refused, /酒館街/, '沒有街時開新酒館要給可行動的訊息：' + refused)

      const a = await streetRegistry.add(shopA, '酒館A')
      const b = await streetRegistry.add(shopB, '酒館B')
      let bad = ''
      try {
        await streetRegistry.openStreet(shopA)
      } catch (error) {
        bad = error.message
      }
      assert.match(bad, /已經是一間酒館/, '不能把既有酒館當街：' + bad)

      // hooks：搬之前／搬之後都真的被叫到。
      const seen = []
      const report = await streetRegistry.setupStreet(streetDir, '我的酒館街', {
        beforeMove: async (record) => {
          seen.push('before:' + record.name)
          return { ok: true }
        },
        afterMove: async (moved) => {
          seen.push('after:' + moved.slug)
        },
      })
      assert.equal(report.migrated.length, 2, '兩間都要搬進來：' + JSON.stringify(report.failed))
      assert.equal(report.failed.length, 0)
      assert.deepEqual(seen, ['before:酒館A', 'after:酒館A', 'before:酒館B', 'after:酒館B'])
      assert.equal(existsSync(join(streetDir, 'street.json')), true, '街要有 street.json')
      assert.equal(existsSync(join(streetDir, 'taverns', '酒館A', 'tavern.json')), true)
      assert.equal(existsSync(join(streetDir, 'taverns', '酒館B', 'tavern.json')), true)
      assert.equal(existsSync(join(shopA, 'tavern.json')), false, '同一個磁碟區是搬走（不是複製）')
      assert.equal(existsSync(join(shopB, 'tavern.json')), false)

      const listed = await streetRegistry.list()
      assert.equal(listed.street.path, streetDir, '名冊要記住街在哪')
      assert.equal(listed.taverns.length, 2)
      assert.equal(listed.taverns.every((one) => one.inStreet === true), true, '兩間都在街裡')
      assert.equal(listed.taverns[0].path, join(streetDir, 'taverns', '酒館A'))
      const cards = await streetRegistry.cards()
      assert.equal(cards.street.path, streetDir)
      assert.equal(cards.cards.length, 2)

      // 街裡開新酒館：只要名字；撞名補編號。
      const made = await streetRegistry.create('新店')
      assert.equal(made.created, true)
      assert.equal(existsSync(join(streetDir, 'taverns', '新店', 'tavern.json')), true)
      assert.equal(made.tavern.path, join(streetDir, 'taverns', '新店'))
      await streetRegistry.create('新店')
      assert.equal(existsSync(join(streetDir, 'taverns', '新店-2', 'tavern.json')), true, '撞名補 -2')

      // 匯入街外的資料夾：登記不搬，按「搬進街」才搬。
      const outside = mkdtempSync(join(tmpdir(), 'tavern-outside-'))
      const imported = await streetRegistry.add(outside, '外店')
      const afterAdd = await streetRegistry.list()
      assert.equal(afterAdd.taverns.find((one) => one.id === imported.tavern.id).inStreet, false, '匯入的先是街外')
      const moved = await streetRegistry.moveIntoStreet(imported.tavern.id)
      assert.equal(moved.moved, true)
      assert.equal(existsSync(join(streetDir, 'taverns', '外店', 'tavern.json')), true)
      assert.equal((await streetRegistry.list()).taverns.every((one) => one.inStreet === true), true)
      rmSync(outside, { recursive: true, force: true })

      // 名冊掉了的重建：街資料夾裡已經有酒館 → openStreet 會收養回來。
      const lost = new TavernRegistry(mkdtempSync(join(tmpdir(), 'tavern-lost-')))
      const adopted = await lost.openStreet(streetDir, '我的酒館街')
      assert.equal(adopted.adopted.length, 5, 'street/taverns 底下 5 間都要被收養：' + adopted.adopted.map((one) => one.slug).join(','))
      assert.equal((await lost.list()).taverns.length, 5)
      assert.equal((await lost.street()).name, '我的酒館街', '收養不覆蓋原本的街名')
      console.log('10. 酒館街 OK — 設定＋搬入＋收養＋街裡開店＋匯入後搬進街')
    } finally {
      for (const dir of [streetHome, streetDir, shopA, shopB]) rmSync(dir, { recursive: true, force: true })
    }
  }

  /* --- 10c. 搬不動的酒館要留在原地並回報原因 ------------------------------ */
  {
    const holdHome = mkdtempSync(join(tmpdir(), 'tavern-hold-home-'))
    const holdStreet = mkdtempSync(join(tmpdir(), 'tavern-hold-street-'))
    const holdShop = mkdtempSync(join(tmpdir(), 'tavern-hold-shop-'))
    try {
      const holdRegistry = new TavernRegistry(holdHome)
      await holdRegistry.add(holdShop, '有人正在聊的店')
      const report = await holdRegistry.setupStreet(holdStreet, '保留街', {
        beforeMove: async () => ({ ok: false, reason: '有對話正在使用中' }),
      })
      assert.equal(report.migrated.length, 0, 'hook 說不要搬就不搬')
      assert.equal(report.failed.length, 1, '要回報哪一間沒搬')
      assert.equal(report.failed[0].reason, '有對話正在使用中')
      assert.equal(existsSync(join(holdShop, 'tavern.json')), true, '資料夾要留在原地（沒有被搬走）')
      const listed = await holdRegistry.list()
      assert.equal(listed.street.path, holdStreet, '街本身還是要建立起來')
      assert.equal(listed.taverns[0].inStreet, false, '沒搬的仍然是街外')
      console.log('10c. 搬不動 OK — 留在原地、回報原因、街照樣建立')
    } finally {
      for (const dir of [holdHome, holdStreet, holdShop]) rmSync(dir, { recursive: true, force: true })
    }
  }

  /* --- 10b. 街層綁定 ---------------------------------------------------- */
  {
    const home3 = mkdtempSync(join(tmpdir(), 'tavern-bind-home-'))
    const street = mkdtempSync(join(tmpdir(), 'tavern-bind-street-'))
    try {
      const bindRegistry = new TavernRegistry(home3)
      await bindRegistry.openStreet(street, '綁定街')
      const made = await bindRegistry.create('綁定店')
      const found = await bindRegistry.byId(made.tavern.id)
      const sessionId = 'session-tavern-bind-test'
      await found.workspace.bindSession(sessionId, { character: '老闆娘', room: 'room-1', chat: '房間' })
      const pointer = JSON.parse(readFileSync(join(street, '.sessions', sessionId + '.json'), 'utf8'))
      assert.equal(pointer.tavern, '綁定店', '街層綁定要記住是哪一個 slug')
      assert.equal(pointer.character, '老闆娘')
      assert.equal(pointer.room, 'room-1')
      const own = JSON.parse(readFileSync(join(street, 'taverns', '綁定店', '.sessions', sessionId + '.json'), 'utf8'))
      assert.equal(own.character, '老闆娘', '酒館那一份才是真相')
      await found.workspace.unbindSession(sessionId)
      assert.equal(existsSync(join(street, '.sessions', sessionId + '.json')), false, '解綁要一起收掉街層指標')
      console.log('10b. 街層綁定 OK — 綁定寫指標、酒館那份是真相、解綁一起收')
    } finally {
      rmSync(home3, { recursive: true, force: true })
      rmSync(street, { recursive: true, force: true })
    }
  }

  /* --- 10. 註冊表檔案 --------------------------------------------------- */
  {
    const raw = JSON.parse(readFileSync(join(home, 'taverns.json'), 'utf8'))
    assert.equal(raw.version, 2, '要帶版本號，方便之後遷移（2 ＝多了 street）')
    assert.equal(raw.taverns.length, 1)
    assert.equal(raw.taverns[0].path, other, '應存絕對路徑')
    console.log('10. 註冊表格式 OK — version =', raw.version, '/ 清單', raw.taverns.length, '筆')
  }

  console.log('\n全部通過 ✅')
} finally {
  rmSync(home, { recursive: true, force: true })
  rmSync(shop, { recursive: true, force: true })
  rmSync(other, { recursive: true, force: true })
}

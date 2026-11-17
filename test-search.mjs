/**
 * `lib/search.js` 的測試：跨房搜尋（掃描＋bigram 索引）。
 *
 * 這一支守的是「安靜壞掉」的那幾件事：
 *   1. **`seq` 的算法要與 `chat.jsonl` 的真相一致**——標頭行與壞行不可以佔序號，
 *      否則「第 3 句」會指向錯的那一則（而這個序號同時是 `turns/` 的檔名與記憶的來源）。
 *   2. **索引不是真相**：快取壞掉、過期、schema 不對，一律退回掃描，答案要一樣。
 *   3. **索引不可以漏召回**：bigram 只是候選，兩字詞／三字詞都要逐字驗證。
 *   4. **索引住在快取，不進酒館資料夾**（`DSH_HOME` 用暫存的，不碰真的 `~/.dsh`）。
 *
 * 用法：node test-search.mjs
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_LIMIT,
  MAX_QUERY_LENGTH,
  buildSearchIndex,
  chatFileOf,
  forgetSearchCache,
  makeSnippet,
  messageOfLine,
  normalizeQuery,
  roomListOf,
  scanTavern,
  searchCacheDir,
  searchStatus,
  searchTavern,
} from './lib/search.js'

const root = await mkdtemp(join(tmpdir(), 'tavern-search-'))
const dshHome = join(root, 'dsh-home')
const env = { DSH_HOME: dshHome }
const tavernDir = join(root, 'tavern')

/** 一則訊息的 JSONL 形狀（與插件寫的欄位一致）。 */
function message(who, text, extra = {}) {
  return JSON.stringify({ name: who, is_user: false, send_date: '2026-11-16T00:00:00.000Z', mes: text, ...extra })
}

async function writeRoom(roomId, lines) {
  const dir = join(tavernDir, 'rooms', roomId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'chat.jsonl'), lines.join('\n') + '\n')
}

try {
  /* ------------------------- 1. 純函式 ------------------------- */
  {
    assert.throws(() => normalizeQuery(''), /請輸入搜尋字串/)
    assert.throws(() => normalizeQuery('   '), /請輸入搜尋字串/)
    assert.throws(() => normalizeQuery('x'.repeat(MAX_QUERY_LENGTH + 1)), /太長/)
    assert.equal(normalizeQuery('  阿蘅  '), '阿蘅')

    // 標頭不是訊息、壞行不是訊息、`mes` 不是字串也不是訊息。
    assert.equal(messageOfLine('{"chat_metadata":{"x":1}}'), null, '標頭行要跳過')
    assert.deepEqual(
      messageOfLine('{"mes":"有"}'),
      { who: 'unused', role: 'assistant', at: '', text: '有' },
      '沒有名字要落回 unused（與 readRoomMessages 一致）',
    )
    assert.equal(messageOfLine('not json'), null)
    assert.deepEqual(messageOfLine('{"name":"","mes":"嗨"}'), {
      who: 'unused',
      role: 'assistant',
      at: '',
      text: '嗨',
    })
    assert.equal(messageOfLine('{"is_user":true,"mes":"嗨"}').role, 'user')
    assert.equal(messageOfLine('{"is_system":true,"mes":"嗨"}').role, 'system')

    assert.equal(makeSnippet('0123456789', '45', 2), '…234567…', '命中前後 radius 各 2 字，兩側都要有省略號')
    assert.equal(makeSnippet('0123456789', '45', 1), '…3456…', '被切掉的那一側要加省略號')
    assert.equal(makeSnippet('前面很長很長很長的一段文字阿蘅後面', '阿蘅', 4), '…一段文字阿蘅後面')
    assert.equal(makeSnippet('沒有命中', '阿蘅'), '沒有命中', '沒命中就回原文（短字串）')

    assert.deepEqual(
      roomListOf([{ host: 'h1', room: 'r1', name: '' }, { character: 'h2', room: 'r2', name: '二號房' }]),
      [
        { character: 'h1', host: 'h1', room: 'r1', name: 'r1' },
        { character: 'h2', host: 'h2', room: 'r2', name: '二號房' },
      ],
      '房間清單兩種欄位名都要吃得下，空名字落回房間 id',
    )
    console.log('1. 純函式（查詢正規化、snippet、訊息解析、房間清單）OK')
  }

  /* ------------------------- 2. 準備 3 間房 ------------------------- */
  // r1：標頭＋4 則；r2：2 則；r3：空房（沒有 chat.jsonl）。
  await writeRoom('r1', [
    '{"chat_metadata":{"title":"第一間"}}',
    message('老闆娘', '今晚酒館很安靜，他在鯨落港等你。'),
    message('旅人', '阿蘅今天沒有來。'),
    message('老闆娘', '門口的燈籠晃了一下，阿蘅的名字沒有人再提。'),
    message('旅人', '所以他提起油紙傘的事。'),
  ])
  await writeRoom('r2', [
    '{"chat_metadata":{}}',
    message('學徒', '鯨落港的船今天不開。'),
    message('學徒', '阿蘅說要等潮水。'),
  ])
  const rooms = roomListOf([
    { host: 'char-a', room: 'r1', name: '第一間房' },
    { host: 'char-b', room: 'r2', name: '第二間房' },
    { host: 'char-c', room: 'r3', name: '空房' },
  ])

  /* ------------------- 3. 掃描：seq、範圍、上限、召回 ------------------- */
  {
    const all = await scanTavern({ tavernDir, rooms, query: '阿蘅' })
    assert.equal(all.total, 3, '三則提到阿蘅')
    assert.equal(all.hits.length, 3)
    assert.deepEqual(
      all.hits.map((hit) => [hit.room, hit.seq]),
      [
        ['r1', 2],
        ['r1', 3],
        ['r2', 2],
      ],
      '⚠️ seq 只算訊息（標頭行不佔序號），與 turns/ 的檔名一致',
    )
    assert.equal(all.hits[0].who, '旅人')
    assert.equal(all.hits[0].role, 'assistant')
    assert.ok(all.hits[0].snippet.includes('阿蘅'), 'snippet 要包含查詢字串')

    const three = await scanTavern({ tavernDir, rooms, query: '鯨落港' })
    assert.deepEqual(
      three.hits.map((hit) => [hit.room, hit.seq]),
      [
        ['r1', 1],
        ['r2', 1],
      ],
      '三字詞（地名）',
    )

    // 範圍：只搜這一間房。
    const only = await scanTavern({ tavernDir, rooms, query: '阿蘅', scope: 'room', room: 'r1' })
    assert.equal(only.total, 2, 'scope=room 只搜 r1')
    assert.deepEqual([...new Set(only.hits.map((hit) => hit.room))], ['r1'])

    // 上限與 truncated：hits 被截，但 total 仍是完整命中數。
    const limited = await scanTavern({ tavernDir, rooms, query: '阿蘅', limit: 1 })
    assert.equal(limited.hits.length, 1)
    assert.equal(limited.total, 3)

    // 不存在與含引號的查詢（快路徑關掉）都要正確。
    for (const query of ['深海第七個太陽', '說 "嗨"']) {
      const result = await scanTavern({ tavernDir, rooms, query })
      assert.equal(result.total, 0, '不存在的查詢要是 0：' + query)
    }
    const quoted = await scanTavern({ tavernDir, rooms, query: '"' })
    assert.equal(quoted.total, 0, '引號查詢走完整 parse，不該亂命中')
    console.log('3. 掃描：seq／範圍／上限／召回 OK')
  }

  /* ------------------- 4. 索引：建置、查詢、與掃描同答案 ------------------- */
  {
    const built = await buildSearchIndex({ tavernDir, rooms, env })
    assert.equal(built.docs, 6, '6 則訊息（標頭不算）')
    assert.ok(built.grams > 10, '有建出 bigram 詞表')
    assert.ok(built.bytes > 0 && built.ms >= 0)
    const cachePath = join(searchCacheDir(tavernDir, env), 'bigram.json')
    assert.ok((await stat(cachePath)).size > 0, '索引檔要落在 DSH_HOME/... 的快取裡')
    assert.ok(
      cachePath.startsWith(dshHome),
      '⚠️ 索引只能住快取（' + dshHome + '），不可以寫進酒館資料夾',
    )
    const tavernFiles = await readFile(join(tavernDir, 'rooms', 'r1', 'chat.jsonl'), 'utf8')
    assert.ok(tavernFiles.includes('鯨落港'), 'chat.jsonl 一個字都不該被動到')

    const status = await searchStatus({ tavernDir, rooms, env })
    assert.equal(status.exists, true)
    assert.equal(status.valid, true, '剛建好要有效')
    assert.equal(status.docs, 6)

    for (const query of ['阿蘅', '鯨落港', '油紙傘']) {
      const viaIndex = await searchTavern({ tavernDir, rooms, query, env })
      assert.equal(viaIndex.mode, 'index', '有效索引要用索引：' + query)
      const viaScan = await searchTavern({ tavernDir, rooms, query, env, mode: 'scan' })
      assert.equal(
        viaIndex.total,
        viaScan.total,
        '⚠️ 索引與掃描的「總命中數」必須一樣：' + query,
      )
      assert.deepEqual(
        viaIndex.hits.map((hit) => [hit.room, hit.seq]),
        viaScan.hits.map((hit) => [hit.room, hit.seq]),
        '⚠️ 索引與掃描的命中順序與位置必須一樣：' + query,
      )
    }
    const roomOnly = await searchTavern({ tavernDir, rooms, query: '阿蘅', scope: 'room', room: 'r2', env })
    assert.deepEqual(roomOnly.hits.map((hit) => [hit.room, hit.seq]), [['r2', 2]], '索引路徑也要吃 scope')

    const oneChar = await searchTavern({ tavernDir, rooms, query: '鯨', env })
    assert.equal(oneChar.mode, 'scan', '1 個字沒有 bigram，要自動退回掃描而不是回空')
    assert.equal(oneChar.total, 2)
    console.log('4. 索引：建置、查詢、scope、與掃描同答案 OK')
  }

  /* ------------------- 5. 索引不是真相：過期／壞掉／刪掉 ------------------- */
  {
    // 新增一則之後索引過期——查詢要退回掃描，而且新訊息要搜得到。
    await writeRoom('r2', [
      '{"chat_metadata":{}}',
      message('學徒', '鯨落港的船今天不開。'),
      message('學徒', '阿蘅說要等潮水。'),
      message('學徒', '他又提起鯨落港。'),
    ])
    forgetSearchCache()
    const stale = await searchStatus({ tavernDir, rooms, env })
    assert.equal(stale.valid, false, '檔案變了索引就過期')
    assert.ok(stale.changedRooms.includes('r2'), '要指出哪一間房變了')
    const afterAppend = await searchTavern({ tavernDir, rooms, query: '鯨落港', env })
    assert.equal(afterAppend.mode, 'scan', '過期索引不可以被拿來回答')
    assert.equal(afterAppend.total, 3, '新增的那一則要搜得到')

    // 快取檔壞掉 → 一樣退回掃描，不能讓整頁搜尋失敗。
    await writeFile(join(searchCacheDir(tavernDir, env), 'bigram.json'), '{壞掉的 JSON')
    forgetSearchCache()
    const broken = await searchTavern({ tavernDir, rooms, query: '阿蘅', env })
    assert.equal(broken.mode, 'scan')
    assert.equal(broken.total, 3)

    // 快取刪掉 → 掃描。
    await rm(searchCacheDir(tavernDir, env), { recursive: true, force: true })
    forgetSearchCache()
    const gone = await searchTavern({ tavernDir, rooms, query: '阿蘅', env })
    assert.equal(gone.mode, 'scan')
    assert.equal(gone.total, 3)
    assert.equal((await searchStatus({ tavernDir, rooms, env })).exists, false, '刪掉就沒有索引')
    console.log('5. 索引過期／壞掉／刪掉都退回掃描 OK')
  }

  /* ------------------- 6. 邊界：空酒館、壞行、CRLF、上限 ------------------- */
  {
    const empty = await scanTavern({ tavernDir: join(root, 'nope'), rooms, query: '阿蘅' })
    assert.deepEqual(empty.hits, [], '酒館不存在＝空結果，不是例外')
    assert.equal(empty.total, 0)

    const crlfDir = join(root, 'crlf')
    const crlfRoom = join(crlfDir, 'rooms', 'rr')
    await mkdir(crlfRoom, { recursive: true })
    await writeFile(
      join(crlfRoom, 'chat.jsonl'),
      ['{"chat_metadata":{}}', message('甲', '第一句，沒有關鍵字。'), message('乙', '第二句有阿蘅。')].join('\r\n') + '\r\n',
    )
    const crlf = await scanTavern({ tavernDir: crlfDir, rooms: roomListOf([{ host: '甲', room: 'rr', name: 'rr' }]), query: '阿蘅' })
    assert.deepEqual(crlf.hits.map((hit) => hit.seq), [2], 'CRLF 也要正確（seq 不可以多算）')

    assert.equal(DEFAULT_LIMIT, 30, '預設上限是 30（畫面一次顯示 30 條）')
    console.log('6. 邊界（空酒館／壞行／CRLF）OK')
  }

  console.log('\n全部通過 ✅ 搜尋：純檔案＋可丟索引，12 萬則的實測見 docs/storage-benchmark.md')
} finally {
  await rm(root, { recursive: true, force: true })
}

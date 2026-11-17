/**
 * **真的**跑一次神經引擎：下載 llama.cpp runtime ＋ bge-small-zh 模型、啟動
 * llama-server、打一次 `/v1/embeddings`、最後全部刪掉。
 *
 * ⚠️ 這一支會下載約 80–120 MB（視平台）而且要幾分鐘，所以不放在 `npm test`：
 *
 *   node test-neural-live.mjs
 *
 * 它驗的是「下載器真的能用」——`test-neural.mjs` 只驗純函式與路徑。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  downloadStatus,
  ensureServer,
  neuralStatus,
  removeNeural,
  startDownload,
  stopServer,
} from './lib/neural.js'

const env = { DSH_HOME: mkdtempSync(join(tmpdir(), 'dsh-neural-live-')) }
let lastPercent = -1

function cosine(left, right) {
  let dot = 0
  let a = 0
  let b = 0
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index]
    a += left[index] * left[index]
    b += right[index] * right[index]
  }
  return dot / (Math.sqrt(a) * Math.sqrt(b) || 1)
}

try {
  console.log('DSH_HOME =', env.DSH_HOME)
  console.log('下載 llama.cpp runtime＋bge-small-zh…（約 80–120 MB）')
  await startDownload({
    env,
    onProgress: ({ received, total }) => {
      const percent = total > 0 ? Math.floor((received / total) * 100) : 0
      if (percent >= lastPercent + 25) {
        lastPercent = percent
        console.log('  ' + percent + '%  ' + Math.round(received / 1048576) + ' / ' + Math.round(total / 1048576) + ' MiB')
      }
    },
  })
  const downloaded = downloadStatus()
  assert.equal(downloaded.phase, 'done', '下載要成功：' + JSON.stringify(downloaded))
  const afterDownload = neuralStatus(env)
  assert.equal(afterDownload.ready, true, '下載完 ready=true')
  console.log(
    '下載完成：runtime ' +
      Math.round(afterDownload.runtime.bytes / 1048576) +
      ' MiB、模型 ' +
      Math.round(afterDownload.model.bytes / 1048576) +
      ' MiB',
  )

  console.log('啟動 llama-server…')
  const started = await ensureServer({ env })
  assert.equal(started.started, true, '第一次要自己啟動')
  console.log('server =', started.url)

  async function embed(texts) {
    const response = await fetch(started.url + '/embeddings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: texts }),
    })
    const text = await response.text()
    if (response.ok !== true) throw new Error('HTTP ' + response.status + '：' + text.slice(0, 300))
    const json = JSON.parse(text)
    assert.ok(Array.isArray(json.data) && json.data.length === texts.length, '回應要有 data[]：' + text.slice(0, 200))
    return json.data.map((one) => one.embedding)
  }

  const [a, b, c] = await embed(['阿蘅在鯨落港等你', '他提起阿蘅的事，說鯨落港的船不開', '完全不相干的外星飛船'])
  assert.ok(a.length >= 128, '向量維度不合理：' + a.length)
  const related = cosine(a, b)
  const unrelated = cosine(a, c)
  console.log('維度 =', a.length, '| 相關相似度 =', related.toFixed(3), '| 無關相似度 =', unrelated.toFixed(3))
  assert.ok(related > unrelated, '相關句子要比無關的高（這是神經 embedding 的意義）')

  // 第二次 ensureServer 要重用，不要重開。
  const again = await ensureServer({ env })
  assert.equal(again.started, false, '已啟動要重用')
  console.log('重用同一個 server OK')
  assert.equal(neuralStatus(env).server.running, true)

  console.log('\n全部通過 ✅ 神經引擎（真的下載＋llama-server＋/v1/embeddings）')
} finally {
  stopServer(env)
  removeNeural(env)
  rmSync(env.DSH_HOME, { recursive: true, force: true })
}

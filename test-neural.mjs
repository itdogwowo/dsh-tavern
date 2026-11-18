/**
 * `lib/neural.js` 的測試：**純函式與路徑**（不真的下載、不真的 spawn）。
 *
 * 這一支守的是：
 *   1. 平台 → llama.cpp asset 的對應（macOS/Linux/Windows、arm64/x64、tar.gz/zip）；
 *   2. 從 GitHub release 的 asset 清單挑對檔案（不會挑到錯的架構／平台）；
 *   3. GitHub API 掛掉時的保底只有真的支援的平台才有；
 *   4. 下載目錄在 `DSH_HOME/cache`（不進酒館資料夾）、server 狀態檔的讀寫形狀、
 *      沒下載／沒啟動時狀態要說實話。
 *
 * 真的下載與 llama-server 啟動是 `test-neural-live.mjs`（會下載 ~80MB，手動跑）。
 *
 * 用法：node test-neural.mjs
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_NEURAL_MODEL,
  FALLBACK_ASSETS,
  MODEL_FILE,
  MODEL_URL,
  NEURAL_MODELS,
  assetLabel,
  downloadStatus,
  findServerBinary,
  modelInstalled,
  modelPath,
  modelPathFor,
  neuralDir,
  neuralEndpointSync,
  neuralModelById,
  neuralReady,
  neuralSelectedModel,
  neuralStatus,
  readNeuralSelection,
  writeNeuralSelection,
  pickReleaseAsset,
  platformTarget,
  removeNeural,
  resolveRuntimeAsset,
  runtimeDir,
  serverStatePath,
} from './lib/neural.js'

const root = mkdtempSync(join(tmpdir(), 'tavern-neural-'))
const env = { DSH_HOME: join(root, 'dsh-home') }

try {
  /* 1. 平台對應 */
  {
    assert.deepEqual(platformTarget('darwin', 'arm64'), { platform: 'macos', arch: 'arm64', ext: 'tar.gz' })
    assert.deepEqual(platformTarget('darwin', 'x64'), { platform: 'macos', arch: 'x64', ext: 'tar.gz' })
    assert.deepEqual(platformTarget('linux', 'x64'), { platform: 'ubuntu', arch: 'x64', ext: 'tar.gz' })
    assert.deepEqual(platformTarget('linux', 'arm64'), { platform: 'ubuntu', arch: 'arm64', ext: 'tar.gz' })
    assert.deepEqual(platformTarget('win32', 'x64'), { platform: 'win', arch: 'x64', ext: 'zip' })
    assert.equal(platformTarget('freebsd', 'x64'), null, '不支援的平台要回 null')
    assert.equal(assetLabel(platformTarget('darwin', 'arm64')), 'macos-arm64')
  }

  /* 2. 從 release asset 清單挑檔 */
  {
    const assets = [
      { name: 'llama-b9999-bin-macos-x64.tar.gz', browser_download_url: 'https://x/mac-x64', size: 10 },
      { name: 'llama-b9999-bin-macos-arm64.tar.gz', browser_download_url: 'https://x/mac-arm64', size: 11 },
      { name: 'llama-b9999-bin-ubuntu-x64.tar.gz', browser_download_url: 'https://x/linux-x64', size: 12 },
      { name: 'llama-b9999-bin-win-x64.zip', browser_download_url: 'https://x/win-x64', size: 13 },
      { name: 'llama-b9999-bin-macos-arm64-something-else', browser_download_url: 'https://x/nope', size: 14 },
    ]
    assert.equal(pickReleaseAsset(assets, platformTarget('darwin', 'arm64')).url, 'https://x/mac-arm64')
    assert.equal(pickReleaseAsset(assets, platformTarget('darwin', 'x64')).url, 'https://x/mac-x64')
    assert.equal(pickReleaseAsset(assets, platformTarget('linux', 'x64')).url, 'https://x/linux-x64')
    assert.equal(pickReleaseAsset(assets, platformTarget('win32', 'x64')).url, 'https://x/win-x64')
    assert.equal(pickReleaseAsset([], platformTarget('darwin', 'arm64')), null, '空清單回 null')
    assert.equal(pickReleaseAsset(assets, null), null, '不支援的平台回 null')
    assert.equal(pickReleaseAsset([{ name: 'bad' }], platformTarget('darwin', 'arm64')), null, '欄位不全的 asset 要跳過')
    console.log('1–2. 平台對應與 asset 挑選 OK')
  }

  /* 3. GitHub API 與保底 */
  {
    const target = platformTarget('darwin', 'arm64')
    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        assets: [{ name: 'llama-b9999-bin-macos-arm64.tar.gz', browser_download_url: 'https://x/latest', size: 42 }],
      }),
    })
    const resolved = await resolveRuntimeAsset({ platform: 'darwin', arch: 'arm64', fetchImpl: fakeFetch })
    assert.equal(resolved.url, 'https://x/latest')
    assert.deepEqual(resolved.target, target)

    // API 掛掉 → macOS arm64 有保底；其他平台要明確報錯（不是亂猜網址）。
    const broken = async () => {
      throw new Error('no network')
    }
    const fallback = await resolveRuntimeAsset({ platform: 'darwin', arch: 'arm64', fetchImpl: broken })
    assert.equal(fallback.url, FALLBACK_ASSETS['macos-arm64'], 'macOS arm64 要有保底')
    await assert.rejects(resolveRuntimeAsset({ platform: 'linux', arch: 'x64', fetchImpl: broken }), /查不到 llama\.cpp/, '沒有保底的平台不可以亂給網址')
    console.log('3. release 解析與保底 OK')
  }

  /* 4. 路徑、狀態、server.json */
  {
    assert.ok(neuralDir(env).includes(join('cache', 'dsh-tavern', 'neural')), '下載目錄在 DSH cache：' + neuralDir(env))
    assert.ok(MODEL_URL.endsWith('.gguf'), '模型要從 GGUF 下載')
    assert.equal(MODEL_FILE, 'bge-small-zh-v1.5-q8_0.gguf')

    const status = neuralStatus(env)
    assert.equal(status.supported, true)
    assert.equal(status.ready, false, '什麼都沒下載時 ready 要是 false')
    assert.equal(status.server.running, false)
    assert.equal(status.download.phase, 'idle')
    assert.equal(neuralReady(env), false)
    assert.equal(neuralEndpointSync(env), '', '沒有 server.json 就沒有端點')

    // 模擬「下載完成」：放一個假的 binary 與模型檔。
    mkdirSync(join(runtimeDir(env), 'bin'), { recursive: true })
    writeFileSync(join(runtimeDir(env), 'bin', 'llama-server'), '#!/bin/sh\n', { mode: 0o755 })
    mkdirSync(join(modelsDirOf(env)), { recursive: true })
    writeFileSync(join(modelPath(env)), Buffer.alloc(4096))
    assert.equal(findServerBinary(runtimeDir(env)), join(runtimeDir(env), 'bin', 'llama-server'), '要遞迴找到 llama-server')
    assert.equal(neuralReady(env), true, 'binary＋模型都在＝ready')

    // server.json：端點字串要是 OpenAI 相容的 /v1。
    writeFileSync(join(neuralDir(env), 'server.json'), JSON.stringify({ pid: 123, port: 45678, startedAt: 'now' }))
    assert.equal(neuralEndpointSync(env), 'http://127.0.0.1:45678/v1')
    assert.equal(neuralStatus(env).server.running, true)

    // 刪除：整個 neural 目錄消失、server.json 也不見。
    const removed = removeNeural(env)
    assert.equal(removed.removed, true)
    assert.equal(neuralReady(env), false)
    assert.equal(neuralEndpointSync(env), '')
    console.log('4. 路徑／狀態／server.json／刪除 OK')
  }

  /* 4b. 模型選擇（全 DSH 共用；只寫選擇、不下載） */
  {
    assert.equal(DEFAULT_NEURAL_MODEL, 'bge-small-zh-v1.5-q8_0')
    assert.equal(NEURAL_MODELS.length >= 3, true, '至少 small／base／large 三個模型')
    assert.equal(neuralModelById('no-such-model'), null, '不認得的模型要回 null')
    assert.equal(readNeuralSelection(env), DEFAULT_NEURAL_MODEL, '沒設定時預設 small')
    assert.equal(neuralSelectedModel(env).id, DEFAULT_NEURAL_MODEL)

    const base = neuralModelById('bge-base-zh-v1.5-q8_0')
    assert.ok(base !== null)
    assert.equal(base.dim, 768)
    writeNeuralSelection(env, base.id)
    assert.equal(readNeuralSelection(env), base.id, '寫入後要讀得回選的模型')
    assert.equal(neuralSelectedModel(env).id, base.id)
    assert.equal(modelPath(env), modelPathFor(base, env), 'modelPath 要跟著目前選的模型')
    assert.equal(modelPath(env).endsWith(base.file), true)
    assert.equal(modelInstalled(base, env), false, '沒下載的模型要說沒有')
    assert.throws(() => writeNeuralSelection(env, 'no-such-model'), /不認得/, '壞模型 id 要明確報錯')

    const status = neuralStatus(env)
    assert.equal(status.selected, base.id)
    assert.equal(status.model.id, base.id)
    assert.equal(status.model.dim, 768)
    assert.equal(Array.isArray(status.models), true)
    assert.equal(status.models.filter((one) => one.selected).length, 1, '只有一個 selected')
    writeNeuralSelection(env, DEFAULT_NEURAL_MODEL)
    console.log('4b. 模型選擇：preset／讀寫／路徑／狀態 OK')
  }

  /* 5. 首頁狀態：下載器沒跑時是 idle（不是 undefined） */
  {
    const download = downloadStatus()
    assert.equal(download.phase, 'idle')
    assert.equal(typeof download.received, 'number')
    console.log('5. 下載器初始狀態 OK')
  }

  console.log('\n全部通過 ✅ 神經引擎（下載器）：平台／asset／保底／路徑／狀態（真的下載見 test-neural-live.mjs）')
} finally {
  rmSync(root, { recursive: true, force: true })
}

/** 測試輔助：models 目錄（避免 import 另一個名字）。 */
function modelsDirOf(env) {
  return join(neuralDir(env), 'models')
}

/**
 * 選用的「神經引擎」下載器（2.23.0）：**使用者自己按才下載**，插件本身不帶
 * 任何模型權重或 ONNX runtime。
 *
 * 為什麼是 llama.cpp：
 *   神經 embedding 需要「runtime ＋ 模型權重」（幾百 MB）。使用者要求的是
 *   「插件自己具備、不要倚賴外部安裝」——所以做法是：插件只帶**下載器**，
 *   使用者按「下載神經引擎」才把
 *     1. llama.cpp 的官方 prebuilt（llama-server，約幾十 MB）
 *     2. 一個小的中文 embedding GGUF（bge-small-zh-v1.5 q8_0，約 26 MB）
 *   抓到 `~/.dsh/cache/dsh-tavern/neural/`，然後用 llama-server 的
 *   OpenAI 相容 `/v1/embeddings` 當本機 provider。所有東西都在使用者機器上，
 *   不進 git、不進插件包，也不要任何 npm 依賴。
 *
 * 零執行期依賴：只 import `node:` 與自己的相對檔案。
 */

import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { join } from 'node:path'
import { resolveDshHome } from './workspace.js'

/** 這個版本只支援有 prebuilt 的桌面平台（Windows 走 zip，見 §platform）。 */
export const NEURAL_MODEL = 'bge-small-zh-v1.5-q8_0'
export const MODEL_FILE = NEURAL_MODEL + '.gguf'
export const MODEL_URL =
  'https://huggingface.co/CompendiumLabs/bge-small-zh-v1.5-gguf/resolve/main/bge-small-zh-v1.5-q8_0.gguf'
export const RELEASES_API = 'https://api.github.com/repos/ggml-org/llama.cpp/releases/latest'

/** GitHub API 掛掉時的保底（釘一個確認存在的 build；只涵蓋 macOS arm64）。 */
export const FALLBACK_ASSETS = {
  'macos-arm64': 'https://github.com/ggml-org/llama.cpp/releases/download/b11113/llama-b11113-bin-macos-arm64.tar.gz',
}

export const DOWNLOAD_IDLE = 'idle'
export const DOWNLOAD_RUNNING = 'running'
export const DOWNLOAD_DONE = 'done'
export const DOWNLOAD_FAILED = 'failed'

/* ------------------------------- 路徑 ---------------------------------- */

export function neuralDir(env = process.env) {
  return join(resolveDshHome(env), 'cache', 'dsh-tavern', 'neural')
}
export function runtimeDir(env = process.env) {
  return join(neuralDir(env), 'llama.cpp')
}
export function modelsDir(env = process.env) {
  return join(neuralDir(env), 'models')
}
export function modelPath(env = process.env) {
  return join(modelsDir(env), MODEL_FILE)
}
export function serverStatePath(env = process.env) {
  return join(neuralDir(env), 'server.json')
}

/* ---------------------------- 平台／檔案挑選 ---------------------------- */

/**
 * 平台的 asset 標籤（llama.cpp release 的命名：`llama-b<build>-bin-<platform>-<arch>.tar.gz`）。
 * 回傳 `{ platform, arch, ext }`；不支援的平台回 `null`。
 */
export function platformTarget(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin') return { platform: 'macos', arch: arch === 'arm64' ? 'arm64' : 'x64', ext: 'tar.gz' }
  if (platform === 'linux') return { platform: 'ubuntu', arch: arch === 'arm64' ? 'arm64' : 'x64', ext: 'tar.gz' }
  if (platform === 'win32') return { platform: 'win', arch: arch === 'arm64' ? 'arm64' : 'x64', ext: 'zip' }
  return null
}

export function assetLabel(target) {
  return target === null ? '' : target.platform + '-' + target.arch
}

/** 在 release 的 asset 清單裡挑出符合這個平台的 prebuilt 壓縮檔。 */
export function pickReleaseAsset(assets, target) {
  if (target === null || Array.isArray(assets) === false) return null
  const pattern = new RegExp(
    '^llama-b\\d+-bin-' + target.platform + '(?:-[a-z0-9.]+)*-' + target.arch + '\\.' + (target.ext === 'zip' ? 'zip' : 'tar\\.gz') + '$',
    'i',
  )
  for (const asset of assets) {
    if (asset === null || typeof asset !== 'object') continue
    if (typeof asset.name !== 'string' || typeof asset.browser_download_url !== 'string') continue
    if (pattern.test(asset.name)) {
      return { name: asset.name, url: asset.browser_download_url, size: Number(asset.size) || 0 }
    }
  }
  return null
}

/** 解析「最新 llama.cpp release」的 prebuilt 下載網址（GitHub API；失敗就用保底）。 */
export async function resolveRuntimeAsset(options = {}) {
  const target = platformTarget(options.platform, options.arch)
  if (target === null) throw new Error('這個平台沒有 llama.cpp prebuilt；神經引擎目前只支援 macOS／Linux／Windows')
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  if (typeof fetchImpl === 'function') {
    try {
      const response = await fetchImpl(RELEASES_API, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-tavern-neural' },
        signal: options.signal,
      })
      if (response.ok === true) {
        const json = await response.json()
        const picked = pickReleaseAsset(json?.assets, target)
        if (picked !== null) return { ...picked, target }
      }
    } catch {
      /* 網路／API 掛掉：走保底 */
    }
  }
  const fallback = FALLBACK_ASSETS[assetLabel(target)]
  if (typeof fallback === 'string') {
    return { name: fallback.split('/').pop(), url: fallback, size: 0, target }
  }
  throw new Error('查不到 llama.cpp 的 prebuilt 下載網址（GitHub API 不通，而且這個平台沒有保底）')
}

/* ------------------------------ 下載 ---------------------------------- */

/** 下載狀態（模組層級；UI 輪詢用；不跨行程）。 */
const downloadState = {
  phase: DOWNLOAD_IDLE, // idle | running | done | failed
  step: '', // runtime | model
  received: 0,
  total: 0,
  error: '',
  startedAt: '',
  finishedAt: '',
  runtimeBytes: 0,
  modelBytes: 0,
}

let downloadJob = null

export function downloadStatus() {
  return { ...downloadState }
}

function setDownload(patch) {
  Object.assign(downloadState, patch)
}

/** 一個檔案下載到 dest（先寫 `.part`，完成才 rename；有進度）。 */
async function downloadFile(url, dest, options) {
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('這個執行環境沒有 fetch，無法下載')
  const response = await fetchImpl(url, { signal: options.signal, headers: { 'user-agent': 'dsh-tavern-neural' } })
  if (response.ok !== true) throw new Error('下載失敗 HTTP ' + response.status + '：' + url)
  const total = Number(response.headers?.get?.('content-length')) || 0
  mkdirSync(join(dest, '..'), { recursive: true })
  const part = dest + '.part'
  const stream = createWriteStream(part)
  let received = 0
  const report = (extra) => {
    setDownload({ received, total, ...(extra ?? {}) })
    if (typeof options.onProgress === 'function') options.onProgress({ received, total })
  }
  for await (const chunk of response.body) {
    received += chunk.length
    if (stream.write(chunk) === false) await once(stream, 'drain')
    report()
  }
  stream.end()
  await once(stream, 'finish')
  if (total > 0 && received !== total) throw new Error('下載不完整（' + received + ' / ' + total + ' bytes）')
  // rename（Windows 上 rename 蓋既有檔會失敗，先刪）
  try {
    renameSyncSafe(part, dest)
  } catch (error) {
    rmSync(dest, { force: true })
    renameSyncSafe(part, dest)
  }
  return received
}

import { renameSync } from 'node:fs'
function renameSyncSafe(from, to) {
  renameSync(from, to)
}

/** 解壓縮 runtime（tar.gz／zip）到 runtimeDir；回傳解壓後的資料夾。 */
function extractRuntime(archive, env) {
  const dir = runtimeDir(env)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const target = platformTarget()
  if (target !== null && target.ext === 'zip') {
    const result = spawnSync('powershell', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath "' + archive + '" -DestinationPath "' + dir + '" -Force'], { stdio: 'ignore' })
    if (result.status !== 0) throw new Error('解壓縮失敗（PowerShell Expand-Archive）')
  } else {
    const result = spawnSync('tar', ['-xzf', archive, '-C', dir], { stdio: 'ignore' })
    if (result.status !== 0) throw new Error('解壓縮失敗（tar）')
  }
  rmSync(archive, { force: true })
  return dir
}

/** 在解壓後的資料夾裡找 llama-server 執行檔。 */
export function findServerBinary(dir) {
  if (!existsSync(dir)) return ''
  const names = new Set(['llama-server', 'llama-server.exe'])
  const walk = (current, depth) => {
    if (depth > 4) return ''
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return ''
    }
    // 先找直接放在這一層的
    for (const entry of entries) {
      if (entry.isFile() && names.has(entry.name)) return join(current, entry.name)
    }
    for (const entry of entries) {
      if (entry.isDirectory() === false) continue
      const found = walk(join(current, entry.name), depth + 1)
      if (found !== '') return found
    }
    return ''
  }
  return walk(dir, 0)
}

/**
 * 開始下載（背景）；重複呼叫回同一個 job。
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export function startDownload(options = {}) {
  if (downloadJob !== null) return downloadJob
  const env = options.env ?? process.env
  setDownload({
    phase: DOWNLOAD_RUNNING,
    step: 'runtime',
    received: 0,
    total: 0,
    error: '',
    startedAt: new Date().toISOString(),
    finishedAt: '',
  })
  downloadJob = (async () => {
    try {
      mkdirSync(neuralDir(env), { recursive: true })
      // 1. runtime
      const asset = await resolveRuntimeAsset(options)
      const archive = join(neuralDir(env), asset.name || 'llama-runtime.tar.gz')
      const runtimeBytes = await downloadFile(asset.url, archive, options)
      extractRuntime(archive, env)
      const binary = findServerBinary(runtimeDir(env))
      if (binary === '') throw new Error('下載完成但找不到 llama-server 執行檔')
      try {
        const { chmodSync } = await import('node:fs')
        chmodSync(binary, 0o755)
      } catch {
        /* Windows 不需要 */
      }
      // 2. model
      setDownload({ step: 'model', received: 0, total: 0 })
      const modelBytes = await downloadFile(MODEL_URL, modelPath(env), options)
      setDownload({
        phase: DOWNLOAD_DONE,
        step: '',
        runtimeBytes,
        modelBytes,
        finishedAt: new Date().toISOString(),
      })
      return { ok: true }
    } catch (error) {
      setDownload({
        phase: DOWNLOAD_FAILED,
        error: String(error?.message || error),
        finishedAt: new Date().toISOString(),
      })
      throw error
    } finally {
      downloadJob = null
    }
  })()
  downloadJob.catch(() => {})
  return downloadJob
}

/* --------------------------- server 生命週期 --------------------------- */

const children = new Map()

function readServerState(env) {
  try {
    return JSON.parse(readFileSync(serverStatePath(env), 'utf8'))
  } catch {
    return null
  }
}

/** 目前設定的 llama-server 端點（同步；agent 面每一輪都用這個）。 */
export function neuralEndpointSync(env = process.env) {
  const state = readServerState(env)
  if (state === null || typeof state.port !== 'number') return ''
  return 'http://127.0.0.1:' + state.port + '/v1'
}

/** 有沒有下載完成（runtime ＋ model 都在）。 */
export function neuralReady(env = process.env) {
  return findServerBinary(runtimeDir(env)) !== '' && existsSync(modelPath(env)) && statSync(modelPath(env)).size > 1024
}

async function waitHealthy(port, timeoutMs, fetchImpl) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetchImpl('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(2000) })
      if (response.ok === true) {
        const text = await response.text()
        if (text.includes('ok') || text.includes('"status"')) return true
      }
    } catch {
      /* 還沒起來 */
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return false
}

function freePort() {
  return new Promise((resolve, reject) => {
    import('node:net').then((net) => {
      const server = net.createServer()
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        const port = address !== null && typeof address === 'object' ? address.port : 0
        server.close(() => resolve(port))
      })
    }, reject)
  })
}

/**
 * 確保 llama-server 已在跑（已跑就重用；沒跑就啟動並等 health）。
 * @returns {Promise<{ url: string, port: number, started: boolean }>}
 */
export async function ensureServer(options = {}) {
  const env = options.env ?? process.env
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch
  const existing = readServerState(env)
  if (existing !== null && typeof existing.port === 'number') {
    try {
      const response = await fetchImpl('http://127.0.0.1:' + existing.port + '/health', { signal: AbortSignal.timeout(1500) })
      if (response.ok === true) {
        return { url: 'http://127.0.0.1:' + existing.port + '/v1', port: existing.port, started: false }
      }
    } catch {
      /* 舊的掛了：重啟 */
    }
  }
  if (neuralReady(env) !== true) throw new Error('神經引擎還沒下載完（按「下載神經引擎」）')
  const binary = findServerBinary(runtimeDir(env))
  if (binary === '') throw new Error('找不到 llama-server（請重新下載神經引擎）')
  const port = await freePort()
  const child = spawn(
    binary,
    [
      '-m', modelPath(env),
      '--embeddings',
      '--host', '127.0.0.1',
      '--port', String(port),
      '--ctx-size', '512',
      '--threads', String(Math.max(2, Math.min(8, (await import('node:os')).cpus().length))),
    ],
    { stdio: 'ignore' },
  )
  children.set(port, child)
  child.on('exit', () => children.delete(port))
  mkdirSync(neuralDir(env), { recursive: true })
  writeFileSync(
    serverStatePath(env),
    JSON.stringify({ pid: child.pid, port, startedAt: new Date().toISOString(), model: MODEL_FILE }, null, 2) + '\n',
  )
  const healthy = await waitHealthy(port, options.timeoutMs ?? 90000, fetchImpl)
  if (healthy !== true) {
    try {
      child.kill('SIGTERM')
    } catch {
      /* 已經死了 */
    }
    rmSync(serverStatePath(env), { force: true })
    throw new Error('llama-server 起不來（90 秒內 health 沒有回應）')
  }
  return { url: 'http://127.0.0.1:' + port + '/v1', port, started: true }
}

/** 停掉 llama-server（只停我們自己啟動的那個）。 */
export function stopServer(env = process.env) {
  const state = readServerState(env)
  if (state === null) {
    rmSync(serverStatePath(env), { force: true })
    return { stopped: false }
  }
  const child = children.get(state.port)
  if (child !== undefined) {
    try {
      child.kill('SIGTERM')
    } catch {
      /* 已死 */
    }
  }
  rmSync(serverStatePath(env), { force: true })
  return { stopped: true }
}

/** 刪掉下載的 runtime 與模型（釋放磁碟；server 會先停）。 */
export function removeNeural(env = process.env) {
  stopServer(env)
  rmSync(neuralDir(env), { recursive: true, force: true })
  return { removed: true }
}

/** 對外狀態（UI 會輪詢這個）。 */
export function neuralStatus(env = process.env) {
  const target = platformTarget()
  const binary = findServerBinary(runtimeDir(env))
  const model = existsSync(modelPath(env)) ? statSync(modelPath(env)).size : 0
  const state = readServerState(env)
  return {
    supported: target !== null,
    platform: target === null ? '' : assetLabel(target),
    runtime: { installed: binary !== '', bytes: runtimeDirBytes(env) },
    model: { installed: model > 1024, bytes: model, name: MODEL_FILE },
    ready: binary !== '' && model > 1024,
    server: state === null ? { running: false, port: 0, url: '' } : { running: true, port: state.port, url: 'http://127.0.0.1:' + state.port + '/v1' },
    download: downloadStatus(),
    dir: neuralDir(env),
    totalBytes: runtimeDirBytes(env) + model,
  }
}

function runtimeDirBytes(env) {
  const dir = runtimeDir(env)
  if (!existsSync(dir)) return 0
  let total = 0
  const walk = (current) => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else {
        try {
          total += statSync(full).size
        } catch {
          /* 忽略 */
        }
      }
    }
  }
  walk(dir)
  return total
}

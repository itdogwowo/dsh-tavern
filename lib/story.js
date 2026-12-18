/**
 * 劇本層：`rooms/<room>/story.json`。
 *
 * ────────────────────────────────────────────────────────────────────────
 * ## 為什麼要有這一層
 *
 * `state.json` 的 `scene` 只記「現在」的五六格（地點、時間、天氣、氣氛、
 * 張力、劇情走向）。它是一個**狀態快照**，不是一份可以規劃的劇本：
 *   - 沒有人知道這一幕叫什麼、要往哪裡走；
 *   - 沒有「接下來可能發生什麼」的節拍；
 *   - 換幕時要手動把每一格改一次；
 *   - 角色只看得到當下的狀態，看不到「這一幕的目標」。
 *
 * `story.json` 補的就是這三件事：**章節**（一幕一幕的骨架）、**目標**
 * （這一幕要推進到哪裡）、**節拍**（導演知道、角色不該提前知道的劇情點）。
 * 它是**資料**，不是新的模型或新的引擎——工作流照跑、state/game 照用。
 *
 * ## 一份劇本怎麼配到遊戲上
 *
 * - `activeSceneId` 指到的場景＝「這一幕」。UI 的「套用」會把它寫進
 *   `state.json` 的 `scene`（見 `sceneStatePatch`），所以模型看到的狀態
 *   和劇本不會各說各話。
 * - `storyBrief()` 把這一幕交給模型：
 *     * 角色（cast）：只知道章節、目標（不知道梗概、節拍、導演備註）；
 *     * 導演（judge／系統）：看得到全部。
 *   刻意分兩份，因為把整份劇本貼給角色，等於把之後的轉折先告訴演員。
 * - **不是資料庫**：沒有索引、沒有查詢引擎。它就是一個 JSON 檔，跟
 *   `worldbooks/`、`state.json`、`game.json` 同一種生命週期，可以手改、
 *   可以備份、跟著房間資料夾走。
 *
 * ## 失敗的形狀
 *
 * 跟 `state.js`／`game.js` 同一條規矩：壞掉的欄位**丟掉並回報**，不丟錯。
 * 一份手改壞的劇本不該讓房間打不開，也不該讓一輪對話跑不起來。
 * ────────────────────────────────────────────────────────────────────────
 */

/** 房間裡的檔名。 */
export const STORY_FILE = 'story.json'

/** 檔案格式版本。讀到不認得的版本時照讀（跟工作流／狀態同一條規矩）。 */
export const STORY_VERSION = 1

/** 防手改把提示詞撐爆的上限（不是安全邊界）。 */
export const STORY_LIMITS = {
  scenes: 64,
  title: 120,
  premise: 4000,
  summary: 4000,
  goal: 600,
  entry: 4000,
  notes: 4000,
  text: 300,
  cast: 24,
  beats: 32,
  dropped: 80,
}

/** 場景的欄位（也是 UI 表單的順序）。`beats` 是導演看的節拍。 */
export const STORY_SCENE_FIELDS = [
  'title',
  'summary',
  'goal',
  'location',
  'time',
  'weather',
  'mood',
  'tension',
  'entry',
  'beats',
  'cast',
  'notes',
]

const SCENE_LABELS = {
  title: '章節標題',
  summary: '場景梗概',
  goal: '這一幕的目標',
  location: '地點',
  time: '時間',
  weather: '天氣',
  mood: '氣氛',
  tension: '張力',
  entry: '入場旁白',
  beats: '劇情節拍',
  cast: '登場角色',
  notes: '導演備註',
}

/** 一個單純的物件（不是陣列、不是 null）。 */
function plainObject(value) {
  return typeof value === 'object' && value !== null && Array.isArray(value) === false
}

/** 場景 id 可以用的字元（跟房間、節點 id 同一個字集）。 */
const SAFE_KEY = /^[\w\u4e00-\u9fff.-]+$/

function safeKey(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === '.' || trimmed === '..' || !SAFE_KEY.test(trimmed)) return ''
  return trimmed.slice(0, 80)
}

function report(dropped, message) {
  if (dropped.length < STORY_LIMITS.dropped) dropped.push(message)
}

/** 一段文字：trim、截斷；型別錯回 `undefined`。 */
function text(value, max, where, dropped) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') {
    report(dropped, `${where} 不是文字，已忽略`)
    return ''
  }
  return value.trim().slice(0, max)
}

/** 字串列表（節拍／角色）。空字串與重複的丟掉。 */
function textList(value, maxItems, maxLength, where, dropped) {
  if (value === undefined || value === null) return []
  if (Array.isArray(value) === false) {
    report(dropped, `${where} 不是清單，已忽略`)
    return []
  }
  const out = []
  for (const one of value.slice(0, maxItems)) {
    if (typeof one !== 'string') {
      report(dropped, `${where} 裡有一項不是文字，已忽略`)
      continue
    }
    const trimmed = one.trim().slice(0, maxLength)
    if (trimmed === '' || out.includes(trimmed)) continue
    out.push(trimmed)
  }
  return out
}

/** 空劇本。**讀不到檔案時回這個**（呼叫端不要自己編一個形狀）。 */
export function emptyStory() {
  return { version: STORY_VERSION, title: '', premise: '', activeSceneId: '', scenes: [], updatedAt: '' }
}

/** 這一幕在不在劇本裡。 */
export function storySceneOf(story, sceneId) {
  if (plainObject(story) === false || Array.isArray(story.scenes) === false) return null
  if (typeof sceneId !== 'string' || sceneId === '') return null
  for (const scene of story.scenes) {
    if (plainObject(scene) === true && scene.id === sceneId) return scene
  }
  return null
}

/** 現在活著的那一幕（沒指定／不存在→ null）。 */
export function activeStoryScene(story) {
  if (plainObject(story) === false) return null
  return storySceneOf(story, story.activeSceneId)
}

/**
 * 清洗一份劇本。
 *
 * @param raw - JSON.parse 的結果（或任何東西）。
 * @returns `{ story, dropped }`；`story` 一定是可以直接用的形狀。
 */
export function normalizeStory(raw) {
  const dropped = []
  const source = plainObject(raw) ? raw : {}
  if (plainObject(raw) === false && raw !== undefined && raw !== null) report(dropped, '整份劇本不是一個物件，已忽略')

  const story = emptyStory()
  story.title = text(source.title, STORY_LIMITS.title, 'title', dropped)
  story.premise = text(source.premise, STORY_LIMITS.premise, 'premise', dropped)
  story.updatedAt = typeof source.updatedAt === 'string' ? source.updatedAt : ''

  if (source.scenes !== undefined && Array.isArray(source.scenes) === false) {
    report(dropped, 'scenes 不是清單，已忽略')
  }
  const rawScenes = Array.isArray(source.scenes) ? source.scenes : []
  if (rawScenes.length > STORY_LIMITS.scenes) {
    report(dropped, `場景超過 ${String(STORY_LIMITS.scenes)} 個，多的已忽略`)
  }
  const seen = new Set()
  for (let index = 0; index < Math.min(rawScenes.length, STORY_LIMITS.scenes); index += 1) {
    const rawScene = rawScenes[index]
    const where = `scenes[${String(index)}]`
    if (plainObject(rawScene) === false) {
      report(dropped, `${where} 不是一個物件，已忽略`)
      continue
    }
    const id = safeKey(rawScene.id)
    if (id === '') {
      report(dropped, `${where}.id 不合法，已忽略這一幕`)
      continue
    }
    if (seen.has(id)) {
      report(dropped, `${where}.id「${id}」重複，已忽略這一幕`)
      continue
    }
    seen.add(id)

    const scene = {
      id,
      title: text(rawScene.title, STORY_LIMITS.title, `${where}.title`, dropped),
      summary: text(rawScene.summary, STORY_LIMITS.summary, `${where}.summary`, dropped),
      goal: text(rawScene.goal, STORY_LIMITS.goal, `${where}.goal`, dropped),
      location: text(rawScene.location, STORY_LIMITS.text, `${where}.location`, dropped),
      time: text(rawScene.time, STORY_LIMITS.text, `${where}.time`, dropped),
      weather: text(rawScene.weather, STORY_LIMITS.text, `${where}.weather`, dropped),
      mood: text(rawScene.mood, STORY_LIMITS.text, `${where}.mood`, dropped),
      tension: 0,
      entry: text(rawScene.entry, STORY_LIMITS.entry, `${where}.entry`, dropped),
      beats: textList(rawScene.beats, STORY_LIMITS.beats, STORY_LIMITS.text, `${where}.beats`, dropped),
      cast: textList(rawScene.cast, STORY_LIMITS.cast, 80, `${where}.cast`, dropped),
      notes: text(rawScene.notes, STORY_LIMITS.notes, `${where}.notes`, dropped),
    }
    if (rawScene.tension !== undefined && rawScene.tension !== null) {
      if (typeof rawScene.tension !== 'number' || Number.isFinite(rawScene.tension) === false) {
        report(dropped, `${where}.tension 不是有限數字，已當成 0`)
      } else {
        scene.tension = Math.max(0, Math.min(1, rawScene.tension))
      }
    }
    story.scenes.push(scene)
  }

  const rawActive = source.activeSceneId
  if (typeof rawActive === 'string' && rawActive.trim() !== '') {
    const id = safeKey(rawActive)
    if (id !== '' && seen.has(id)) story.activeSceneId = id
    else report(dropped, 'activeSceneId 指到不存在的場景，已清除')
  }
  return { story, dropped }
}

/**
 * 把一幕的「場景欄位」變成 `state.json` 的 patch。
 *
 * ⚠️ 只動 `scene`，**不動角色**：換幕不該把人家的心情、裝備、秘密一起洗掉；
 * 角色狀態是演員自己的連續性。`goal` 寫進 `scene.plot`——那是模型的「劇情走向」，
 * 讓它跟劇本目標一致。
 */
export function sceneStatePatch(scene) {
  const patch = {}
  if (plainObject(scene) === false) return { scene: patch }
  for (const key of ['location', 'time', 'weather', 'mood']) {
    if (typeof scene[key] === 'string' && scene[key] !== '') patch[key] = scene[key]
  }
  if (typeof scene.tension === 'number' && Number.isFinite(scene.tension) === true) patch.tension = scene.tension
  if (typeof scene.goal === 'string' && scene.goal !== '') patch.plot = scene.goal
  return { scene: patch }
}

/**
 * 給模型的「這一幕」摘要。
 *
 * @param story - 已清洗的劇本。
 * @param options.director - true＝裁定者／系統（看得到梗概、節拍、備註）；
 *                           省略＝角色（只知道章節與目標，避免提前知道轉折）。
 * @returns 提示詞片段；沒有作用中的場景時回 `''`（呼叫端就不注入）。
 */
export function storyBrief(story, options) {
  const opts = options !== null && typeof options === 'object' ? options : {}
  const scene = activeStoryScene(story)
  if (scene === null) return ''
  const actor = opts.director === true ? null : scene
  const rows = ['# 這一幕']
  if (story !== null && typeof story === 'object' && typeof story.title === 'string' && story.title !== '') {
    rows.push('故事：' + story.title)
  }
  if (scene.title !== '') rows.push('章節：' + scene.title)
  if (actor !== null) {
    if (scene.goal !== '') rows.push('這一幕的目標：' + scene.goal)
    return rows.join('\n')
  }
  if (typeof story.premise === 'string' && story.premise !== '') rows.push('故事前提：' + story.premise)
  if (scene.summary !== '') rows.push('場景梗概：' + scene.summary)
  if (scene.goal !== '') rows.push('這一幕的目標：' + scene.goal)
  if (scene.location !== '') rows.push('地點：' + scene.location)
  if (scene.beats.length > 0) {
    rows.push('劇情節拍（導演知道就好，不要直接全部說出來）：')
    for (let i = 0; i < scene.beats.length; i += 1) rows.push(`${String(i + 1)}. ${scene.beats[i]}`)
  }
  if (scene.notes !== '') rows.push('導演備註：' + scene.notes)
  return rows.join('\n')
}

/** UI 用的欄位標籤（讓「這個欄位叫什麼」只有一份）。 */
export function storyFieldLabel(field) {
  return SCENE_LABELS[field] !== undefined ? SCENE_LABELS[field] : String(field)
}

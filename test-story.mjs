import assert from 'node:assert/strict'
import {
  STORY_LIMITS,
  activeStoryScene,
  emptyStory,
  normalizeStory,
  sceneStatePatch,
  storyBrief,
  storySceneOf,
} from './lib/story.js'

// 空劇本：讀不到檔案時的形状（呼叫端不要自己編一份）。
assert.deepEqual(emptyStory(), { version: 1, title: '', premise: '', activeSceneId: '', scenes: [], updatedAt: '' })

// 基本清洗：文字 trim／截斷、tension 夾住、壞欄位丟掉。
{
  const { story, dropped } = normalizeStory({
    title: '  雨夜借宿  ',
    premise: '玩家在暴雨中敲開酒館的門。',
    activeSceneId: 's1',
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
        tension: 3,
        beats: ['敲門', '試探', '敲門', ''],
        cast: ['老闆娘', '老闆娘'],
        entry: '門上的銅鈴響了一聲。',
        notes: '老闆娘今天心情不好。',
      },
      { id: 's2', title: '後巷', tension: 'x' },
    ],
  })
  assert.equal(story.title, '雨夜借宿')
  assert.equal(story.activeSceneId, 's1')
  assert.equal(story.scenes.length, 2)
  assert.equal(story.scenes[0].tension, 1, 'tension 要夾在 0–1')
  assert.deepEqual(story.scenes[0].beats, ['敲門', '試探'], '節拍要去重、去空')
  assert.deepEqual(story.scenes[0].cast, ['老闆娘'], '角色要去重')
  assert.equal(story.scenes[1].tension, 0, '壞掉的 tension 當 0')
  assert.ok(dropped.some((one) => one.includes('tension')))
  assert.equal(storySceneOf(story, 's1').title, '進店')
  assert.equal(activeStoryScene(story).id, 's1')
  assert.equal(storySceneOf(story, 'nope'), null)
}

// 重複 id、壞 id、超量、active 指到不存在的場景。
{
  const raw = {
    activeSceneId: 'missing',
    scenes: [
      { id: 'a', title: '一' },
      { id: 'a', title: '重複' },
      { id: 'bad id!', title: '壞' },
      { title: '沒有 id' },
    ],
  }
  const { story, dropped } = normalizeStory(raw)
  assert.equal(story.scenes.length, 1)
  assert.equal(story.activeSceneId, '', 'active 指到不存在的場景要清掉')
  assert.ok(dropped.some((one) => one.includes('重複')))
  assert.ok(dropped.some((one) => one.includes('activeSceneId')))
}

// 上限：場景數、節拍、字數都不會撐爆提示詞。
{
  const scenes = []
  for (let i = 0; i < STORY_LIMITS.scenes + 5; i += 1) scenes.push({ id: 's' + String(i), title: 'x' })
  const { story, dropped } = normalizeStory({ scenes })
  assert.equal(story.scenes.length, STORY_LIMITS.scenes)
  assert.ok(dropped.some((one) => one.includes('場景超過')))
  const long = normalizeStory({
    title: 'x'.repeat(STORY_LIMITS.title + 20),
    scenes: [{ id: 's', title: 'x'.repeat(STORY_LIMITS.title + 20), notes: 'n'.repeat(STORY_LIMITS.notes + 5) }],
  }).story
  assert.equal(long.title.length, STORY_LIMITS.title)
  assert.equal(long.scenes[0].title.length, STORY_LIMITS.title)
  assert.equal(long.scenes[0].notes.length, STORY_LIMITS.notes)
}

// 換幕 patch：只動 scene，goal → scene.plot，不碰角色。
{
  assert.deepEqual(
    sceneStatePatch({ location: '大廳', time: '夜', weather: '', mood: '緊張', tension: 0.6, goal: '找出口' }),
    { scene: { location: '大廳', time: '夜', mood: '緊張', tension: 0.6, plot: '找出口' } },
  )
  assert.deepEqual(sceneStatePatch(null), { scene: {} })
}

// storyBrief：角色只看得到目標；導演看得到梗概、節拍、備註。
{
  const story = normalizeStory({
    title: '雨夜借宿',
    premise: '暴雨之夜',
    activeSceneId: 's1',
    scenes: [
      {
        id: 's1',
        title: '進店',
        summary: '推門而入',
        goal: '說服老闆娘讓你留宿',
        beats: ['敲門', '試探'],
        notes: '老闆娘今天心情不好',
        cast: ['老闆娘'],
      },
    ],
  }).story
  const cast = storyBrief(story)
  assert.ok(cast.includes('這一幕的目標：說服老闆娘讓你留宿'))
  assert.ok(cast.includes('故事：雨夜借宿'))
  assert.equal(cast.includes('敲門'), false, '角色不該提前看到節拍')
  assert.equal(cast.includes('導演備註'), false)
  const director = storyBrief(story, { director: true })
  assert.ok(director.includes('場景梗概：推門而入'))
  assert.ok(director.includes('1. 敲門'))
  assert.ok(director.includes('導演備註：老闆娘今天心情不好'))
  assert.ok(director.includes('故事前提：暴雨之夜'))
  // 沒有作用中的場景 → 不注入。
  assert.equal(storyBrief(emptyStory()), '')
  assert.equal(storyBrief(normalizeStory({ scenes: [{ id: 's1', title: 'x' }] }).story), '')
  // 壞掉的 raw 也不該丟錯。
  assert.equal(normalizeStory(undefined).story.scenes.length, 0)
}

console.log('test-story OK')

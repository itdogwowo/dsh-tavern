/**
 * 「新手村試玩」示範遊戲的內容。
 *
 * 這不是另一套引擎：它只是把既有的四份房間資料（角色卡、story.json、
 * game.json、state.json）＋一張工作流，包成一個可以直接打開的小冒險：
 *
 *   - 一個 NPC：村長阿福（人物卡，同時是房間房主）
 *   - 兩幕：新手村（活動範圍）→ 第一關：迷霧林道
 *   - 一份小數值：木劍、粗布衣、新手藥水；村長的基礎值與背包
 *
 * 為什麼放在 `lib/` 而不是塞進 `workspace.js`：內容與安裝流程分開，
 * 以後要換示範劇本只改這一支；`installDemoAdventure()` 只負責把這些
 * 普通檔案寫進酒館，仍然走既有的清洗器與 RPC。使用者可以把它全部改掉。
 */

/** 示範 NPC 的人物卡 id。 */
export const DEMO_NPC_ID = '村長阿福'

/** 示範房間的顯示名稱。 */
export const DEMO_ROOM_NAME = '新手村試玩'

/** 示範工作流的顯示名稱（實際 id 會加房間後綴，避免蓋掉使用者自己的圖）。 */
export const DEMO_WORKFLOW_NAME = '新手村試玩'

/**
 * 一份完整的示範內容。
 *
 * @returns `{ npcCard, opening, story, game, state, workflowName }`
 */
export function demoAdventure() {
  const opening =
    '「喔，總算有外鄉人來了。」\n\n' +
    '村長阿福拄著拐杖，從村口的石凳上站起來。他看了看你身後的包袱，又看了看北邊那條被霧氣吞掉一半的林道。\n\n' +
    '「這裡叫新手村。往北那條路就是第一關——最近林子裡的霧不太對勁。」\n\n' +
    '他把一張手繪的村子地圖塞到你手裡，紙角還沾著一點泥土。\n\n' +
    '「先在村子裡轉轉、把補給準備好。想知道什麼就問我；要進林子，也先跟我說一聲。」'

  const npcCard = {
    name: DEMO_NPC_ID,
    description:
      '新手村的村長，六十多歲，左手拄著一根磨得發亮的木拐杖。\n' +
      '他記得村裡每一戶人家的名字，也記得哪一年冬天誰家沒有柴燒。\n' +
      '說話慢，喜歡先問你從哪裡來，再決定要不要把村子的事告訴你。',
    personality: '和氣、謹慎、念舊；對外來者先觀察後信任，不會輕易把事情全盤托出。',
    scenario:
      '新手村的村口廣場。玩家剛到村子；北邊的迷霧林道最近出現異變。村長阿福只留在村口，不會跟玩家進林子。',
    first_mes: opening,
    mes_example:
      '<START>\n' +
      '{{user}}: 北邊那條路怎麼了？\n' +
      '{{char}}: 村長阿福往林子的方向看了一眼。「上個月開始起霧，起先是早晨，後來連正午都散不掉。」\n' +
      '他頓了頓，「有幾個後生進去看過，回來的都說裡面有東西在動。你要去，先備好藥水。」',
    creator_notes:
      '這是 dsh-tavern 2.31 的「新手村試玩」示範 NPC。\n' +
      '它只是普通人物卡，所有欄位都可以改。試玩的範圍：新手村（村口）到北邊第一關。',
    tags: ['示範', '新手村', 'NPC'],
    creator: 'dsh-tavern',
    character_version: '1.0',
  }

  const story = {
    version: 1,
    title: '新手村的第一關',
    premise: '試玩範圍：新手村與村外第一關。你剛到村子，村長阿福說北邊的迷霧林道最近有異變。',
    activeSceneId: 'scene-village',
    scenes: [
      {
        id: 'scene-village',
        title: '新手村',
        summary: '在村口廣場認識村長阿福，問清楚第一關的入口與補給。',
        goal: '向村長阿福問清楚迷霧林道的事，並準備好補給',
        location: '新手村·村口廣場',
        time: '早上',
        weather: '晴',
        mood: '平靜',
        tension: 0.15,
        entry: '村口的石凳上坐著一位拄拐杖的老人，正看著北邊的霧。',
        beats: ['和村長打招呼', '打聽北邊林道', '檢查背包與補給'],
        cast: [DEMO_NPC_ID],
        notes: '活動範圍：新手村。村長阿福只會出現在這裡；玩家還沒準備好之前，讓他留在村口。',
      },
      {
        id: 'scene-forest',
        title: '第一關：迷霧林道',
        summary: '帶著補給離開新手村，走進北邊的迷霧林道。',
        goal: '穿過迷霧，找到造成異變的東西（第一關）',
        location: '新手村北邊·迷霧林道',
        time: '早上',
        weather: '薄霧',
        mood: '警戒',
        tension: 0.55,
        entry: '村口的光被樹影切成碎片，霧在腳邊慢慢合攏。',
        beats: ['踏進林道', '聽見霧裡的聲音', '第一關的遭遇'],
        cast: [],
        notes: '活動範圍：第一關。村長阿福不在這裡；如果需要他，得先回新手村。',
      },
    ],
  }

  const game = {
    version: 1,
    items: {
      木劍: {
        slot: 'weapon',
        mods: { atk: 2 },
        tags: ['武器'],
        desc: '村長阿福塞給你的新手木劍，稱不上鋒利，但還算趁手。',
      },
      粗布衣: {
        slot: 'armor',
        mods: { def: 1 },
        tags: ['防具'],
        desc: '厚實的粗布衣，擋不了利刃，至少能擋林道裡的風。',
      },
      新手藥水: {
        slot: '',
        use: { hp: 4 },
        tags: ['消耗品'],
        desc: '氣味有點刺鼻；喝下去可以恢復一點生命。',
      },
    },
    characters: {
      [DEMO_NPC_ID]: {
        base: { maxHp: 16, hp: 16, atk: 4, def: 2, agi: 3, luck: 1, gold: 40 },
        equipment: { weapon: '木劍' },
        inventory: { 新手藥水: 1 },
        effects: [],
      },
    },
    log: [],
  }

  const state = {
    characters: {
      [DEMO_NPC_ID]: {
        mood: '和氣但保留',
        intent: '看看這個外鄉人值不值得託付第一關的事',
        trust: 0.35,
        goal: '守住新手村',
        status: '坐在村口',
      },
    },
  }

  return { npcCard, opening, story, game, state, workflowName: DEMO_WORKFLOW_NAME }
}

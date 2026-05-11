/**
 * 宠物系统 — 水豚噜噜 🐹
 *
 * 风格：简洁 emoji + 文字，类似 Claude Code 的干净 UI
 */

const FACES = {
  normal: [
    '(￣ー￣)',
    '(－‸－)',
    '(￣▽￣*)ゞ',
    '(·_·)',
  ],
  happy: [
    '(◠‿◠)',
    '(＾▽＾)',
    'ヽ(＾▽＾)ノ',
    '(*＾▽＾*)',
  ],
  thinking: [
    '(￣～￣)',
    '(・_・?)',
    '(￣。￣)',
    '(·～·)',
  ],
  sleepy: [
    '(￣ρ￣)',
    '(－_－)zzz',
    '(￣o￣)zzz',
    '(￣▽￣)~z',
  ],
}

const GREETINGS = [
  '噜噜来陪你写测试啦！ 💪',
  '又有新代码要测试了吗？ 🧪',
  '噜噜已经准备好抓 bug 了！ 🐛',
  '今天也要认真写测试哦！ 📝',
]

const PRAISES = [
  '测试通过，噜噜为你骄傲！ 🎉',
  '太棒了！噜噜很开心！ 😊',
  '好厉害，全绿！ 🌟',
]

const COMFORTS = [
  '没关系，噜噜陪你一起修！ 🔧',
  '加油！噜噜相信你！ 💪',
  '噜噜和你一起找原因！ 🔍',
]

const IDLE_TALKS = [
  '噜噜在看你写代码... 👀',
  '噜噜打了个哈欠 😴',
  '噜噜去泡茶了 🍵',
  '噜噜在数代码行数 1、2、3... 🔢',
]

function randomPick(arr) {
  return arr[Math.floor(Math.random() * arr.length)]
}

export function showPetWelcome() {
  const face = randomPick(FACES.normal)
  const greeting = randomPick(GREETINGS)
  console.log(`\n  🐹 水豚噜噜 ${face}`)
  console.log(`  💬 ${greeting}`)
  console.log('')
}

export function getPetFace(mood = 'normal') {
  const faces = FACES[mood] || FACES.normal
  return randomPick(faces)
}

export function getPraise() {
  return randomPick(PRAISES)
}

export function getComfort() {
  return randomPick(COMFORTS)
}

export function getIdleTalk() {
  return randomPick(IDLE_TALKS)
}

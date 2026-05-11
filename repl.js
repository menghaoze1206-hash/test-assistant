/**
 * REPL 交互界面 — 带水豚噜噜
 */
import { createInterface } from 'node:readline'
import { agentLoop } from './agent.js'
import { showPetWelcome, getPraise, getComfort, getPetFace, getIdleTalk } from './utils/pet.js'

export function startREPL(tools, additionalPrompt) {
  // 噜噜欢迎你！
  showPetWelcome()

  let messages = []
  let busy = false

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: '>>> ',
  })

  rl.on('line', async (line) => {
    if (busy) return

    const input = line.trim()
    if (!input) return

    if (input === '/exit') { console.log('噜噜拜拜～'); process.exit(0) }
    if (input === '/help') {
      console.log('\n  /help    帮助\n  /clear   清屏\n  /pet     噜噜的状态\n  /exit    退出\n')
      return
    }
    if (input === '/clear') { console.clear(); return }
    if (input === '/pet') {
      console.log(`  🐹 水豚噜噜 ${getPetFace()}`)
      console.log(`  💬 ${getIdleTalk()}\n`)
      return
    }

    busy = true
    try {
      const { text, iterations, messages: updatedMsgs } = await agentLoop(input, tools, additionalPrompt, messages)
      if (updatedMsgs) messages = updatedMsgs
      console.log(`\n${text}\n`)
      console.log(`─ ${iterations} 轮 ─`)

      // 噜噜的反馈
      const praise = getPraise()
      if (iterations >= 10) {
        console.log(`\n🐹 花了 ${iterations} 轮，${praise}`)
      } else {
        console.log(`\n🐹 ${praise}`)
      }
    } catch (err) {
      console.log(`\n🐹 ${getComfort()}\n错误: ${err.message}`)
    }
    busy = false
    rl.prompt()
  })

  rl.on('SIGINT', () => {
    console.log('\n🐹 噜噜要休息了，下次见～')
    process.exit(0)
  })

  rl.prompt()
}

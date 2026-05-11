import fs from 'fs/promises'
import path from 'path'
import { createInterface } from 'node:readline'

export const writeFileTool = {
  name: 'writeFile',
  description: '创建或覆盖项目中的文件。参数: filePath(路径), content(内容), force(跳过确认)。不传参时返回使用说明。',
  inputSchema: {
    type: 'object',
    properties: {
      filePath: {
        type: 'string',
        description: '要写入的文件路径，相对于项目根目录。不提供此参数时返回使用说明。'
      },
      content: {
        type: 'string',
        description: '要写入的完整文件内容。不提供此参数时返回使用说明。'
      },
      force: {
        type: 'boolean',
        description: '设为 true 跳过确认直接写入（AI 内部使用）'
      }
    }
  },

  async execute(input) {
    if (!input.filePath && !input.content) {
      return `writeFile 使用说明:

writeFile 需要两个参数:
  - filePath: 要写入的文件路径（相对于项目根目录）
  - content: 要写入的完整文件内容

示例:
  { "filePath": "src/__tests__/user.test.js", "content": "import { test } from 'vitest'\\n..." }

请在调用时提供上述两个参数。`
    }
    if (!input.filePath || !input.content) {
      const missing = []
      if (!input.filePath) missing.push('filePath')
      if (!input.content) missing.push('content')
      return `错误: writeFile 缺少参数: ${missing.join(', ')}`
    }
    const cwd = process.cwd()
    const targetPath = path.resolve(cwd, input.filePath)

    if (!targetPath.startsWith(cwd)) {
      return `错误: 不允许在项目目录之外写入文件 (${targetPath})`
    }

    // 显示预览
    const firstLine = input.content.split('\n')[0] || ''
    const lineCount = input.content.split('\n').length
    console.log(`\n📝 ${input.filePath}`)
    console.log(`   ${lineCount} 行, ${input.content.length} 字符`)
    console.log(`   首行: ${firstLine.slice(0, 80)}`)
    console.log('─'.repeat(40))

    // 如果内容不太长，显示完整预览
    if (input.content.length < 2000) {
      console.log(input.content)
      console.log('─'.repeat(40))
    } else {
      console.log(input.content.slice(0, 1000))
      console.log(`\n... （剩余 ${input.content.length - 1000} 字符）`)
      console.log('─'.repeat(40))
      // 显示末尾
      console.log('末尾:')
      console.log(input.content.slice(-300))
      console.log('─'.repeat(40))
    }

    // 确认（30 秒超时自动取消）
    if (!input.force) {
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      let timer
      const answer = await new Promise(resolve => {
        timer = setTimeout(() => {
          rl.close()
          resolve('timeout')
        }, 30000)
        rl.question('确认写入此文件? (Y/n) [30秒超时自动取消]: ', (ans) => {
          clearTimeout(timer)
          rl.close()
          resolve(ans.trim().toLowerCase() || 'y')
        })
      })

      if (answer === 'n' || answer === 'no' || answer === 'N' || answer === 'timeout') {
        if (answer === 'timeout') console.log('  ⏱ 超时，自动取消')
        return '写入已取消'
      }
    } else {
      console.log('  (force 模式，跳过确认)')
    }

    // 写入
    try {
      await fs.mkdir(path.dirname(targetPath), { recursive: true })
      await fs.writeFile(targetPath, input.content, 'utf-8')
      console.log(`  ✓ 已写入 ${input.filePath}`)
      return `成功写入文件: ${input.filePath} (${input.content.length} 字符)`
    } catch (err) {
      return `错误: 写入文件失败 — ${err.message}`
    }
  }
}

import fs from 'fs/promises'
import path from 'path'

export const readFileTool = {
  name: 'readFile',
  description: '读取项目中的文件内容。用于查看源代码、测试文件、配置文件等。',
  inputSchema: {
    type: 'object',
    properties: {
      filePath: {
        type: 'string',
        description: '要读取的文件路径，相对于项目根目录'
      },
      maxLength: {
        type: 'number',
        description: '最大读取字符数，默认 30000'
      }
    },
    required: ['filePath']
  },

  async execute(input) {
    if (!input.filePath) {
      return '错误: readFile 需要 filePath 参数'
    }
    const cwd = process.cwd()
    const targetPath = path.resolve(cwd, input.filePath)
    const maxLen = input.maxLength || 30000

    if (!targetPath.startsWith(cwd)) {
      return `错误: 不允许读取项目目录之外的文件 (${targetPath})`
    }

    try {
      const content = await fs.readFile(targetPath, 'utf-8')
      if (content.length > maxLen) {
        return content.slice(0, maxLen) +
          `\n\n...（文件过长，已截断至 ${maxLen} 字符，全文 ${content.length} 字符）`
      }
      return content
    } catch (err) {
      return `错误: 读取文件失败 — ${err.message}`
    }
  }
}

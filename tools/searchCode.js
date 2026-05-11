import { execSync } from 'child_process'
import fs from 'fs/promises'
import path from 'path'

export const searchCodeTool = {
  name: 'searchCode',
  description: `在项目中搜索源代码。支持按文件类型过滤和上下文行显示。
用于查找函数定义、引用位置、测试文件、配置项等。

优先使用 ripgrep（rg），不存在时使用 grep 回退。`,
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '搜索关键词（支持正则）' },
      filePattern: { type: 'string', description: '文件匹配模式，如 *.ts, *.test.js, "*.{ts,js}"' },
      includeTests: { type: 'boolean', description: '是否包含测试文件，默认 false' },
      maxResults: { type: 'number', description: '最多返回多少行，默认 30' },
      contextLines: { type: 'number', description: '匹配行上下文的行数，默认 2' }
    },
    required: ['query']
  },

  async execute(input) {
    const cwd = process.cwd()
    const query = input.query
    const maxResults = input.maxResults || 30
    const context = input.contextLines ?? 2

    // 构建文件过滤
    let fileFilter = ''
    if (input.filePattern) {
      fileFilter = `--glob "${input.filePattern}"`
    } else if (!input.includeTests) {
      fileFilter = '--glob "!**/__tests__/**" --glob "!*.test.*" --glob "!*.spec.*"'
    }

    // 排除目录
    const excludeDirs = '--glob "!node_modules/**" --glob "!.git/**" --glob "!dist/**" --glob "!build/**"'

    try {
      // 优先使用 ripgrep（更快）
      const hasRg = execSync('which rg 2>/dev/null', { encoding: 'utf-8' }).trim()
      if (hasRg) {
        const rgArgs = [
          'rg', '--no-heading', '--line-number', '-F',
          `-C ${context}`,
          fileFilter,
          excludeDirs,
          `-e ${JSON.stringify(query)}`,
          cwd
        ].filter(Boolean).join(' ')

        const output = execSync(rgArgs, { encoding: 'utf-8', maxBuffer: 1024 * 1024, timeout: 10000 })
        return formatSearchResult(output, query, maxResults)
      }
    } catch { /* ripgrep 不可用或出错，fallback 到 grep */ }

    // fallback: 使用 grep（-F = 固定字符串，防 *.py 等正则错误）
    try {
      const grepCmd = `grep -rn -F ${fileFilter ? `--include="${input.filePattern}"` : '--include="*.ts" --include="*.tsx" --include="*.js" --include="*.jsx" --include="*.py" --include="*.md"'} -C ${context} -e ${JSON.stringify(query)} ${cwd} 2>/dev/null | head -${maxResults + 50}`
      const output = execSync(grepCmd, { encoding: 'utf-8', maxBuffer: 1024 * 1024, timeout: 15000 })
      return formatSearchResult(output, query, maxResults)
    } catch {
      return JSON.stringify({ query, matches: [], totalMatches: 0, message: '未找到匹配结果' })
    }
  }
}

function formatSearchResult(raw, query, maxResults) {
  const lines = raw.split('\n').filter(Boolean)
  const matches = []
  let currentFile = ''

  for (const line of lines) {
    // ripgrep 格式: "path/to/file:line:content" 或 "path/to/file-line-content"
    const match = line.match(/^([^:]+?):(\d+):(.*)/)
    if (match) {
      const file = match[1]
      if (file !== currentFile) {
        currentFile = file
        matches.push({ file, lines: [] })
      }
      if (matches.length > 0) {
        const last = matches[matches.length - 1]
        last.lines.push({ lineNum: parseInt(match[2]), content: match[3] })
      }
    }
  }

  // 按文件裁剪结果
  let totalLines = 0
  const truncated = []
  for (const m of matches) {
    if (totalLines + m.lines.length > maxResults) {
      m.lines = m.lines.slice(0, maxResults - totalLines)
      m.truncated = true
    }
    truncated.push(m)
    totalLines += m.lines.length
    if (totalLines >= maxResults) break
  }

  return JSON.stringify({
    query,
    matches: truncated,
    totalMatches: truncated.reduce((s, m) => s + m.lines.length, 0),
    truncated: totalLines >= maxResults ? `结果过多，仅显示前 ${maxResults} 行` : undefined
  })
}

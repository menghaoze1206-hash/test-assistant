import fs from 'fs/promises'
import path from 'path'

export const analyzeSourceTool = {
  name: 'analyzeSource',
  description: `分析源代码文件，提取函数签名、参数、导入依赖、外部调用等信息。
用于理解一个模块的接口和依赖，辅助生成精准的测试和 mock。

分析结果包含：
- 导出的函数/变量/类及其参数
- 导入依赖（区分内部模块和外部包）
- 需要 mock 的外部调用（HTTP、DB、文件系统、定时器等）`,
  inputSchema: {
    type: 'object',
    properties: {
      filePath: {
        type: 'string',
        description: '要分析的源文件路径'
      }
    },
    required: ['filePath']
  },

  async execute(input) {
    const cwd = process.cwd()
    const targetPath = path.resolve(cwd, input.filePath)

    if (!targetPath.startsWith(cwd)) {
      return JSON.stringify({ error: '不允许读取项目目录之外的文件' })
    }

    try {
      const code = await fs.readFile(targetPath, 'utf-8')
      const analysis = analyzeCode(code, input.filePath)
      return JSON.stringify(analysis, null, 2)
    } catch (err) {
      return JSON.stringify({ error: `读取文件失败: ${err.message}` })
    }
  }
}

function analyzeCode(code, filePath) {
  const isPython = filePath.endsWith('.py')
  const result = {
    file: filePath,
    language: isPython ? 'python' : 'javascript',
    exports: [],
    imports: [],
    externalCalls: [],
    testTechniques: [],
    hasAsync: false,
    totalLines: code.split('\n').length
  }

  // ─── 导入分析 ───────────────────────────────────

  if (isPython) {
    // import module / from module import name
    const pyImportRegex = /^(?:from\s+(\S+)\s+)?import\s+(.+)$/gm
    let match
    while ((match = pyImportRegex.exec(code)) !== null) {
      const sourcePart = match[1]
      const namesPart = match[2].trim()
      if (sourcePart) {
        // from X import a, b, c
        const isExternal = !sourcePart.startsWith('.')
        const names = namesPart.split(',').map(s => s.split(/\s+as\s+/)[0].trim()).filter(Boolean)
        result.imports.push({ source: sourcePart, names, isExternal })
      } else {
        // import X / import X as Y / import a, b
        const firstModule = namesPart.split(/\s+as\s+/)[0].split(',')[0].trim()
        const isExternal = !firstModule.startsWith('.')
        result.imports.push({ source: firstModule, names: [firstModule], isExternal })
      }
    }
  } else {
    // JS/TS import
    const importRegex = /import\s+(?:(?:(\{[^}]*\})\s+from\s+)|(?:\*\s+as\s+(\w+)\s+from\s+)|(\w+)\s+from\s+)?['"]([^'"]+)['"]/g
    let match
    while ((match = importRegex.exec(code)) !== null) {
      const source = match[4]
      if (!source) continue
      const isExternal = !source.startsWith('.') && !source.startsWith('/')
      const names = match[1] ? match[1].replace(/[{}]/g, '').split(',').map(s => s.trim()).filter(Boolean)
        : match[2] ? [match[2]]
        : match[3] ? [match[3]]
        : ['*']
      result.imports.push({ source, names, isExternal })
    }

    // require() calls
    const requireRegex = /(?:const|let|var)\s+(\w+)\s*=\s*require\(['"]([^'"]+)['"]\)/g
    while ((match = requireRegex.exec(code)) !== null) {
      const isExternal = !match[2].startsWith('.') && !match[2].startsWith('/')
      result.imports.push({ source: match[2], names: [match[1]], isExternal })
    }
  }

  // ─── 导出分析 ───────────────────────────────────

  if (isPython) {
    // def function_name(params[: type]) [-> type]:
    // 兼容: def f(a, b: str) -> list[X]:
    const pyFuncRegex = /^(?:async\s+)?def\s+(\w+)\s*\(([^)]*)\)\s*(?:->.*)?:/gm
    let match
    while ((match = pyFuncRegex.exec(code)) !== null) {
      const params = match[2].split(',').map(p => {
        const trimmed = p.trim()
        const hasDefault = trimmed.includes('=')
        return {
          name: trimmed.replace(/\s*=.*$/, '').replace(/:.*$/, '').trim(),
          hasDefault
        }
      }).filter(p => p.name)

      // 跳过私有方法（_前缀）和魔术方法
      if (match[1].startsWith('__') && match[1].endsWith('__')) continue

      // 检查缩进：顶层函数是 exports，类方法是 methods
      const lineStart = code.lastIndexOf('\n', match.index) + 1
      const indent = match.index - lineStart
      result.exports.push({
        name: match[1],
        type: indent === 0 ? 'function' : 'method',
        defaultExport: false,
        params,
        isPrivate: match[1].startsWith('_'),
        isAsync: code.slice(match.index, match.index + 10).includes('async')
      })
      if (match[3] && !result.exports.find(e => e.name === match[3])) {
        result.exports.push({ name: match[3], type: 're-export', defaultExport: false, params: [] })
      }
    }

    // class ClassName: / class ClassName(Parent):
    const pyClassRegex = /^class\s+(\w+)\s*(?:\([^)]*\))?\s*:/gm
    while ((match = pyClassRegex.exec(code)) !== null) {
      result.exports.push({
        name: match[1],
        type: 'class',
        defaultExport: false,
        params: []
      })
    }

    // 顶层赋值（constants, 函数引用等）
    const pyTopAssignRegex = /^(\w+)\s*=\s*(.+)$/gm
    while ((match = pyTopAssignRegex.exec(code)) !== null) {
      const lineStart = code.lastIndexOf('\n', match.index) + 1
      const indent = match.index - lineStart
      if (indent === 0 && !match[1].startsWith('_')) {
        if (!result.exports.find(e => e.name === match[1])) {
          result.exports.push({
            name: match[1],
            type: 'variable',
            defaultExport: false,
            params: []
          })
        }
      }
    }
  } else {
    // JS/TS: export [async] function name(params) { ... }
    const exportFuncRegex = /export\s+(?:default\s+)?(?:async\s+)?function\s+(\w+)\s*\(([^)]*)\)/g
    let match
    while ((match = exportFuncRegex.exec(code)) !== null) {
      const params = match[2].split(',').map(p => {
        const trimmed = p.trim()
        const hasDefault = trimmed.includes('=')
        return {
          name: trimmed.replace(/\s*=.+$/, '').replace(/:.*$/, '').trim(),
          hasDefault
        }
      }).filter(p => p.name)
      result.exports.push({
        name: match[1],
        type: 'function',
        defaultExport: code.slice(match.index - 7, match.index).includes('default'),
        params
      })
    }

    // export const name = (params) => { ... }
    const exportArrowRegex = /export\s+(?:default\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*(?::[^{]+)?\s*=>/g
    while ((match = exportArrowRegex.exec(code)) !== null) {
      const params = match[2].split(',').map(p => ({
        name: p.trim().replace(/:.*$/, '').replace(/\s*=.*$/, '').trim(),
        hasDefault: p.includes('=')
      })).filter(p => p.name)
      result.exports.push({
        name: match[1],
        type: 'arrow-function',
        defaultExport: code.slice(match.index - 7, match.index).includes('default'),
        params
      })
    }

    // export class Name { ... }
    const exportClassRegex = /export\s+(?:default\s+)?class\s+(\w+)/g
    while ((match = exportClassRegex.exec(code)) !== null) {
      result.exports.push({
        name: match[1],
        type: 'class',
        defaultExport: code.slice(match.index - 7, match.index).includes('default'),
        params: []
      })
    }

    // export { name1, name2 }
    const exportListRegex = /export\s+\{([^}]+)\}/g
    while ((match = exportListRegex.exec(code)) !== null) {
      const names = match[1].split(',').map(s => s.trim().replace(/\s+as\s+\w+$/, '')).filter(Boolean)
      for (const name of names) {
        if (!result.exports.find(e => e.name === name)) {
          result.exports.push({ name, type: 're-export', defaultExport: false, params: [] })
        }
      }
    }

    // export default ...
    if (/export\s+default\s+(?!function|const|let|var|class)/.test(code)) {
      const defaultMatch = code.match(/export\s+default\s+(\w+)/)
      if (defaultMatch && !result.exports.find(e => e.name === defaultMatch[1])) {
        result.exports.push({ name: defaultMatch[1], type: 'default', defaultExport: true, params: [] })
      }
    }
  }

  // ─── 异步检测 ───────────────────────────────────

  result.hasAsync = /async\s+|Promise\.|await\s+/.test(code) ||
    /asyncio\.|async def|await\b/.test(code)

  // ─── 外部调用分析 ───────────────────────────────

  if (/\bfetch\s*\(/.test(code)) {
    result.externalCalls.push({ type: 'http', detail: 'fetch() 调用 — 需要 mock global.fetch' })
  }
  if (/\brequests\.(get|post|put|delete|patch)\s*\(/.test(code)) {
    result.externalCalls.push({ type: 'http', detail: 'requests 库调用 — 在测试中 mock requests' })
  }
  if (/\bhttpx\./.test(code)) {
    result.externalCalls.push({ type: 'http', detail: 'httpx 调用 — 需要 mock httpx' })
  }

  const httpLibs = ['axios', 'got', 'superagent', 'node-fetch', 'ky', 'requests', 'httpx']
  for (const lib of httpLibs) {
    if (result.imports.some(i => i.source === lib || i.source.startsWith(`${lib}/`) || i.source === lib)) {
      result.externalCalls.push({ type: 'http', detail: `使用 "${lib}" — 需要 mock 该库` })
    }
  }

  if (/\bsetTimeout\b/.test(code)) result.externalCalls.push({ type: 'timer', detail: 'setTimeout — 需要 vi.useFakeTimers() 或 pytest-mock' })
  if (/\bsetInterval\b/.test(code)) result.externalCalls.push({ type: 'timer', detail: 'setInterval — 需要 vi.useFakeTimers()' })

  if (/\bDate\b/.test(code) && !result.imports.some(i => i.source === 'date-fns' || i.source === 'dayjs' || i.source === 'moment')) {
    result.externalCalls.push({ type: 'date', detail: 'Date 使用 — 需要 vi.useFakeTimers() 或 mock Date' })
  }
  if (/\bdatetime\.now|datetime\.today/.test(code)) {
    result.externalCalls.push({ type: 'date', detail: 'datetime.now() — 需要 mock datetime' })
  }

  if (/\blocalStorage\b/.test(code)) result.externalCalls.push({ type: 'storage', detail: 'localStorage — 需要 mock' })
  if (/\bsessionStorage\b/.test(code)) result.externalCalls.push({ type: 'storage', detail: 'sessionStorage — 需要 mock' })

  if (/\bprocess\.env\b/.test(code)) result.externalCalls.push({ type: 'env', detail: 'process.env — 在测试中设置环境变量' })
  if (/\bos\.environ\b/.test(code)) result.externalCalls.push({ type: 'env', detail: 'os.environ — 在测试中用 monkeypatch.setenv()' })

  const dbPatterns = [/db\./, /prisma\./, /knex\./, /mongoose\./, /sequelize\./, /redis\./, /query\(/, /cursor\./, /session\.execute/]
  for (const pattern of dbPatterns) {
    if (pattern.test(code)) {
      result.externalCalls.push({ type: 'database', detail: '检测到数据库调用 — 需要 mock' })
      break
    }
  }

  if (/\.(readFile|writeFile|appendFile|unlink|mkdir)\s*\(/.test(code) || /fs\./.test(code) || /os\./.test(code)) {
    result.externalCalls.push({ type: 'filesystem', detail: '文件系统操作 — 需要 mock' })
  }
  if (/\bsubprocess\./.test(code)) {
    result.externalCalls.push({ type: 'subprocess', detail: 'subprocess 调用 — 需要 mock' })
  }

  if (/\bMath\.random\b/.test(code)) result.externalCalls.push({ type: 'random', detail: 'Math.random() — 需要 mock 或使用 seed' })
  if (/\brandom\.(random|randint|choice|shuffle)\b/.test(code)) result.externalCalls.push({ type: 'random', detail: 'random 模块 — 需要 mock 或固定 seed' })
  if (/\bMath\.floor\b|\bMath\.ceil\b|\bMath\.round\b/.test(code)) result.externalCalls.push({ type: 'math', detail: 'Math 方法 — 如果涉及浮点精度需要 toBeCloseTo' })

  // ─── 测试技术建议 ───────────────────────────────

  if (code.includes('throw') || code.includes('raise ')) {
    result.testTechniques.push('异常路径测试 — 验证错误处理')
  }
  if (result.hasAsync) {
    result.testTechniques.push(isPython
      ? '异步测试 — 使用 pytest.mark.asyncio'
      : '异步测试 — 使用 async/await + resolves/rejects')
  }
  if (result.externalCalls.some(c => c.type === 'timer')) {
    result.testTechniques.push('定时器测试 — mock 定时器')
  }
  if (result.externalCalls.some(c => c.type === 'http')) {
    result.testTechniques.push(isPython
      ? 'HTTP Mock — 使用 requests-mock 或 responses 库'
      : 'HTTP Mock — 使用 vi.fn() mock fetch')
  }
  if (result.exports.some(e => 'params' in e && e.params && e.params.some(p => p.hasDefault))) {
    result.testTechniques.push('默认参数测试 — 验证不传参时的默认值行为')
  }
  if (result.exports.some(e => 'params' in e && e.params && e.params.length > 1)) {
    result.testTechniques.push('参数组合测试 — 多个参数组合的边界条件')
  }
  if (result.externalCalls.some(c => c.type === 'filesystem')) {
    result.testTechniques.push(isPython ? '文件系统测试 — 使用 tmp_path fixture 或 mock' : '文件系统测试 — mock fs 模块')
  }
  if (result.externalCalls.some(c => c.type === 'subprocess')) {
    result.testTechniques.push('子进程测试 — 使用 pytest-subprocess 或 mock subprocess')
  }
  if (/\b(isNaN|typeof|instanceof|=== null|=== undefined)\b/.test(code) || /\bNone\b/.test(code)) {
    result.testTechniques.push('类型守卫测试 — 验证无效输入类型时的错误处理')
  }
  if (code.includes('if ') && code.includes('else')) {
    result.testTechniques.push('分支覆盖 — 确保所有 if/else 分支被覆盖')
  }
  if (/\b@(pytest\.)?fixture\b/.test(code)) {
    result.testTechniques.push('Fixture 测试 — 验证 fixture 的正确使用')
  }

  return result
}

import fs from 'fs/promises'
import { accessSync, existsSync, statSync } from 'fs'
import path from 'path'

export const traceDependencyTool = {
  name: 'traceDependency',
  description: `沿着 import 链递归分析一个源文件的依赖关系。
返回完整的依赖树，区分"外部包（需要 mock）"和"内部模块（可直接导入）"。

用于：
- 理解一个模块需要 mock 哪些依赖
- 判断能否直接导入内部模块而不是 mock 它
- 生成更精准的测试 mock 策略`,
  inputSchema: {
    type: 'object',
    properties: {
      filePath: {
        type: 'string',
        description: '要追踪的源文件路径'
      },
      maxDepth: {
        type: 'number',
        description: '最大递归深度，默认 5，防止循环依赖'
      }
    },
    required: ['filePath']
  },

  async execute(input) {
    const cwd = process.cwd()
    const maxDepth = input.maxDepth || 5
    const targetPath = path.resolve(cwd, input.filePath)

    if (!targetPath.startsWith(cwd)) {
      return JSON.stringify({ error: '不允许读取项目目录之外的文件' })
    }

    try {
      const tree = await traceFile(targetPath, cwd, 0, maxDepth, new Set())
      return JSON.stringify(tree, null, 2)
    } catch (err) {
      return JSON.stringify({ error: `追踪失败: ${err.message}` })
    }
  }
}

async function traceFile(filePath, projectRoot, depth, maxDepth, visited) {
  if (depth > maxDepth) {
    return { file: filePath, truncated: true, reason: '超过最大递归深度' }
  }

  // 规范化路径
  const resolved = path.resolve(projectRoot, filePath)
  if (visited.has(resolved)) {
    return { file: path.relative(projectRoot, resolved), cycle: true }
  }
  visited.add(resolved)

  const relativePath = path.relative(projectRoot, resolved)
  const isExternal = !resolved.startsWith(projectRoot)

  let code
  try {
    code = await fs.readFile(resolved, 'utf-8')
  } catch {
    return {
      file: relativePath,
      error: '文件不存在或无法读取',
      isExternal
    }
  }

  const isPython = resolved.endsWith('.py')
  const imports = extractImports(code, isPython, relativePath)

  // 递归分析子依赖
  const children = []
  for (const imp of imports) {
    const childPath = resolveImportPath(imp.source, resolved, projectRoot, isPython)

    if (!childPath) {
      // 外部包，无法追踪
      children.push({
        source: imp.source,
        names: imp.names,
        file: imp.source,
        isExternal: true,
        suggestion: imp.isExternal ? `需要 mock: vi.mock('${imp.source}') 或 unittest.mock.patch()` : undefined
      })
      continue
    }

    if (visited.has(childPath)) {
      children.push({
        source: imp.source,
        names: imp.names,
        file: path.relative(projectRoot, childPath),
        cycle: true
      })
      continue
    }

    // 递归
    const childResult = await traceFile(childPath, projectRoot, depth + 1, maxDepth, visited)
    childResult.source = imp.source
    childResult.names = imp.names
    children.push(childResult)
  }

  const result = {
    file: relativePath,
    isExternal: false,
    imports: children,
    totalExternalDeps: countExternal(children),
    totalInternalModules: children.filter(c => !c.isExternal && !c.cycle && !c.error).length
  }

  // 简要 mock 建议（只在顶层返回）
  if (depth === 0) {
    const mockList = collectMockSuggestions(children, projectRoot, isPython)
    result.mockStrategy = mockList.length > 0 ? mockList : undefined
  }

  return result
}

// ─── 导入提取（轻量版，不依赖 analyzeSource） ────────

function extractImports(code, isPython, relativePath) {
  const imports = []

  if (isPython) {
    // from X import a, b
    const fromRegex = /^from\s+(\S+)\s+import\s+(.+)$/gm
    let match
    while ((match = fromRegex.exec(code)) !== null) {
      const source = match[1]
      const names = match[2].split(',').map(s => s.split(/\s+as\s+/)[0].trim()).filter(Boolean)
      imports.push({
        source,
        names,
        isExternal: !source.startsWith('.') && !relativePath.startsWith('tests/') || false
      })
    }

    // import X / import X as Y
    const importRegex = /^import\s+(.+)$/gm
    while ((match = importRegex.exec(code)) !== null) {
      const modules = match[1].split(',')
      for (const mod of modules) {
        const name = mod.split(/\s+as\s+/)[0].trim()
        imports.push({
          source: name,
          names: [name],
          isExternal: !name.startsWith('.')
        })
      }
    }
  } else {
    // ES import
    const esImport = /import\s+(?:\{[^}]*\}\s+from\s+|\*\s+as\s+\w+\s+from\s+|\w+\s+from\s+)?['"]([^'"]+)['"]/g
    while ((match = esImport.exec(code)) !== null) {
      const source = match[1]
      imports.push({
        source,
        names: [],
        isExternal: !source.startsWith('.') && !source.startsWith('/')
      })
    }

    // require
    const requireRe = /require\(['"]([^'"]+)['"]\)/g
    while ((match = requireRe.exec(code)) !== null) {
      if (!imports.find(i => i.source === match[1])) {
        imports.push({
          source: match[1],
          names: [],
          isExternal: !match[1].startsWith('.') && !match[1].startsWith('/')
        })
      }
    }
  }

  return imports
}

// ─── 导入路径解析 ─────────────────────────────────

function resolveImportPath(source, currentFile, projectRoot, isPython) {
  if (isPython) {
    if (source.startsWith('.')) {
      // 相对导入: .module, ..module
      let dir = path.dirname(currentFile)
      const parts = source.replace(/^\.+/, '').split('/')
      const dotCount = source.match(/^\.+/)?.[0]?.length || 0
      for (let i = 1; i < dotCount; i++) dir = path.dirname(dir)

      const lastPart = parts[0] || source.replace(/^\.+/, '')
      const pyFile = path.join(dir, lastPart + '.py')
      const initFile = path.join(dir, lastPart, '__init__.py')
      try { accessSync(pyFile); return pyFile } catch { /* */ }
      try { accessSync(initFile); return initFile } catch { /* */ }
      return null
    }

    // 绝对导入: 尝试从 projectRoot 解析
    const asPath = source.replace(/\./g, '/')
    const variants = [
      path.join(projectRoot, asPath + '.py'),
      path.join(projectRoot, asPath, '__init__.py'),
      path.join(path.dirname(currentFile), asPath + '.py'),
      path.join(path.dirname(currentFile), asPath, '__init__.py'),
    ]

    for (const v of variants) {
      try { accessSync(v); return v } catch { /* */ }
    }

    return null // 外部包或标准库
  } else {
    if (!source.startsWith('.')) return null

    const dir = path.dirname(currentFile)
    const rel = path.resolve(dir, source)
    const exts = ['.ts', '.tsx', '.js', '.mjs', '.jsx']
    const variants = []

    // 先尝试精确路径
    if (existsSync(rel) && !statSync(rel).isDirectory()) return rel

    // 尝试加扩展名
    for (const ext of exts) { variants.push(rel + ext) }
    variants.push(path.join(rel, 'index.ts'), path.join(rel, 'index.tsx'), path.join(rel, 'index.js'))

    for (const v of variants) {
      try { accessSync(v); return v } catch { /* */ }
    }
    return null
  }
}

// ─── 工具函数 ─────────────────────────────────────

function countExternal(imports) {
  let count = 0
  for (const imp of imports) {
    if (imp.isExternal) count++
    if (imp.imports) count += countExternal(imp.imports)
  }
  return count
}

function collectMockSuggestions(imports, projectRoot, isPython) {
  const suggestions = []
  for (const imp of imports) {
    if (imp.isExternal) {
      const mockHow = isPython
        ? `unittest.mock.patch('${imp.source}')`
        : `vi.mock('${imp.source}')`
      suggestions.push({ dependency: imp.source, mockHow })
    }
    if (imp.imports) {
      suggestions.push(...collectMockSuggestions(imp.imports, projectRoot, isPython))
    }
  }
  return suggestions
}

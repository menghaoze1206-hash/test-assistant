import fs from 'fs/promises'
import path from 'path'

export const generateMockTool = {
  name: 'generateMock',
  description: `分析一个源文件并生成对应的 mock 样板代码。
自动识别需要 mock 的外部依赖，根据项目类型生成对应格式：
- Python: unittest.mock.patch()
- JS/TS: vi.mock() / vi.fn()

只能与 analyzeSource 配合使用：先用 analyzeSource 分析，再把结果传给此工具。`,
  inputSchema: {
    type: 'object',
    properties: {
      filePath: {
        type: 'string',
        description: '需要生成 mock 的源文件路径'
      },
      analyzeResult: {
        type: 'string',
        description: '（可选）如果已运行过 analyzeSource，直接把它的 JSON 结果传进来，避免重复分析'
      }
    }
  },

  async execute(input) {
    const cwd = process.cwd()
    let analysis

    if (input.analyzeResult) {
      try {
        analysis = typeof input.analyzeResult === 'string'
          ? JSON.parse(input.analyzeResult)
          : input.analyzeResult
      } catch {
        return JSON.stringify({ error: 'analyzeResult 格式错误，需要是有效的 JSON' })
      }
    } else if (input.filePath) {
      const targetPath = path.resolve(cwd, input.filePath)
      try {
        const code = await fs.readFile(targetPath, 'utf-8')
        // Dynamic import to avoid code duplication
        const { analyzeSourceTool } = await import('./analyzeSource.js')
        const result = await analyzeSourceTool.execute({ filePath: input.filePath })
        analysis = JSON.parse(result)
      } catch (err) {
        return JSON.stringify({ error: `分析失败: ${err.message}` })
      }
    } else {
      return JSON.stringify({ error: '需要提供 filePath 或 analyzeResult' })
    }

    if (analysis.error) {
      return JSON.stringify(analysis)
    }

    const mockCode = generateMockFromAnalysis(analysis)
    return JSON.stringify({
      file: analysis.file,
      mockSetup: mockCode,
      tips: analysis.testTechniques,
      externalCalls: analysis.externalCalls
    }, null, 2)
  }
}

function generateMockFromAnalysis(analysis) {
  const isPy = analysis.language === 'python'
  const lines = []
  const usedMocks = new Set()

  // ─── 导入语句 ────────────────────────────────

  if (isPy) {
    lines.push('from unittest.mock import MagicMock, patch')
  } else {
    lines.push("import { vi } from 'vitest'")
  }
  lines.push('')

  // ─── 外部依赖 mock ─────────────────────────────

  for (const imp of analysis.imports) {
    if (!imp.isExternal) continue
    if (usedMocks.has(imp.source)) continue
    usedMocks.add(imp.source)

    if (isPy) {
      // Python: patch('module.name') at module level
      lines.push(`# ${imp.source} — 外部依赖`)
      const names = imp.names.length > 0 ? imp.names.join(', ') : imp.source
      lines.push(`# 在测试中用: @patch('module_using_it.${imp.source}') 或 with patch('module_using_it.${imp.source}'):`)
      lines.push('')
    } else {
      // JS/TS: 对于 HTTP 库，自动 mock 常用的方法
      if (['axios', 'got', 'superagent'].includes(imp.source)) {
        lines.push(`vi.mock('${imp.source}', () => ({`)
        if (imp.source === 'axios') {
          lines.push(`  default: {`)
          lines.push(`    get: vi.fn(),`)
          lines.push(`    post: vi.fn(),`)
          lines.push(`    put: vi.fn(),`)
          lines.push(`    delete: vi.fn(),`)
          lines.push(`    create: vi.fn(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }))`)
          lines.push(`  }`)
        } else {
          lines.push(`  get: vi.fn(),`)
          lines.push(`  post: vi.fn(),`)
          lines.push(`  put: vi.fn(),`)
          lines.push(`  delete: vi.fn()`)
        }
        lines.push(`}))`)
      } else {
        lines.push(`vi.mock('${imp.source}')`)
      }
      lines.push('')
    }
  }

  // ─── subprocess mock ──────────────────────────

  if (isPy && analysis.externalCalls.some(c => c.type === 'subprocess')) {
    lines.push(`# subprocess — mock run_git 中的 subprocess.run 调用`)
    lines.push(`mock_run = MagicMock()`)
    lines.push(`mock_run.stdout = "mocked output"`)
    lines.push(`mock_run.returncode = 0`)
    lines.push('')
  }

  // ─── HTTP mock ────────────────────────────────

  if (analysis.externalCalls.some(c => c.type === 'http')) {
    if (isPy) {
      lines.push(`# Mock HTTP 请求`)
      lines.push(`mock_response = MagicMock()`)
      lines.push(`mock_response.read.return_value = b'{"key": "value"}'`)
      lines.push(`mock_response.__enter__.return_value = mock_response`)
      lines.push('')
    } else {
      lines.push(`// Mock global.fetch`)
      lines.push(`const mockFetch = vi.fn()`)
      lines.push(`beforeEach(() => { global.fetch = mockFetch })`)
      lines.push(`afterEach(() => { vi.restoreAllMocks() })`)
      lines.push('')
    }
  }

  // ─── 定时器 mock ──────────────────────────────

  if (analysis.externalCalls.some(c => c.type === 'timer')) {
    if (isPy) {
      lines.push(`# Mock 定时器 — 使用 unittest.mock`)
      lines.push(`# from unittest.mock import patch`)
      lines.push(`# with patch('module.time.sleep'): ...`)
      lines.push('')
    } else {
      lines.push(`// Mock 定时器`)
      lines.push(`beforeEach(() => { vi.useFakeTimers() })`)
      lines.push(`afterEach(() => { vi.useRealTimers() })`)
      lines.push('')
    }
  }

  // ─── 日期 mock ─────────────────────────────────

  if (analysis.externalCalls.some(c => c.type === 'date')) {
    if (isPy) {
      lines.push(`# Mock datetime — 使用 unittest.mock`)
      lines.push(`mock_datetime = MagicMock()`)
      lines.push(`mock_datetime.now.return_value = datetime(2024, 6, 15, 10, 0, 0)`)
      lines.push('# 在测试中用: @patch("module_using_it.datetime")\n')
    } else {
      lines.push(`// Mock Date`)
      lines.push(`const mockDate = new Date('2024-06-15T10:00:00Z')`)
      lines.push(`beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(mockDate) })`)
      lines.push(`afterEach(() => { vi.useRealTimers() })`)
      lines.push('')
    }
  }

  // ─── 环境变量 mock ────────────────────────────

  if (analysis.externalCalls.some(c => c.type === 'env')) {
    if (isPy) {
      lines.push(`# Mock 环境变量 — 使用 monkeypatch fixture`)
      lines.push(`# def test_something(monkeypatch):`)
      lines.push(`#     monkeypatch.setenv("MY_VAR", "test-value")`)
      lines.push('')
    } else {
      lines.push(`process.env.MY_VAR = 'test-value'`)
      lines.push('')
    }
  }

  // ─── Math.random mock ─────────────────────────

  if (analysis.externalCalls.some(c => c.type === 'random')) {
    if (isPy) {
      lines.push(`# Mock random`)
      lines.push(`# 在测试中用: monkeypatch.setattr('module.random.randint', lambda *a: 42)`)
      lines.push('')
    } else {
      lines.push(`beforeEach(() => { vi.spyOn(Math, 'random').mockReturnValue(0.5) })`)
      lines.push(`afterEach(() => { vi.restoreAllMocks() })`)
      lines.push('')
    }
  }

  // ─── 文件系统 mock ────────────────────────────

  if (analysis.externalCalls.some(c => c.type === 'filesystem')) {
    if (isPy) {
      lines.push(`# Mock 文件系统 — 使用 tmp_path fixture 或 monkeypatch`)
      lines.push(`# def test_with_file(tmp_path):`)
      lines.push(`#     f = tmp_path / "test.txt"`)
      lines.push(`#     f.write_text("data")`)
      lines.push('')
    } else {
      lines.push(`vi.mock('fs', () => ({ promises: { readFile: vi.fn(), writeFile: vi.fn() } }))`)
      lines.push('')
    }
  }

  if (lines.length <= 1) {
    lines.push(isPy
      ? '# 此模块没有检测到需要 mock 的外部依赖'
      : '// 此模块没有检测到需要 mock 的外部依赖')
  }

  return lines.join('\n')
}

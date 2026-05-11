import { execSync } from 'child_process'
import fs from 'fs/promises'
import path from 'path'

export const runTestTool = {
  name: 'runTest',
  description: `运行项目中的测试。自动探测 vitest/jest/pytest/go 并运行。
返回结构化的测试结果，包含每个用例的 pass/fail 状态和错误信息。

用法:
  - 不传参数: 运行全部测试
  - filePath: 只运行指定文件或目录
  - coverage: 设为 true 时运行覆盖率分析`,
  inputSchema: {
    type: 'object',
    properties: {
      filePath: { type: 'string', description: '指定运行的测试文件或目录（可选）' },
      timeout: { type: 'number', description: '超时时间（毫秒），默认 120000' },
      coverage: { type: 'boolean', description: '是否运行覆盖率分析' }
    }
  },

  async execute(input) {
    const cwd = process.cwd()
    const timeout = input.timeout || 120000
    const fileArg = input.filePath || ''
    const withCoverage = input.coverage || false

    const { framework, cwd: testCwd } = await detectFramework(cwd)
    const cmd = buildTestCommand(framework, fileArg, withCoverage)

    try {
      const stdout = execSync(cmd, {
        cwd: testCwd,
        timeout,
        encoding: 'utf-8',
        maxBuffer: 10 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      return JSON.stringify(parseOutput(framework, stdout, '', null))
    } catch (err) {
      return JSON.stringify(parseOutput(framework, err.stdout || '', err.stderr || '', err.message))
    }
  }
}

// ─── 框架探测 ───────────────────────────────────────

async function detectFramework(cwd) {
  const searchPaths = [cwd]
  try {
    const entries = await fs.readdir(cwd, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
        searchPaths.push(path.join(cwd, entry.name))
      }
    }
  } catch { /* */ }

  for (const dir of searchPaths) {
    try {
      const pkgContent = await fs.readFile(path.join(dir, 'package.json'), 'utf-8')
      const pkg = JSON.parse(pkgContent)
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies }
      if (allDeps.vitest) return { framework: 'vitest', cwd: dir }
      if (allDeps.jest) return { framework: 'jest', cwd: dir }
      if (allDeps.mocha) return { framework: 'mocha', cwd: dir }
    } catch { /* */ }
  }

  try { await fs.access(path.join(cwd, 'go.mod')); return { framework: 'go', cwd } } catch { /* */ }
  try { await fs.access(path.join(cwd, 'pytest.ini')); return { framework: 'pytest', cwd } } catch { /* */ }
  try {
    const content = await fs.readFile(path.join(cwd, 'pyproject.toml'), 'utf-8')
    if (content.includes('[tool.pytest') || content.includes('pytest')) {
      return { framework: 'pytest', cwd }
    }
  } catch { /* */ }

  // 兜底：检查 python -m pytest 是否可用
  try {
    execSync('python -m pytest --version 2>/dev/null', { encoding: 'utf-8', timeout: 5000 })
    return { framework: 'pytest', cwd }
  } catch { /* */ }

  return { framework: 'npm-test', cwd }
}

function buildTestCommand(framework, fileArg, coverage) {
  const cov = coverage ? ' --coverage' : ''
  switch (framework) {
    case 'vitest': return `npx vitest run ${fileArg} --reporter=verbose${cov} 2>&1`
    case 'jest':   return `npx jest ${fileArg} --verbose${cov} 2>&1`
    case 'mocha':  return `npx mocha ${fileArg} 2>&1`
    case 'pytest': return `python -m pytest ${fileArg} -v${cov ? ' --cov' : ''} 2>&1`
    case 'go':     return `go test ${fileArg} ./...${cov ? ' -cover' : ''} 2>&1`
    default:       return `npm test 2>&1`
  }
}

// ─── 结构化输出解析 ─────────────────────────────────

function parseOutput(framework, stdout, stderr, errorMsg) {
  const raw = (stdout + '\n' + (stderr || '') + '\n' + (errorMsg || '')).trim()
  const lines = (stdout || '').split('\n')

  const parsers = {
    vitest: parseVitest,
    jest: parseJest,
    pytest: parsePytest,
    mocha: parseBasic,
    go: parseBasic,
    'npm-test': parseBasic
  }

  const parser = parsers[framework] || parseBasic
  const result = parser(lines, stdout, stderr, errorMsg)
  result.framework = framework
  result.rawOutput = raw
  return result
}

// ─── Vitest 解析器 ─────────────────────────────────

function parseVitest(lines) {
  const tests = []
  const testFiles = []
  let summary = { passed: 0, failed: 0, total: 0 }
  let currentError = ''

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // 测试文件状态行: "✓ src/__tests__/user.test.js (67ms)"
    const fileMatch = line.match(/^\s*(✓|✗|×)\s+(.+\.(test|spec)\.[a-z]+)/)
    if (fileMatch) {
      testFiles.push({
        file: fileMatch[2],
        status: fileMatch[1] === '✓' ? 'passed' : 'failed'
      })
    }

    // 测试用例状态行: "✓ src/__tests__/user.test.js > createUser > should..."
    const testMatch = line.match(/^\s*(✓|✗|×)\s+(.+?)(?:\s+\d+ms)?$/)
    if (testMatch && testMatch[2].includes('>')) {
      const status = testMatch[1] === '✓' ? 'passed' : 'failed'
      const name = testMatch[2].replace(/\s+\d+ms$/, '')
      if (status === 'failed') currentError = ''
      tests.push({ name, status, error: status === 'failed' ? '' : undefined })
    }

    // 收集失败后的错误信息（直到下一个 ✓/✗ 或空行）
    if (tests.length > 0 && tests[tests.length - 1].status === 'failed') {
      const last = tests[tests.length - 1]
      if (/^\s*→/.test(line)) {
        currentError = line.replace(/^\s*→\s*/, '')
        last.error = currentError
      } else if (currentError && line.trim() && !/^\s*(✓|✗|×)/.test(line) && !line.startsWith(' Test ') && !line.startsWith(' Files ')) {
        currentError += '\n' + line.trim()
        last.error = currentError
      }
    }

    // 摘要行: "Tests  14 passed (14)" 或 "Tests  13 passed, 1 failed (14)"
    const summaryMatch = line.match(/Tests\s+(?:(\d+)\s+passed)/)
    if (summaryMatch) {
      const passedMatch = line.match(/(\d+)\s+passed/)
      const failedMatch = line.match(/(\d+)\s+failed/)
      const totalMatch = line.match(/\((\d+)\)/)
      summary = {
        passed: passedMatch ? parseInt(passedMatch[1]) : 0,
        failed: failedMatch ? parseInt(failedMatch[1]) : 0,
        total: totalMatch ? parseInt(totalMatch[1]) : (passedMatch ? parseInt(passedMatch[1]) : 0)
      }
    }

    // 文件摘要: "Test Files  1 passed (1)"
    const fileSummaryMatch = line.match(/Test\s+Files\s+(\d+)\s+(passed|failed)/)
    if (fileSummaryMatch && testFiles.length === 0) {
      testFiles.push({
        file: '(all)',
        status: fileSummaryMatch[2]
      })
    }
  }

  // 后处理：如果 parser 未能识别出 summary，从 tests 数组计算
  if (summary.total === 0 && tests.length > 0) {
    summary = {
      passed: tests.filter(t => t.status === 'passed').length,
      failed: tests.filter(t => t.status === 'failed').length,
      total: tests.length
    }
  }

  return { tests, testFiles, summary }
}

// ─── Jest 解析器 ───────────────────────────────────

function parseJest(lines) {
  const tests = []
  let summary = { passed: 0, failed: 0, total: 0 }
  let inFailureBlock = false
  let currentFailureName = ''

  // Jest 输出的失败块通常在 "● 测试名" 之后跟错误堆栈
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // 用例行: "✓ should create a user" 或 "✗ should throw"
    const passMatch = line.match(/^\s*(✓|√)\s+(.+)/)
    const failMatch = line.match(/^\s*(✗|×)\s+(.+)/)
    if (passMatch) {
      tests.push({ name: passMatch[2].replace(/\s+\(\d+ms\)$/, ''), status: 'passed' })
      inFailureBlock = false
    } else if (failMatch) {
      tests.push({ name: failMatch[2].replace(/\s+\(\d+ms\)$/, ''), status: 'failed', error: '' })
      inFailureBlock = false
    }

    // 失败详情块
    const failBlockMatch = line.match(/^\s+●\s+(.+)/)
    if (failBlockMatch) {
      currentFailureName = failBlockMatch[1]
      inFailureBlock = true
      // 找到对应的 failed test 开始收集错误
      const failedTest = tests.find(t => t.status === 'failed' && t.name === currentFailureName)
      if (failedTest) {
        const errorLines = []
        for (let j = i + 1; j < Math.min(i + 20, lines.length); j++) {
          if (lines[j].trim() === '' || lines[j].match(/^\s*(✓|✗|×|●|Tests:|at\s)/)) break
          errorLines.push(lines[j].trim())
        }
        failedTest.error = errorLines.join('\n')
      }
    }

    // 摘要: "Tests: 13 passed, 1 failed, 14 total"
    const summaryMatch = line.match(/Tests:\s+(.+)/)
    if (summaryMatch) {
      const passedMatch = summaryMatch[1].match(/(\d+)\s+passed/)
      const failedMatch = summaryMatch[1].match(/(\d+)\s+failed/)
      if (passedMatch) summary.passed = parseInt(passedMatch[1])
      if (failedMatch) summary.failed = parseInt(failedMatch[1])
      summary.total = summary.passed + summary.failed
    }
  }

  // fallback: if we have individual test results
  if (summary.total === 0 && tests.length > 0) {
    summary = {
      passed: tests.filter(t => t.status === 'passed').length,
      failed: tests.filter(t => t.status === 'failed').length,
      total: tests.length
    }
  }

  return { tests, testFiles: [], summary }
}

// ─── pytest 解析器 ────────────────────────────────

function parsePytest(lines) {
  const tests = []
  let summary = { passed: 0, failed: 0, total: 0 }
  const full = lines.join('\n')

  // 第一遍：提取所有测试用例名称和状态
  for (const line of lines) {
    const testMatch = line.match(/^(.+?)::(.+?)\s+(PASSED|FAILED|ERROR)/)
    if (testMatch) {
      const name = testMatch[2]
      const status = testMatch[3] === 'PASSED' ? 'passed' : 'failed'
      tests.push({ name, status, error: undefined })
    }

    // 摘要行
    if (line.includes('passed') && line.includes('failed')) {
      const p = line.match(/(\d+)\s+passed/)
      const f = line.match(/(\d+)\s+failed/)
      summary = {
        passed: p ? parseInt(p[1]) : 0,
        failed: f ? parseInt(f[1]) : 0,
        total: (p ? parseInt(p[1]) : 0) + (f ? parseInt(f[1]) : 0)
      }
    }
  }

  // 第二遍：从 FAILURES 区域提取错误信息
  // 格式：_______________________________ test_name ________________________________
  //       > assert ...
  //       E AssertionError: ...
  const failuresSection = full.match(/={3,}\s*FAILURES\s*={3,}([\s\S]*?)(={3,}\s*short test summary|\Z)/)
  if (failuresSection) {
    const failureBlocks = failuresSection[1].split(/\n_{3,}\s*(.*?)\s*_{3,}/)
    for (let i = 1; i < failureBlocks.length; i += 2) {
      const testName = failureBlocks[i].trim().replace(/\s+/g, '_')
      const errorContent = failureBlocks[i + 1] || ''
      const errorLines = errorContent
        .split('\n')
        .filter(l => l.trim().startsWith('>') || l.trim().startsWith('E'))
        .map(l => l.replace(/^[>E]\s*/, '').trim())
        .join('\n')

      if (errorLines) {
        const test = tests.find(t => t.status === 'failed' &&
          (t.name === testName || testName.includes(t.name) || t.name.includes(testName)))
        if (test) test.error = errorLines
      }
    }
  }

  // fallback: 从 tests 数组计算 summary
  if (summary.total === 0 && tests.length > 0) {
    summary = {
      passed: tests.filter(t => t.status === 'passed').length,
      failed: tests.filter(t => t.status === 'failed').length,
      total: tests.length
    }
  }

  return { tests, testFiles: [], summary }
}

// ─── 通用解析器（fallback） ─────────────────────────

function parseBasic(lines) {
  let passed = 0, failed = 0, total = 0
  const failureLines = []

  for (const line of lines) {
    if (/^\s*(✓|√|PASS|ok|passed|\.)/.test(line) && !/FAIL/.test(line)) passed++
    if (/^\s*(✗|×|FAIL|not ok|failed)/.test(line)) failed++
    if (/(FAIL|Error|assert|expect\.|AssertionError)/.test(line)) failureLines.push(line.trim())

    const s = line.match(/(\d+)\s+passed.*?(\d+)\s+total/)
    if (s) { passed = parseInt(s[1]); total = parseInt(s[2]); failed = total - passed }
  }

  return {
    tests: [],
    testFiles: [],
    summary: { passed, failed, total: total || passed + failed },
    failures: failureLines.slice(0, 30)
  }
}

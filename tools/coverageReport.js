import { execSync } from 'child_process'
import fs from 'fs/promises'
import path from 'path'

export const coverageReportTool = {
  name: 'coverageReport',
  description: `运行测试覆盖率分析，报告代码覆盖情况。
支持 vitest、jest 和 pytest（pytest-cov）三种框架。
返回每个文件的语句覆盖率、分支覆盖率、函数覆盖率和行覆盖率。`,
  inputSchema: {
    type: 'object',
    properties: {
      filePath: { type: 'string', description: '指定要分析覆盖率的文件或目录（可选）' },
      threshold: { type: 'number', description: '覆盖率阈值百分比，低于此值会标记警告（可选）' },
      timeout: { type: 'number', description: '超时时间（毫秒），默认 180000' }
    }
  },

  async execute(input) {
    const cwd = process.cwd()
    const timeout = input.timeout || 180000
    const threshold = input.threshold || 80
    const fileArg = input.filePath || ''

    const { framework, cwd: testCwd } = await detectFramework(cwd)
    if (!['vitest', 'jest', 'pytest'].includes(framework)) {
      return JSON.stringify({
        error: true,
        message: `覆盖率分析目前支持 vitest、jest 和 pytest（pytest-cov），当前框架为 ${framework}`
      })
    }

    const cmd = buildCoverageCommand(framework, fileArg)

    try {
      const stdout = execSync(cmd, {
        cwd: testCwd,
        timeout,
        encoding: 'utf-8',
        maxBuffer: 10 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      return JSON.stringify(parseCoverageOutput(framework, stdout, threshold))
    } catch (err) {
      const output = (err.stdout || '') + '\n' + (err.stderr || '')
      return JSON.stringify(parseCoverageOutput(framework, output, threshold, err.message))
    }
  }
}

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
    } catch { /* */ }
  }

  // Python 检测
  try { await fs.access(path.join(cwd, 'pytest.ini')); return { framework: 'pytest', cwd } } catch { /* */ }
  try {
    const content = await fs.readFile(path.join(cwd, 'pyproject.toml'), 'utf-8')
    if (content.includes('[tool.pytest') || content.includes('pytest')) {
      return { framework: 'pytest', cwd }
    }
  } catch { /* */ }
  try {
    execSync('python -m pytest --version 2>/dev/null', { encoding: 'utf-8', timeout: 5000 })
    return { framework: 'pytest', cwd }
  } catch { /* */ }

  return { framework: 'unknown', cwd }
}

function buildCoverageCommand(framework, fileArg) {
  switch (framework) {
    case 'vitest':
      return `npx vitest run ${fileArg} --coverage --reporter=verbose 2>&1`
    case 'jest':
      return `npx jest ${fileArg} --coverage --verbose 2>&1`
    case 'pytest':
      return `python -m pytest ${fileArg} --cov --cov-report=term-missing -v 2>&1`
    default:
      return `npm test 2>&1`
  }
}

function parseCoverageOutput(framework, output, threshold, errorMsg) {
  const lines = output.split('\n')

  if (framework === 'pytest') {
    return parsePytestCov(lines, threshold, errorMsg)
  }
  return parseIstanbul(lines, threshold, errorMsg)
}

// ─── pytest-cov 解析 ────────────────────────────────

function parsePytestCov(lines, threshold, errorMsg) {
  const files = []
  let overallSummary = null
  let inTable = false

  for (const line of lines) {
    // 表头: "Name                      Stmts   Miss  Cover   Missing"
    if (/Name\s+Stmts\s+Miss\s+Cover/i.test(line)) {
      inTable = true
      continue
    }

    // 分隔线: "-------"
    if (inTable && /^-{3,}\s*$/.test(line.trim())) continue

    // 数据行: "core.py      45      5    89%    12-15, 30"
    if (inTable) {
      const trimmed = line.trim()
      if (!trimmed) { inTable = false; continue }

      // TOTAL 行
      if (trimmed.startsWith('TOTAL')) {
        const parts = trimmed.split(/\s+/)
        const total = parseInt(parts[1] || '0')
        const missed = parseInt(parts[2] || '0')
        const pct = parsePct(parts[3] || '0')
        overallSummary = { statements: pct, lines: pct }
        continue
      }

      // 普通文件行: "path/file.py  45  5  89%  12-15,30"
      const match = trimmed.match(/^(\S+)\s+(\d+)\s+(\d+)\s+(\d+%?)/)
      if (match) {
        const file = match[1]
        const stmts = parseInt(match[2])
        const missed = parseInt(match[3])
        const pct = parsePct(match[4])
        files.push({
          file,
          statements: pct,
          lines: pct,
          missed,
          total: stmts,
          belowThreshold: pct < threshold,
          // 缺失行号在 match[5] 或后续
          missingLines: line.includes('%') ? line.split('%')[1]?.trim() || '' : ''
        })
      }
    }
  }

  return {
    error: !!errorMsg,
    threshold,
    framework: 'pytest',
    files: files.slice(0, 50),
    summary: overallSummary || {
      statements: files.length > 0
        ? Math.round(files.reduce((s, f) => s + f.statements, 0) / files.length)
        : 0
    },
    belowThresholdCount: files.filter(f => f.belowThreshold).length,
    runnerError: errorMsg || undefined,
    note: files.length === 0 && !errorMsg
      ? '未检测到覆盖率数据。可能需要安装 pytest-cov: pip install pytest-cov'
      : undefined
  }
}

// ─── Istanbul 解析（vitest/jest） ─────────────────────

function parseIstanbul(lines, threshold, errorMsg) {
  const files = []
  let overallSummary = null
  let startParsing = false

  for (const line of lines) {
    if (line.includes('|') && (line.includes('% Stmts') || line.includes('File'))) {
      startParsing = true
      continue
    }

    if (startParsing && line.includes('|')) {
      const parts = line.split('|').map(s => s.trim()).filter(Boolean)
      if (parts.length >= 5) {
        const [file, stmts, branch, funcs, linesCov] = parts
        const entry = {
          file,
          statements: parsePct(stmts),
          branch: parsePct(branch),
          functions: parsePct(funcs),
          lines: parsePct(linesCov),
          belowThreshold: parsePct(stmts) < threshold ||
                         parsePct(branch) < threshold ||
                         parsePct(funcs) < threshold ||
                         parsePct(linesCov) < threshold
        }
        if (file === 'All files') {
          overallSummary = entry
        } else if (!file.includes('node_modules') && !file.startsWith('__tests__')) {
          files.push(entry)
        }
      }
    }

    if (!overallSummary && line.match(/Statements\s*:/)) {
      overallSummary = { ...overallSummary, statements: parseIstanbulLine(line) }
    }
    if (!overallSummary && line.match(/Functions\s*:/)) {
      overallSummary = { ...overallSummary, functions: parseIstanbulLine(line) }
    }
    if (!overallSummary && line.match(/Lines\s*:/)) {
      overallSummary = { ...overallSummary, lines: parseIstanbulLine(line) }
    }
  }

  return {
    error: !!errorMsg,
    threshold,
    files: files.slice(0, 50),
    summary: overallSummary,
    belowThresholdCount: files.filter(f => f.belowThreshold).length,
    runnerError: errorMsg || undefined
  }
}

function parsePct(str) {
  const cleaned = String(str).replace('%', '').trim()
  const num = parseFloat(cleaned)
  return isNaN(num) ? 0 : num
}

function parseIstanbulLine(line) {
  const match = line.match(/(\d+(?:\.\d+)?)%/)
  return match ? parseFloat(match[1]) : 0
}

import fs from 'fs/promises'
import path from 'path'

export const analyzeTestsTool = {
  name: 'analyzeTests',
  description: `分析测试文件的质量。检查：
- 测试用例数量、断言数量
- 每个 describe 块的覆盖情况
- 常见的测试反模式
- 断言分布和充分性

支持 .test.js, .test.ts, .spec.js, .spec.ts 文件。`,
  inputSchema: {
    type: 'object',
    properties: {
      filePath: {
        type: 'string',
        description: '要分析的测试文件路径'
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
      const analysis = analyzeTestFile(code, input.filePath)
      return JSON.stringify(analysis, null, 2)
    } catch (err) {
      return JSON.stringify({ error: `读取文件失败: ${err.message}` })
    }
  }
}

function analyzeTestFile(code, filePath) {
  const lines = code.split('\n')

  // ─── 基础统计 ───────────────────────────────────

  const describeBlocks = []
  const tests = []
  const assertions = []
  const antiPatterns = []

  // describe 块
  const describeRegex = /describe\s*\(\s*['"]([^'"]+)['"]/g
  let match
  while ((match = describeRegex.exec(code)) !== null) {
    describeBlocks.push({
      name: match[1],
      line: code.slice(0, match.index).split('\n').length
    })
  }

  // it/test 用例
  const testRegex = /(?:it|test)\s*\(\s*['"]([^'"]+)['"]/g
  while ((match = testRegex.exec(code)) !== null) {
    tests.push({
      name: match[1],
      line: code.slice(0, match.index).split('\n').length
    })
  }

  // 断言统计
  const assertPatterns = [
    { name: 'expect().toBe', regex: /\.toBe\(/g },
    { name: 'expect().toEqual', regex: /\.toEqual\(/g },
    { name: 'expect().toStrictEqual', regex: /\.toStrictEqual\(/g },
    { name: 'expect().toThrow', regex: /\.toThrow\(/g },
    { name: 'expect().toBeTruthy/Falsy', regex: /\.toBe(Truthy|Falsy)\(/g },
    { name: 'expect().toContain', regex: /\.toContain\(/g },
    { name: 'expect().toHaveLength', regex: /\.toHaveLength\(/g },
    { name: 'expect().toHaveProperty', regex: /\.toHaveProperty\(/g },
    { name: 'expect().toBeNull/Undefined', regex: /\.toBe(Null|Undefined)\(/g },
    { name: 'expect().toBeGreaterThan', regex: /\.toBeGreaterThan(OrEqual)?\(/g },
    { name: 'expect().resolves/rejects', regex: /\.(resolves|rejects)\./g },
    { name: 'expect().toMatchObject', regex: /\.toMatchObject\(/g },
    { name: 'expect().toHaveBeenCalled', regex: /\.toHaveBeen(Called|CalledWith)\(/g },
    { name: 'assert.*', regex: /\bassert\b/g },
  ]

  for (const pattern of assertPatterns) {
    const re = new RegExp(pattern.regex.source, 'g')
    let count = 0
    while (re.exec(code) !== null) count++
    if (count > 0) {
      assertions.push({ type: pattern.name, count })
    }
  }

  const totalAssertions = assertions.reduce((s, a) => s + a.count, 0)

  // ─── 反模式检测 ─────────────────────────────────

  // 1. 空的测试体
  if (/it\s*\([^)]*\)\s*\{\s*\n\s*\}/.test(code)) {
    antiPatterns.push({
      type: 'empty_test',
      severity: 'high',
      message: '存在空的测试用例（只有 it() 骨架没有断言）'
    })
  }

  // 2. 缺少断言的测试（只有 expect 没有 .toBe/.toEqual 等）
  const nonAssertExpectCount = (code.match(/\bexpect\s*\(/g) || []).length
  if (nonAssertExpectCount > totalAssertions) {
    antiPatterns.push({
      type: 'dangling_expect',
      severity: 'medium',
      message: `${nonAssertExpectCount - totalAssertions} 个 expect() 调用后没有链式断言（expect(xxx) 后面需要 .toBe()/.toEqual() 等）`
    })
  }

  // 3. 使用 .only（排查时留下的）
  if (code.includes('.only')) {
    antiPatterns.push({
      type: 'test_only',
      severity: 'high',
      message: '检测到 .only — 此测试被锁定单独运行，CI 中会跳过其他测试'
    })
  }

  // 4. 使用 .skip
  if (code.includes('.skip')) {
    antiPatterns.push({
      type: 'test_skip',
      severity: 'low',
      message: '检测到 .skip — 有测试被跳过未运行'
    })
  }

  // 5. 过于宽松的断言（toBeTruthy 应该更具体）
  const looseAssertions = (code.match(/\.toBe(Truthy|Falsy)\s*\(/g) || []).length
  if (looseAssertions > 2) {
    antiPatterns.push({
      type: 'loose_assertions',
      severity: 'low',
      message: `${looseAssertions} 处使用 toBeTruthy/toBeFalsy — 建议改用更具体的断言（.toBe(true/false), .toBeNull() 等）`
    })
  }

  // 6. 魔法数字
  const magicNumbers = code.match(/\bexpect\([^)]*\)\.toBe\(\d+(?!\s*\/\/)/g)
  if (magicNumbers && magicNumbers.length > 3) {
    antiPatterns.push({
      type: 'magic_numbers',
      severity: 'low',
      message: '测试中含有多个硬编码数字，建议使用命名常量提高可读性'
    })
  }

  // 7. 没有 describe 分组
  if (describeBlocks.length === 0 && tests.length > 1) {
    antiPatterns.push({
      type: 'missing_describe',
      severity: 'medium',
      message: '多个测试用例没有使用 describe() 分组，建议按函数/功能组织'
    })
  }

  // 8. 过大的测试文件
  if (lines.length > 300) {
    antiPatterns.push({
      type: 'large_test_file',
      severity: 'medium',
      message: `测试文件 ${lines.length} 行，超过建议的 300 行上限，建议拆分为多个文件`
    })
  }

  // 9. 测试描述不清晰（太短或编号）
  const vagueTests = tests.filter(t =>
    /^test\s*\d/.test(t.name) ||
    t.name.length < 5 ||
    /^(should|test)/i.test(t.name) && t.name.length < 15
  )
  if (vagueTests.length > 0) {
    antiPatterns.push({
      type: 'vague_test_name',
      severity: 'low',
      message: `${vagueTests.length} 个用例名称可能不够清晰（太短或过于笼统）`
    })
  }

  // 10. 硬编码延时
  if (/setTimeout.*\d{3,}/.test(code) || /sleep\s*\(\d{3,}/.test(code)) {
    antiPatterns.push({
      type: 'hardcoded_delay',
      severity: 'medium',
      message: '检测到硬编码延时 — 应该用 vi.advanceTimersByTime() 替代，避免测试变慢'
    })
  }

  // 11. console.log 留在测试中
  if (/console\.(log|debug)\(/.test(code)) {
    antiPatterns.push({
      type: 'leftover_console',
      severity: 'low',
      message: '测试中包含 console.log/console.debug — 建议清理调试输出'
    })
  }

  // ─── 质量评分 ───────────────────────────────────
  const severityWeights = { high: 3, medium: 2, low: 1 }
  const totalIssues = antiPatterns.reduce((s, a) =>
    s + (severityWeights[a.severity] || 1), 0
  )
  const maxPossibleIssues = antiPatterns.length * 3
  const qualityScore = Math.max(0, Math.round(100 - (totalIssues / Math.max(maxPossibleIssues, 1)) * 50))

  // ─── 建议 ───────────────────────────────────────

  const suggestions = []
  if (qualityScore < 60) {
    suggestions.push('建议优先修复 high severity 的反模式')
  }
  if (tests.length > 0 && totalAssertions / tests.length < 1.5) {
    suggestions.push(`平均每个用例只有 ${(totalAssertions / tests.length).toFixed(1)} 个断言，建议增加断言覆盖`)
  }
  if (describeBlocks.length === 0 && tests.length > 3) {
    suggestions.push('使用 describe() 按函数或功能分组测试')
  }

  return {
    file: filePath,
    stats: {
      totalLines: lines.length,
      describeBlocks: describeBlocks.map(d => d.name),
      testCount: tests.length,
      assertionCount: totalAssertions,
      avgAssertionsPerTest: tests.length > 0
        ? Math.round((totalAssertions / tests.length) * 10) / 10
        : 0,
      assertBreakdown: assertions
    },
    qualityScore,
    antiPatterns,
    suggestions,
    summary: tests.length === 0
      ? '⚠ 此文件没有检测到测试用例（it/test 调用）'
      : qualityScore >= 80
        ? '✅ 测试质量良好'
        : qualityScore >= 60
          ? '⚠ 测试质量一般，建议处理反模式'
          : '❌ 测试质量较差，建议大幅改进'
  }
}

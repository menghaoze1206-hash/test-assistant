#!/usr/bin/env node
import { readFileSync, existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { agentLoop } from './agent.js'
import { getTools } from './tools/index.js'
import { loadSkills, formatSkillsPrompt } from './skills/loader.js'
import { formatMemoryPrompt } from './utils/memory.js'
import { loadPlugins } from './utils/pluginLoader.js'
import { initLogger, log } from './utils/logger.js'

// 从 ~/.claude/settings.json 加载环境变量（作为默认值，环境变量优先级更高）
const claudeSettingsPath = join(homedir(), '.claude', 'settings.json')
try {
  if (existsSync(claudeSettingsPath)) {
    const settings = JSON.parse(readFileSync(claudeSettingsPath, 'utf-8'))
    if (settings.env) {
      for (const [key, value] of Object.entries(settings.env)) {
        if (typeof value === 'string' && !process.env[key]) {
          process.env[key] = value
        }
      }
      // ANTHROPIC_AUTH_TOKEN → ANTHROPIC_API_KEY（SDK 兼容）
      if (settings.env.ANTHROPIC_AUTH_TOKEN && !process.env.ANTHROPIC_API_KEY) {
        process.env.ANTHROPIC_API_KEY = settings.env.ANTHROPIC_AUTH_TOKEN
      }
    }
  }
} catch { /* 读取失败不影响启动 */ }

function printHelp() {
  console.log(`
AI 测试助手 v0.3 — 自动编写、运行、修复测试

用法:
  node index.js [选项] "你的请求"

选项:
  --skill <name>      强制加载指定 skill（可重复使用）
  --plugin-dir <dir>  从目录加载插件工具
  --help              显示此帮助

环境变量:
  ANTHROPIC_API_KEY    API 密钥（必填）
  ANTHROPIC_BASE_URL   API 地址（可选，使用代理时设置）
  ANTHROPIC_MODEL      模型名称（可选，默认 claude-sonnet-4-6）

支持的后端:
  Anthropic 直连        设置 ANTHROPIC_API_KEY
  Anthropic 代理        设置 ANTHROPIC_BASE_URL + ANTHROPIC_API_KEY
  AWS Bedrock           设置 AWS 凭证 + AWS_REGION（SDK 自动检测）
  Google Vertex AI      设置 Google 应用默认凭证（SDK 自动检测）

示例:
  node index.js "为 src/user.ts 写测试"
  node index.js --skill sqlalchemy "为 models/user.py 写测试"
  node index.js --plugin-dir ./custom-tools "运行自定义测试检查"
  node index.js "修复 test 失败"

注意: 请在项目根目录下运行。插件是 .js 文件，导出 { name, description, inputSchema, execute }。
`)
}

// ─── 入口 ───

const args = process.argv.slice(2)

// 解析 --skill 和 --plugin-dir 参数
const skillForceFlags = []
let pluginDir = null
const restArgs = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--skill' && args[i + 1] && !args[i + 1].startsWith('-')) {
    skillForceFlags.push(args[i + 1])
    i++
  } else if (args[i] === '--plugin-dir' && args[i + 1] && !args[i + 1].startsWith('-')) {
    pluginDir = args[i + 1]
    i++
  } else {
    restArgs.push(args[i])
  }
}

const input = restArgs.join(' ')
const wantsInteractive = args.includes('--interactive')

if (args.includes('--help') || args.includes('-h')) {
  printHelp()
  process.exit(0)
}

if (!input || wantsInteractive) {
  // 交互模式（无参数时默认进入）
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('错误: 请设置 ANTHROPIC_API_KEY 环境变量')
    process.exit(1)
  }
  console.log(`\n🤖 AI 测试助手 v0.3 (交互模式)`)
  const allSkills = await loadSkills([])
  const skillListing = allSkills.length > 0
    ? `## 可用技能\n\n${allSkills.map(s => `- ${s.name}: ${s.description}`).join('\n')}\n\n模型可通过 skill 工具加载上述技能的完整内容。`
    : ''
  const additionalPrompt = [skillListing, formatMemoryPrompt(process.cwd())].filter(Boolean).join('\n\n')
  const builtinTools = getTools()
  const pluginTools = await loadPlugins(pluginDir)
  const tools = [...builtinTools, ...pluginTools]

  const { startREPL } = await import('./repl.js')
  startREPL(tools, additionalPrompt)
  // REPL 接管事件循环，下面的代码不再执行
} else {
  // ─── 单次执行模式 ────────────────────────────────

  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('错误: 请设置 ANTHROPIC_API_KEY 环境变量')
    console.error('  export ANTHROPIC_API_KEY=sk-ant-...')
    process.exit(1)
  }

  console.log(`\n🤖 AI 测试助手 v0.3`)
  console.log(`📂 工作目录: ${process.cwd()}`)
  console.log(`🎯 任务: ${input}`)

// 初始化日志 & 错误监控
initLogger(process.cwd())
log('info', 'task_start', { task: input.slice(0, 200) })

// 构建 skill 列表
const allSkills = await loadSkills([])
const skillListing = allSkills.length > 0
  ? `## 可用技能\n\n${
      allSkills.map(s => `- ${s.name}: ${s.description}`).join('\n')
    }\n\n模型可通过 skill 工具加载上述技能的完整内容。`
  : ''

const injectSkills = skillForceFlags.length > 0
  ? await loadSkills(skillForceFlags)
  : []
const injectContent = formatSkillsPrompt(injectSkills)

const additionalPrompt = [skillListing, formatMemoryPrompt(process.cwd()), injectContent].filter(Boolean).join('\n\n')

if (injectSkills.length > 0) {
  console.log(`📚 预加载 skill: ${injectSkills.map(s => s.name).join(', ')}`)
} else if (allSkills.length > 0) {
  console.log(`📚 可用 skill: ${allSkills.map(s => s.name).join(', ')}（通过 skill 工具按需加载）`)
}

// 加载插件
const builtinTools = getTools()
const pluginTools = await loadPlugins(pluginDir)
const tools = [...builtinTools, ...pluginTools]

if (pluginTools.length > 0) {
  console.log(`🔌 已加载 ${pluginTools.length} 个插件: ${pluginTools.map(t => t.name).join(', ')}`)
}

console.log('─'.repeat(50))

try {
  const { text, iterations } = await agentLoop(input, tools, additionalPrompt)
  console.log('\n' + '─'.repeat(50))
  console.log(`✅ 完成 (共 ${iterations} 轮对话)`)
  console.log('─'.repeat(50))
  console.log(text)
  log('info', 'task_complete', { iterations })
} catch (err) {
  log('error', 'task_failed', { message: err.message, stack: err.stack?.slice(0, 300) })
  console.error(`\n❌ 执行失败: ${err.message}`)
  process.exit(1)
}
}

/**
 * Skill 加载器 — 对齐 Claude Code 的 skill 系统
 *
 * 不再自动检测项目类型。所有 skill 默认全部加载，
 * 模型自己判断哪些内容适用。
 *
 * 用户可通过 --skill <name> 强制加载或只加载指定 skill。
 */
import fs from 'fs/promises'
import path from 'path'
import yaml from 'js-yaml'

const SKILLS_DIR = path.resolve(import.meta.dirname, '.')

/**
 * 加载 skill
 * @param {string[]} [forceNames] - 如果指定，只加载这些 skill；否则加载所有
 */
export async function loadSkills(forceNames = []) {
  let files
  try {
    files = await fs.readdir(SKILLS_DIR)
  } catch {
    return []
  }

  const mdFiles = files.filter(f => f.endsWith('.md') && f !== 'README.md')
  const skills = []

  for (const file of mdFiles) {
    const content = await fs.readFile(path.join(SKILLS_DIR, file), 'utf-8')
    const parsed = parseSkill(content)
    if (!parsed) continue

    // 指定了 skill 名 → 只加载匹配的
    if (forceNames.length > 0) {
      if (forceNames.includes(parsed.name) || forceNames.includes(file.replace('.md', ''))) {
        skills.push(parsed)
      }
      continue
    }

    // 未指定 → 加载全部
    skills.push(parsed)
  }

  return skills
}

/**
 * 解析 YAML frontmatter + markdown 正文
 * 字段和 Claude Code 一致：
 *   - name, description, when_to_use, version, paths
 */
function parseSkill(content) {
  const match = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!match) return null

  let fm
  try {
    fm = yaml.load(match[1])
  } catch {
    return null
  }

  if (!fm || typeof fm !== 'object' || !fm.name) return null
  const body = match[2].trim()
  if (!body) return null

  return {
    name: String(fm.name),
    description: String(fm.description || ''),
    when_to_use: String(fm.when_to_use || ''),
    content: body
  }
}

/**
 * 格式化为 system prompt 的附加内容
 */
export function formatSkillsPrompt(skills) {
  if (skills.length === 0) return ''

  const parts = skills.map(s =>
    `### ${s.description}\n${s.when_to_use ? `\n${s.when_to_use}\n` : ''}\n${s.content}`
  )

  return `\n\n## 最佳实践参考\n\n${parts.join('\n\n---\n\n')}`
}

import { loadSkills } from '../skills/loader.js'

/**
 * Skill 工具 — 对齐 Claude Code 的 SkillTool
 *
 * 模型在需要时调用此工具加载特定领域的测试最佳实践。
 *
 * - skill 名称列表已在 system prompt 中，模型直接知道有哪些可用
 * - 调用此工具加载完整内容，不调用则 0 token 开销
 * - 新 skill 只需放 .md 文件到 skills/ 目录，自动生效
 */
export const skillTool = {
  name: 'skill',
  description: 'Execute a skill within the main conversation. Available skills are listed in the system prompt.',
  inputSchema: {
    type: 'object',
    properties: {
      skill: {
        type: 'string',
        description: 'The skill name. E.g., "sqlalchemy", "fastapi", "python"'
      },
      args: {
        type: 'string',
        description: 'Optional arguments for the skill'
      }
    },
    required: ['skill']
  },

  async execute(input) {
    const skillName = input.skill?.toLowerCase().trim()

    const skills = await loadSkills([skillName])
    if (skills.length === 0) {
      const all = await loadSkills([])
      return JSON.stringify({
        error: `未知 skill: "${input.skill}"`,
        available: all.map(s => s.name)
      })
    }

    const skill = skills[0]
    return JSON.stringify({
      type: 'skill_content',
      name: skill.name,
      description: skill.description,
      when_to_use: skill.when_to_use,
      content: skill.content,
      args: input.args || undefined
    }, null, 2)
  }
}

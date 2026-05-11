/**
 * 对话压缩 — 消息超过 token 阈值时自动压缩旧对话
 *
 * 参考 Claude Code 的 compact/ 模块：
 * - 追踪对话长度
 * - 超出阈值时用 LLM 总结旧消息
 * - 保留最近的 N 条消息不变
 */

import Anthropic from '@anthropic-ai/sdk'

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
  baseURL: process.env.ANTHROPIC_BASE_URL,
  maxRetries: 0,
})

// 触发压缩的 token 阈值
const COMPRESS_THRESHOLD = 20000
// 压缩后保留的最近消息数
const KEEP_RECENT = 8

/**
 * 估算消息的 token 数（粗略，4 字符 ≈ 1 token）
 */
export function estimateTokens(messages) {
  const text = JSON.stringify(messages)
  return Math.round(text.length / 4)
}

/**
 * 压缩旧消息
 * 把最早的消息总结成一段摘要，保留最近的 KEEP_RECENT 条
 */
export async function compressMessages(messages, systemPrompt) {
  const keepCount = Math.min(KEEP_RECENT, messages.length - 2)
  const oldMessages = messages.slice(0, -keepCount)
  const recentMessages = messages.slice(-keepCount)

  try {
    const summary = await summarizeWithLLM(oldMessages, systemPrompt)

    return {
      compressed: true,
      messages: [
        { role: 'user', content: `[对话摘要]\n${summary}` },
        ...recentMessages
      ],
      compressedMessages: oldMessages.length,
      keptMessages: recentMessages.length
    }
  } catch {
    // 压缩失败也不要中断对话，继续用原消息
    return { compressed: false, messages }
  }
}

/**
 * 用 LLM 总结旧对话
 */
async function summarizeWithLLM(messages, systemPrompt) {
  const response = await client.messages.create({
    model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
    max_tokens: 1024,
    system: `你是一个对话压缩器。请总结以下对话历史，保留所有关键信息：

- 项目结构、使用的技术栈
- 已生成的测试文件和测试用例
- 测试失败原因和已修复的问题
- 剩余待完成的工作
- 使用的 mock 策略
- 加载过的 skill

用简洁的中文总结，保留具体的技术细节。`,
    messages: [
      { role: 'user', content: `请总结以下对话：\n\n${JSON.stringify(messages)}` }
    ]
  })

  return response.content
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('\n')
}

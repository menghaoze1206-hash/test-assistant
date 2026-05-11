import Anthropic from '@anthropic-ai/sdk'
import { SYSTEM_PROMPT } from './prompts/system.js'
import { withRetry } from './utils/retry.js'
import { estimateTokens, compressMessages } from './utils/compression.js'
import { saveMemory, loadMemory } from './utils/memory.js'
import { log } from './utils/logger.js'
import path from 'path'

const client = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
  baseURL: process.env.ANTHROPIC_BASE_URL,
  maxRetries: 0, // 自己管理重试
})

/**
 * AI 测试助手核心循环
 *
 * 简化的 QueryEngine 模式：
 * 1. 用户输入 → 发给 LLM
 * 2. LLM 返回文字或工具调用
 * 3. 如果是工具调用 → 执行所有 → 结果合并为一条消息喂回 → 回到第 2 步
 * 4. 如果 LLM 只返回文字 → 结束
 *
 * @param {string} userInput - 用户输入
 * @param {object[]} tools - 工具列表
 * @param {string} [additionalPrompt] - 附加提示词（如 skill 内容）
 * @param {object[]} [existingMessages] - 已有消息历史（交互模式复用）
 */
export async function agentLoop(userInput, tools, additionalPrompt, existingMessages = []) {
  let messages = [
    ...existingMessages,
    { role: 'user', content: userInput }
  ]

  const toolDefinitions = tools.map(t => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema
  }))

  const systemPrompt = additionalPrompt
    ? [{ type: 'text', text: SYSTEM_PROMPT }, { type: 'text', text: additionalPrompt }]
    : SYSTEM_PROMPT

  let iteration = 0
  const MAX_ITERATIONS = 25
  // 熔断：同一工具连续参数错误的次数
  const errorCount = new Map()

  while (iteration < MAX_ITERATIONS) {
    iteration++
    console.log(`\n--- AI 思考中 (迭代 ${iteration}) ---`)

    // 对话压缩：消息超过 token 阈值时自动压缩旧对话
    const tokens = estimateTokens(messages)
    if (tokens > 20000) {
      console.log(`  📦 对话较长 (~${tokens} tokens)，压缩旧消息...`)
      const result = await compressMessages(messages, systemPrompt)
      if (result.compressed) {
        messages = result.messages
        console.log(`  ✓ 已压缩 ${result.compressedMessages} 条消息为摘要，保留 ${result.keptMessages} 条`)
        log('info', 'compression', { compressed: result.compressedMessages, kept: result.keptMessages })
      }
    }

    log('info', 'api_call', { iteration, messageCount: messages.length })
    const response = await withRetry(
      () => client.messages.create({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
        system: systemPrompt,
        messages,
        tools: toolDefinitions,
        max_tokens: 4096,
      }),
      { maxRetries: 3, baseDelay: 1000 }
    )

    const content = response.content
    messages.push({ role: 'assistant', content })

    const toolUseBlocks = content.filter(b => b.type === 'tool_use')
    if (toolUseBlocks.length === 0) {
      const textResponse = content
        .filter(b => b.type === 'text')
        .map(b => b.text)
        .join('\n')
      // 保存会话记忆
      await saveMemory(process.cwd(), { summary: textResponse.slice(0, 1000) })
      return { text: textResponse, iterations: iteration, messages }
    }

    // 执行所有工具，收集结果
    const toolResults = []
    for (const block of toolUseBlocks) {
      const tool = tools.find(t => t.name === block.name)
      if (!tool) {
        console.log(`  ⚠ 未知工具: ${block.name}`)
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: `错误: 未知工具 "${block.name}"`
        })
        continue
      }

      // 熔断检查：同一工具连续参数错误 >= 3 次时直接跳过
      if ((errorCount.get(block.name) || 0) >= 3) {
        console.log(`  🔥 ${block.name} 已连续失败 ${errorCount.get(block.name)} 次，本次跳过`)
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: `错误: ${block.name} 已连续参数错误 ${errorCount.get(block.name)} 次，已自动跳过本次调用。请先检查参数再重新调用。`
        })
        continue
      }

      const inputPreview = JSON.stringify(block.input)
      const truncated = inputPreview.length > 120
        ? inputPreview.slice(0, 120) + '...'
        : inputPreview
      console.log(`  ▶ ${block.name} ${truncated}`)

      // 参数校验：检查必填字段
      const required = tool.inputSchema?.required || []
      const missing = required.filter(r => !(r in (block.input || {})))
      if (missing.length > 0) {
        errorCount.set(block.name, (errorCount.get(block.name) || 0) + 1)
        const count = errorCount.get(block.name)
        const errMsg = `参数错误: ${block.name} 缺少必填参数: ${missing.join(', ')}。需要的参数: ${Object.keys(tool.inputSchema?.properties || {}).join(', ')}。`
        console.log(`  ✗ ${errMsg} (第 ${count} 次)`)
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: errMsg
        })
        continue
      }

      // 调用成功，重置该工具的熔断计数
      errorCount.delete(block.name)

      try {
        const result = await tool.execute(block.input)
        const resultStr = typeof result === 'string' ? result : JSON.stringify(result)
        console.log(`  ✓ ${resultStr.slice(0, 150)}`)
        log('info', 'tool_success', { tool: block.name, inputSize: JSON.stringify(block.input).length, resultSize: resultStr.length })
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: resultStr
        })
      } catch (err) {
        console.log(`  ✗ ${err.message}`)
        log('error', 'tool_error', { tool: block.name, input: block.input, error: err.message })
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: `执行错误: ${err.message}`
        })
      }
    }

    // 全部结果合并为一条 user 消息
    messages.push({ role: 'user', content: toolResults })
  }

  const lastMsg = messages[messages.length - 1]
  const texts = lastMsg.content
    .filter(b => b.type === 'text')
    .map(b => b.text)
  const finalText = texts.join('\n') || `⚠ 已达到最大迭代次数 (${MAX_ITERATIONS})，任务可能未完成`
  await saveMemory(process.cwd(), { summary: finalText.slice(0, 1000) })
  return {
    text: finalText,
    iterations: iteration,
    messages
  }
}

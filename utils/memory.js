/**
 * 会话记忆 — 跨 session 保存和恢复上下文
 *
 * 保存内容：
 * - 项目信息和测试框架
 * - 已生成的测试文件清单
 * - 已知问题和待办事项
 */

import fs from 'fs/promises'
import { accessSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'

const MEMORY_FILENAME = '.test-assistant-memory.json'

/**
 * 从项目目录读取会话记忆
 * @returns {object|null} 记忆内容，不存在时返回 null
 */
export function loadMemory(projectRoot) {
  const memPath = path.join(projectRoot, MEMORY_FILENAME)
  try {
    accessSync(memPath)
    const content = readFileSync(memPath, 'utf-8')
    return JSON.parse(content)
  } catch {
    return null
  }
}

/**
 * 保存会话记忆到项目目录
 */
export async function saveMemory(projectRoot, data) {
  const memPath = path.join(projectRoot, MEMORY_FILENAME)
  // 保留已有记忆，合并新数据
  const existing = loadMemory(projectRoot) || {}

  const merged = {
    ...existing,
    ...data,
    lastUpdated: new Date().toISOString(),
    // 合并数组字段
    generatedFiles: [
      ...(existing.generatedFiles || []),
      ...(data.generatedFiles || [])
    ].filter((f, i, arr) => arr.indexOf(f) === i), // 去重
    knownIssues: [
      ...(existing.knownIssues || []),
      ...(data.knownIssues || [])
    ].filter((f, i, arr) => arr.indexOf(f) === i),
  }

  try {
    await fs.writeFile(memPath, JSON.stringify(merged, null, 2), 'utf-8')
  } catch { /* 静默失败 */ }
}

/**
 * 把记忆格式化为 system prompt 的附加内容
 */
export function formatMemoryPrompt(projectRoot) {
  const memory = loadMemory(projectRoot)
  if (!memory) return ''

  const parts = []
  parts.push(`## 会话记忆（上次对话记录）`)

  if (memory.generatedFiles?.length > 0) {
    parts.push(`\n已生成的测试文件：\n${memory.generatedFiles.map(f => `- ${f}`).join('\n')}`)
  }
  if (memory.knownIssues?.length > 0) {
    parts.push(`\n已知问题：\n${memory.knownIssues.map(i => `- ${i}`).join('\n')}`)
  }
  if (memory.summary) {
    parts.push(`\n上次对话摘要：\n${memory.summary}`)
  }
  if (memory.lastUpdated) {
    parts.push(`\n（记忆更新于 ${memory.lastUpdated}）`)
  }

  return parts.join('\n')
}

/**
 * 错误监控 & 日志系统
 *
 * 功能：
 * - 结构化日志（JSON Lines 格式）
 * - 日志文件轮转（按日期）
 * - 错误追踪（含调用上下文）
 * - 崩溃捕获（未处理异常）
 */

import fs from 'fs/promises'
import { appendFileSync, mkdirSync, existsSync } from 'fs'
import path from 'path'

const LOG_DIR = '.test-assistant/logs'
const MAX_LOG_LINES = 10000

// 当前运行的 session ID
let sessionId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
let logDir = null

/**
 * 初始化日志系统
 */
export function initLogger(projectRoot) {
  logDir = path.join(projectRoot, LOG_DIR)
  try {
    mkdirSync(logDir, { recursive: true })
  } catch { /* */ }

  // 日志文件轮转：如果当前文件太大，归档
  const logFile = getLogFile()
  try {
    if (existsSync(logFile)) {
      const lines = require('fs').readFileSync(logFile, 'utf-8').split('\n').length
      if (lines > MAX_LOG_LINES) {
        const archived = logFile + '.' + new Date().toISOString().slice(0, 10)
        require('fs').renameSync(logFile, archived)
      }
    }
  } catch { /* */ }

  // 注册全局未捕获异常处理
  process.on('uncaughtException', (err) => {
    log('fatal', 'uncaught_exception', {
      message: err.message,
      stack: err.stack?.split('\n').slice(0, 10).join('\n')
    })
    console.error('\n❌ 未捕获异常:', err.message)
    process.exit(1)
  })

  process.on('unhandledRejection', (reason) => {
    log('error', 'unhandled_rejection', {
      message: reason?.message || String(reason)
    })
  })

  log('info', 'session_start', { sessionId })
}

/**
 * 获取当前日志文件路径
 */
function getLogFile() {
  if (!logDir) return null
  const date = new Date().toISOString().slice(0, 10) // 2026-05-11
  return path.join(logDir, `run-${date}.jsonl`)
}

/**
 * 写日志
 * @param {string} level - fatal / error / warn / info / debug
 * @param {string} event - 事件名
 * @param {object} data - 上下文数据
 */
export function log(level, event, data = {}) {
  const entry = {
    t: new Date().toISOString(),
    s: sessionId,
    l: level,
    e: event,
    ...data
  }

  // 控制台输出（只有 warn 及以上级别）
  if (level === 'error' || level === 'fatal') {
    console.error(`  [${level.toUpperCase()}] ${event}${data.message ? ': ' + data.message : ''}`)
  } else if (level === 'warn') {
    console.log(`  ⚠ ${data.message || event}`)
  }

  // 写入日志文件
  const logFile = getLogFile()
  if (logFile) {
    try {
      appendFileSync(logFile, JSON.stringify(entry) + '\n', 'utf-8')
    } catch { /* 静默失败，不影响主流程 */ }
  }
}

/**
 * 获取本次运行的 session ID
 */
export function getSessionId() {
  return sessionId
}

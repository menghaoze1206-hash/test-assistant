/**
 * API 错误处理与重试逻辑
 *
 * 参考 Claude Code 的 withRetry.ts 模式：
 * - 区分可重试/不可重试错误
 * - 指数退避 + 随机抖动
 * - 最大重试次数限制
 */

// 可重试的 HTTP 状态码
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 529])

// 不可重试的错误关键词（认证、权限等）
const FATAL_ERROR_PATTERNS = [
  'invalid_request_error',
  'authentication_error',
  'permission_error',
  'not_found_error',
  'invalid_api_key',
  'insufficient_quota',
]

/**
 * 分类 API 错误
 * @returns {object} { retryable: boolean, type: string, message: string }
 */
export function classifyError(error) {
  const statusCode = error.status || error.statusCode || 0
  const errorBody = typeof error.body === 'string' ? error.body : ''
  const errorJson = error.error || {}
  const errorType = errorJson.type || errorJson.code || ''
  const errorMessage = error.message || errorJson.message || ''

  // 网络层错误（连接超时、DNS 失败等） → 可重试
  // Anthropic SDK 会把网络错误包成 Error("Connection error.")，cause 是底层 FetchError
  const isConnectionError =
    error.name === 'APIConnectionError' ||
    error.name === 'APIConnectionTimeoutError' ||
    errorMessage === 'Connection error.' ||
    errorMessage.includes('ECONNREFUSED') ||
    errorMessage.includes('ECONNRESET') ||
    errorMessage.includes('ENOTFOUND') ||
    errorMessage.includes('ETIMEDOUT') ||
    errorMessage.includes('fetch failed') ||
    error.cause?.code?.startsWith('E')

  if (isConnectionError) {
    return {
      retryable: true,
      type: 'connection_error',
      message: `网络连接错误: ${errorMessage}`
    }
  }

  // 用户中断 → 不可重试
  if (error.name === 'APIUserAbortError' || error.name === 'AbortError') {
    return {
      retryable: false,
      type: 'abort',
      message: '用户中断'
    }
  }

  // 致命错误（认证、权限等）→ 不可重试
  for (const pattern of FATAL_ERROR_PATTERNS) {
    if (errorType.includes(pattern) || errorMessage.toLowerCase().includes(pattern.replace(/_/g, ' '))) {
      return {
        retryable: false,
        type: 'fatal',
        message: `API 错误: ${errorMessage}`
      }
    }
  }

  // HTTP 状态码判断
  if (statusCode === 400) {
    // 400 通常表示请求格式错误 → 不可重试
    return {
      retryable: false,
      type: 'bad_request',
      message: `请求错误 (400): ${errorMessage || '请求格式不正确'}`
    }
  }

  if (RETRYABLE_STATUS_CODES.has(statusCode)) {
    const reasons = {
      429: '请求过于频繁',
      500: '服务器内部错误',
      502: '网关错误',
      503: '服务暂时不可用',
      529: '服务器过载',
    }
    return {
      retryable: true,
      type: `http_${statusCode}`,
      message: `${reasons[statusCode] || `HTTP ${statusCode}`}，正在重试...`
    }
  }

  // 未知错误 → 不可重试
  return {
    retryable: false,
    type: 'unknown',
    message: `未知错误: ${errorMessage || error.message || JSON.stringify(error)}`
  }
}

/**
 * 指数退避延迟计算（带随机抖动）
 * @param {number} attempt - 当前重试次数（从 0 开始）
 * @param {number} baseDelay - 基础延迟（毫秒），默认 1000
 * @returns {number} 延迟毫秒数
 */
export function getBackoffDelay(attempt, baseDelay = 1000) {
  // 指数: 1s, 2s, 4s, 8s, 16s...
  const exponential = baseDelay * Math.pow(2, attempt)
  // 随机抖动: ±25%
  const jitter = exponential * 0.25 * (Math.random() * 2 - 1)
  return Math.round(exponential + jitter)
}

/**
 * 带重试的 API 调用
 *
 * @param {Function} fn - 要重试的异步函数
 * @param {object} options
 * @param {number} options.maxRetries - 最大重试次数，默认 3
 * @param {number} options.baseDelay - 基础延迟（毫秒），默认 1000
 * @param {AbortSignal} [options.signal] - 中断信号
 * @returns {Promise<any>} fn 的返回值
 */
export async function withRetry(fn, options = {}) {
  const { maxRetries = 3, baseDelay = 1000, signal } = options

  let lastError

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      // 检查是否被中断
      if (signal?.aborted) {
        throw new Error('用户中断了操作')
      }

      return await fn()
    } catch (err) {
      lastError = err

      // 分类错误
      const classified = classifyError(err)
      console.log(`  ⚠ ${classified.message}`)

      // 不可重试 → 直接抛
      if (!classified.retryable) {
        throw new Error(classified.message)
      }

      // 达到最大重试次数 → 抛最终错误
      if (attempt >= maxRetries) {
        throw new Error(`API 请求失败 (已重试 ${maxRetries} 次): ${classified.message}`)
      }

      // 等待后重试
      const delay = getBackoffDelay(attempt, baseDelay)
      console.log(`  ⏳ ${delay}ms 后重试 (第 ${attempt + 1}/${maxRetries} 次)...`)

      // 支持 signal 中断等待
      await sleep(delay, signal)
    }
  }

  throw lastError
}

/**
 * 可中断的 sleep
 */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('用户中断了操作'))
      return
    }
    const timer = setTimeout(resolve, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('用户中断了操作'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 插件加载器 — 从外部文件动态加载工具
 *
 * 插件是一个独立 .js 文件，导出工具接口：
 * { name, description, inputSchema, execute }
 *
 * 放在 --plugin-dir 指定的目录下，启动时自动加载。
 */
import fs from 'fs/promises'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

/**
 * 从目录加载插件
 * @param {string} dir - 插件目录路径
 * @returns {Promise<object[]>} 工具列表
 */
export async function loadPlugins(dir) {
  if (!dir) return []

  const absDir = path.resolve(dir)
  let files
  try {
    files = await fs.readdir(absDir)
  } catch {
    console.log(`  ⚠ 插件目录不存在: ${dir}`)
    return []
  }

  const jsFiles = files.filter(f => f.endsWith('.js') && !f.startsWith('.'))
  const tools = []

  for (const file of jsFiles) {
    try {
      const filePath = path.join(absDir, file)
      const module = await import(pathToFileURL(filePath).href)

      // 支持 export default 和 export const xxx
      const toolDef = module.default || module[file.replace('.js', '')] || Object.values(module)[0]

      if (!toolDef || !toolDef.name || !toolDef.execute) {
        console.log(`  ⚠ 插件 ${file} 缺少 name 或 execute，已跳过`)
        continue
      }

      tools.push({
        name: toolDef.name,
        description: toolDef.description || '',
        inputSchema: toolDef.inputSchema || { type: 'object', properties: {} },
        execute: toolDef.execute
      })
      console.log(`  🔌 加载插件: ${toolDef.name} (${file})`)
    } catch (err) {
      console.log(`  ⚠ 插件 ${file} 加载失败: ${err.message}`)
    }
  }

  return tools
}

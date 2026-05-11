# AI 测试助手

基于 Anthropic Claude 构建的终端 AI 测试助手。自动编写、运行、修复测试，覆盖从源码分析到测试质量评估的完整流程。

支持交互式 REPL 和单次执行两种模式，内置水豚噜噜宠物陪伴系统 🐹

## 快速开始

```bash
# 安装依赖
cd test-assistant && npm install

# 交互模式（默认）
export ANTHROPIC_API_KEY=sk-ant-...
node index.js
# 进入交互式 REPL，输入指令即可

# 单次执行模式
node index.js "为 src/user.ts 写测试"
```

### 环境变量

| 变量 | 必填 | 说明 |
|------|------|------|
| `ANTHROPIC_API_KEY` | ✓ | API 密钥 |
| `ANTHROPIC_BASE_URL` | | API 地址（代理） |
| `ANTHROPIC_MODEL` | | 模型名，默认 `claude-sonnet-4-6` |
| `ANTHROPIC_AUTH_TOKEN` | | 可用于替代 `ANTHROPIC_API_KEY` |

同时支持从 `~/.claude/settings.json` 的 `env` 字段自动读取环境变量（环境变量优先级更高）。

### 后端支持

- **Anthropic 直连** — 设置 `ANTHROPIC_API_KEY`
- **Anthropic 代理** — 设置 `ANTHROPIC_BASE_URL` + `ANTHROPIC_API_KEY`
- **AWS Bedrock** — 设置 AWS 凭证（SDK 自动检测）
- **Google Vertex AI** — 设置 Google 应用默认凭证（SDK 自动检测）

### 选项

```bash
# 强制加载指定 skill（注入 system prompt）
node index.js --skill sqlalchemy "为 models/order.py 写测试"

# 加载外部插件工具
node index.js --plugin-dir ./custom-tools "运行自定义测试检查"

# 查看帮助
node index.js --help
```

## 功能

### 交互式 REPL（默认模式）

不带参数运行时进入交互模式，支持对话历史保留，可在多次对话中持续追踪项目状态。

内置命令：
- `/help` — 帮助
- `/clear` — 清屏
- `/pet` — 查看水豚噜噜的状态
- `/exit` — 退出

### 源码分析

| 功能 | 说明 |
|------|------|
| 导出函数分析 | 识别函数签名、参数、返回值 |
| 依赖追踪 | 递归分析 import 链，区分外部包和内部模块 |
| Mock 代码生成 | 自动生成 `unittest.mock.patch()` / `vi.mock()` 样板 |

### 测试运行与质量

| 功能 | 说明 |
|------|------|
| 自动测试运行 | 自动探测 vitest/jest/pytest，返回结构化结果 |
| 覆盖率分析 | 支持 vitest、jest、pytest-cov |
| 测试质量评估 | 断言统计、反模式检测、质量评分 |

### 智能特性

- **对话压缩** — 超过 20K token 时自动压缩旧对话，节省上下文窗口
- **会话记忆** — 跨 session 保存项目信息、已生成文件清单和已知问题
- **熔断机制** — 同一工具连续参数错误 3 次时自动跳过
- **自动重试** — API 调用失败时自动重试（最多 3 次）
- **Skill 按需加载** — 不调用不消耗 token

### Skill 系统

Skills 是 markdown + YAML frontmatter 格式的领域知识文件，放在 `skills/` 目录下：

```yaml
---
name: sqlalchemy
description: SQLAlchemy ORM 测试最佳实践
when_to_use: 项目使用了 SQLAlchemy ORM
version: 0.1.0
---

## SQLAlchemy ORM 测试
```

模型通过 `skill("<name>")` 工具按需加载。加新 skill 只需新建 `.md` 文件。

### 插件系统

插件是独立的 `.js` 文件，导出统一工具接口：

```javascript
export default {
  name: 'myTool',                    // LLM 调用时使用的名称
  description: '...',                 // 描述
  inputSchema: {                      // 参数 Schema
    type: 'object',
    properties: { ... },
  },
  async execute(input) { ... }        // 执行逻辑
}
```

通过 `--plugin-dir` 加载，启动时自动扫描目录中所有 `.js` 文件。

## 架构

```
用户输入 → Agent 循环 → LLM → 工具调用 → 执行 → 结果喂回 → LLM ...
                            ↑                          │
                            └────── 循环直到完成 ───────┘
```

### 核心文件

| 文件 | 职责 |
|------|------|
| `index.js` | CLI 入口，参数解析，模式选择 |
| `agent.js` | Agent 循环（对话上下文、工具编排、熔断、压缩） |
| `repl.js` | 交互式 REPL 界面 |
| `prompts/system.js` | 系统提示词 |
| `tools/index.js` | 工具注册中心 |
| `skills/loader.js` | Skill 加载器（YAML frontmatter 解析） |
| `utils/memory.js` | 会话记忆（跨 session 保存/加载） |
| `utils/compression.js` | 对话压缩（超长对话自动摘要） |
| `utils/pet.js` | 水豚噜噜宠物系统 🐹 |
| `utils/pluginLoader.js` | 插件加载器 |
| `utils/retry.js` | API 调用重试 |

## 使用示例

```bash
# 交互模式（默认）
node index.js

# 生成测试 → 运行 → 修复 → 验证
node index.js "为 src/services/user.js 写测试"

# 带依赖追踪（推荐）
node index.js "先用 traceDependency 分析 src/services/user.js 的依赖树，再写测试"

# 诊断失败测试
node index.js "运行测试，分析失败原因并修复"

# 质量评估
node index.js "分析 test/user.test.js 的质量，给出改进建议"

# 覆盖率分析
node index.js "运行覆盖率报告，补充未覆盖代码的测试"
```

## 实际运行表现

| 项目 | 技术栈 | 加载 skill | 轮次 | 测试结果 |
|------|--------|-----------|------|---------|
| **gita** (Git 工具) | Python CLI | python | 6 | 66 ✅ |
| **dingcan** (订餐系统) | FastAPI + SQLAlchemy | fastapi + sqlalchemy | 8 | 11 ✅ |
| **dingcan** (auth 模块) | FastAPI + JWT | fastapi + sqlalchemy | 9 | 9 ✅ |
| **workbrief-ai** (周报工具) | Python 纯函数 | python | 9 | 19 ✅ |

## 路线图

| Phase | 状态 | 内容 |
|-------|------|------|
| **1** | ✅ 完成 | Agent 循环 + 读写文件 + 测试运行 |
| **2** | ✅ 完成 | 结构化测试解析 + 代码搜索 + 覆盖率分析 |
| **3** | ✅ 完成 | 源码分析 + Mock 生成 + 测试质量分析 + 交互确认 |
| **4** | ✅ 完成 | 依赖追踪 + Skill 系统 + 熔断 + Python 支持 |
| **5** | ✅ 完成 | REPL 交互模式 + 宠物系统 + 插件系统 + 对话压缩 + 会话记忆 |

## 工具编写指南

在 `tools/` 目录下新建文件，统一接口：

```javascript
export const myTool = {
  name: 'toolName',
  description: '...',
  inputSchema: {
    type: 'object',
    properties: { ... },
  },
  async execute(input) {
    return JSON.stringify(result)
  }
}
```

在 `tools/index.js` 中注册即可生效。

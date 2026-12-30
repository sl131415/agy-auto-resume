<div align="center">

# agy-auto-resume

**零外部依赖、零额外 Token 消耗的 Google Antigravity 限额重置自动续跑器与本地 Web 控制台。**

[English](README.md) | [简体中文](README.zh-CN.md)

[![CI](https://img.shields.io/github/actions/workflow/status/sl131415/agy-auto-resume/ci.yml?label=CI&style=flat-square)](https://github.com/sl131415/agy-auto-resume/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-%3E%3D18.18-339933?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![零依赖](https://img.shields.io/badge/dependencies-0-2563eb?style=flat-square)](package.json)
[![平台](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-64748b?style=flat-square)](#30-秒极速上手复制即用)
[![License: MIT](https://img.shields.io/badge/license-MIT-eab308?style=flat-square)](LICENSE)

</div>

---

同时开了一堆并行任务，周限额还很充足，但 5 小时限额快耗尽、人要去睡觉了？只需要告诉 `agy-auto-resume` **还有多久重置**、勾选要续跑的对话，就能放心休息。

到点后，它会通过 Antigravity 官方 `agentapi send-message --as-user` 自动以**你的本人身份**给这些对话发送 `"继续"`（或任意自定义内容），每发完一个立刻落盘记账，绝不重复发送。

## 一眼看懂：它解决什么问题？

| 场景 | 手动做法 | 用 `agy-auto-resume` |
| --- | --- | --- |
| 凌晨 5h 限额用光 | 定闹钟爬起来挨个窗口敲“继续” | 10 秒排好队列，安心睡到自然醒 |
| 等待额度重置期间 | 开着 AI 循环盯时间，白烧额度 | 纯本地 Node.js 脚本定时巡检，**0 额外 Token** |
| Windows 发中文消息 | 经 `cmd.exe` 包装脚本容易乱码 | 自动直调原生 `language_server.exe`，中文 100% 稳定 |
| 发送途中网络抖动 | 不知道哪个对话发过、哪个没发 | 每发完一条原子保存，只重试失败项，不重发 |
| 换电脑 / 开源分享 | 写死盘符用户名，别人跑不起来 | 零 `npm install`、零硬编码路径，数据独立存 `~/.agy-auto-resume/` |

---

## 30 秒极速上手（复制即用）

### 首次安装（只需做这一次，3 行命令）

前提：已安装 **Node.js 18.18+** 与 **Google Antigravity**。

```bash
git clone https://github.com/sl131415/agy-auto-resume.git
cd agy-auto-resume
node bin/agy-resume.mjs install
```

> **顺手打开两个开关（仅首次）：**
> 1. 打开 Antigravity 左侧 **自动化（Automations）** 面板，启用 **Antigravity Auto-Resume**（出于安全规范，新安装的自动化默认处于禁用状态）。
> 2. 打开 **设置 → App Settings**，开启 **Keep computer awake**（防止电脑休眠错过触发时间）。

### 以后每次用 — 方式 A：网页点选（最省事）

```bash
node bin/agy-resume.mjs ui --open
```

- Windows 用户直接双击 `scripts/start-dashboard.cmd` 即可自动弹出浏览器中文面板。
- 在网页里填上 **View Usage** 显示的小时和分钟（默认自动多加 **3 分钟安全缓冲**），在下方列表鼠标打勾，点击 **加入自动续跑队列**。
- 提交后**直接关掉浏览器和黑框即可**，后台定时器会准点执行。

### 以后每次用 — 方式 B：命令行复制模板（只改 2 个地方）

```powershell
# 只需要改 `2h34m`（剩余时间）和 `4`（最近几个对话），其余一个字都不用动
node bin/agy-resume.mjs add --in 2h34m --recent 4
```

更多直接复制就能用的常用模板：

```powershell
# 直接写中文剩余时间也可以（同样自动 +3 分钟缓冲）
node bin/agy-resume.mjs add --in 2小时34分 --recent 4

# 指定具体时刻（如果今天该时刻已过，会自动推到明天）
node bin/agy-resume.mjs add --at 03:40 --recent 4 --msg "继续"

# 指定特定对话 ID
node bin/agy-resume.mjs scan --limit 10
node bin/agy-resume.mjs add --in 1h30m --ids <对话ID1>,<对话ID2> --msg "继续"

# 查看队列 / 模拟检测（不发送）/ 取消任务
node bin/agy-resume.mjs list
node bin/agy-resume.mjs run --dry-run --verbose
node bin/agy-resume.mjs cancel <job-id>
```

> **小提示**：`--recent N` 按最后活跃时间选取最新的 `N` 个用户对话。回车后屏幕会打印出实际选中的对话标题，如果混进了无关闲聊，直接用 `node bin/agy-resume.mjs cancel <job-id>` 取消重排即可。

---

## 核心亮点

- **零额外 Token 消耗** — Antigravity 定时 Sidecar 每 2 分钟唤醒本地脚本看一眼账本，没到点 10ms 静默退出，全程不调用大模型。
- **零 npm 依赖** — 仅用 Node.js 内置模块（`>= 18.18`），无 `node_modules`，Windows / macOS / Linux 全平台即拉即用。
- **离线暗黑 Web 控制台** — 仅监听 `127.0.0.1`，零外部 CDN，支持中/英切换、每秒倒计时跳动、搜索勾选对话、一键模拟检测与日志查看。
- **Windows 中文防乱码** — 自动提取原生 `language_server.exe` 直接以 Unicode 参数调用，绕开 `cmd.exe` 代码页乱码坑。
- **中文项目路径兼容** — 安装器在纯英文 Sidecar 目录生成轻量 `entry.mjs`，通过 `file://` URL 动态加载主逻辑，仓库放中文路径下也照样稳跑。
- **自动密钥脱敏** — 扫描对话摘要时自动掩码常见 API Key / Token（`sk-*`、`ghp_*`、`Bearer *`、`AIza*` 等）。
- **原子落盘 & 断点重试** — 每次发送后用临时文件原子替换 `tasks.json`，瞬时报错仅重试未发送项。
- **可选 Webhook 通知** — 传 `--webhook <url>` 可在整批完成后自动推送 JSON 汇总通知。

## 工作原理

```mermaid
flowchart LR
  U["用户（Web 面板 / CLI）"] --> T["~/.agy-auto-resume/tasks.json"]
  S["Antigravity 定时 Sidecar<br/>（每 2 分钟 · 0 Token）"] --> E["entry.mjs（纯 ASCII 入口）"]
  E --> R["src/core/runner.mjs"]
  R --> T
  R --> A["language_server agentapi<br/>send-message --as-user"]
  A --> C["待续跑对话"]
  R --> W["可选 Webhook 回调"]
```

## 全部命令速查表

| 命令 | 说明 |
| --- | --- |
| `scan [--limit N] [--query 关键词] [--all] [--json]` | 扫描本机最近对话（自动脱敏密钥） |
| `add (--in 时长 \| --at 时间) (--ids ... \| --recent N)` | 创建自动续跑批次 |
| `list [--all] [--json]` | 查看待处理/失败任务（加 `--all` 查看全部历史） |
| `cancel <job-id>` | 取消待执行批次（支持 ID 唯一前缀） |
| `retry <job-id>` | 重试失败或已取消批次中的未发送目标 |
| `clear` | 清理已完成/已取消记录 |
| `logs [--lines N]` | 查看最近执行日志 |
| `run [--dry-run] [--verbose]` | 立即执行一次队列巡检 |
| `ui [--port N] [--open]` | 启动 `127.0.0.1` 本地 Web 控制台 |
| `install [--interval 分钟] [--tz IANA]` | 生成 Antigravity Sidecar 配置（默认禁用） |
| `uninstall` | 卸载生成的 Sidecar 文件（保留 `tasks.json`） |
| `doctor` | 检查 Node、路径、`agentapi` 与队列健康度 |

## 环境变量覆盖

| 变量名 | 默认值 | 用途 |
| --- | --- | --- |
| `AGY_RESUME_HOME` | `~/.agy-auto-resume` | 队列（`tasks.json`）与日志（`history.log`）目录 |
| `AGY_CONFIG_DIR` | `~/.gemini/config` | `sidecars/` 所在配置目录 |
| `AGY_APP_DIR` | `~/.gemini/antigravity` | Antigravity 应用目录（`bin/`、`brain/`） |
| `AGY_BRAIN_DIR` | `$AGY_APP_DIR/brain` | 自定义对话扫描目录 |
| `AGY_LANGUAGE_SERVER_BIN` | 自动探测 | 手动指定 `language_server(.exe)` 路径 |

## 安全与隐私设计

- **仅限本机回环**：Web 服务仅绑定 `127.0.0.1`，并校验 `Host` 请求头防御 DNS rebinding。
- **绝不越权开启后台任务**：安装器绝不读取或修改 `~/.gemini/config/config.json`，新自动化默认禁用，必须由用户亲自启用。
- **默认零外网请求**：除非你显式配置 `--webhook`，否则不向任何外部地址发请求。
- **代码与隐私分离**：任务队列与日志存放在用户目录 `~/.agy-auto-resume/`，不随代码提交。

## 本地测试与贡献

```bash
npm test        # 运行全部 6 套单元测试（临时目录隔离，不污染本机数据）
npm run doctor  # 一键环境体检
```

欢迎提 Issue 或 PR，详情见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 常见问题

**电脑休眠了还能准时发送吗？**
不能。请在 Antigravity 的 **设置 → App Settings** 中开启 **Keep computer awake**。

**关掉网页或命令行窗口会影响已排好的任务吗？**
不会。队列保存在 `~/.agy-auto-resume/tasks.json`，真正到点发消息的是 Antigravity 后台定时器。

**为什么需要手动填入剩余时间？**
Antigravity 的公开 CLI 暂不提供账号 5h 限额倒计时接口，所以由你填入 **View Usage** 看到的剩余时间（支持 `2h34m` 或 `2小时34分`），程序默认再加 `+3m` 缓冲避免卡边失败。

## 开源协议

[MIT](LICENSE)

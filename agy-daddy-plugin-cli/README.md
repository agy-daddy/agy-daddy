# @agy-daddy/plugin-cli

Agy-Daddy 官方 Layer 1 终端与多路复用器启动插件：顶栏 CLI 胶囊与多平台终端一键唤起。

- **npm 包名**：`@agy-daddy/plugin-cli`
- **Layer 层级**：Layer 1（接入与工作区层）
- **信任等级**：官方 `T0`（声明 `dom:read`、`dom:write`、`bridge:route`、`process:spawn`、`fs:brain-read`、`rpc:read` 权限）
- **适用场景**：一键从当前会话工作区启动独立终端 CLI（Terminal、iTerm2、Ghostty、Warp、Rex、WezTerm、tmux、Windows Terminal、PowerShell 等），以及在聊天区 Shell 代码块一键 `▶ 运行` 并于下方展开内嵌流式输出抽屉。

---

## 核心功能与安全默认值

- **跨平台终端集成**：智能探测并支持 macOS、Linux 与 Windows 下的主流终端与复用器（Terminal、iTerm2、Alacritty、Kitty、Ghostty、Warp、Rex、WezTerm、tmux、Windows Terminal、PowerShell）。
- **工作区上下文与环境继承**：自动识别当前 Antigravity 会话的工作区绝对路径，并软消费可选 `proxy.getCliEnv()` 自动继承代理环境变量（`127.0.0.1:18766`）与真彩色支持。
- **聊天区 Shell 代码块一键运行与内嵌抽屉**：自动识别对话区 `bash` / `sh` / `zsh` / `shell` / `console` / `terminal` 代码块（严格排除非 Shell 语言、编辑器区域与终端输出卡片），支持内嵌流式输出抽屉（实时 `stdout`/`stderr`、工作目录 `cwd`、耗时、退出码、停止进程组/重跑/复制/收起）及 `Shift + 点击` /「终端」按钮在系统终端中运行。
- **安全与防挂死保护**：
  - 高危破坏性命令（如 `rm -rf /`、`mkfs`、`dd if=` 等）弹出明确二次确认，绝不静默执行；
  - 可能导致重启/退出宿主 `Antigravity` 的命令自动切至独立系统终端执行；
  - 独立进程组（`detached`）确保点击「停止」或超时熔断时彻底杀干净子进程树；
  - Remote SSH 窗口自动安全禁用本机运行按钮，防止误在本机执行远端命令；
  - 输出超过 `codeBlockMaxOutputBytes` 时安全截断并提示。
- **参数安全转义**：严格转义 `muxHost`、自定义启动参数与工作路径，拦截命令注入。
- **安全默认值**：
  - `cliPermissionMode: "default"`：默认保持标准权限模式，不默认开启免审核高危模式；
  - `cliMuxHost: ""`：默认本地启动，不预连未受信任远程主机。

---

## 安装与启用方式

### 1. 随官方全量安装
```sh
agy-daddy plugin install --official
```

### 2. 单独安装
```sh
agy-daddy plugin install npm:@agy-daddy/plugin-cli
```

### 3. 宿主设置中心与顶栏交互
安装后自动激活（`onStartup`）。插件在顶栏右侧集群挂载 CLI 启动胶囊（order: 40）。点击即可在新终端窗口中进入当前工作区并启动 CLI，亦可在设置中心「CLI 终端启动器」中配置常用命令与终端路径。

---

## 配置项说明表

对照 `settings.schema.json`：

| Key | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `terminalApp` | `enum` | `"auto"` | 目标终端 / 多路复用器：从顶栏点击 CLI 胶囊时优先唤起的终端或会话复用器（可选 auto, Terminal, iTerm2, Alacritty, Kitty, Ghostty, Warp, Rex, WezTerm, tmux, Windows Terminal, PowerShell） |
| `customTerminalPath` | `string` | `""` | 终端程序路径：切换终端后自动检测并回显路径；检测失败时请手动输入或点击「浏览选择」 |
| `cliMuxHost` | `string` | `""` | SSH 多路复用主机：支持下拉选择 ~/.ssh/config 主机或直接输入 user@host；留空则在本地启动 |
| `cliLabel` | `string` | `"CLI"` | 默认按钮显示名称：自定义顶栏默认 CLI 启动按钮与菜单标题的显示名称 |
| `cliDefaultModel` | `string` | `""` | 默认 CLI 模型：支持下拉选择可用模型或直接输入自定义模型标识，留空沿用 CLI 默认配置 |
| `cliPermissionMode` | `enum` | `"default"` | 启动权限模式：设置启动 agy 时的工具执行权限策略；可选 `default`（标准）或 `bypass`（免审核，仅建议在受信任工作区使用） |
| `cliDefaultCommand` | `string` | `""` | 默认启动命令：根据模型与权限选项自动拼接生成，支持直接编辑或追加参数 |
| `quickCommands` | `list` | `[]` | 自定义快捷启动命令：添加任意终端命令用于顶栏快速启动（如 claude、codex、npm run dev 等），可选择固定在顶栏或收纳进 CLI 菜单 |
| `enableCodeBlockRunner` | `boolean` | `true` | 启用聊天区 Shell 代码块一键运行：在对话区 Shell 代码块操作栏挂载 `▶ 运行` 按钮与内嵌流式输出抽屉 |
| `codeBlockDefaultMode` | `enum` | `"inline"` | 代码块默认运行方式：可选 `"inline"`（内嵌流式抽屉）或 `"external-terminal"`（系统独立终端）；`Shift + 点击` 可临时切换 |
| `codeBlockMaxOutputBytes` | `number` | `262144` | 单次最大输出保留字节数（4096–4194304）：超出后安全截断以保护渲染性能 |
| `codeBlockTimeoutSec` | `number` | `120` | 单次命令超时熔断时长（5–3600 秒）：超时后自动终止整个进程组 |

### 声明式操作（Actions）
- **在新终端启动 CLI (`launch`)**：触发命令 `cli.launch`。

---

## 提供的服务 / 事件 / 命令 / 扩展位

严格依据 `agy-plugin.json` 声明：

- **Permissions**：`dom:read`、`dom:write`、`bridge:route`、`process:spawn`、`fs:brain-read`、`rpc:read`
- **Requires Anchors**：
  - `topbar.rightCluster`：顶栏右侧集群锚点（用于挂载 CLI 启动胶囊）
- **Services (provides)**：
  - `cli`（版本 `1.0.0`，realm: `node`）
- **Events (provides)**：
  - `cli:run-output@1`（内嵌代码块流式输出与状态变更事件）
- **Consumes Services**：
  - `proxy`（版本 `^1.0.0`，optional: `true`）
- **Commands (contributes)**：
  - `cli.launch`：在新终端启动 CLI
- **Topbar Units (contributes)**：
  - `cli`（order: `40`）

---

## 使用示例与本地测试

### 使用示例
在 Antigravity 中打开一个项目后，直接点击顶栏的「CLI」胶囊，即可自动在系统默认终端（或配置的 iTerm2 / tmux）中唤起命令行会话，且工作目录自动定位到当前项目路径。

### 本地测试
在插件目录下执行自动化单元测试：
```sh
npm test
```

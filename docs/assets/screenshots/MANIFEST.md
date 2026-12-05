# v1.2.0 实机截图清单（Screenshots Manifest）

所有截图均在 `terminal-mac` 虚拟 Mac 中基于 `main`（`4920b2f`）实机运行增强版 Antigravity 与 `agy-daddy` v1.2.0 官方及社区插件拍摄，并已完成脱敏核查与无损 PNG 优化。

## 截图索引

| # | 文件名 | 分辨率 | 版本 | 覆盖插件 / 功能 | 脱敏核查结论 |
|---|---|---|---|---|---|
| 1 | `topbar-and-popover.png` | `1280×800` | `v1.2.0` | 统一顶栏胶囊（`usage`、`quota`、`cli`、`proxy`、`customizations`、设置入口）与额度监控 Popover | 通过：无真实 API Key、Token、私人邮箱或私密仓库 |
| 2 | `discover-marketplace.png` | `823×602` | `v1.2.0` | 宿主内插件市场 Discover（来源筛选、分类过滤、信任等级筛选、插件卡片与一键安装/管理） | 通过：已裁剪为设置模态框内容区，排除底部账号邮箱 |
| 3 | `customizations-center.png` | `1280×800` | `v1.2.0` | `agy-daddy-plugin-customizations` 自定义中心（20K 上下文预算、Skills / Rules / Hooks / MCP / Plugins 分布与工作区级开关） | 通过：已将卡片中的本机用户路径前缀脱敏替换为通用路径 `~/.gemini/config/plugins/...`，无本机用户名或敏感个人路径 |
| 4 | `right-sidebar-git-review.png` | `1280×800` | `v1.2.0` | 右侧栏 Git Diff 审批 / 回退面板（文件/Hunk 级 Accept & Revert、GitHub 视图切换与恢复点） | 通过：仅包含测试工作区示例文件变更 |
| 5 | `right-sidebar-external-agent.png` | `1280×800` | `v1.2.0` | 右侧栏外部 Agent 面板（PR #163 `community.pi-agent:pi` 入口、CLI 检测状态与安装引导） | 通过：无真实外部凭证或私人信息 |
| 6 | `settings-center.png` | `823×602` | `v1.2.0` | 原生设置中心集成（任务状态通知开关、默认订阅事件、脱敏凭证存储与内置通道配置） | 通过：已裁剪为设置模态框内容区，排除底部账号邮箱与未配置凭证 |
| 7 | `chat-nav-and-composer.png` | `1280×800` | `v1.2.0` | `chat-nav` 右侧悬浮会话导航（跳转/导出/搜索）与 `composer` 快捷操作栏及发送前密钥脱敏拦截弹窗 | 通过：使用合成占位字符串演示拦截，弹窗仅展示 `sk-***890` 脱敏预览 |
| 8 | `sidebar-and-pet.png` | `1280×800` | `v1.2.0` | `sidebar` 增强侧边栏（工作区/项目分组）与 `pet` 桌面宠物状态栏（当前模型与流式速率） | 通过：仅展示测试工作区会话列表 |
| 9 | `pc-web-workbench.png` | `1280×706` | `v1.2.0` | `agy-daddy-plugin-web` PC Web 工作台（三栏布局、顶栏监控、会话导航、输入框增强与右侧 Git Diff 面板） | 通过：已裁剪浏览器地址栏（不含配对 Token 参数），右侧工作区已切换至测试仓库 `agyd44-ui-ws`（无本机用户路径），左侧同步项目中的本机用户名已脱敏替换为 `demo-workspace` |
| 10 | `mobile-remote-pwa.png` | `443×580` | `v1.2.0` | `agy-daddy-plugin-remote` 手机远程访问 PWA（移动端窄屏视口、Git Worktree 与工作区变更暂存/提交） | 通过：仅展示测试仓库与合成 Worktree 路径 |

## 未覆盖部分与说明

- `right-sidebar-external-agent.png`：虚拟机未全局安装 `@mariozechner/pi-coding-agent` CLI，因此展示 PR #163 新增的「未检测到 CLI (pi)」状态及安装引导界面；已就绪流式对话状态未在此图中展开。
- `settings-center.png`：内置通知通道（Bark）保持未配置真实 Key 状态，仅展示脱敏存储提示与订阅事件开关。

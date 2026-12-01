# @agy-daddy/plugin-customizations

Antigravity 自定义项增强中心插件（`agy-daddy.customizations`）。

## 功能特性

- **双模式呈现**：
  - **替换原生自定义项（默认）**：进入原生 `/customizations` 页面时，以零侵入 CSS 方式原地呈现完整增强中心，保留原生 DOM，支持右上角一键切回原生视图；当原生容器不可用时自动降级为独立完整页。
  - **独立完整功能页**：保留原生自定义项界面不变，通过顶栏快捷胶囊或命令打开完整功能页浮层。
- **20,000 Token 上下文预算监控**：实时统计全局与工作区 `.agents/` 资产占用及 Rules 独立预算池，自动识别超标被排除项并提供一键转为 Smart Lazy 修复入口。
- **全资产统一治理**：管理 Global (`~/.gemini/config`) 与 Workspace (`.agents/`) 下的 Plugins、Skills、Rules、Hooks、MCP Servers，支持启停、一键落位工作区 / 迁至全局、本地目录复制/软链导入、市场安装与二次确认卸载。
- **MCP 加载策略与备份回滚**：支持 `Smart Lazy`、`Force Eager`、`Proxy Schema` 策略改写，变更前自动备份 `mcp_config.json` 并支持一键回滚。

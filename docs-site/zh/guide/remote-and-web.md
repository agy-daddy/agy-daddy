# PC Web 与手机远程协同

Agy-Daddy v1.2.0 基于 `@agy-daddy/host` 四域事件与服务总线，提供桌面与移动端双端协同工作台：

## 1. PC Web 桌面工作台（`@agy-daddy/plugin-web`）

在本地启动或打开 `127.0.0.1:18767` 浏览器工作台：

```sh
agy-daddy web
```

![PC Web 工作台](/screenshots/pc-web-workbench.png)

- **三栏布局**：左侧同步工作区与会话树，中间实时对话流与 Artifacts 渲染，右侧集成 Git Diff 审批与文件检视。
- **底座控制台**：直接在浏览器中管理插件启停、查看遥测统计与敏感能力审计日志。

## 2. 移动端远程 PWA（`@agy-daddy/plugin-remote`）

通过 `18765` 端口在手机端远程接管 Antigravity，支持搭配 Cloudflare Tunnel 实现公网安全穿透：

```sh
agy-daddy remote
```

![移动端远程 PWA](/screenshots/mobile-remote-pwa.png)

- **扫码配对**：点击 Antigravity 顶栏 `remote` 胶囊即可弹出带配对 Token 的二维码。
- **Git Worktree 与暂存提交**：针对移动端窄屏优化，支持随时切换 Worktree、查看 Diff、暂存并提交变更。
- **多浏览器隔离**：不同移动设备会话相互隔离，不在公开界面暴露配对凭证。

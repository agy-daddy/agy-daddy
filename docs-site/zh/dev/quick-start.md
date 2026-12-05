# 插件开发快速上手与清单规范

本节介绍如何基于 `@agy-daddy/host` v1.2.0 脚手架创建插件、编写 `agy-plugin.json` 清单与声明式配置，并理解隔离世界权限策略。

## 1. 从脚手架模板快速起步

基于仓库内 `agy-daddy-plugin-template/` 或调用 `@agy-daddy/host/sdk` 生成脚手架：

```sh
node -e '
  const { createPluginScaffold } = require("./agy-daddy-host/sdk");
  createPluginScaffold("./my-agy-plugin", {
    id: "your-publisher.my-plugin",
    publisher: "your-publisher",
    displayName: "My Plugin"
  });
'
```

最小插件目录结构：

```text
my-agy-plugin/
├── agy-plugin.json        # 清单（world: "isolated"、permissions、contributes）
├── settings.schema.json   # 声明式配置项与操作按钮
├── package.json           # 零第三方运行依赖（"dependencies": {}）
├── src/
│   ├── node.js            # Node Worker 入口：activate(host) / deactivate()
│   └── renderer.js        # 隔离世界 UI 入口：mount(ctx)
└── test/
    └── plugin.test.js     # 基于 createMockHostHarness() 的契约测试
```

## 2. 清单规范（`agy-plugin.json`）与配置 Schema

所有插件必须声明 `"world": "isolated"`，且**严禁**申请 `"page:main-world"` 或已废弃的 `"migrations"`：

```json
{
  "schemaVersion": 1,
  "id": "your-publisher.my-plugin",
  "publisher": "your-publisher",
  "version": "1.0.0",
  "license": "MIT",
  "displayName": { "en": "My Plugin", "zh-CN": "我的插件" },
  "description": { "en": "Example isolated plugin", "zh-CN": "示例隔离插件" },
  "engines": { "agyDaddy": "^1.2.0" },
  "main": "./src/node.js",
  "renderer": "./src/renderer.js",
  "world": "isolated",
  "activationEvents": ["onStartup"],
  "permissions": ["dom:write", "bridge:route"],
  "contributes": {
    "topbar.units": [],
    "rightSidebar.entries": [],
    "settingsPage.injections": [],
    "settings": { "schema": "./settings.schema.json" },
    "commands": []
  }
}
```

### 声明式配置（`settings.schema.json`）

- 敏感字段（Token、密码、API Key）必须标记 `"secret": true` 与 `"writeOnly": true`，由底座通过 `redactWriteOnlySettings()` 自动脱敏。
- 可声明 `actions` 按钮，在 Antigravity 原生设置弹窗中直接触发插件命令或 Bridge 路由。

## 3. Isolated-World 沙箱与能力权限策略

插件运行在两个严格隔离的运行域中：
1. **浏览器 `isolated` 隔离世界**（`src/renderer.js`）：禁止接触 `page:main-world`，通过 Shadow DOM 隔离样式，使用 `__agy_xworld_<nonce>` 进行跨世界通信。
2. **Node `--permission` Worker**（`src/node.js`）：由 `agy-daddy-host/src/contracts/capability-policy.js` 强校验，所有敏感调用写入 `logs/capability-audit.jsonl`。

| 能力标识 | 分类 / 访问级别 | `T0` | `T1` | `T2` | 作用域与执行边界 |
|---|---|---|---|---|---|
| `dom:read` | `dom` / `read` | `auto` | `auto` | `auto` | 在隔离渲染世界读取 DOM |
| `dom:write` | `dom` / `write` | `auto` | `auto` | `auto` | 在隔离渲染世界写入 DOM / Shadow DOM |
| `page:main-world` | `dom` / `control` | `auto` | `confirm` | `confirm` | 静态门禁全量禁止所有插件申请 |
| `rpc:read` | `rpc` / `read` | `auto` | `auto` | `auto` | 底座 IPC 只读白名单 `RPC_READ_ALLOWLIST` |
| `rpc:write` | `rpc` / `write` | `auto` | `confirm` | `confirm` | 底座 IPC 写入白名单 `RPC_WRITE_ALLOWLIST` |
| `bridge:route` | `bridge` / `write` | `auto` | `auto` | `auto` | 注册本地 Bridge 路由 |
| `fs:plugin-data` | `fs` / `write` | `auto` | `auto` | `auto` | 读写插件自身数据目录（`Node --permission`） |
| `fs:brain-read` | `fs` / `read` | `auto` | `auto` | `auto` | 只读 `~/.gemini/antigravity/brain` |
| `fs:user-files` | `fs` / `write` | `auto` | `warn-auto` | `confirm` | 读写工作区/用户文件（屏蔽敏感系统路径） |
| `net:listen` | `net` / `control` | `auto` | `warn-auto` | `confirm` | 监听本地 `127.0.0.1` HTTP/WS 端口 |
| `net:outbound:*` | `net` / `write` | `auto` | `warn-auto` | `confirm` | 发起出站 HTTP/HTTPS（支持限定域名，如 `net:outbound:api.telegram.org`） |
| `process:spawn` | `process` / `exec` | `auto` | `confirm` | `confirm` | 启动子进程 |
| `host:launch-args` | `host` / `control` | `auto` | `confirm` | `confirm` | 影响 Antigravity 启动参数 |
| `host:control` | `host` / `control` | `auto` | `confirm` | `confirm` | 调用底座生命周期与控制接口 |
| `native:install` | `native` / `write` | `auto` | `warn-auto` | `confirm` | 安装原生 Rule / Hook / MCP 集成 |
| `ui:desktop-overlay` | `ui` / `write` | `auto` | `warn-auto` | `confirm` | 创建透明桌面置顶浮窗 |
| `notifications:channel` | `notifications` / `write` | `auto` | `warn-auto` | `confirm` | 注册外部通知通道（`host.notifications`） |
| `git:read` | `git` / `read` | `auto` | `warn-auto` | `confirm` | 读取 Git 状态、Diff 与恢复点（`host.git`） |
| `git:write` | `git` / `write` | `auto` | `confirm` | `confirm` | 按 Hunk 暂存/回退改动并创建恢复点（`host.git`） |
| `github:read` | `github` / `read` | `auto` | `warn-auto` | `confirm` | 通过本地 `gh` CLI 读取仓库/Issue/PR（`host.github`） |
| `github:write` | `github` / `write` | `auto` | `confirm` | `confirm` | 评论或审批 Issue 与 PR（`host.github`） |
| `agents:adapter` | `agents` / `write` | `auto` | `warn-auto` | `confirm` | 注册外部 CLI Agent 适配器（`host.agents`） |
| `env:*` | `env` / `read` | `auto` | `confirm` | `confirm` | 读取环境变量（自动屏蔽密钥及高危变量） |

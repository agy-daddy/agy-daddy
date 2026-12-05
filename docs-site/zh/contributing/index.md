# 协作开发指南

本指南为 **Agy-Daddy** Monorepo 贡献者提供开发入口，涵盖包结构、本地环境、测试与门禁、分支与 PR 规范、虚拟机视觉验证及发版工程。完整治理制度请参阅 `agy-daddy-.github/CONTRIBUTING_zh.md`。

## 1. Monorepo 包结构

| 目录 | 包名 / 角色 | 说明 |
|---|---|---|
| `agy-daddy-host/` | `@agy-daddy/host` | 纯净声明式 CDP 微内核底座、Worker 运行时、SDK、CLI 与 Shadow DOM 渲染层 |
| `agy-daddy-plugin-*`（15 个 `T0` + 2 个 `T1`） | `@agy-daddy/plugin-*` | 15 个官方 `T0` 插件 + 2 个仓内 `T1` 插件（`telegram`、`pi-agent`） |
| `agy-daddy-plugin-template/` | `@agy-daddy/plugin-template` | 最小 `isolated` 隔离世界插件脚手架（`example.hello`） |
| `agy-daddy-registry/` | `@agy-daddy/registry` | 信任索引（`registry.json`）、15 个标准 DOM 锚点（`anchors.json`）与 Antigravity 夹具 |
| `agy-daddy-.github/` | 组织治理规范 | `CONTRIBUTING_zh.md`、`REVIEW_CHECKLIST_zh.md`、`LICENSE_AUDIT_zh.md`、`CODE_OF_CONDUCT.md`、RFC |
| `docs/` | 指南与规范文档 | `guides/`、`assets/screenshots/`、`pc-web-harness/`、`release-engineering.zh-CN.md` |
| `docs-site/` | VitePress 文档站 | 中英双语（`en` / `zh`）静态文档站，通过 GitHub Actions 自动部署至 GitHub Pages |

## 2. 本地环境搭建与测试

核心包测试无需在仓库根目录执行 `npm install`（要求 Node.js `>= 22.4.0`，零第三方运行依赖）：

```sh
# 与 CI 等价的全量验证（构建 + 8 项门禁 + 全仓测试）
npm run verify

# 分步执行
npm run build           # 构建 agy-daddy-host/dist/host-renderer.js
npm run verify:gates    # 运行全部 8 项静态、注册表与发版合规门禁
npm test                # 运行全仓所有包的单元测试与契约测试
npm run analyze         # 分析前端分包与 npm tarball 体积

# 文档站构建与本地预览
npm --prefix docs-site ci
npm run docs:build
npm run docs:preview
```

> **可选前端工程**：仅当修改 `agy-daddy-plugin-web/web` 或 `agy-daddy-plugin-remote/web` 的 `web/src/` 时，才需进入对应 `web/` 目录执行 `npm install` 并重新构建 `dist/web/index.html`，严禁提交 `node_modules/`。

## 3. 协作开发与 PR 提交流程

```mermaid
flowchart LR
    Fork["派生并拉出分支<br/>(type/scope-desc)"] --> Code["实现与自测<br/>(npm run verify)"]
    Code --> Sync["同步派生产物<br/>(dist / manifestSha512 / anchors)"]
    Sync --> VM["涉及 UI 改动？<br/>虚拟机视觉验收 (terminal-mac)"]
    VM --> PR["提交 PR 至 main<br/>(Conventional Commits + 模板)"]
    PR --> CI["GitHub Actions CI<br/>(Node 22.x npm run verify)"]
    CI --> Review["维护者审查<br/>& Squash Merge"]
```

### 分支命名与 Conventional Commits

- **`main` 分支受保护**：严禁直推，所有变更均须通过 PR + **Squash Merge** 合入。
- **分支命名**：`<type>/<scope>-<short-desc>`（例如 `feat/proxy-socks5`、`fix/host-cdp-reconnect`、`docs/v1.2.0-site`）。
- **提交与 PR 标题**：`<type>(<scope>): <summary>`（`feat`、`fix`、`docs`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`）。

### 8 项静态与注册表门禁（`npm run verify:gates`）

1. 根包、底座、注册表及全量插件零第三方运行依赖（`dependencies: {}`）
2. 确认已移除的遗留产物（`legacy-suite`、`migration.js`）未回流
3. `agy-plugin.json`（`world: "isolated"`、无 `page:main-world` / `migrations`）与 `settings.schema.json` 合法性校验
4. 插件源码紫色主题门禁与禁止 `registerSection` 检查
5. 底座渲染层薄宿主解耦与主题门禁
6. `anchors.json` 字节级一致校验（`host/data` == `registry`）
7. 注册表 SHA-512 摘要与 15 锚点 Antigravity 夹具矩阵测试
8. 发版打包合规检查（`publishConfig.access = "public"`、`files` 白名单、`host` `prepublishOnly`）

### 虚拟机视觉验证要求

按仓库规范（`AGENTS.md`），所有 UI 改动与站点截图证据均须在 **`terminal-mac` 虚拟 Mac** 中实机拍摄（详见 `.agents/skills/vm-ui-verification/SKILL.md`），严禁截取宿主机桌面，上传前须确认已脱敏。

## 4. 发版工程化说明

协同发版（`v1.x.y`）与单包发版（`plugin-<name>@x.y.z`）均采用 OIDC Trusted Publishing 与三平台包装器自动构建，详见 `docs/release-engineering.zh-CN.md` 与 `agy-daddy-.github/CONTRIBUTING_zh.md`。

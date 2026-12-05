[English](./contributing.md) | 简体中文

# Agy-Daddy 协作开发指南

本指南为 **Agy-Daddy** 单仓贡献者提供快速入口，涵盖包结构、本地环境与测试、分支与提交规范、PR 模板与 CI 门禁、虚拟机视觉验证要求以及发版工程说明。完整组织治理规范见 [`agy-daddy-.github/CONTRIBUTING_zh.md`](../../agy-daddy-.github/CONTRIBUTING_zh.md)。

---

## 1. Monorepo 包结构

| 路径 | 包名 / 角色 | 说明 |
|---|---|---|
| [`agy-daddy-host/`](../../agy-daddy-host/README.md) | `@agy-daddy/host` | 纯净声明式 CDP 微内核、Worker 运行时、SDK、CLI 与 Shadow DOM 渲染层 |
| `agy-daddy-plugin-*`（15 个 `T0` + 2 个 `T1`） | `@agy-daddy/plugin-*` | 15 个官方 `T0` 插件与 2 个仓内 `T1` 插件（`telegram`、`pi-agent`） |
| [`agy-daddy-plugin-template/`](../../agy-daddy-plugin-template/README.md) | `@agy-daddy/plugin-template` | 最小 `isolated` 隔离世界插件脚手架（`example.hello`） |
| [`agy-daddy-registry/`](../../agy-daddy-registry/README.md) | `@agy-daddy/registry` | 信任注册表（`registry.json`）、15 个标准 DOM 锚点（`anchors.json`）与 Antigravity 夹具 |
| [`agy-daddy-.github/`](../../agy-daddy-.github/) | 组织级治理 | `CONTRIBUTING_zh.md`、`REVIEW_CHECKLIST_zh.md`、`LICENSE_AUDIT_zh.md`、`CODE_OF_CONDUCT.md`、RFC |
| [`docs/`](../../docs/) | 指南与规范 | `guides/`、`assets/screenshots/`、`pc-web-harness/`、`release-engineering.zh-CN.md` |

---

## 2. 本地环境搭建与测试

仓库根目录无需执行 `npm install`（需 Node.js `>= 22.4.0`，全仓零第三方运行依赖）：

```sh
# 执行完整 CI 等价校验（构建 + 8 项门禁 + 全仓测试）
npm run verify

# 分项执行
npm run build           # 构建 agy-daddy-host/dist/host-renderer.js
npm run verify:gates    # 运行全部 8 项静态、注册表与发布合规门禁
npm test                # 运行全仓所有包的单元测试与契约测试
npm run analyze         # 分析产物体积与 npm tarball 内容

# 单独运行某个包的测试
cd agy-daddy-host && AGY_DADDY_TEST_MODE=1 node --test test/*.test.js
```

> **可选前端 UI 开发**：仅在修改 `agy-daddy-plugin-web/web/src` 或 `agy-daddy-plugin-remote/web/src` 时进入对应 `web/` 目录执行 `npm install` 并重新构建 `dist/web/index.html`，切勿提交 `node_modules/`。

---

## 3. 协作开发与 PR 提交流程

```mermaid
flowchart LR
    Fork["Fork 与切分支<br/>(type/scope-desc)"] --> Code["编码与本地验证<br/>(npm run verify)"]
    Code --> Sync["同步派生构建<br/>(dist / manifestSha512 / anchors)"]
    Sync --> VM["涉及 UI 改动？<br/>terminal-mac 虚拟机实拍"]
    VM --> PR["提交 PR 至 main<br/>(Conventional Commits + 模板)"]
    PR --> CI["GitHub Actions CI<br/>(Node 22.x npm run verify)"]
    CI --> Review["维护者 Review<br/>与 Squash Merge"]
```

### 3.1 分支命名与 Conventional Commits

- **主干保护**：`main` 受保护，禁止直接 push；所有改动通过 PR + **Squash Merge** 合入。
- **分支命名**：`<type>/<scope>-<short-desc>`（如 `feat/proxy-socks5`、`fix/host-cdp-reconnect`、`docs/v1.2.0-guides`）。
- **提交与 PR 标题**：`<type>(<scope>): <summary>`（允许 `feat`、`fix`、`docs`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`）。

### 3.2 PR 模板、审查清单与 8 项 CI 门禁

1. 按 [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) 填写变更说明、验证命令输出及 UI 改动前后截图。
2. 确保通过全部 **8 项静态与注册表门禁**（`npm run verify:gates`）：
   - 全仓 `package.json` 零第三方运行依赖（`dependencies: {}`）
   - 禁止重新引入已移除遗留产物（`legacy-suite`、`migration.js`）
   - `agy-plugin.json`（强制 `world: "isolated"`，禁用 `page:main-world` / `migrations`）与 `settings.schema.json` 校验
   - 插件源码紫色主题与禁用 `registerSection` 门禁
   - 底座渲染层解耦与紫色主题门禁
   - `anchors.json` 字节一致校验（`host/data` == `registry`）
   - 注册表 SHA-512 摘要与 15 锚点 Antigravity 夹具矩阵校验
   - 发布包白名单与 `publishConfig.access = "public"` 合规校验（含 `host` `prepublishOnly`）
3. 提交社区 `T1` 插件时，须完成 [`agy-daddy-.github/REVIEW_CHECKLIST_zh.md`](../../agy-daddy-.github/REVIEW_CHECKLIST_zh.md)。

### 3.3 虚拟机视觉验证要求

依据仓库 `AGENTS.md` 规范，凡涉及 GUI 操作或 Antigravity 界面截图的 PR 证据，一律在 **`terminal-mac` 虚拟 Mac** 中拍摄（详见 `.agents/skills/vm-ui-verification/SKILL.md`），严禁截取宿主机桌面，上传前须完成脱敏核查。

---

## 4. 发版工程化说明

全仓统一版本（`v1.x.y`）与独立包版本（`plugin-<name>@x.y.z`）采用 OIDC Trusted Publishing 与三平台包装器自动构建。详见：
- [`docs/release-engineering.zh-CN.md`](../release-engineering.zh-CN.md)（[English](../release-engineering.md)）
- [`agy-daddy-.github/CONTRIBUTING_zh.md`](../../agy-daddy-.github/CONTRIBUTING_zh.md)（[English](../../agy-daddy-.github/CONTRIBUTING.md)）

# AGENTS.md

## Commands (免询问可直接执行)
- verify: `npm run verify` (build + 12 static/registry gates + monorepo tests)
- gates: `npm run verify:gates`
- typecheck: `npm run typecheck` (Node + Renderer `checkJs` across host, scripts, registry, and all 23 official plugins; also `npm run typecheck:node` / `npm run typecheck:renderer`)
- test: `npm run test` (or `npm test` inside a package; `web/` subpackages use `npm run typecheck && npm test`)
- test:target: `npm run test:target -- <pkg-or-test-file>`（或 `node scripts/monorepo.js test <pkg-or-test-file>`）对单包/单文件施加外层进程组硬超时（`TEST_FILE_TIMEOUT_MS` / `MONOREPO_TEST_TIMEOUT_MS`）、`NODE_OPTIONS` 堆上限（`MONOREPO_TEST_MAX_OLD_SPACE_MB=2048`）、RSS 熔断（`MONOREPO_TEST_MAX_RSS_MB=3072`）与并发限制（`MONOREPO_TEST_CONCURRENCY=4`）。
- 本地回环与沙箱说明：`npm run verify` / `npm test` 依赖本地回环端口（`127.0.0.1`）。在沙箱化 Agent 环境中运行时需放开网络沙箱（`BypassSandbox: true`），并绕过缓冲型命令改写（如使用 `rtk bypass npm run verify` 或直接调用 `node scripts/monorepo.js verify`），避免输出被缓冲成 0 字节黑盒；单包测试默认硬超时 `180_000` ms（可用 `MONOREPO_TEST_TIMEOUT_MS` 覆写）。

## Guardrails
- 改动范围以当前任务为界，不顺手重构无关目录或跳过、弱化测试与门禁。
- 报告中每条结论附带仓库相对路径和准确行号；未经命令实测的数字一律标注 `"not measured"`。

## 任务拆分与派单边界
- **按验收态而非按包数拆分**：单 PR 的独立必测视图/交互态控制在 **≤ 5 个**；重交互模块（多 Tab 页、多格式检视台、市场主视图、Web/PWA）每单不超过 1–2 个，不与大量轻量插件混塞；纯设置页类小插件可按 4–6 个合并成批。
- **不同风险不混单**：功能/架构改动、UI 布局改造、大范围文案审校分开建单；反过来，同模块同类控件或共享同一契约/流水线的原子改动不拆散，避免半成品中间态与无谓排队。
- **单写者与串行**：同时触碰 `registry.json` 或需独占 `terminal-mac` 虚拟机的子任务必须声明依赖并串行推进。
- **可检验前置**：派单必须明确四项——目标范围、必改源码面清单（禁止只改 JSON 元数据交差）、含具体交互态的验收标准、不做什么与停下来问的条件。

## 验收与横向自检
- **同模块横向巡检**：修复或新增单点能力后，必须顺手核查同插件/同模块的同类项，避免点状遗漏：
  - 改设置项交互 → 核查同插件 `settings.schema.json` 全部同类字段（如全部路径/密钥项）；
  - 改弹窗样式 → 核查宿主或同包共用同一弹窗容器/样式类的所有弹窗；
  - 补页面翻译 → 核查该功能模块在宿主 bundle 中的全部子弹窗、编辑态与错误提示。
- **PR CI 盲区补位**：
  - 改动 `scripts/`、`verify` 或打包/测试工具链时，必须同步检查 `.github/workflows/release.yml` 全部 job（含 `preflight-verify`）与 `ci.yml` 的环境依赖是否一致，并在 `scripts/test/release-pipeline.test.js` 补充静态断言。
  - 依赖登录态而无法在虚拟机挂载的界面（如「设置 → 环境」），必须对当前 Antigravity bundle 按模块做全量用户可见文案差集核对 + mock DOM 回归测试，并在交付说明中写明未实拍范围。

## UI 验证与截图
- **分级视觉验证门禁（Tier 1 默认 / Tier 2 按需进 VM）**：
  - **Tier 1（默认走 `npm run screenshot:plugin` / Playwright 真实产物截图，免 `terminal-mac`）**：插件 `settings.schema.json` 通用表单、插件自有 Web 面板/右侧栏/抽屉/弹窗、`agy-daddy.web`、`plugin-remote` PWA、文档站；须按 `.agents/skills/tier1-ui-screenshot/SKILL.md` 提供改动前后截图与可复现命令/测试，Reviewer 重跑脚本即可独立复核。
  - **Tier 2（须进 `terminal-mac` 虚拟 Mac 或真实 Antigravity）**：修改 Antigravity 真实 DOM 挂载点或 CDP 注入选择器、macOS 原生能力（如 `agy-daddy.pet` Swift 浮窗/系统托盘/原生文件框）、Electron 窗口或宿主冷启动/重载交互。
- Tier 2 UI 截图与图形界面操作一律在 `terminal-mac` 虚拟 Mac 中完成，禁止截取或操作宿主桌面。完整流程与已知问题见 `.agents/skills/vm-ui-verification/SKILL.md`，动手前先读。
- 操作 `terminal-mac` 前**必须**先通过 `.agents/skills/vm-ui-verification/scripts/vm-ui.js` 完成 **加锁（`lock`）→ 健康/TCC 预检（`preflight`）→ 截图前清场（`prepare-clean`，暂关 `agy-daddy.pet`）**，并在 `trap`/`finally` 中执行 `restore` 与 `unlock`（或直接使用 `vm-ui.js run` 托管）；锁被占或预检非零退出时禁止强行并发或触碰宿主桌面。
- 虚拟机不可用时停止视觉验证，在任务上说明现象并询问 Hubert 是否改到宿主机操作；得到明确同意前不触碰宿主桌面。
- 未取得虚拟机截图的改动，报告中写明“未做视觉验证”及原因；截图用作证据前须确认不含个人信息。
- **必测状态清单**：涉及 UI 的改动禁止只拍默认主页面，须按改动范围覆盖：全部关联二级弹窗与 Tab、亮/暗双主题、常规视口（`1280×800`）及矮/窄视口（弹窗必测 `1024×680`，响应式/移动端必测 `390×844`）。
- **几何不变量（优先写入无头浏览器/Playwright 自动化断言）**：
  - 弹窗：`top >= 0 && bottom <= viewportHeight`，标题关闭按钮与底部操作按钮均在可视区可直接点击，内容超出时仅内部区域滚动；
  - 覆盖/增强原生页面：先采集原生 DOM 几何基线，同视口原地来回切换时主标题左缘、顶距及切换开关中心点 `(cx, cy)` 偏差 `<= 4px`；
  - 图片/画廊：正常态与点击放大态的渲染宽高比与 `naturalWidth / naturalHeight` 偏差 `<= 2%` 且不溢出视口。

## Reviewer 复核清单（任一不满足直接打回 `changes_requested`）
- [ ] **CI 与实跑**：核对最新 `HEAD` 对应的 `gh pr checks` 全绿、`mergeable`，并在本地复跑 `rtk bypass npm run verify` 及受影响专项测试。
- [ ] **源码面与范围**：核对 `git diff --stat`，确认改动真正覆盖目标渲染源码/脚本且未越界，拦截「只改 JSON/配置不改实际 UI 源码」的半成品。
- [ ] **横向与非 PR 链路**：确认同模块同类控件/弹窗/词条已排查；若涉及脚本/打包/门禁改动，逐行核对 `.github/workflows/release.yml` 等非 PR 触发工作流无漏项。
- [ ] **逐页截图核验**：下载并逐张检查验收清单要求的全部状态图（主视图、二级弹窗、矮/窄视口、亮暗主题），拦截缺页、裁切、徽标重复、开发黑话、错误横幅与数据矛盾或含个人信息。
- [ ] **复核记录卫生**：多轮复核必须针对最新 `HEAD` 重新出具结论与核对证据，禁止复用首轮旧评论或旧提交号正文。

## Milestone 自动发版与 Release PR 约定
- **Milestone 命名规范**：全量发版使用 `vX.Y.Z`（预发布如 `vX.Y.Z-rc.1` 自动路由到 `staging`/`next`）；单包发版使用 `host@X.Y.Z`、`plugin-<name>@X.Y.Z` 或 `registry@X.Y.Z`。
- **确定性升版命令**：在 Release PR 分支执行 `npm run release:bump -- --target <tag>`（支持 `--dry-run` 预览），同步更新目标 `package.json`、`agy-plugin.json` 与 `agy-daddy-registry/registry.json`（含 `manifestSha512`，不改动 `external: true` 条目），并确保 `node scripts/release.js plan --target <tag>` 通过。
- **Release PR 规范**：
  - 必须添加 `release` 标签（label）；
  - PR 正文包含独立固定行 `Release-Tag: <tag>`（优先），PR 标题使用 `chore(release): <tag>`；
  - 合入 `main` 后由 `.github/workflows/release.yml` 的 `prepare-release` 执行 5 重硬守卫（已合并、base 为 `main`、含 `release` 标签、解析合法 tag 且 `plan` 一致性通过、远端尚无同名 tag），通过后自动打 annotated tag 并在同一流水线完成 npm OIDC 发布与 GitHub Release 创建（`plugin-*@*` / `registry@*` 单包发版自动跳过三端桌面 Launcher 构建）。

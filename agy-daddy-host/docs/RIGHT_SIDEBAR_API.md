# 右侧边栏入口扩展能力（`ctx.rightSidebar`）开发指南

`@agy-daddy/host` 在渲染层提供宿主全托管的**右侧边栏入口注册能力**（`ctx.rightSidebar` 及清单贡献点 `contributes["rightSidebar.entries"]`），允许第三方插件在无需侵入宿主或 Antigravity 原生 DOM 的前提下，动态向窗口右侧边栏入口栏添加图标入口，并在点击时触发动作、执行命令或展开宿主统一风格的右侧抽屉面板。

---

## 1. 用途与架构设计

- **Shadow DOM 样式隔离**：右侧边栏入口栏（`#agy-right-sidebar-rail`）与抽屉面板壳（`#agy-right-sidebar-panel`）均托管在宿主 `#agy-daddy-host` 的 Shadow DOM 内，天然继承底座深色/浅色主题与 5 套预设强调色，不污染 Antigravity 主文档样式。
- **按需动态渲染**：当无任何插件注册入口时，右侧边栏入口栏自动隐藏（零占位、零拦截）；插件注册入口后自动按 `order` 升序动态渲染，不影响顶栏胶囊（`ctx.topbar`）及 Antigravity 原生右侧辅助边栏功能。
- **跨世界一致体验**：同时支持隔离世界（`world: "isolated"`，第三方插件唯一规范）与主世界测试环境，通过 `__agy_xworld_<nonce>` 通道实现点击、面板开关与 Shadow DOM 槽位安全渲染。
- **自动生命周期治理**：入口支持显式注销（`handle.dispose()` / `ctx.rightSidebar.unregisterEntry()`），并在插件卸载/禁用时由宿主自动清理 DOM、执行面板清理回调并纳入 `assertCleanDispose()` 零泄漏校验。

---

## 2. 清单声明、权限与版本兼容

### 2.1 清单声明（`agy-plugin.json`）

建议在 `contributes["rightSidebar.entries"]` 中声明插件将注册的右侧边栏入口元数据，便于宿主统计与审查：

```json
{
  "schemaVersion": 1,
  "id": "your-publisher.quick-notes",
  "publisher": "your-publisher",
  "version": "1.0.0",
  "displayName": {
    "zh-CN": "随手记",
    "en": "Quick Notes"
  },
  "engines": {
    "agyDaddy": "^1.2.0",
    "antigravity": ">=2.32.0"
  },
  "renderer": "./src/renderer.js",
  "world": "isolated",
  "activationEvents": ["onStartup"],
  "permissions": ["dom:write"],
  "contributes": {
    "rightSidebar.entries": [
      {
        "id": "notes-panel",
        "label": { "zh-CN": "随手记", "en": "Notes" },
        "title": { "zh-CN": "打开随手记面板", "en": "Open Notes Panel" },
        "order": 30
      }
    ]
  }
}
```

### 2.2 权限与版本要求

- **权限**：常规 `dom:write` 即可，**无需**申请 `page:main-world` 或任何高危权限；`T0` / `T1` / `T2` 信任等级均可直接使用。
- **沙箱要求**：第三方插件必须声明 `"world": "isolated"`。
- **版本兼容**：`@agy-daddy/host` `>= 1.2.0`（类型定义见 [`sdk/index.d.ts`](../sdk/index.d.ts)）。
- **清单校验规则**：`contributes["rightSidebar.entries"]` 须为对象数组，每项须包含合法且不重复的 `id`（匹配 `/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/`），可选 `label`（非空字符串或本地化对象）、`title`（字符串或本地化对象）、`order`（有限数字）。

---

## 3. 接口签名与参数说明

完整 TypeScript 类型定义位于 [`agy-daddy-host/sdk/index.d.ts`](../sdk/index.d.ts) 中的 `AgyRendererContext["rightSidebar"]`：

```ts
interface RightSidebarApi {
  registerEntry(def: RightSidebarEntryInput): RightSidebarEntryHandle;
  updateEntry(
    entryId: string,
    patch: RightSidebarEntryPatch
  ): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
  unregisterEntry(entryId: string): boolean | Promise<boolean>;
  toggleEntry(
    entryId: string,
    force?: boolean
  ): boolean | Promise<{ ok: boolean; open: boolean }>;
  listEntries(): RightSidebarEntrySnapshot[] | Promise<RightSidebarEntrySnapshot[]>;
}
```

### 3.1 `registerEntry(def)` 参数说明（`RightSidebarEntryInput`）

| 参数 | 类型 | 必填 | 默认值 | 说明与校验规则 |
|---|---|---|---|---|
| `id` | `string` | 是 | — | 插件内唯一标识，匹配 `/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/`。宿主按 `${pluginId}:${id}` 全局命名空间隔离；同一插件重复注册同名 `id` 将抛出 `RIGHT_SIDEBAR_DUPLICATE_ENTRY`。 |
| `label` | `string \| LocalizedText` | 是 | — | 显示名称（支持 `{ "zh-CN": "...", en: "..." }`），用于无障碍标签 `aria-label`、默认 tooltip 与面板标题；不可为空字符串。 |
| `iconSvg` | `string` | 否 | `""` | 内联 `<svg>...</svg>` 图标源码，经宿主安全清洗（拦截 `<script>`、`<iframe>`、`on*=`、`javascript:` 等）；传入非法或危险 SVG 抛出 `RIGHT_SIDEBAR_INVALID_ICON`。 |
| `icon` | `string` | 否 | `""` | 纯文本或 Emoji 短图标（≤ 8 字符且不得含 `<` / `>`）。当 `iconSvg` 与 `icon` 均未提供时，宿主自动取 `label` 首字符作为图标。 |
| `title` | `string \| LocalizedText` | 否 | 同 `label` | 鼠标悬停提示文本。 |
| `badge` | `string \| number \| null` | 否 | `null` | 入口右上角紧凑角标（超过 12 字符自动截断）；传 `null` 或 `""` 清除。 |
| `tone` | `"" \| "accent" \| "warn" \| "danger" \| null` | 否 | `""` | 语义强调色调，自动适配亮/暗主题。 |
| `accentColor` | `string \| null` | 否 | `null` | 自定义十六进制颜色（`#RGB` 或 `#RRGGBB`），非法值抛 `RIGHT_SIDEBAR_INVALID_ACCENT_COLOR`。 |
| `order` | `number` | 否 | `50` | 入口排序权重（升序排列，同权重按注册顺序稳定排序），须为有限数字。 |
| `panelTitle` | `string \| LocalizedText` | 否 | 同 `label` | 面板型入口展开后的抽屉头部标题。 |
| `panelWidth` | `number` | 否 | `360` | 抽屉面板偏好宽度（px），须为正有限数字，宿主自动裁剪至 `[260, 640]`。 |
| `command` | `string` | 否* | `""` | 点击入口时调用的宿主/插件命令 ID。 |
| `args` | `unknown[]` | 否 | `[]` | 调用 `command` 时传入的参数数组。 |
| `onClick` | `(ctx: RightSidebarClickContext) => unknown` | 否* | `null` | 点击入口回调，接收 `{ id, fullId, pluginId, open, toggle, update }`。 |
| `render` | `(panelBodyEl: HTMLElement, ctx: RightSidebarRenderContext) => (() => void) \| void` | 否* | `null` | 面板型入口内容渲染器，首次展开时懒执行；可返回清理函数，在替换 `render`、注销入口或卸载插件时自动调用。`ctx` 提供 `{ id, fullId, pluginId, close, update }`。 |
| `onToggle` | `(open: boolean) => void` | 否 | `null` | 面板展开/收起状态变化回调。 |

> **必填行为约束（`*`）**：`onClick`、`render`、`command` 三者**至少提供一个**，否则抛出 `RIGHT_SIDEBAR_MISSING_ACTION`。若同时提供 `render` 与 `onClick`（或 `command`），点击入口会先切换面板状态，再执行 `onClick` / `command`。

### 3.2 返回句柄（`RightSidebarEntryHandle`）

`registerEntry(def)` 同步返回句柄对象：

```ts
interface RightSidebarEntryHandle {
  id: string;
  fullId: string; // `${pluginId}:${id}`
  update(patch: RightSidebarEntryPatch): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
  toggle(force?: boolean): boolean | Promise<{ ok: boolean; open: boolean }>;
  dispose(): boolean | Promise<boolean>;
}
```

### 3.3 校验与错误码一览

| 错误码 | 触发条件 | 处理方式 |
|---|---|---|
| `RIGHT_SIDEBAR_INVALID_ENTRY` / `RIGHT_SIDEBAR_INVALID_PATCH` | `def` 或 `patch` 不是普通对象 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_ID` | `id` 缺失或不符合标识符规范 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_LABEL` | `label` 缺失或为空 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_TITLE` | `title` 或 `panelTitle` 类型非法 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_ICON` | `iconSvg` 非安全 `<svg>`，或 `icon` 含 HTML / 超过 8 字符 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_BADGE` | `badge` 既非字符串也非有限数字 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_TONE` | `tone` 不在 `"" \| "accent" \| "warn" \| "danger"` 中 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_ACCENT_COLOR` | `accentColor` 非 `#RGB` / `#RRGGBB` | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_ORDER` | `order` 非有限数字 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_PANEL_WIDTH` | `panelWidth` 非正有限数字 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_COMMAND` / `RIGHT_SIDEBAR_INVALID_ARGS` | `command` 为空串或 `args` 非数组 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_INVALID_CALLBACK` | `onClick` / `render` / `onToggle` 非函数 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_MISSING_ACTION` | 注册时未提供 `onClick`/`render`/`command`，或 `update` 移除了唯一行为 | 同步抛出 `TypeError` |
| `RIGHT_SIDEBAR_DUPLICATE_ENTRY` | 同一插件重复注册已存在的 `id` | 同步抛出 `Error` |
| `RIGHT_SIDEBAR_ENTRY_NOT_FOUND` | `updateEntry` 目标 `entryId` 不存在 | 返回 `{ ok: false, error }` |

---

## 4. 使用示例

### 4.1 面板型入口（`render` + 动态更新 + 清理函数）

```js
'use strict';

const ICON_NOTES_SVG =
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">' +
  '<rect x="3" y="2.5" width="10" height="11" rx="1.5"/>' +
  '<path d="M5.5 6h5M5.5 9h3.5"/>' +
  '</svg>';

let entryHandle = null;
let stopStyles = null;

function mount(ctx) {
  // 面板位于宿主 Shadow DOM 内，样式请注入 scope: 'shadow'
  stopStyles = ctx.styles.inject(
    `.notes-box { display: flex; flex-direction: column; gap: 8px; }
     .notes-btn { padding: 6px 10px; border-radius: 6px; border: 1px solid var(--ag-border-card); background: var(--ag-bg-control); color: var(--ag-text-primary); cursor: pointer; }`,
    { scope: 'shadow', id: 'quick-notes-panel-styles' }
  );

  let count = 0;
  entryHandle = ctx.rightSidebar.registerEntry({
    id: 'notes-panel',
    label: { 'zh-CN': '随手记', en: 'Notes' },
    panelTitle: { 'zh-CN': '随手记面板', en: 'Notes Panel' },
    iconSvg: ICON_NOTES_SVG,
    order: 30,
    panelWidth: 380,
    render(panelBodyEl, renderCtx) {
      const box = document.createElement('div');
      box.className = 'notes-box';

      const status = document.createElement('div');
      status.textContent = `当前计数：${count}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'notes-btn';
      btn.textContent = '计数 +1';
      const onAdd = () => {
        count += 1;
        status.textContent = `当前计数：${count}`;
        void renderCtx.update({ badge: String(count), tone: 'accent' });
      };
      btn.addEventListener('click', onAdd);

      box.appendChild(status);
      box.appendChild(btn);
      panelBodyEl.appendChild(box);

      // 返回清理函数：入口注销、render 替换或插件卸载时由宿主自动调用
      return () => {
        btn.removeEventListener('click', onAdd);
        box.remove();
      };
    },
    onToggle(open) {
      // 可按需在面板展开/收起时同步业务状态
    }
  });
}

function dispose() {
  if (entryHandle) {
    void entryHandle.dispose();
    entryHandle = null;
  }
  if (typeof stopStyles === 'function') {
    stopStyles();
    stopStyles = null;
  }
}

module.exports = { mount, dispose };
```

### 4.2 动作型入口（`onClick` / `command`）

```js
const actionHandle = ctx.rightSidebar.registerEntry({
  id: 'quick-export',
  label: { 'zh-CN': '导出当前会话', en: 'Export Session' },
  icon: '📤',
  order: 40,
  command: 'myPlugin.export',
  args: ['markdown'],
  onClick(clickCtx) {
    void clickCtx.update({ badge: '✓' });
  }
});
```

### 4.3 单元测试验证（`@agy-daddy/host/sdk`）

```js
const assert = require('node:assert/strict');
const { createMockHostHarness } = require('@agy-daddy/host/sdk');

const harness = createMockHostHarness();
try {
  await harness.loadAndRunPlugin('/path/to/your-plugin', {
    trustLevel: 'T2',
    grantedPermissions: ['dom:write']
  });

  const shadow = harness.mockDoc.getElementById('agy-daddy-host').shadowRoot;
  const entryBtn = shadow.querySelector('[data-agy-slot="right-sidebar-entry:your-publisher.quick-notes:notes-panel"]');
  assert.ok(entryBtn);
  entryBtn.click();

  await harness.unloadPlugin('your-publisher.quick-notes');
  harness.assertCleanDispose('your-publisher.quick-notes');
} finally {
  await harness.cleanup();
}
```

---

## 5. 注销与自动清理

1. **显式注销（推荐）**：
   - 调用 `handle.dispose()` 或 `ctx.rightSidebar.unregisterEntry(entryId)`。
   - 操作幂等：首次注销返回 `true`，重复调用返回 `false`。
   - 注销时自动执行 `render` 返回的清理函数、关闭当前打开的对应面板、移除入口按钮与面板槽位；若右侧边栏已无任何入口，宿主自动隐藏入口栏。
   - 注销后允许插件再次以相同 `id` 重新注册。
2. **插件卸载自动清理**：
   - 插件被禁用、重载或卸载时，宿主 `disposePlugin(pluginId)` 会自动回收该插件名下所有尚未注销的右侧边栏入口并执行清理函数，避免 DOM 或事件监听残留。
   - 活跃入口数量计入 `getPluginUsageStats(pluginId).domNodes`，并受 `harness.assertCleanDispose(pluginId)` 严格校验。

---

## 6. 注意事项与限制

- **禁止重复注册**：同一插件内重复注册相同 `id` 会抛出 `RIGHT_SIDEBAR_DUPLICATE_ENTRY`。如需变更文案、图标、角标、顺序或面板渲染器，请调用 `handle.update(patch)` / `ctx.rightSidebar.updateEntry(id, patch)`。
- **面板样式作用域**：面板槽位位于 `#agy-daddy-host` 的 Shadow DOM 中，插件自定义样式必须通过 `ctx.styles.inject(css, { scope: 'shadow' })` 注入，并遵循底座主题 CSS 变量（`var(--ag-*)`）与紫色主题静态门禁，不得硬编码禁用色值。
- **面板状态保留**：收起面板（点击关闭按钮、再次点击入口按钮或按 `Esc`）会隐藏而非销毁已渲染的面板 DOM，保留用户滚动与输入状态；仅在替换 `render`、注销入口或卸载插件时执行清理回调并清空 DOM。
- **窗口层级与外部弹窗协作**：面板展开时宿主自动提升层级并同步 Electron WebContentsView 遮挡层（browser occluder）；当 Antigravity 原生模态弹窗或宿主设置弹窗打开时，右侧边栏面板会自动收起以避免遮挡。
- **故障隔离**：插件在 `onClick`、`render`、`onToggle` 中抛出的异常会被宿主捕获隔离，不会阻塞或影响其他插件的右侧边栏入口。

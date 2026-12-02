# 原生设置页面内容与按钮注入能力（`ctx.settingsPage`）开发指南

`@agy-daddy/host` 在渲染层提供宿主全托管的**原生设置页面注入能力**（`ctx.settingsPage` 及清单贡献点 `contributes["settingsPage.injections"]`），允许插件在无需侵入 Antigravity 原生 React 子树的前提下，按目标设置页（如「项目管理项目文件夹与设置」、通用设置、模型设置等）注入结构化内容卡片、动作按钮或自定义 Shadow DOM 视图。

---

## 1. 核心特性

- **Shadow DOM 样式隔离与主题联动**：每个注入项均托管在独立的开放 Shadow DOM 容器中，自动继承宿主深色/浅色主题与 `--ag-*` CSS 变量，不影响 Antigravity 原生页面样式。
- **零侵入 React 节点与自动重挂**：宿主通过共享 `MutationObserver` 跟踪原生设置页切换、项目切换与弹窗开关，自动在匹配页挂载、切离非匹配页或切入 `Agy-Daddy` 设置页时无损卸载并执行清理回调。
- **跨世界一致体验**：完整支持 `world: "isolated"` 与主世界，支持声明式卡片/按钮与自定义 `render(slotEl, renderCtx)` 槽位，并在点击回调中提供 `page` 上下文（含项目名、项目文件夹路径）与 `closeSettings()` 关闭原生设置能力。
- **全生命周期治理**：支持 `handle.update(patch)`、`handle.dispose()` 与插件卸载自动回收，并纳入 `assertCleanDispose()` 零泄漏校验。

---

## 2. 清单声明（`agy-plugin.json`）

```json
{
  "contributes": {
    "settingsPage.injections": [
      {
        "id": "project-shortcut",
        "page": "project",
        "title": { "zh-CN": "项目快捷入口", "en": "Project Shortcut" },
        "order": 20
      }
    ]
  }
}
```

权限仅需常规 `dom:write`（`world: "isolated"` 可直接使用，无需 `page:main-world`）。

---

## 3. 接口签名

完整 TypeScript 定义见 [`sdk/index.d.ts`](../sdk/index.d.ts) 中 `AgyRendererContext["settingsPage"]`：

```ts
interface SettingsPageApi {
  register(def: SettingsPageInjectionInput): SettingsPageInjectionHandle;
  update(
    injectionId: string,
    patch: SettingsPageInjectionPatch
  ): { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }>;
  unregister(injectionId: string): boolean | Promise<boolean>;
  list(): SettingsPageInjectionSnapshot[] | Promise<SettingsPageInjectionSnapshot[]>;
  closeSettings(): Promise<{ ok: boolean; closed: boolean; method?: string }>;
}
```

### 3.1 目标定位（`target`）

| 字段 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `page` | `'any' \| 'project' \| 'general' \| 'account' \| 'models' \| 'agent' \| 'browser' \| 'shortcuts' \| string` | `'any'` | 目标设置页预设或导航标识。`'project'` 自动识别项目设置页（如「管理项目文件夹与设置」 / `Manage project folders and settings.`）并提取 `page.projectName` 与 `page.projectFolders`。 |
| `selector` | `string` | `""` | 在设置内容区内部匹配的锚点选择器。 |
| `textMatch` | `string \| string[]` | `[]` | 匹配设置内容区元素文案（兼容 `data-agy-orig-text` 原文）。 |
| `navMatch` | `string \| string[]` | `[]` | 匹配当前激活的设置侧栏导航项。 |
| `placement` | `'afterHeader' \| 'top' \| 'bottom' \| 'beforeAnchor' \| 'afterAnchor'` | `'afterHeader'` | 注入容器相对于目标页头或锚点的落位位置。 |

### 3.2 注入形态

- **卡片 + 按钮**（默认 `kind: 'card'` / `'auto'`）：提供 `title`、`description`、`content`、`badge`、`iconSvg` / `icon`、`buttons`。
- **纯按钮条**（`kind: 'button'` 或直接传 `label` + `onClick` / `command`）：轻量渲染动作按钮。
- **自定义内容**（`render(slotEl, renderCtx)`）：向宿主 Shadow DOM 槽位挂载任意自定义 DOM，可返回清理函数。

---

## 4. 使用示例

```js
const handle = ctx.settingsPage.register({
  id: 'project-customizations-entry',
  target: { page: 'project', placement: 'afterHeader' },
  kind: 'card',
  order: 20,
  title: { 'zh-CN': '增强自定义选项视图', en: 'Enhanced Customizations View' },
  description: { 'zh-CN': '管理当前项目 .agents/ 技能、规则与 MCP', en: 'Manage project .agents/ skills, rules, and MCP' },
  buttons: [
    {
      id: 'open',
      label: { 'zh-CN': '前往增强自定义视图', en: 'Open Enhanced Customizations' },
      variant: 'primary',
      async onClick(clickCtx) {
        const folder = clickCtx.page.projectFolders[0] || '';
        await clickCtx.closeSettings();
        // 跳转到插件视图...
      }
    }
  ]
});
```

# 测试、兼容门禁与注册表提交流程

## 1. 本地联调与单元测试

```sh
# 将本地插件软链至底座运行时
./agy-daddy-host/bin/agy-daddy plugin link /path/to/my-agy-plugin

# 运行无头冒烟测试与环境诊断
./agy-daddy-host/bin/agy-daddy dev smoke
./agy-daddy-host/bin/agy-daddy doctor --json

# 运行插件测试并校验卸载清理无残留
AGY_DADDY_TEST_MODE=1 node --test test/*.test.js
```

请在单元测试中始终使用 `createMockHostHarness()` 与 `harness.assertCleanDispose(pluginId)`，验证插件卸载后无泄漏的 DOM 节点、定时器、Observer 或总线监听器。

## 2. 主题与兼容门禁

- **紫色主题门禁**：统一使用 `var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa))`，禁止硬编码 `scripts/monorepo.js` 拦截的 9 个绿/天蓝/橙色十六进制色值。
- **15 个具名 DOM 锚点**：优先依赖 `agy-daddy-registry/anchors.json`，避免脆弱的裸 DOM 选择器。
- **零第三方运行依赖**：`package.json` 中的 `"dependencies"` 必须保持为空对象 `{}`。

## 3. 提交至 `agy-daddy-registry`（`T1`）

1. 逐项完成 `agy-daddy-.github/REVIEW_CHECKLIST_zh.md` 核对项，并随包附带 `LICENSE`（如涉及上游源码需按 `agy-daddy-.github/LICENSE_AUDIT_zh.md` 附带 `NOTICE`）。
2. 计算清单 SHA-512 摘要：
   ```sh
   node -e 'const fs=require("fs"),c=require("crypto");console.log("sha512-"+c.createHash("sha512").update(fs.readFileSync("agy-plugin.json")).digest("base64"));'
   ```
3. 向 `agy-daddy-registry/registry.json` 提交 PR，补充插件元数据、`trustLevel: "T1"`、仓库地址/npm 包名及 `manifestSha512`。

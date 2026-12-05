# AGENTS.md

## Commands (免询问可直接执行)
- verify: `npm run verify` (build + 12 static/registry gates + monorepo tests)
- gates: `npm run verify:gates`
- test: `npm run test` (or `npm test` inside a package; `web/` subpackages use `npm run typecheck && npm test`)

## Guardrails
- 改动范围以当前任务为界，不顺手重构无关目录或跳过测试/门禁。
- 报告中每条结论附带仓库相对路径和准确行号；未经命令实测的数字一律标注 `"not measured"`。

## UI 验证与截图
- UI 截图与图形界面操作一律在 `terminal-mac` 虚拟 Mac 中完成，禁止截取或操作宿主桌面。完整流程与已知问题见 `.agents/skills/vm-ui-verification/SKILL.md`，动手前先读。
- 虚拟机不可用时停止视觉验证，在任务上说明现象并询问 Hubert 是否改到宿主机操作；得到明确同意前不触碰宿主桌面。
- 未取得虚拟机截图的改动，报告中写明“未做视觉验证”及原因；截图用作证据前须确认不含个人信息。

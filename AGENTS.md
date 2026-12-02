# AGENTS.md

## Commands (免询问可直接执行)
- test: pnpm test
- typecheck: pnpm tsc --noEmit

## Ownership & Guardrails
- 核心敏感目录未经只读核验通过禁止修改，禁止改动各自负责目录外的文件。
- 所有测试与类型检查必须实测通过，报告中每条结论必须附带仓库相对路径和准确行号。
- 严禁编造数据：未经命令实测的数字一律标注 "not measured"。

## UI 验证与截图
- UI 截图与图形界面操作一律在 terminal-mac 虚拟 Mac 中完成，禁止截取或操作宿主桌面。完整流程、本机路径和已知问题见 `.agents/skills/vm-ui-verification/SKILL.md`，动手前先读。
- 虚拟机不可用时停止视觉验证，在任务上说明现象并询问 Hubert 是否改到宿主机操作；得到明确同意前不触碰宿主桌面，同意只对当次任务有效。
- 未取得虚拟机截图的改动，报告中写明“未做视觉验证”及原因，不得声称已验证。
- 截图用作证据前须确认不含个人信息（照片、通知、账号等）。

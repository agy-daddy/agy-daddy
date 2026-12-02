# AGENTS.md

## Commands (免询问可直接执行)
- test: pnpm test
- typecheck: pnpm tsc --noEmit

## Ownership & Guardrails
- 核心敏感目录未经只读核验通过禁止修改，禁止改动各自负责目录外的文件。
- 所有测试与类型检查必须实测通过，报告中每条结论必须附带仓库相对路径和准确行号。
- 严禁编造数据：未经命令实测的数字一律标注 "not measured"。

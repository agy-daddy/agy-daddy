# `@agy-daddy/plugin-codex-agent` (`community.codex-agent`)

Community `T1` external agent adapter plugin for Agy-Daddy that bridges OpenAI Codex CLI via bundled `@agentclientprotocol/codex-acp` (`vendor/codex-acp.mjs`), Host ACP permission guard, Git Worktree isolation, and zero-disk `report_handoff_result` handoff.

## Features

- **Bundled ACP Bridge (`@agentclientprotocol/codex-acp`)**: Uses `CODEX_PATH` to bind the detected local or WSL `codex` CLI binary, avoiding duplicate runtime/config drift.
- **Layered Sandbox & Host ACP Guard**:
  - Default turn: `workspace-write` (with sandbox network access enabled) + `approval=on-request` routed through Host `session/request_permission` → `ApprovalQueue` for external paths, destructive Git, or privilege escalation.
  - Per-session `allowMainWorkspace`: `danger-full-access` with `approval=on-request`, still guarded by Host ACP outside `worktreePath` / `repoRoot`.
  - Per-session `bypassPermissions` (single-turn YOLO): `danger-full-access` + `approval=never`, cleared automatically when the session/turn ends. Never persisted globally.
- **Config Inheritance & Overrides**: Leaves `model`, `reasoningEffort`, and `profile` blank by default to inherit `$CODEX_HOME/config.toml` (`~/.codex/config.toml`); supports plugin defaults and per-turn overrides (`turn > plugin > config.toml`) via `session/set_config_option` and `CODEX_CONFIG`.
- **Full Runtime Probing & WSL Dual-Mode**: Probes official install scripts (`~/.local/bin`, `~/.codex/bin`, `%USERPROFILE%\.local\bin`, `%LOCALAPPDATA%\Programs\codex`), Homebrew/Linuxbrew, npm/pnpm/yarn/bun, nvm/fnm/volta/mise/asdf, WinGet/Scoop/Chocolatey, and Windows↔WSL (`runtimeTarget: auto | native | wsl`, `wslDistro`). Filters `/mnt/<drive>/.../codex.exe` when running inside WSL.
- **Desensitized Auth Probing**: Runs `codex login status` (with fallback to static `$CODEX_HOME/auth.json` existence/type, OS Keychain existence without `-w`, `$CODEX_HOME/config.toml` `[model_providers.<name>].env_key`, and env var existence checks) and warns on ChatGPT + API Key conflicts or missing custom `env_key`. Never reads or logs plaintext tokens/keys.

## Permissions

- `agents:adapter` (`T1`)

# @agy-daddy/plugin-claude-code-agent

Community T1 external agent adapter plugin for Agy-Daddy (`community.claude-code-agent`).

## Features

- **ACP Bridge Probing**: Probes local/WSL `@agentclientprotocol/claude-agent-acp` (`claude-agent-acp`) with optional `npx -y @agentclientprotocol/claude-agent-acp` fallback and binds `CLAUDE_CODE_EXECUTABLE` to the detected `claude` CLI.
- **Full Runtime & WSL Detection**: Covers official native installer (macOS/Linux/Windows), Homebrew/Linuxbrew/MacPorts, WinGet/Scoop/Chocolatey, Bun/npm/pnpm/yarn, nvm/fnm/volta/mise/asdf, Windows↔WSL path conversion, NTFS worktree hints, and filtering `/mnt/*/claude.exe` inside WSL.
- **Redacted Auth Diagnostics**: Runs `claude auth status` (with legacy fallback), detects Direct/Gateway/OAuth/Bedrock/Vertex/Foundry env channels, `$CLAUDE_CONFIG_DIR/settings.json`, `.credentials.json`, and macOS Keychain existence (without `-w`), and reports credential precedence conflicts without ever reading or logging plaintext secrets.
- **Worktree Guard & Zero-Disk Handoff**: Delegates ACP execution to `agy-daddy-host` `ctx.runAcp(...)` with Worktree permission boundaries, single-session escalation, and `report_handoff_result` MCP handoff.

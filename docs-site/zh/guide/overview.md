# 项目概览与架构

**Agy-Daddy** 是面向 **Google Antigravity 桌面端**的 **100% 零改包 Chrome DevTools Protocol（CDP）**开放插件底座与官方插件生态单仓（Monorepo）。

不同于解包修改 `app.asar` 的传统补丁方案，Agy-Daddy 通过 CDP 从外部非侵入式挂载，UI 扩展运行在 Chrome 的 `isolated` 隔离世界与 Shadow DOM 中，Node.js 插件 Worker 运行在严格的 `--permission` 沙箱下。

## 为什么选择零改包 CDP？

- **抗客户端升级**：Antigravity 客户端更新不会覆盖或破坏插件底座。
- **天然可逆**：停止 `@agy-daddy/host` 即可让 Antigravity 恢复原生未修改状态。
- **零主世界污染**：插件永远无法获取 `page:main-world` 权限；跨世界通信统一通过带随机 nonce 的桥接通道（`__agy_xworld_<nonce>`）完成。

## 系统架构

```mermaid
flowchart TB
    subgraph Client["Google Antigravity 桌面端（零改包）"]
        MainWorld["渲染进程主世界<br/>（保持 app.asar 原样）"]
        IsoWorld["Chrome Isolated World 隔离世界<br/>（Shadow DOM 顶栏、Popover、右侧栏、设置页）"]
        MainWorld <-->|"__agy_xworld_<nonce>"| IsoWorld
    end

    subgraph Host["@agy-daddy/host（Node.js >= 22.4.0 / Electron Node）"]
        CDP["CDP 注入器与 RPC 白名单代理"]
        Bus["四域事件与服务总线"]
        Workers["隔离插件 Worker<br/>（Node --permission + 能力策略）"]
        Platform["v1.2.0 开放底座接口<br/>（git / github / notifications / redactor / audit / agents）"]
        CDP <--> Bus
        Bus <--> Workers
        Workers --> Platform
    end

    subgraph Surfaces["外部交互端与治理基础设施"]
        PCWeb["PC Web 工作台<br/>(127.0.0.1:18767)"]
        MobilePWA["移动端远程 PWA<br/>(18765 + Cloudflare Tunnel)"]
        Registry["agy-daddy-registry<br/>(SHA-512 + 15 锚点)"]
    end

    IsoWorld <-->|"CDP + 本地 Bridge"| CDP
    Bus <--> PCWeb
    Bus <--> MobilePWA
    Registry -.->|"信任等级与清单校验"| Workers
```

## 三层信任分级与沙箱安全模型

所有插件均须在 `agy-plugin.json` 中声明 `world: "isolated"` 及所需 `permissions`。底座通过 `agy-daddy-host/src/contracts/capability-policy.js` 强制执行三层信任策略（`T0` / `T1` / `T2`）：

```mermaid
flowchart TD
    Install["安装插件<br/>（Discover 界面或 CLI）"] --> Verify{"校验信任等级<br/>与清单 SHA-512"}
    Verify -->|"T0：官方内置"| AutoT0["自动授权<br/>隔离世界 + Node Worker"]
    Verify -->|"T1：已审注册表"| CheckT1{"请求的能力分级？"}
    CheckT1 -->|"低风险（dom / rpc:read / bridge）"| AutoT1["自动授权"]
    CheckT1 -->|"告警自授（fs:user-files, net:listen,<br/>git:read, notifications:channel, agents:adapter）"| WarnT1["展示告警横幅 + 自动授权"]
    CheckT1 -->|"需确认（process:spawn, rpc:write,<br/>git:write, github:write, host:control）"| Prompt["弹窗要求用户显式审批"]
    Verify -->|"T2：未审 / 本地 / Git"| CheckT2{"低风险还是敏感能力？"}
    CheckT2 -->|"仅低风险"| AutoT2["自动授权（禁止静默自动更新）"]
    CheckT2 -->|"包含告警或高风险能力"| Prompt
    Prompt -->|"批准"| Active["插件激活<br/>（所有敏感调用写入审计日志）"]
    Prompt -->|"拒绝"| Blocked["能力拦截（PERMISSION_DENIED）"]
```

| 信任等级 | 来源 | 沙箱与更新策略 |
|---|---|---|
| **`T0`（官方内置）** | `agy-daddy-registry` 收录的官方单仓插件 | `world: "isolated"`，声明能力自动授权，支持官方版本更新。 |
| **`T1`（已审社区）** | `agy-daddy-registry` 人工审核收录（`agy-daddy.design`、`community.telegram-notifier`、`community.pi-agent`、`community.codex-agent`、`community.claude-code-agent`） | 隔离 Node Worker（`--permission`），中风险能力展示告警，高风险能力需用户显式审批。 |
| **`T2`（未审 / 第三方）** | 绕过注册表直接从 `github:...`、`npm:...` 或 `local:...` 安装 | 所有敏感能力均需用户显式确认；**默认禁止静默自动更新**。 |

## 下一步

- [安装与日常使用](/zh/guide/installation) — 免装 Node 启动器、一键脚本、Discover 市场与 CLI 用法。
- [官方与注册表插件全景](/zh/guide/plugins) — v1.2.0 全量插件图文清单。
- [插件开发快速上手](/zh/dev/quick-start) — 从零开发隔离世界插件。

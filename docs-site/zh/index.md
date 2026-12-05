---
layout: home

hero:
  name: Agy-Daddy
  text: 面向 Antigravity 的零改包 CDP 插件底座
  tagline: 无需修改 app.asar 即可扩展 Google Antigravity 桌面端——内置 15 个官方 T0 插件、3 个已审 T1 插件、宿主内 Discover 市场与隔离世界开发 SDK。
  image:
    src: /logo.svg
    alt: Agy-Daddy Logo
  actions:
    - theme: brand
      text: 快速开始
      link: /zh/guide/installation
    - theme: alt
      text: 官方插件矩阵
      link: /zh/guide/plugins
    - theme: alt
      text: 插件开发指南
      link: /zh/dev/quick-start
    - theme: alt
      text: GitHub 仓库
      link: https://github.com/agy-daddy/agy-daddy

features:
  - icon: 🛡️
    title: 100% 零改包 CDP 架构
    details: 通过 Chrome DevTools Protocol 从外部非侵入式挂载，不修改 app.asar 或二进制文件，客户端升级零破坏风险。
  - icon: ⚡
    title: 免装 Node.js 开箱即用
    details: 提供三平台启动包装器与一键脚本，自动复用 Antigravity 内置 Electron 运行时（ELECTRON_RUN_AS_NODE=1）。
  - icon: 🧩
    title: 15 个官方 T0 + 3 个已审 T1 插件
    details: 覆盖代理、10 语言本地化、终端、遥测、配额、文件检视与 Git 审批、自定义中心、PC Web、手机 PWA、设计台、Telegram 与 pi-agent。
  - icon: 🔒
    title: 三层信任治理与隔离沙箱
    details: 严格 isolated 隔离世界、Node --permission 权限沙箱、SHA-512 注册表校验、发送前密钥脱敏与能力审计日志。
  - icon: 🌐
    title: PC Web 与手机 Remote 双端协同
    details: 通过桌面浏览器工作台（18767）或手机远程 PWA（18765 + Cloudflare Tunnel）随时管理工作区、对话流与 Git Diff。
  - icon: 🧰
    title: v1.2.0 开放底座能力
    details: 声明式右侧栏、原生设置页注入、host.notifications 通知通道、host.git/github Hunk 审批与 host.agents 外接 CLI 适配器。
---

## v1.2.0 实机界面展示

以下截图均在 `terminal-mac` 虚拟 Mac 中基于 `agy-daddy` v1.2.0 实机拍摄并完成脱敏核查，点击任意图片可放大查看。

<ScreenshotGallery lang="zh" />

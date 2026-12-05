[English](./plugin-installation.md) | 简体中文

# 插件安装与管理指南

Agy-Daddy 支持通过宿主内 **Discover 插件市场** 与 `agy-daddy` CLI 两种方式安装、升级、锁定版本并审计插件。

---

## 1. 宿主内 Discover 插件市场

打开 **Antigravity 设置 → Agy-Daddy → Discover**（或点击统一顶栏的设置图标），即可可视化管理插件：

[![Discover 插件市场](../assets/screenshots/discover-marketplace.png)](../assets/screenshots/discover-marketplace.png)

- **来源与分类筛选**：支持按市场源（官方注册表或自定义源）、分类（`network`、`localization`、`productivity`、`observability`、`remote`、`appearance`、`design`、`notifications`、`agents`）及信任等级（`T0` / `T1` / `T2`）筛选。
- **一键生命周期管理**：直接在插件卡片上完成安装、启用/停用、更新或卸载。
- **原生设置中心融合**：已安装插件的 `settings.schema.json` 配置项与声明式动作会自动渲染在设置弹窗中：

[![设置中心](../assets/screenshots/settings-center.png)](../assets/screenshots/settings-center.png)

---

## 2. 三层信任分级与权限审批流程

每个插件必须在 `agy-plugin.json` 中声明 `world: "isolated"` 与所需 `permissions`。宿主依据 [`agy-daddy-host/src/contracts/capability-policy.js`](../../agy-daddy-host/src/contracts/capability-policy.js) 执行三层信任治理（`T0` / `T1` / `T2`）：

```mermaid
flowchart TD
    Install["安装插件<br/>（Discover 界面或 CLI）"] --> Verify{"校验信任等级<br/>与清单 SHA-512"}
    Verify -->|"T0：官方内置"| AutoT0["自动授权<br/>Isolated World + Node Worker"]
    Verify -->|"T1：社区已审注册表"| CheckT1{"检查申请的能力权限"}
    CheckT1 -->|"低风险（dom / rpc:read / bridge）"| AutoT1["自动授权"]
    CheckT1 -->|"提示级（fs:user-files、net:listen、<br/>git:read、notifications:channel、agents:adapter）"| WarnT1["展示风险提示并自动放行"]
    CheckT1 -->|"高危确认（process:spawn、rpc:write、<br/>git:write、github:write、host:control）"| Prompt["弹窗要求用户显式确认"]
    Verify -->|"T2：未审第三方 / 本地 / Git"| CheckT2{"低风险还是敏感能力？"}
    CheckT2 -->|"仅低风险能力"| AutoT2["自动授权（禁止静默自动更新）"]
    CheckT2 -->|"含任何提示级或高危能力"| Prompt
    Prompt -->|"用户同意"| Active["插件激活<br/>（敏感调用全部写入审计日志）"]
    Prompt -->|"用户拒绝"| Blocked["能力被拦截（PERMISSION_DENIED）"]
```

| 信任等级 | 来源 | 沙箱与更新策略 |
|---|---|---|
| **`T0`（官方）** | 官方单仓内列入 `agy-daddy-registry` 的核心插件 | 运行于 `world: "isolated"`，声明权限自动授予，支持官方通道更新。 |
| **`T1`（社区已审）** | 经审核列入 `agy-daddy-registry` 的插件（如 `agy-daddy.design`、`community.telegram-notifier`、`community.pi-agent`） | 运行于隔离 Node Worker（`--permission`），中风险能力提示放行，高危能力（`process:spawn`、`rpc:write`、`git:write`、`github:write`、`host:control`、`env:*`）需用户确认。 |
| **`T2`（未审第三方）** | 未经注册表背书的 `github:...`、`npm:...` 或 `local:...` 安装 | 所有敏感能力均需用户逐项确认，且**禁止静默自动更新**。 |

---

## 3. CLI 安装与日常管理

### 3.1 安装插件

```sh
# 一键安装全部 15 个官方 T0 插件
agy-daddy plugin install --official

# 指定预览通道（next）或国内 npm 镜像源
agy-daddy plugin install --official --tag next --registry https://registry.npmmirror.com

# 按注册表 ID 安装（支持 T0 与 T1）
agy-daddy plugin install community.pi-agent
agy-daddy plugin install community.telegram-notifier

# 从 npm、GitHub 或本地目录安装
agy-daddy plugin install npm:@agy-daddy/plugin-proxy
agy-daddy plugin install github:agy-daddy/agy-plugin-design#v0.2.0
agy-daddy plugin install local:/path/to/my-plugin
```

### 3.2 本地开发软链

开发调试阶段可直接软链本地目录，无需反复复制文件：

```sh
# 软链单个本地插件目录
agy-daddy plugin link /path/to/my-plugin

# 在仓库根目录一键软链全部官方插件
./agy-daddy-host/bin/agy-daddy dev link-all
```

### 3.3 生命周期、锁定版本、升级与回滚

```sh
# 查看已安装插件列表、版本与信任/启用状态
agy-daddy plugin list

# 检查插件更新
agy-daddy plugin check

# 升级单个插件或执行全量更新检查
agy-daddy plugin update agy-daddy.proxy
agy-daddy update --check
agy-daddy update --target all --yes

# 启用 / 停用 / 回滚 / 卸载插件
agy-daddy plugin enable community.pi-agent
agy-daddy plugin disable community.pi-agent
agy-daddy plugin rollback agy-daddy.proxy
agy-daddy plugin uninstall community.pi-agent --yes

# 锁定版本防止自动升级（加 --off 解除锁定）
agy-daddy plugin pin agy-daddy.proxy
agy-daddy plugin pin agy-daddy.proxy --off
```

### 3.4 市场源管理与能力审计

```sh
# 浏览已配置市场源中的可用插件
agy-daddy marketplace list
agy-daddy marketplace refresh

# 管理自定义市场源
agy-daddy marketplace source list
agy-daddy marketplace source add <id> <url>
agy-daddy marketplace source test <id>
agy-daddy marketplace source remove <id>

# 查看插件敏感能力审计日志
agy-daddy plugin audit
agy-daddy audit list --limit 20
agy-daddy audit stats
```

---

## 4. 下一步

- 开发自己的插件：[插件开发与 SDK 指南](./plugin-development.zh-CN.md)
- 参与单仓源码贡献：[协作开发指南](./contributing.zh-CN.md)

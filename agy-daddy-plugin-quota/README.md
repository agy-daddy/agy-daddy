# @agy-daddy/plugin-quota

> **⚠️ 风险提示与免责声明**  
> **非官方插件，依赖本地未公开接口与运行时注入，可能随客户端更新失效或受服务条款政策变化影响。** 本插件仅供个人本地状态监测使用，请勿用于高频探测或滥用场景。

Agy-Daddy Layer 3 额度监测插件：Gemini / Claude-3P / Argon / Carbon 配额共享池监控与 5 小时/周重置倒计时。

- **npm 包名**：`@agy-daddy/plugin-quota`
- **Layer 层级**：Layer 3（配额与模型状态监控层）
- **信任等级**：社区扩展（声明 `dom:read`、`dom:write`、`rpc:read`、`bridge:route`、`native:install`、`process:spawn` 权限）
- **适用场景**：多模型配额实时剩余比例监测、用尽告警与倒计时提醒。

---

## 核心功能与安全防护策略

- **非官方与未公开接口声明**：严格依赖本地客户端未公开 RPC 接口与运行时注入，具备完善的降级保护机制。
- **共享池配额精准监测**：严格遵循 Protobuf `codeium_quota_info` 与 `quota_summary_bucket` 缺省语义，绝不将未知或空字段误判为配额耗尽。
- **顶栏倒计时与变色规则**：顶栏展示剩余比例，支持 5 小时滑动窗口与每周重置倒计时双模式，并支持自定义阶梯颜色预警规则。
- **弱依赖与独立运行**：软消费可选 `subscription.getUltraSubTier()` 补充套餐级别，在独立安装未安装 usage 插件时亦可无报错健壮运行。
- **安全防护与频控策略**：
  - **优先被动采集**：优先读取本地已有状态快照与官方前端同步数据，避免高频构造带 CSRF 凭据的主动探测请求；
  - **可配刷新间隔与随机偏移**：`pollIntervalMs` 默认 `60000ms`（支持 `30000ms`–`3600000ms`，即 30 秒至 60 分钟），搭配 `pollJitterPercent`（默认 `±20%`，可配置 `0%`–`50%`）在每次轮询时随机打散周期，避免固定间隔探测特征；
  - **窗口隐藏与空闲暂停**：在客户端窗口隐藏（`document.visibilityState === 'hidden'`）或用户空闲时自动暂停轮询，切回活跃窗口时再按需恢复；
  - **403/429 立即退避**：当底层接口返回 `HTTP 403` 或 `HTTP 429` 响应时，立即停止重试并进入退避熔断保护，防止持续请求导致更严厉的限制。
  - **默认告警阶梯**：剩余 <= 15% 红色警告，剩余 <= 35% 橙色警告。
- **原生模型列表 Show / Hide 管理**：在原生模型下拉框标题栏注入轻量设置齿轮进入 `Show / Hide` 编辑态，支持按模型隐藏不常用项（锁定当前激活模型不可隐藏）、一键 `Show all` 恢复、自动折叠空分组与连续分隔线，隐藏名单跨重启持久化并同步从 `modelNext` / `modelPrev` 循环中过滤。
- **Effort 思考档位速切与自定义快捷键**：在配额面板内提供当前模型 Effort 思考档位步进速切控件，以及二级快捷键录制浮层（支持直达模型/档位预设、上下轮切模型、Effort 升降档，拦截单键裸字母冲突并遵守编辑态安全放行）。
- **拼车本机周期占比追踪与校准**：开启 `enableLocalQuotaShare` 后，按账号与配额池追踪周周期（非 `5h`）内的本机活跃期消耗占比；支持自然到期/`resetTime` 跳变 >10m/残量回弹 ≥10% 自动清零重计、手动/单人一键校准、自定义 Token 权重、超预警阈值提示与一键复制（Remote SSH 窗口自动隐藏）。
- **左下角原位额度卡片与同心圆环停靠**：通过 `quotaDisplayLocation`（`topbar` / `sidebar-bottom` / `both`）可将轻量额度卡片以隔离 Shadow DOM 停靠在左侧栏底部「设置」上方，侧栏收起或最小化时自动收缩为双/单同心圆环状态点；侧栏锚点不可用时自动静默回退至顶栏胶囊。

---

## 安装与启用方式

### 1. 随官方全量安装
```sh
agy-daddy plugin install --official
```

### 2. 单独安装
```sh
agy-daddy plugin install npm:@agy-daddy/plugin-quota
```

### 3. 宿主设置中心与顶栏交互
安装后自动激活（`onStartup`）。插件在顶栏（order: 30）展示配额胶囊及倒计时。点击胶囊即可呼出配额快照浮窗，查看各类模型的具体配额池占比。

---

## 配置项说明表

对照 `settings.schema.json`：

| Key | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `pollIntervalMs` | `number` | `60000` | 配额自动刷新间隔：后台定期拉取/轮询最新配额状态的基础时间周期（毫秒，支持范围 30000–3600000，即 30 秒至 60 分钟，窗口隐藏/空闲时自动暂停） |
| `pollJitterPercent` | `number` | `20` | 轮询随机偏移量（±%）：每次自动刷新在基础间隔上叠加 `±0%`–`±50%` 随机偏移（默认 `±20%`），打散固定周期探测特征；设为 `0` 关闭随机偏移 |
| `topbarCountdownMode` | `enum` | `"both"` | 顶栏附带最近重置倒计时：可选 `both`（同时显示 5h 与周重置）、`fiveHours`（仅 5 小时）、`weekly`（仅每周重置）、`none`（隐藏倒计时） |
| `quotaDisplayMode` | `enum` | `"remaining"` | 额度显示方式：`remaining`（显示剩余百分比）或 `used`（显示已消耗百分比） |
| `quotaDisplayLocation` | `enum` | `"topbar"` | 配额展示停靠位置：`topbar`（仅顶栏胶囊，默认）、`sidebar-bottom`（仅左侧栏底部卡片）、`both`（顶栏与左侧栏同时显示） |
| `enableLocalQuotaShare` | `boolean` | `false` | 拼车本机周期占比追踪开关（默认关闭，Remote SSH 窗口自动隐藏） |
| `localShareAlertThreshold` | `number` | `50` | 本机周期占比预警阈值（1–100%，达到或超过时触发预警提示） |
| `localShareWeights` | `string` | `"1:4:0.1"` | 拼车 Token 权重比（`输入:输出:缓存读`，默认 `1:4:0.1`） |
| `capsuleColorRules` | `list` | `["any:remaining<=15:#ef4444","any:remaining<=35:#f59e0b"]` | 胶囊颜色规则：配置当配额比例触碰指定阈值时的色彩表现规则（如任意模型剩余不足 15% 标红） |
| `enableModelVisibilityManager` | `boolean` | `true` | 原生模型列表 Show / Hide 管理开关：在原生模型下拉框标题栏注入设置齿轮，支持隐藏不常用模型并自动折叠空分组 |
| `enableEffortQuickSwitch` | `boolean` | `true` | 配额面板 Effort 思考档位速切开关：在配额浮窗内提供当前模型 Effort 档位步进控件 |
| `hiddenModels` | `list` | `[]` | 已隐藏模型 ID 列表（跨重启持久化，同步从 `modelNext` / `modelPrev` 循环中过滤） |
| `modelShortcuts` | `list` | `[]` | 自定义模型与 Effort 快捷键映射（支持直达预设、上下轮切模型与 Effort 升降档） |

---

## 提供的服务 / 事件 / 命令 / 扩展位

严格依据 `agy-plugin.json` 声明：

- **Permissions**：`dom:read`、`dom:write`、`rpc:read`、`bridge:route`、`native:install`、`process:spawn`
- **Requires Anchors**：
  - `topbar.rightCluster`：顶栏右侧集群锚点（用于挂载配额监测胶囊）
- **Services (provides)**：
  - `quota`（版本 `1.0.0`，realm: `node`）
- **Consumes Services**：
  - `subscription`（版本 `^1.0.0`，optional: `true`）
- **States (provides)**：
  - `state:quota.snapshot@1`：配额快照状态广播
- **Topbar Units & Popovers (contributes)**：
  - Topbar Unit: `quota`（order: `30`）
  - Topbar Popover: `quota-panel`（anchorId: `quota`）
- **Remote Panels (contributes["remote.panels"])**：
  - `quota`（绑定服务 `quota`，为移动端 PWA 远程面板提供多模型配额比例快照）
- **Native Extension (contributes.native)**：
  - MCP 服务器配置：`./native/mcp.json`（向宿主注入模型额度监控与余量查询 MCP 工具）

---

## 使用示例与本地测试

### 使用示例
在日常编写代码时，顶栏配额胶囊实时展示当前主力模型的剩余额度及距离下个 5 小时周期的倒计时。点击胶囊浮窗可一览 Gemini 2.5 Flash、Claude 3.5 Sonnet 与 GPT-4o 等不同模型池的详细分配比例。

### 本地测试
在插件目录下执行自动化单元测试：
```sh
npm test
```

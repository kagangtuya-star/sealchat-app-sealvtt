# SealChat VTT 开发与架构说明

**中文** | [English](DEVELOPMENT.en.md) · [主说明](README.zh-CN.md)

本文档记录 `apps/sealchat-vtt`（`sealchat.app.sealchat-vtt`）的工程结构、权限与存储边界、本地运行/测试命令、正式联调门槛及 Git 演进脉络。已批准的设计与验收基线见 [VTT-design.md](../../docs/VTT-design.md)。

---

## 目录结构

```text
apps/sealchat-vtt/
├── manifest.json           # 应用清单：world 级按需激活后端与能力声明
├── package.json            # @sealchat/cli 脚本入口
├── index.html              # 前端入口页
├── src/
│   ├── App.vue             # 主舞台容器、工具条协调与右侧检查器
│   ├── model.ts            # 场景、目录、棋子模板、网格、天气与预设数据模型
│   ├── connection.ts       # SealChat Embed RPC/Realtime 客户端、增量同步与插值
│   ├── interaction.ts      # 画布指针、键盘、选区、拖拽与租约手势控制器
│   ├── render.ts           # Canvas 2D 棋盘、迷雾、棋子与绘图渲染器
│   ├── weather.ts          # 程序化天气粒子与云雾渲染引擎
│   ├── assets.ts           # 素材 URL 解析、图片缓存与「潮汐遗迹」程序化底图
│   ├── markGeometry.ts     # 图形包围盒、控制柄命中与法术模板几何尺寸计算
│   ├── ot.ts               # 客户端与 Goja 后端共享的纯文本 OT 引擎（UTF-16 码元）
│   ├── markdown.ts         # XSS 安全的受限 Markdown 渲染器
│   ├── noteSync.ts         # 笔记分页状态机、单飞推送队列与断线重同步
│   ├── librarySelection.ts # 素材库多选状态逻辑
│   ├── *.vue               # TokenHud, QuickEdit, Library, TokenTemplate,
│   │                       # Notebook, Initiative, TurnMarker, ToolStrip,
│   │                       # WeatherStrip, MapText, StripRange, Icon
│   ├── Lucide-LICENSE      # 内置静态 Lucide 图标（v1.55.0）许可证
│   └── legacy/             # 迁移自 owlbear-rodeo-legacy 的几何、视野与自带素材
├── backend/
│   ├── worker.ts           # SealChat Goja RPC/Realtime Worker 入口、CoW 存储与租约管理
│   ├── actions.ts          # 权限校验与场景/战斗状态变更
│   ├── sight.ts            # 2D 视野多边形、动态光照、探索记忆与玩家数据投影
│   ├── templates.ts        # 嵌套棋子文件夹迁移（最多 5 层/100 个）与可继承模板解析
│   └── notes.ts            # 分区笔记 OT 存储、CAS 定序与外观偏好接口
└── dev/
    ├── scenario.json       # Dev Host 模拟世界/频道/角色夹具
    ├── test-cases.json     # 无头业务、权限、天气与笔记 OT 测试用例集
    ├── integration.mjs     # Node 多客户端集成测试（含 12 人并发拖动与重启恢复）
    ├── realtime.mjs        # 实时帧基准压测脚本（12 客户端、100 棋子）
    └── goja_test.go        # SealChat 服务端 Goja 运行时覆盖测试
```

---

## 权限、同步与技术边界

### 声明能力（`manifest.json`）
- **前端**：`context.read`、`members.read`、`attachments.upload`、`events.subscribe`、`backend.call`
- **后端**：`realtime`、`permissions.read`、`storage.read`、`storage.write`、`events.publish`

### 服务端权威鉴权
完全通过 `ctx.executionUser` 判定权限，不信任前端自报角色、用户 ID 或「首个访问者」。缺少 `permissions.read` 快照时返回 `CONFIG_REQUIRED`：
- `canManageWorld`：世界管理员，兼具当前频道 GM 权限与世界共享地图库、默认地图网格模板、他人素材及全部模板字段管理权限。
- `canManageChannel`：频道应用管理员，拥有当前频道 GM 权限（切图、迷雾、墙体、光照、先攻、隐藏棋子、管理字段），但无世界共享库管理权限。
- `canSendMessage`：普通玩家可操作公开未锁定棋子、上传及管理个人素材、编辑 PL 笔记；无发言权限成员自动降级为只读旁观者。
- **权限变更重投影**：客户端角色切换后重新读取可见数据，不沿用旧权限基线；主持操作仅广播当前频道，修改共享库时广播整个实例。

### 存储限额与状态语义
- **场景存储（`backend/worker.ts`）**：单场景最多 **150 枚棋子**、**350 个绘制对象**；序列化保守估算低于 **88,000 字节**，超过 **58,000 字节**时自动按 `part:<id>:<offset>` 分片写时复制（CoW）存储。整张场景含私密数据，不使用公开 `state` 存放。
- **素材库存储**：序列化保守估算低于 **65,000 字节**；嵌套棋子文件夹最多 5 层、上限 100 个；删除共享素材时检查在用引用，不删除底层附件；不同频道已有场景的网格不会随默认地图模板更新。
- **个人撤销栈**：仅针对棋子和绘制操作，每人保留最近 **32 次**，属于 Worker 内存中的非持久历史，Worker 回收后清空。
- **实时拖动租约**：按下拖动先通过 `lock` RPC 占用棋子（停止拖动更新 5 秒后过期），移动、指示与绘制预览通过 `client.realtime` 合帧传递，松手以带 `gesture` ID 与对象 `version` 的 `batch` RPC 可靠提交。隐藏移动与被遮挡指示仅广播给管理者（`managers`），GM 预览玩家视角时忽略这些帧；切图、重连与版本变化均清除预览。
- **协作笔记（`backend/notes.ts`、`src/ot.ts`、`src/markdown.ts`）**：按频道存储在 `note:<频道>:pl|gm` 与 `note:<频道>:me:<用户>`，个人外观存于 `noteprefs:<用户>`。单页正文保守估算不超过 **36,000 字节**，文档加日志不超过 **60,000 字节**；CAS 定序提交 OT 操作，带编辑 ID 的重试幂等确认，落后超出窗口时以最后共同文本三方合并后重推。`vtt.notes` 广播仅携带 `{ doc, rev }`，GM 区和私密区内容不进入广播。Markdown 渲染器先 HTML 转义再生成有限标签，链接与图片仅放行 `http(s)` / `mailto`。
- **与上游架构差异**：参考源 `kagangtuya-star/owlbear-rodeo-legacy`（提交 `ae29c0b67af928790e74b549d20eac3`）。完全移除旧 React/Konva 宿主、独立 Node 中继、TensorFlow、WebRTC、音频广播、独立房间/账号及网格自识别；遮罩沿长边按 144 个采样单元计算，底图仍由客户端加载，遮罩并非原图保密措施。

---

## 本地运行与测试

> [!IMPORTANT]
> 本地开发需要带可信权限扩展的 **SealChat 主项目**与 **CLI 源码构建**。已发布的 `@sealchat/cli@0.1.3` 不接受新增后端能力，请勿使用它验证或运行此版本。

日常开发在 `apps/sealchat-vtt` 执行 `npm run dev`、`npm test`、`npm run pack`。启动器从工作区 `.sealchat.local.json` 的 `cli.path` 读取本地 CLI 源码目录，也可设置 `SEALCHAT_CLI_PATH`。集成测试直接加载构建产物，运行前请在 CLI 目录执行 `npm run build`。

以下命令在工作区根目录（`sealchat-workspace`）的 Windows PowerShell 环境中执行：

```powershell
$source = $env:SEALCHAT_CLI_PATH
if (!$source) { $source = (Get-Content -Raw .sealchat.local.json | ConvertFrom-Json).cli.path }
$cli = (Resolve-Path (Join-Path $source 'dist/cli/bin.mjs')).Path

# 清单与项目校验
npm --prefix apps/sealchat-vtt run validate

# 无头业务、权限、天气与笔记 OT 测试套件
npm --prefix apps/sealchat-vtt test -- --json

# Node 多客户端集成测试（含隐藏拖动、防旧手势、12 人同时拖动与重启恢复）
node apps/sealchat-vtt/dev/integration.mjs $cli

# 实时同步与延迟基准测试（末尾参数为秒数，默认 30；示例为 1800 秒）
node apps/sealchat-vtt/dev/realtime.mjs $cli 1800

# 构建与打包
npm --prefix apps/sealchat-vtt run pack

# 启动本地 Dev Host 预览
npm --prefix apps/sealchat-vtt run dev -- --port 5180
```

- **Dev Host 模拟环境**：`Alice` 为模拟 GM（世界拥有者），`Bob` 为同频道玩家（C1），`Carol` 为另一频道只读成员（C2）。
- **状态与调试注意**：
  - Dev Host 状态仅存在于本次本地进程，重启整个宿主会重置；刷新客户端、切换场景或仅重启 Worker 不丢失已写入进度。
  - `attachments.uploadImage` 将原始文件保存在应用的 `.sealchat-dev/`，重启后仍保留。图片压缩和正式权限需在目标实例验证。
  - 预览请访问 **Dev Host** 地址，单独打开 Vite iframe 地址无法完成握手。
  - `dev/realtime.mjs` 使用 12 个虚拟客户端与 100 枚棋子统计投递及延迟，结果仅代表本机 DevRuntime，不含生产数据库、网络与浏览器渲染成本。
- **Goja 服务端覆盖测试**：可在 SealChat 服务端 `service` 包中叠加 `dev/goja_test.go` 并设置 `VTT_ZIP` 环境变量运行 `TestChannelAppVTTZip`。

---

## 正式联调门槛

1. **后端能力要求**：服务器必须支持后端 `permissions.read` 与 `events.publishChannel`；缺少权限快照时返回 `CONFIG_REQUIRED`，不再保留按账号/世界/实例 ID 提权的测试分支。
2. **专用 Profile 只读核验**：用官方 CLI 专用 profile 登录目标后，先只读核实世界、频道、应用读写与附件权限（MCP 权限不等于运行时授权），再验证图片 URL、资源访问、真实 Goja 限额与并发负载。
3. **实例作用域约束**：仅面向 `world` 实例。向远端环境发布、授权、安装、更新或修改布局均须另行批准，本地测试不操作远端应用。

---

## 开发演进时间线

基于 `apps/sealchat-vtt` 目录 Git 提交历史整理的里程碑：

1. **脚手架与基础几何迁移**（`5d1c064` → `2431d30`）：初始化 `@sealchat/cli` 项目与 `manifest.json`；移植向量、网格、法术模板、计时器、快捷键与 `visibility-polygon-js` 2D 视野算法；打包 7 张地形底图与 32 枚内置棋子头像。
2. **数据模型与后端权威核心**（`347cb0e` → `99634ab`）：定义场景、目录、网格与天气模型；实现服务端 `sight.ts` 视野投影、`actions.ts` 变更校验、`worker.ts` CoW 分片存储、5 秒拖动租约与基于受众隔离的实时中继。
3. **资源加载、Canvas 2D 渲染与交互控制**（`c113c67` → `f507294`）：实现素材 URL 解析与「潮汐遗迹」程序化底图生成、Delta 增量同步客户端、图形几何碰撞、Canvas 2D 棋盘/迷雾/棋子渲染、程序化天气粒子引擎与键鼠/触控控制器。
4. **桌面 UI 体系完备化**（`f45d607` → `508a19a`）：引入静态 Lucide 图标与深色主题，落地浮动工具条与天气编辑器、画布内联文字/便签编辑器、FVTT 风格环绕 Token HUD 与批量编辑表单、先攻栏与回合光环、文件夹/批量素材库及根舞台集成。
5. **协作笔记本与 OT 引擎**（`3bddf92` → `0daf9ca`）：实现客户端/后端共享 UTF-16 OT 引擎、按频道/权限隔离的无锁笔记本后端、XSS 安全 Markdown 渲染器与可折叠协同侧栏。
6. **多维验证与模板继承扩展**（`9b17f33`、`69f945f`、`9c8bf15` 及当前工作区迭代）：补全无头测试、12 人并发与实时延迟压测、Goja 沙箱测试及笔记 OT 测试；当前迭代继续新增嵌套棋子文件夹、可继承棋子模板（`backend/templates.ts`、`src/TokenTemplate.vue`）及独立的 `shareVision` 队伍视野开关。

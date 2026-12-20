# SealChat VTT 开发与架构说明

**中文** | [English](DEVELOPMENT.en.md) · [主说明](README.zh-CN.md)

本文档记录 `sealchat.app.sealchat-vtt` 的工程结构、权限与存储边界、本地运行与测试命令及正式联调门槛。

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
│   ├── projection.ts       # 正交投影、逆变换、相机锚点与共享棋子布局
│   ├── terrain.ts          # 高度场编码、独立格网与地表采样
│   ├── terrainBrush.ts     # 笔刷、阶梯、斜切及选区
│   ├── terrainMesh.ts      # 分块网格、拾取射线和墙段拆分
│   ├── terrainRender.ts    # 分层立面、接触阴影与局部透视
│   ├── diorama.ts          # 沙盘底座、地面投影、墙面裁剪、门动画
│   ├── spatial.ts          # 空间测距、立体模板轮廓与范围检测
│   ├── weather.ts          # 程序化天气粒子与云雾渲染引擎
│   ├── assets.ts           # 素材 URL 解析与图片缓存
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
- **前端**：`context.read`、`members.read`、`characters.read`、`theater.dialogue.subscribe`、`attachments.upload`、`events.subscribe`、`backend.call`
- **对白**：GM 在棋子属性或单选快速编辑中绑定频道角色，同一场景每个角色只绑定一枚棋子。需要支持 `characters.listRoster()` 和 `theater.dialogue.subscribeMany()` 的宿主。绑定随场景保存，复制棋子不继承；正文只在本机排队。罗盘内的「角色对白气泡」开关只影响本机。
- **后端**：`realtime`、`permissions.read`、`storage.read`、`storage.write`、`events.publish`

### 服务端权威鉴权
完全通过 `ctx.executionUser` 判定权限，不信任前端自报角色、用户 ID 或「首个访问者」。缺少 `permissions.read` 快照时返回 `CONFIG_REQUIRED`：
- `canManageWorld`：世界管理员，兼具当前频道 GM 权限与世界共享地图库、默认地图网格模板、他人素材及全部模板字段管理权限。
- `canManageChannel`：频道应用管理员，拥有当前频道 GM 权限（切图、迷雾、墙体、光照、先攻、隐藏棋子、管理字段），但无世界共享库管理权限。
- `canSendMessage`：普通玩家可操作公开未锁定棋子、上传及管理个人素材、编辑 PL 笔记；无发言权限成员自动降级为只读旁观者。
- **权限变更重投影**：客户端角色切换后重新读取可见数据，不沿用旧权限基线；主持操作仅广播当前频道，修改共享库时广播整个实例。

### 沙盘坐标与同步
- 地图、拖动和信号仍传二维世界坐标。相机用 CSS 像素投影，DPR 只参与画布绘制。绘制、命中、HUD 和回合标记共享 `poses`；仅相机和显示偏好保存在本地。天气与背景独立于主画布。
- `elevation` 为 -100 至 100 格的高度，屏幕位移限制在 160 CSS 像素内。`standee` 为空、`token` 或经验证的附件地址。两者沿用棋子版本、模板、批量编辑与撤销协议。场景 `backdrop` 有独立版本，仅 GM 能发布；不要把需要保密的图片作为背景或模板立绘。
- 本地空间测距按段计算 `hypot(水平像素距离 / grid.size, 格高差) * grid.distance`，最后统一舍入，不使用屏幕位移。平面模式仍调用原网格规则。模板只同步二维控制点和可选的 `volume`（默认立体）、`elevation`（默认 0）、`thickness`（柱高默认 1 格）。前端复用投影轮廓绘制和拾取，按实际高度预览可见目标；移动、视野和光照仍以地面为准。
- 服务端先按可见性裁剪墙段。玩家数据中 `surfaces` 与 `colliders` 逐段对应（`w` 墙、`d` 可操作门、`g` 透光窗、`s` 遮光窗），`openDoors` 只含获准显示的开门段。客户端只能用实时遮罩继续裁剪，不能从未授权的几何推算新视野。

### 存储限额与状态语义
- **场景存储（`backend/worker.ts`）**：单场景最多 **150 枚棋子**、**350 个绘制对象**；序列化保守估算低于 **88,000 字节**，超过 **58,000 字节**时自动按 `part:<id>:<offset>` 分片写时复制（CoW）存储。整张场景含私密数据，不使用公开 `state` 存放。
- **素材库存储**：序列化保守估算低于 **65,000 字节**；嵌套棋子文件夹最多 5 层、上限 100 个；删除共享素材时检查在用引用，不删除底层附件；不同频道已有场景的网格不会随默认地图模板更新。
- **地形**：`scene.terrain` 保存独立方格原点、尺寸、版本和压缩高度。最多 100,000 格，超过时增大初始格宽；编码上限 48,000 个 ASCII 字符。GM 按版本整笔提交，玩家只收到中心可见或已探索的区块，手动迷雾优先。地形位移不受棋子自身 160 像素上限约束。
- **地形渲染**：`patternScale` 为 50～200 的整数，旧数据默认 100。小于 12 CSS 像素的地形格改用合批明暗面。复杂静态场景按不可变快照、相机、尺寸和色调缓存，动态视野与编辑绕过缓存。局部透视只复用已应用迷雾的画面，每帧最多 4 块 512×512 像素。跨阶过渡为 135 ms，只影响显示，遵循系统减少动态效果设置。
- **个人撤销栈**：棋子、绘制与地形操作共用每人最近 **32 次**的非持久历史，Worker 回收后清空。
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

# 200×200 高度场、100 枚棋子和 1,000 段墙的几何基准（不含浏览器绘制）
node apps/sealchat-vtt/dev/terrain.bench.mjs

# Node 多客户端集成测试（含隐藏拖动、防旧手势、12 人同时拖动与重启恢复）
node apps/sealchat-vtt/dev/integration.mjs $cli

# 对白联调：为 Dev Host 发言附加模拟角色。Alice 绑定伊芙或罗安，分别由 Alice 或 Bob 发言。
node apps/sealchat-vtt/dev/dialogue.mjs $cli 5196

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

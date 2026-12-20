# SealChat VTT

**中文** | [English](README.md) · [开发说明](DEVELOPMENT.zh-CN.md)

面向 **SealChat** 的世界级虚拟桌面（Virtual Tabletop）频道应用，支持多频道独立跑团场景、动态视野迷雾、程序化天气、先攻追踪与无锁协作笔记。

**GM 视角** · 星盘大厅里点着四座火盆。六枚棋子全部可见，东侧墓室的门仍然关闭。

![星陨地宫的 GM 光照全景](docs/screenshots/tabletop.webp)

**PL 视角** · 同一时刻，玩家只能看到队伍视野内被照亮的区域。打开东门，门后的亡灵和蓝色火光才会显现。

![星陨地宫的玩家共享视野与动态迷雾](docs/screenshots/player.webp)

**2.5D 沙盘** · 在右下角罗盘切到等距视角。法师升高了 1.5 格，投影仍指向原来的占格；蓝色球体表示法术范围。

![水面背景上的星陨地宫，显示立体墙门、升空立牌和球形模板](docs/screenshots/diorama.webp)

## 快速开始

从 [Releases](https://github.com/kagangtuya-star/sealchat-app-sealvtt/releases/latest) 下载应用 ZIP，在 SealChat 世界中安装并审核权限。新频道默认打开「星陨地宫」，动态光照已开启。要导入 Foundry VTT 场景和角色，请将 [FVTT 导入助手](https://github.com/kagangtuya-star/sealchat-app-fvtt-importer) 连接到同一世界级实例。

---

## 核心特性

- **2.5D 沙盘**：右下角罗盘切换俯视、斜视和等距视角，可调整仰角、旋转方向、立体墙与门窗、遮挡淡化。每位成员独立控制视角。GM 可通过罗盘里的图片按钮预览并应用远近两层场景背景，玩家可在本地隐藏背景。
- **立牌与高度**：棋子属性或模板中的「沙盘造型」支持圆形徽章、完整棋图和单独立绘。独立立绘随可见棋子或共享模板发布，不会自动使用私有导入立绘。沙盘模式下选中棋子，可直接输入高度、批量升降或落地。高度按格记录，地面阴影指示实际占格，不改变平面测距、碰撞、光照和视野。
- **棋盘与网格**：内置[黑白线绘地宫](art/Dungeon.svg)和 6 张基础地形，支持自定义地图上传、多频道独立进度；提供方格、横/纵六角格与无网格模式，支持拖动对齐、参考格校准、吸附与 4 种测距规则。
- **棋子、快捷面板与模板**：内置 32 个 RPG 职业与生物棋子并支持自定义上传、文件夹分类与收藏；右键或双击打开环绕式 Token HUD，支持原地修改名称/标记/状态效果/多条资源条（支持 `+n` / `-n` / `满` 快速运算）、框选批量编辑，以及可继承的嵌套文件夹与棋子模板。
- **绘图、便签与范围模板**：提供画笔、形状、橡皮、自适应底色便签、文字标注与法术范围模板（锥/圆/环/矩/直线，实时显示网格尺寸与中央标签），以及多段测距、Ping 标记、激光笔、临时轨迹与 GM 视角召集。
- **空间测距**：沙盘下按 `M`，在两枚可见棋子间拖动，读取水平距离、起终点高差和逐段累加的直线斜距。也可以直接输入两端高度（格）。切到「平面」沿用地图的网格规则，不丢失路径。
- **立体范围**：按 `A` 选择圆、锥、环、矩形或直线，分别显示球体、圆锥、环柱、长方体或射线柱，可调整中心高或底高、柱高，也可以切回平面。绘制或选中时，按可见棋子的底座中心和实际高度标出范围内的目标，不自动计算掩体或伤害。`D` 的普通圆形、笔画与便签始终贴地。
- **动态视野与迷雾**：基于服务端视野投影实现墙体/门窗遮光、团队共享视野（`shareVision`）、携带/放置光源、探索记忆遮罩与手动迷雾工具（手动遮盖优先），GM 可随时切入只读**玩家视角**预览。
- **程序化动态天气**：支持最多 4 层叠加、8 种天气效果（雨、雪、雾、雷暴、风沙、落叶、余烬、云影）、风向/色调调控、33 组分类预设与同步打雷，成员可自定本地画质与闪烁偏好。
- **先攻队列与计时**：顶部横向先攻栏支持拖拽排序、手动设值、批量掷骰、回合高亮与隐蔽单位保护（已公开单位离开视野仅保留已知头像，不泄露位置），成员面板内置共享倒计时。
- **无锁协作笔记**：右侧可折叠 Markdown 笔记本，分为 **PL 共享**、**GM 专属**与**个人私密**三区；多人无锁实时合并，支持编辑/分屏/预览、任务勾选、文字高亮配色与个人外观设置。

---

## 常用操作与快捷键

| 操作 | 快捷键 / 手势 |
| :--- | :--- |
| **工具切换** | `S` 选择 · `W` 平移 · `D` 绘制 · `M` 测距 · `Q` 指示 · `A` 范围模板 · `F` 迷雾 |
| **绘图子类** | `B` 画笔 · `P` 涂抹 · `L` 直线 · `R` 矩形 · `C` 圆 · `T` 三角 · `Y` 箭头/折线 · `E` 橡皮 · `X` 文字 · `N` 便签 |
| **视图移动** | 滚轮缩放 · `Space` + 拖动或任意工具下右键拖动平移 · 点击缩放百分比适应全图 · 双指缩放 |
| **沙盘视角** | `V` 在俯视和上次沙盘视角之间切换 · `[` / `]` 左右旋转 90° · 编辑网格、墙、光照和迷雾时临时俯视 |
| **触屏沙盘** | 单指拖动空地平移 · 双指缩放或平移，扭转约 50° 后松手转向 90° · 收起底栏后可直接旋转、聚焦选中棋子或查看全图 · `½` 切换半格升降 |
| **测距** | `Shift` 或连续测距按钮追加一段 · `Ctrl`/`Cmd` 临时跳过棋子吸附 · `Backspace` 撤回一段 · 右键清除 |
| **棋子姿态** | 选中后 `Ctrl + 滚轮` 转向 15°，加 `Shift` 微调 5°，`Ctrl + Alt + 滚轮` 调仰角。沙盘拖左柄转身，拖右柄前后倾斜，轻点右柄展开刻度杆，中线回正，`Esc` 取消拖动。右下角点属性名切换朝向、仰角或沙盘高度，多选时按钮相对调整，输入数值统一设置。俯视保留仰角但不倾斜棋图。 |
| **棋子高度** | 斜视或等距下选中棋子，`PageUp` / `PageDown` 升降一格，按住 `Shift` 改为半格，`Home` 归零 · 重叠时点击图层计数切换目标 |
| **棋子与选区** | 右键或双击打开 HUD · 拖四角缩放（`Shift` 半格步进）· 拖动时按 `Ctrl`/`Cmd` 临时关闭吸附 · 长按进入触控菜单 |
| **编辑与撤销** | `Ctrl`+`C` / `V` 复制粘贴 · `Ctrl`+`Z` / `Ctrl`+`Shift`+`Z` 撤销/重做 · `Delete` 删除 · `Enter` 闭合多边形 · `Esc` 取消 |
| **笔记侧栏** | `Ctrl`+`B` 粗体 · `Ctrl`+`I` 斜体 · `Ctrl`+`K` 链接 |
| **网格微调** | `↑` `↓` `←` `→` 微调网格偏移 |

> 更多关于架构设计、权限边界、存储限额、CLI 调试与测试命令，请参见 [DEVELOPMENT.zh-CN.md](DEVELOPMENT.zh-CN.md)。

---

## 致谢

- **参考**：[owlbear-rodeo/owlbear-rodeo-legacy: The source code for Owlbear Rodeo 1.0 released for your non-profit use](https://github.com/owlbear-rodeo/owlbear-rodeo-legacy)。
- **视野多边形算法**：[byronknoll/visibility-polygon-js](https://github.com/byronknoll/visibility-polygon-js)。
- **图标库**：静态内置 [Lucide Icons](https://lucide.dev/)（v1.55.0），许可证见 [src/Lucide-LICENSE](src/Lucide-LICENSE)。
- **内置棋子 CC0 图库来源**：
  - [496 pixel art icons for medieval/fantasy RPG](https://opengameart.org/content/496-pixel-art-icons-for-medievalfantasy-rpg)
  - [CC0 Music Icons](https://opengameart.org/content/cc0-music-icons)
  - [Dungeon Crawl 32x32 tiles supplemental](https://opengameart.org/content/dungeon-crawl-32x32-tiles-supplemental)
  - [Zombie and Skeleton 32x48](https://opengameart.org/content/zombie-and-skeleton-32x48)
  - [RPG portraits](https://opengameart.org/content/rpg-portraits)

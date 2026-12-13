# SealChat 墙体 JSON v1

AI 画墙工具可以读取「墙体与门窗 → 工具选项 → 墙体 JSON / DD2VTT → 导出」生成的数据，也可以直接输出以下 JSON。不要附带 Markdown 围栏、底图、棋子或场景 ID。

```json
{
  "format": "sealchat-walls",
  "version": 1,
  "units": "pixels",
  "width": 1600,
  "height": 1024,
  "walls": [
    { "kind": "wall", "points": [[100, 100], [600, 100], [600, 300]], "open": false },
    { "kind": "door", "points": [[600, 300], [600, 380]], "open": false },
    { "kind": "window", "points": [[600, 380], [600, 500]], "open": true }
  ]
}
```

- 原点在底图左上角，向右为 X 正向，向下为 Y 正向。`pixels` 使用原图宽高，导入时按两轴分别缩放到当前底图。省略宽高使用当前地图尺寸。`normalized` 使用 0 到 1 的相对坐标，无需宽高。
- 每条路径至少两个点，相邻点组成独立线段。闭合时重复起点。门窗处应留缺口，不要叠加实墙。`open: true` 不阻挡视线。默认 `kind` 为 `wall`，`open` 为 `false`。
- 导入也接受简写 `{"units":"normalized","walls":[[[0,0],[1,0],[1,1]]]}`。导出统一为像素坐标、每段两个点。场景最多 350 个标记（与绘图、迷雾和光源共用），还受场景存储大小限制。
- 墙体设置只导入 `line_of_sight`、可选的 `objects_line_of_sight` 和 `portals`。按 `resolution.map_origin` 和 `map_size` 转换并裁切。`closed: true` 映射为关闭的门，`false` 按开启的窗处理。不会替换底图或导入光源。
- 在地图库上传或拖入 `.dd2vtt`、`.df2vtt` 或 `.uvtt` 会新建地图，导入内嵌底图、网格及全部墙体和物件遮挡。墙体保存在当前频道。文件上限 64 MiB。
- 单张地图的「更多操作 → 导出 DD2VTT」使用当前频道该地图的网格和墙体，包含原图，不包含棋子、手绘、迷雾或光源。普通墙和物件遮挡统一导出到 `line_of_sight`，门窗和打开的墙导出到 `portals`，扩展字段 `sealchat_kind` 用于回读时保留类型。

# SealChat VTT

[中文](README.zh-CN.md) | **English** · [Development Guide](DEVELOPMENT.en.md)

Run a shared tabletop in **SealChat**. Maps and token templates belong to your world, while each channel keeps its own encounter, fog of war, and notes.

**GM view** · Six tokens, four braziers in the central hall, and a closed gate to the eastern crypt.

![GM view of the illuminated Starfall Dungeon](docs/screenshots/tabletop.webp)

**Player view** · The same encounter through the party's eyes. Open the eastern gate to reveal the undead guard and the blue light behind it.

![Player view with dynamic vision and fog of war](docs/screenshots/player.webp)

**2.5D tabletop** · Switch to isometric view with the bottom-right compass. The wizard is 1.5 cells above the board, with a shadow at the occupied cell. The blue sphere marks a spell's range.

![Starfall Dungeon over water, with raised walls, an airborne standee and a spherical template](docs/screenshots/diorama.webp)

## Getting started

Download the application ZIP from [Releases](https://github.com/kagangtuya-star/sealchat-app-sealvtt/releases/latest), install it in your SealChat world, and review its permissions. New channels open **星陨地宫** (Starfall Dungeon) with dynamic lighting enabled. To bring in Foundry VTT scenes and actors, connect the [FVTT Importer](https://github.com/kagangtuya-star/sealchat-app-fvtt-importer) to the same world instance.

---

## Features

- **2.5D tabletop**: Use the bottom-right compass for top-down, tilted and isometric views, rotation, pitch, raised walls and doors, and foreground fading. Each client controls its own camera. The GM can preview and publish two background layers from the image button in the compass panel. Players can hide the backdrop locally.
- **Raised terrain**: GMs can paint plateaus, stairs and diagonal half-cells with the layers tool. Hover to preview brush coverage and height changes (0 to 15.5 cells), right-click to sample, and release to commit. The wand follows adjacent colors and stops at walls. Automatic detection previews dark exterior areas before publishing.
- **Terrain finish**: Press `V` to inspect the cliffs. Choose map tint, rock, brick, masonry, wood or solid color for the scene. Texture scale ranges from 50% to 200%; on narrow screens use the material tab. Cutaway reveals the ground around hovered, selected and active tokens. Token elevation is relative to the single surface in each cell. Spatial measurements include height changes; movement and sight still use walls.
- **Standees and elevation**: Use a badge, the uncropped token image or separate artwork in token properties and templates. Artwork is shared with the visible piece or public template. Private imported portraits are never used automatically. Select one or more pieces to adjust elevation in grid cells. The shadow marks the occupied space; elevation does not change planar measurement, movement, light, or visibility.
- **Boards & Grids**: Includes an [ink-drawn dungeon](art/Dungeon.svg), six terrain boards, custom map uploads, and per-channel scene isolation. Supports square, horizontal/vertical hex, and gridless modes with drag alignment, one-drag calibration, snapping, and 4 distance metrics.
- **Tokens, Radial HUD & Templates**: Ships with 32 RPG class and creature portraits alongside custom uploads, folders, and favorites. Right-click or double-click a token for a FVTT-style radial HUD with in-place editing, resource math (`+n`, `-n`, `满`/`max`), batch multi-select editing, and inheritable folder/token preset templates.
- **Drawings, Notes & Spell Templates**: Supports freehand brush, shapes, eraser, contrast-aware sticky notes, map text, and AoE spell templates (cone, circle, ring, rect, beam) with live grid dimensions and centered labels, plus multi-segment measuring, pings, laser pointer, sketches, and GM camera gather.
- **Spatial ruler**: In a raised view, press `M` and drag between visible tokens, or enter endpoint heights in cells. The readout shows horizontal run, net elevation change and the sum of straight-line distances in 3D. Switch to planar mode for the board's grid metric without losing the route.
- **Volumes**: Press `A` for a sphere, cone, hollow cylinder, box or directional beam. Adjust the centre or base elevation and extrusion height, or switch to a flat footprint. Active volumes highlight visible token base centres at their actual heights. This is a geometric preview, not a cover or damage ruling. Ordinary circles, brush strokes and notes under `D` stay on the ground.
- **Dynamic Vision & Fog of War**: Server-side visibility polygons block sight and light behind walls, doors, and windows; supports party `shareVision`, carried/placed lights, persistent exploration memory, manual fog tools (taking precedence over lighting), and a read-only GM **Player Preview**.
- **Procedural Weather**: Up to 4 simultaneous layers across 8 weather types (rain, snow, fog, lightning, dust, leaves, embers, clouds), wind and ambient tint controls, 33 categorized presets, GM-triggered thunder, and per-user quality/flash preferences.
- **Initiative Tracker & Timer**: Horizontal turn strip with drag reordering, manual scores, batch dice rolling, active-turn highlight, and secrecy rules (revealed tokens that leave sight keep only known portraits without leaking position), plus a shared countdown timer.
- **Collaborative Markdown Notebook**: Collapsible right-edge sidebar with **PL** (shared), **GM** (GM-only), and **Private** tabs; lock-free real-time merging, Edit/Split/Preview modes, interactive task checkboxes, colored text spans, and per-user styling.

---

## Controls & Shortcuts

| Action | Shortcut / Gesture |
| :--- | :--- |
| **Primary Tools** | `S` Select · `W` Pan · `D` Draw · `M` Measure · `Q` Ping · `A` Spell Templates · `F` Fog |
| **Drawing Modes** | `B` Brush · `P` Paint · `L` Line · `R` Rect · `C` Circle · `T` Triangle · `Y` Arrow/Pen · `E` Eraser · `X` Text · `N` Sticky Note |
| **Viewport** | Wheel to zoom · `Space` + Drag or Right-Drag in any tool to pan · Click zoom % to fit · Pinch to zoom |
| **Tabletop view** | `V` toggles the last raised view · `[` / `]` turn by 90° · Grid, wall, light and fog editing temporarily use top-down view |
| **Touch controls** | Drag empty ground to pan · Pinch or drag with two fingers, twist about 50° and release for a quarter turn · Collapse the bottom bar for rotation, token focus and fit · `½` toggles half-cell elevation steps |
| **Measurement** | `Shift` or the link button to append · `Ctrl`/`Cmd` to bypass token snap · `Backspace` to remove the last segment · Right-click to clear |
| **Token pose** | `Ctrl + wheel` turns selected tokens by 15° (`Shift` for 5°); `Ctrl + Alt + wheel` adjusts tilt. In diorama views drag the left grip to turn, drag the right grip to lean, or tap it for a vertical scale. Tap the midpoint to stand upright. `Esc` cancels a drag. Choose facing, tilt or elevation in the lower-right toolbar; buttons apply relative steps, numeric input sets the same value for all selected tokens. Top view preserves tilt without distorting the image. |
| **Elevation** | In tilted or isometric view, `PageUp` / `PageDown` adjust selected tokens by one cell (`Shift` for half a cell), `Home` resets · Use the layer counter to cycle stacked pieces |
| **Tokens & Selection** | Right-click or double-click for HUD · Drag corners to resize (`Shift` for half-grid) · Hold `Ctrl`/`Cmd` while dragging to bypass snap · Long-press on touch |
| **Edit & Undo** | `Ctrl`+`C` / `V` Copy/Paste · `Ctrl`+`Z` / `Ctrl`+`Shift`+`Z` Undo/Redo · `Delete` Remove · `Enter` Finish polygon · `Esc` Cancel |
| **Notebook** | `Ctrl`+`B` Bold · `Ctrl`+`I` Italic · `Ctrl`+`K` Link |
| **Grid Nudge** | `↑` `↓` `←` `→` Micro-nudge grid offset |

> For project architecture, permission rules, storage limits, CLI commands, and test suites, see [DEVELOPMENT.en.md](DEVELOPMENT.en.md).

---

## Credits & Licenses

- **VTT**: [owlbear-rodeo/owlbear-rodeo-legacy: The source code for Owlbear Rodeo 1.0 released for your non-profit use](https://github.com/owlbear-rodeo/owlbear-rodeo-legacy).
- **Visibility Algorithm**: 2D visibility polygon computation adapted from [byronknoll/visibility-polygon-js](https://github.com/byronknoll/visibility-polygon-js).
- **Icons**: Bundled static icons from [Lucide](https://lucide.dev/) (`v1.55.0`); see [src/Lucide-LICENSE](src/Lucide-LICENSE).
- **Built-in CC0 Token Artwork**:
  - [496 pixel art icons for medieval/fantasy RPG](https://opengameart.org/content/496-pixel-art-icons-for-medievalfantasy-rpg)
  - [CC0 Music Icons](https://opengameart.org/content/cc0-music-icons)
  - [Dungeon Crawl 32x32 tiles supplemental](https://opengameart.org/content/dungeon-crawl-32x32-tiles-supplemental)
  - [Zombie and Skeleton 32x48](https://opengameart.org/content/zombie-and-skeleton-32x48)
  - [RPG portraits](https://opengameart.org/content/rpg-portraits)

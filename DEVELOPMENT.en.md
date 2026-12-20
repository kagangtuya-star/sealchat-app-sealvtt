# SealChat VTT Development & Architecture Guide

[中文](DEVELOPMENT.zh-CN.md) | **English** · [Main README](README.md)

This document covers the architecture, permissions, storage and sync boundaries, local CLI/testing workflows, and staging requirements of `sealchat.app.sealchat-vtt`.

---

## Directory Structure

```text
apps/sealchat-vtt/
├── manifest.json           # World-scoped on-demand app manifest & capability declarations
├── package.json            # @sealchat/cli script entry points
├── index.html              # Frontend HTML entry
├── src/
│   ├── App.vue             # Root VTT stage shell, toolbars & inspectors
│   ├── model.ts            # Scene, catalog, token preset, grid, weather & data types
│   ├── connection.ts       # SealChat Embed RPC/Realtime client, delta sync & interpolation
│   ├── interaction.ts      # Canvas pointer, keyboard, selection & drag lease controller
│   ├── render.ts           # Canvas 2D board, fog, token & mark renderer
│   ├── projection.ts       # Orthographic camera, inverse mapping and shared token layout
│   ├── terrain.ts          # Height encoding, independent lattice and surface sampling
│   ├── terrainBrush.ts     # Strokes, stairs, diagonal cuts and region selection
│   ├── terrainMesh.ts      # Chunk meshing, ray picking and wall splitting
│   ├── terrainRender.ts    # Layered faces, contact shadows and cutaway
│   ├── diorama.ts          # Bases, ground shadows, clipped wall surfaces and door animation
│   ├── spatial.ts          # Spatial ruler, projected volumes and containment tests
│   ├── weather.ts          # Procedural animated weather particle & cloud engine
│   ├── assets.ts           # Asset URL resolver and image cache
│   ├── markGeometry.ts     # Mark bounding boxes, handle hit-testing & spell sizing
│   ├── ot.ts               # Shared UTF-16 plain-text OT engine (browser + Goja)
│   ├── markdown.ts         # XSS-safe constrained Markdown renderer
│   ├── noteSync.ts         # Note page state machine, single-flight push & resync merge
│   ├── librarySelection.ts # Library multi-selection controller
│   ├── *.vue               # TokenHud, QuickEdit, Library, TokenTemplate,
│   │                       # Notebook, Initiative, TurnMarker, ToolStrip,
│   │                       # WeatherStrip, MapText, StripRange, Icon
│   ├── Lucide-LICENSE      # License for bundled static Lucide icons (v1.55.0)
│   └── legacy/             # Ported geometry, visibility & built-in map/token assets
├── backend/
│   ├── worker.ts           # SealChat Goja RPC/Realtime worker, CoW storage & leases
│   ├── actions.ts          # Permission checks & validated scene/battle mutations
│   ├── sight.ts            # 2D visibility polygon, dynamic lighting & player projection
│   ├── templates.ts        # Nested token folder migration (5 levels / 100 max) & presets
│   └── notes.ts            # Per-channel OT notebook RPC, CAS ordering & appearance prefs
└── dev/
    ├── scenario.json       # Dev Host mock world/channel/role fixture
    ├── test-cases.json     # Headless scene, permission, weather & notebook OT test suite
    ├── integration.mjs     # Node multi-client integration test (12-player drag & recovery)
    ├── realtime.mjs        # Realtime frame benchmark (12 clients, 100 tokens)
    └── goja_test.go        # SealChat service-package Goja runtime test overlay
```

---

## Permissions, Sync & Technical Boundaries

### Declared Capabilities (`manifest.json`)
- **Frontend**: `context.read`, `members.read`, `characters.read`, `theater.dialogue.subscribe`, `attachments.upload`, `events.subscribe`, `backend.call`
- **Dialogue**: A GM can assign one channel identity per token in the inspector or single-token quick edit. Requires `characters.listRoster()` and `theater.dialogue.subscribeMany()`. Bindings are unique per scene and excluded from copies. Dialogue stays in local queues; each viewer can toggle bubbles in the compass menu.
- **Backend**: `realtime`, `permissions.read`, `storage.read`, `storage.write`, `events.publish`

### Server-Authoritative Access Control
Permissions are resolved strictly from `ctx.executionUser`—client-supplied roles, user IDs, or "first visitor" heuristics are never trusted. Missing `permissions.read` snapshots fail closed with `CONFIG_REQUIRED`:
- `canManageWorld`: World admin—grants channel GM control plus world-shared map library, default grid template, others' asset management, and all preset fields.
- `canManageChannel`: Channel app manager—grants GM control for the current channel (switching boards, fog, walls, lighting, initiative, hidden tokens, manager fields) without world library admin rights.
- `canSendMessage`: Standard player—can move/edit public unlocked tokens, upload/manage own assets, and edit PL notes. Members without send permission are treated as read-only spectators.
- **Role Re-Projection**: Clients re-fetch visible state after permission changes instead of reusing stale delta baselines. Channel GM actions notify only the active channel, while catalog updates broadcast across the world instance.

### Tabletop Coordinates & Sync
- Board data, gestures and signals use 2D world coordinates. Camera transforms use CSS pixels; only drawing uses DPR. Rendering, picking, the HUD and turn marker share `poses`. Camera and display preferences are local. Weather and backdrop layers are separate from the main canvas.
- `elevation` ranges from -100 to 100 cells, with screen displacement capped at 160 CSS pixels. `standee` is empty, `token`, or a validated attachment URL. Both use existing token versions, templates, batch editing and undo. The GM publishes `backdrop` with an independent version. Never use private art in shared templates or backgrounds.
- The local spatial ruler sums `hypot(horizontal pixels / grid.size, elevation delta) * grid.distance` before rounding, independent of display clamping. Planar mode retains grid metrics. Templates sync 2D control points and optional `volume` (default on), `elevation` (default 0), `thickness` (default 1 cell). Clients reuse projected outlines for painting and picking and test visible token centres at their actual heights. Movement, sight and lighting still use the ground plane.
- The worker clips wall segments before sending them. Player `surfaces` codes correspond to `colliders` in order (`w` wall, `d` permitted door, `g` transparent window, `s` opaque window). `openDoors` contains only authorized open segments. Live masking can further restrict this geometry but cannot reveal new areas.

### Storage Limits & Runtime Semantics
- **Scene Storage (`backend/worker.ts`)**: Up to **150 tokens** and **350 marks** per scene; conservative serialized size under **88,000 bytes**, automatically sharded copy-on-write (`part:<id>:<offset>`) above **58,000 bytes**. Because scenes contain private data, they are never stored in public `state`.
- **Catalog Storage**: Conservative serialized size under **65,000 bytes**; nested token folders up to 5 levels and 100 folders total. Deleting shared assets checks active scene references without deleting underlying attachments; updating a map's default grid template does not overwrite existing channel scenes.
- **Terrain**: `scene.terrain` stores a fixed square lattice, version and compressed heights. The initial cell width doubles as needed to stay under 100,000 cells; encoded data is capped at 48,000 ASCII characters. GM strokes are versioned. Players receive cells with visible or explored centres, subject to manual fog. The 160-pixel token displacement limit does not apply to ground height.
- **Terrain rendering**: `patternScale` is an integer from 50 to 200, defaulting to 100 for old scenes. Below 12 CSS pixels per cell, faces use batched shading. Complex static scenes cache by immutable snapshot, camera, viewport and tint; live vision and edits bypass reuse. Cutaway uses only fog-composited pixels, up to four 512×512 patches per frame. Step transitions take 135 ms, affect display only and respect reduced motion.
- **Personal Undo History**: Tracks the last **32** piece, mark and terrain edits per user in worker memory (non-persistent across worker recycles).
- **Realtime Drag Leases**: Dragging acquires a `lock` RPC lease (expires 5 seconds after the last drag update), streams coalesced previews via `client.realtime`, and commits reliably via `batch` RPC with `gesture` ID and object `version`. Hidden drags and occluded signals broadcast only to `managers` (ignored by GMs in Player Preview); map switches, reconnects, and revision changes clear transient previews.
- **Collaborative Notebook (`backend/notes.ts`, `src/ot.ts`, `src/markdown.ts`)**: Stored per channel under `note:<channel>:pl|gm` and `note:<channel>:me:<user>`, with personal styling in `noteprefs:<user>`. Conservative limits: **36,000 bytes** max per page and **60,000 bytes** max for document + edit log. Pushes use storage CAS ordering and OT transformation with idempotent edit-ID retries; clients behind the trimmed log fall back to three-way merge resync. `vtt.notes` signals carry only `{ doc, rev }`, keeping GM and private content out of broadcasts. Markdown rendering escapes HTML first and restricts links/images to `http(s)` and `mailto`.
- **Differences from Legacy**: Reference upstream is `kagangtuya-star/owlbear-rodeo-legacy` (`ae29c0b67af928790e74b549d20eac3`). Removes the React/Konva host, standalone Node relay, TensorFlow, WebRTC, audio streaming, standalone rooms/accounts, and grid auto-detection. Fog masks sample at 144 cells along the longest board edge; raw base map images are still loaded by the browser and are not encrypted by canvas masks.

---

## Local Development & Testing

> [!IMPORTANT]
> Local development requires a **SealChat** server build with trusted permission extensions and a local source build of **`@sealchat/cli`**. The published `@sealchat/cli@0.1.3` package does not support the required backend capabilities and should not be used to run or validate this app.

For daily development, use `npm run dev`, `npm test` and `npm run pack` in `apps/sealchat-vtt`. The launcher reads `cli.path` from the workspace `.sealchat.local.json` or `SEALCHAT_CLI_PATH`. Integration tests load the compiled API directly, so run `npm run build` in the CLI checkout first.

Run the following commands from the workspace root (`sealchat-workspace`) in PowerShell:

```powershell
$source = $env:SEALCHAT_CLI_PATH
if (!$source) { $source = (Get-Content -Raw .sealchat.local.json | ConvertFrom-Json).cli.path }
$cli = (Resolve-Path (Join-Path $source 'dist/cli/bin.mjs')).Path

# Validate manifest and app bundle structure
npm --prefix apps/sealchat-vtt run validate

# Run headless RPC, permissions, weather, and notebook OT test suite
npm --prefix apps/sealchat-vtt test -- --json

# Geometry only: 200×200 field, 100 tokens and 1,000 wall segments (not browser FPS)
node apps/sealchat-vtt/dev/terrain.bench.mjs

# Run Node multi-client integration suite (hidden drags, stale gestures, 12-client concurrency, restart recovery)
node apps/sealchat-vtt/dev/integration.mjs $cli

# Dev Host chat with simulated active identities for Alice and Bob
node apps/sealchat-vtt/dev/dialogue.mjs $cli 5196

# Run realtime frame throughput & latency benchmark (trailing arg = seconds, default 30)
node apps/sealchat-vtt/dev/realtime.mjs $cli 1800

# Build and pack distribution archive
npm --prefix apps/sealchat-vtt run pack

# Start local Dev Host server
npm --prefix apps/sealchat-vtt run dev -- --port 5180
```

- **Dev Host Fixture**: `Alice` acts as the simulated GM (world owner), `Bob` as a player in channel `C1`, and `Carol` as a spectator in channel `C2`.
- **Runtime Notes**:
  - Dev Host state lives only in memory for the current process and resets on full host restart (client reloads, board switches, and worker-only restarts preserve written storage).
  - `attachments.uploadImage` keeps original files in the app's `.sealchat-dev/` across restarts. Verify compression and production permissions on the target server.
  - Open the **Dev Host** URL in your browser; opening the raw Vite iframe URL directly cannot complete the embed handshake.
  - `dev/realtime.mjs` benchmarks 12 virtual clients and 100 tokens on the local `DevRuntime` without production database, network, or browser rendering overhead.
- **Goja Service Test**: Run `TestChannelAppVTTZip` in `dev/goja_test.go` as a Go test overlay inside the SealChat `service` package with `VTT_ZIP` pointing to the packed archive.

---

## Staging & Integration Checklist

1. **Required Host Capabilities**: Target servers must support backend `permissions.read` and `events.publishChannel`; missing permission snapshots fail closed with `CONFIG_REQUIRED` (no test elevation branches remain).
2. **Read-Only Profile Verification**: Sign in with a dedicated `@sealchat/cli` profile to verify world, channel, app storage, and attachment permissions in read-only mode (MCP permissions do not equal runtime grants), then validate image URLs, asset access, real Goja limits, and concurrent load.
3. **World Scope Policy**: Built strictly for `world`-scoped instances. Publishing, capability approval, installation, updates, or layout changes on remote environments require separate approval; local tests must not mutate remote apps.

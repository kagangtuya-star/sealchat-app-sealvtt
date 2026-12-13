# SealChat VTT Development & Architecture Guide

[中文](DEVELOPMENT.zh-CN.md) | **English** · [Main README](README.en.md)

This document covers the architecture, permissions, storage and sync boundaries, local CLI/testing workflows, staging requirements, and git timeline of `apps/sealchat-vtt` (`sealchat.app.sealchat-vtt`). See [VTT-design.md](../../docs/VTT-design.md) for the approved design and acceptance baseline.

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
│   ├── weather.ts          # Procedural animated weather particle & cloud engine
│   ├── assets.ts           # Asset URL resolver, image cache & procedural Ruin map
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
- **Frontend**: `context.read`, `members.read`, `attachments.upload`, `events.subscribe`, `backend.call`
- **Backend**: `realtime`, `permissions.read`, `storage.read`, `storage.write`, `events.publish`

### Server-Authoritative Access Control
Permissions are resolved strictly from `ctx.executionUser`—client-supplied roles, user IDs, or "first visitor" heuristics are never trusted. Missing `permissions.read` snapshots fail closed with `CONFIG_REQUIRED`:
- `canManageWorld`: World admin—grants channel GM control plus world-shared map library, default grid template, others' asset management, and all preset fields.
- `canManageChannel`: Channel app manager—grants GM control for the current channel (switching boards, fog, walls, lighting, initiative, hidden tokens, manager fields) without world library admin rights.
- `canSendMessage`: Standard player—can move/edit public unlocked tokens, upload/manage own assets, and edit PL notes. Members without send permission are treated as read-only spectators.
- **Role Re-Projection**: Clients re-fetch visible state after permission changes instead of reusing stale delta baselines. Channel GM actions notify only the active channel, while catalog updates broadcast across the world instance.

### Storage Limits & Runtime Semantics
- **Scene Storage (`backend/worker.ts`)**: Up to **150 tokens** and **350 marks** per scene; conservative serialized size under **88,000 bytes**, automatically sharded copy-on-write (`part:<id>:<offset>`) above **58,000 bytes**. Because scenes contain private data, they are never stored in public `state`.
- **Catalog Storage**: Conservative serialized size under **65,000 bytes**; nested token folders up to 5 levels and 100 folders total. Deleting shared assets checks active scene references without deleting underlying attachments; updating a map's default grid template does not overwrite existing channel scenes.
- **Personal Undo History**: Tracks the last **32** piece/mark edits per user in worker memory (non-persistent across worker recycles).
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

# Run Node multi-client integration suite (hidden drags, stale gestures, 12-client concurrency, restart recovery)
node apps/sealchat-vtt/dev/integration.mjs $cli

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

---

## Development Timeline

Key milestones derived from the git history of `apps/sealchat-vtt`:

1. **Scaffold & Legacy Geometry Port** (`5d1c064` → `2431d30`): Initialized the `@sealchat/cli` app scaffold and `manifest.json`; ported vector, grid, spell template, timer, shortcut, and `visibility-polygon-js` 2D line-of-sight helpers; bundled 7 terrain maps and 32 token portraits.
2. **Data Model & Authoritative Worker** (`347cb0e` → `99634ab`): Defined scene, catalog, grid, and weather models; implemented server-side visibility/fog projection (`backend/sight.ts`), validated mutations (`backend/actions.ts`), CoW sharded storage, drag leases, and audience-filtered realtime relay (`backend/worker.ts`).
3. **Assets, Canvas 2D Renderer & Interaction** (`c113c67` → `f507294`): Added asset resolution, image caching, and procedural `Ruin` board generation; delta-sync Embed client; mark hit-testing; Canvas 2D board/fog/token/mark renderer; procedural weather engine; and pointer/keyboard controller.
4. **Full Tabletop UI Suite** (`f45d607` → `508a19a`): Bundled Lucide icons and dark theme; added floating tool strips, weather editor, inline map text/sticky notes, FVTT-style radial Token HUD and batch QuickEdit, initiative turn tracker with active turn marker, folder-enabled asset library, and root workspace orchestration.
5. **Collaborative OT Notebook** (`3bddf92` → `0daf9ca`): Built shared UTF-16 OT engine (`src/ot.ts`), lock-free per-channel notebook backend (`backend/notes.ts`), XSS-safe Markdown renderer (`src/markdown.ts`), and collapsible sidebar (`src/Notebook.vue`).
6. **Multi-Suite Verification & Inheritable Templates** (`9b17f33`, `69f945f`, `9c8bf15`, and working tree): Added headless tests, 12-client integration and realtime benchmarks, Goja runtime tests, and notebook OT suites; extended the catalog with nested token folders, inheritable token presets (`backend/templates.ts`, `src/TokenTemplate.vue`), and explicit per-token `shareVision` control.

# Spanright — Architecture & Design

**Last updated:** 2026-12-22 (session restore, per-monitor export, virtual layout undo, tests)

This document describes the structure and design of Spanright so that maintainers, collaborators, and tooling (including AI) can reason about the codebase. If the app has changed since the date above, this file may be outdated and should be refreshed.

---

## 1. What the app does

Spanright is a **single-page web app** for creating **pixel-perfect spanning wallpapers** for multi-monitor setups. The key idea:

- **Physical space (inches)** — Users arrange monitors on a canvas by real-world size (diagonal + resolution → PPI → physical width/height). A 27" monitor appears larger than a 15.6" laptop.
- **Virtual layout (pixels)** — Optional second step: match how the OS arranges displays (cursor/window movement). Output image is the bounding box of this arrangement; each monitor gets a crop at its native PPI.
- **No backend** — All logic runs in the browser (React + Konva). Layout and image position can be shared via URL hash (LZ-compressed) or saved in localStorage.

See [README.md](./README.md) for user-facing features, directions, and platform notes.

---

## 2. Tech stack

| Layer        | Choice |
|-------------|--------|
| UI          | React 19 + TypeScript |
| Canvas      | Konva + react-konva (physical layout); plain 2D canvas (virtual layout, preview, export) |
| Styling     | Tailwind CSS 4 |
| Build       | Vite 8 |
| Tests       | vitest (`src/*.test.ts`), run with the build in `.github/workflows/ci.yml` |
| State       | Single React Context + `useReducer` (no Redux/Zustand) |
| Persistence | `localStorage` (saved layouts, image position bookmarks); IndexedDB (last session, including images); URL hash for share links |

---

## 3. Entry point and provider tree

```
index.html
  └── <div id="root">
        └── main.tsx
              └── <App />  (StoreProvider → ToastProvider → AppContent)
```

- **main.tsx** — Mounts `App` into `#root`; imports `index.css` (Tailwind).
- **App.tsx** — Wraps the app in `StoreProvider` and `ToastProvider`; renders header, tabs (Physical Layout | Virtual Layout | Preview & Export), and tab content. Also handles:
  - **`useSession`:** restores the last session, then opens a share link if the URL has one (also on `hashchange`, i.e. a link opened in an open tab), autosaves, and sets the `beforeunload` warning.
  - **`useUndoRedoShortcuts`:** Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y on every tab.
  - **First visit:** Welcome dialog (key `spanright-welcome-seen` in localStorage).
  - Modals: About, Welcome/Quick Start, How It Works (InfoDialog), Troubleshooting Guide.

---

## 4. State (store)

**File:** `src/store.tsx`

Single source of truth: one `useReducer` (with undo/redo wrapper) exposed via `StoreProvider` and `useStore()`.

### 4.1 Main state slices

| Slice | Purpose |
|-------|--------|
| `monitors` | Physical layout: each has `id`, `preset`, `physicalX/Y`, `physicalWidth/Height`, `ppi`, `rotation`, `displayName`, `bezels`. |
| `images`, `selectedImageId` | Image layers, bottom to top (index 0 drawn first), each with `id` + transform in physical space (position, size, rotation). `images[0]` is the *primary* image: its position is what saved layouts / share links store, and it drives blur fill. `getFocusImage` = selected layer, or the only layer. Selecting an image clears `selectedMonitorId` and vice versa. |
| `canvasScale`, `canvasOffsetX/Y` | Pan/zoom of the physical canvas (pixels per inch; limits in store constants). |
| `windowsArrangement` | Virtual layout: `{ monitorId, pixelX, pixelY }[]`. When `useWindowsArrangement` is false, this is regenerated from physical order (left-to-right, top-aligned). |
| `activeTab` | `'physical' \| 'windows' \| 'preview'`. |
| `fillMode`, `fillSolidColor` | How to fill empty output area (solid, blur, transparent). |
| `activeLayoutId`, `activeLayoutName`, `loadedLayoutImagePosition` | Set when loading/saving a layout; used for **Update**, image position restore and bookmark key. Part of undo snapshots, so undoing past a load returns to the previous layout's identity. |
| `savedLayoutRef` | The layout as last saved/loaded, compared by reference in `hasUnsavedLayoutChanges`. |
| `pendingFit` | Set by `LOAD_LAYOUT`; `EditorCanvas` fits the view once it is mounted (only it knows the canvas size) and clears it via `SET_VIEW`. |
| Undo/redo | `_undoStack`, `_redoStack`, `_continuousKey` (internal). Snapshots include monitors, images, selectedImageId, windowsArrangement, useWindowsArrangement, selectedMonitorId and the active layout. `END_CONTINUOUS_EDIT` closes a run of coalesced moves (e.g. on drag end). |

### 4.2 Key actions (examples)

- **Layout:** `ADD_MONITOR`, `REMOVE_MONITOR`, `MOVE_MONITOR`, `ROTATE_MONITOR`, `DUPLICATE_MONITOR`, `SET_MONITOR_BEZELS`, `SET_MONITOR_DISPLAY_NAME`, `LOAD_LAYOUT`, `CLEAR_ALL_MONITORS`.
- **Image:** `ADD_IMAGE`, `REPLACE_IMAGE`, `REMOVE_IMAGE`, `CLEAR_ALL_IMAGES`, `SELECT_IMAGE`, `REORDER_IMAGE` (front/back/forward/backward), `MOVE_IMAGE`, `SET_IMAGE_TRANSFORM`, `ROTATE_IMAGE` (all keyed by image `id`).
- **Canvas:** `SET_CANVAS_SCALE`, `PAN_CANVAS`, `SET_CANVAS_OFFSET`, `SET_VIEW`; `TOGGLE_SNAP`, `TOGGLE_SMART_ALIGN`, `SET_GRID_SIZE`.
- **Virtual:** `SET_USE_WINDOWS_ARRANGEMENT`, `MOVE_WINDOWS_MONITOR`, `SYNC_WINDOWS_ARRANGEMENT`, `END_CONTINUOUS_EDIT`.
- **Persistence:** `LAYOUT_SAVED`, `LAYOUT_DELETED`, `RESTORE_SESSION`.
- **UI/Modals:** `SET_ACTIVE_TAB`, `SET_SHOW_HOW_IT_WORKS`, `SET_SHOW_TROUBLESHOOTING_GUIDE`, `SET_EYEDROPPER_ACTIVE`, `SET_PRESETS_SIDEBAR_COLLAPSED`.
- **Undo/redo:** `UNDO`, `REDO`.

---

## 5. Data flow (high level)

```mermaid
flowchart LR
  subgraph inputs
    URL["URL hash\n#layout=..."]
    LS["localStorage\n(saved layouts,\nimage bookmarks)"]
    File["Image file\n(upload)"]
  end

  subgraph app
    Store["Store\n(monitors, images,\nwindowsArrangement, ...)"]
    Store --> Editor["EditorCanvas"]
    Store --> Win["WindowsArrangementCanvas"]
    Store --> Preview["PreviewPanel"]
    Store --> Config["ConfigManager"]
    Store --> Share["ShareButton"]
  end

  URL -->|getLayoutFromHash\ndecodeLayout| Store
  Store -->|buildShareUrl\nencodeLayout| Clipboard
  Config -->|load/save/export/import| LS
  Config -->|LOAD_LAYOUT| Store
  imagePositionStorage -->|bookmark apply/clear| Store
  File -->|ADD_IMAGE| Store
  Store <-->|autosave /\nRESTORE_SESSION| IDB["IndexedDB\n(last session)"]
  Store -->|generateOutput| Output["Output image\n(PNG/JPEG)"]
```

- **URL → app:** On load and on `hashchange`, `useSession` reads `#layout=ENCODED`. `urlLayout.getLayoutFromHash()` → `decodeLayout(encoded)` returns `{ monitors, imagePosition }` (LZ or base64url); `LOAD_LAYOUT` is dispatched with both, then hash is cleared.
- **Share:** `ShareButton` uses `buildShareUrl(monitors, imagePosition?)`. Image position in the URL = current canvas image if present, else `loadedLayoutImagePosition` (so sharing right after loading a layout with no image still includes the layout’s position).
- **Saved layouts:** `ConfigManager` reads/writes a list of `SavedConfig` to localStorage; loading dispatches `LOAD_LAYOUT` with optional `imagePosition`. Preloaded (quick) layouts pass `imagePosition: null`.
- **Session:** `sessionStorage.ts` keeps one session in IndexedDB. Image blobs are stored once per layer id; the session record (layout, transforms, view, fill) is rewritten about 0.3 s after a change. A share link opens on top of the restored session, so undo returns to it.
- **Image position bookmarks:** `imagePositionStorage.ts` stores `SavedImagePosition` by layout key (`activeLayoutName` or `_default`). Used when applying a bookmark or when loading a layout that had an image (restore position on next upload).

### 5.1 Image position: full behavior

Single source of truth for “where the layout wants the image” is **`loadedLayoutImagePosition`** in the store. It is used when: (1) **uploading** an image (if set, place image there; else bookmark, else cover all monitors), (2) **saving** a layout with no image on canvas, (3) **sharing** when there is no image on canvas.

**When `loadedLayoutImagePosition` is set**

- **Load saved layout** (from list) → `LOAD_LAYOUT` with `config.imagePosition` → store sets `loadedLayoutImagePosition`.
- **Open shared link** → decode URL → `LOAD_LAYOUT` with `imagePosition` from URL → store sets `loadedLayoutImagePosition`.
- **Save layout** (with no image) → we save `state.loadedLayoutImagePosition` into the config.
- **Remove image** → `REMOVE_IMAGE` of the primary (bottom) image, or `CLEAR_ALL_IMAGES`, sets `loadedLayoutImagePosition` to the position that image had (so “move → remove → save” keeps the moved position).

**When it is cleared / not set**

- **Load preloaded (quick) layout** → `LOAD_LAYOUT` with `imagePosition: null`.
- **CLEAR_LOADED_LAYOUT_IMAGE_POSITION** (if ever dispatched).

**Rules that must stay consistent**

1. **Share URL:** `imagePosition` = primary image (`images[0]`) position if present, else `state.loadedLayoutImagePosition`. (So “load layout → share with no image” still puts position in the link.)
2. **Save layout:** `imagePosition` = current image position if there is an image, else `loadedLayoutImagePosition`. (So “load link → save with no image” or “move → remove → save” both retain the right position.)
3. **Upload image:** For the first image, prefer `loadedLayoutImagePosition`, then bookmark for `activeLayoutName`, then cover all monitors (center when there are none). Additional images fill the monitor they were dropped on (or the selected monitor), else center. Only the primary image position is persisted.

---

## 6. Coordinate spaces

- **Physical (inches):** Canvas grid. 1 unit = 1 inch. Bounds in `canvasConstants.ts` (e.g. 0–144" × 0–96"). Display unit (inches/cm) is toggled via **in | cm** (bottom-right, left of zoom/Fit); only grid and ruler markings switch to cm. Monitor positions and image transform live here.
- **Pixel (output):** Each monitor has a rectangle in “virtual desktop” pixel space (`pixelX`, `pixelY`, width/height from resolution and rotation). Output image = bounding box of all monitors; empty regions use fill mode (solid/blur/transparent).

PPI and physical size: `utils.ts` (and store when creating monitors) use `ppi = sqrt(rx² + ry²) / diagonal`, then `physicalWidth = resolutionX / ppi`, `physicalHeight = resolutionY / ppi`.

---

## 7. File and directory map

| Path | Role |
|------|------|
| **Entry & app** | |
| `index.html` | Shell; mounts app via `main.tsx`. |
| `src/main.tsx` | React root; renders `App`. |
| `src/App.tsx` | Providers; header; tabs; tab content (EditorCanvas + sidebar, WindowsArrangementCanvas, PreviewPanel); modals; URL-hash load + welcome. |
| **State & types** | |
| `src/store.tsx` | Global state (reducer + undo/redo), `StoreProvider`, `useStore`, canvas scale constants. |
| `src/types.ts` | `Monitor`, `MonitorPreset`, `SourceImage`, `WindowsMonitorPosition`, `SavedConfig`, `SavedImagePosition`, `FillMode`, `ActiveTab`, etc. |
| **Core logic** | |
| `src/utils.ts` | PPI/physical size helpers; `createMonitor`; display name resolution. |
| `src/presets.ts` | Built-in monitor presets (laptops, standard, ultrawide, etc.). |
| `src/canvasConstants.ts` | Physical canvas bounds (inches) and center (for preloaded layout centering). |
| `src/generateOutput.ts` | Stitching: for each monitor strip, draws every image layer bottom→top (clipped to the strip) at native PPI, placement by `windowsArrangement`, fill for empty area. |
| `src/imageLoading.ts` | Decode image files; `computeImagePlacement` (replace keeps footprint; first image uses layout position → bookmark → cover all monitors; extra images fill a target monitor or center on a point). |
| `src/useAddImageFiles.ts` | Hook used by toolbar upload and canvas drop: loads files and dispatches `ADD_IMAGE` / `REPLACE_IMAGE`. |
| `src/exportImages.ts` | Encode canvases, build the one-image-per-monitor zip (fflate, loaded on demand), download. |
| `src/canvasView.ts` | Fit-to-view and pan limits, both aware of the presets panel covering the canvas. |
| `src/virtualLayout.ts` | Strip sizes, snapping and overlap resolution in the virtual layout. |
| `src/useUndoRedo.ts`, `src/useEscapeKey.ts` | Undo/redo actions and shortcuts; Escape to close dialogs. |
| **Layout encoding & persistence** | |
| `src/layoutSnapshot.ts` | What a saved layout, share link or session captures; `hasUnsavedLayoutChanges`. |
| `src/sessionStorage.ts`, `src/useSession.ts` | Last session in IndexedDB; startup, autosave and unload warning. |
| `src/urlLayout.ts` | Encode/decode layout and optional image position for share URL (compact JSON → LZ or base64url); `getLayoutFromHash` returns `{ monitors, imagePosition }`; `buildShareUrl`, `hasLayoutHash`, `clearLayoutHash`. |
| `src/viewportConstants.ts` | Breakpoints for responsive layout (phone &lt;768px, tablet 768–1024, desktop ≥1024). |
| `src/useViewport.ts` | Hook returning `{ width, height, isPhone, isTablet, isDesktop }` with resize listener. |
| `src/preloadedLayouts.ts` | Optional quick-layout list (name + encoded string); `decodePreloadedLayout`. |
| `src/imagePositionStorage.ts` | localStorage get/set/delete for image position bookmarks by layout key; `formatAspectRatioLabel`. |
| **Components** | |
| `src/components/EditorCanvas.tsx` | Physical layout: Konva stage, monitors + image, pan/zoom, drag, selection, context menus, align assist, fit, eyedropper. |
| `src/components/WindowsArrangementCanvas.tsx` | Virtual layout: arrange monitors in pixel space by dragging, typing X/Y or arrow keys; toggle auto-arrange; reset to default. |
| `src/components/MonitorPresetsSidebar.tsx` | Preset list + custom monitor form; add by click or drag onto canvas. |
| `src/components/Toolbar.tsx` | Top bar: layout dimensions (in/cm when set), recommended image size, undersized status, saved layouts (ConfigManager), Share Layout, ImageUpload. |
| `src/components/PreviewPanel.tsx` | Live preview canvas from `generateOutput`; fill mode/color; eyedropper; download PNG/JPEG (whole or per monitor); uncovered-monitor and too-large warnings; troubleshooting link. |
| `src/components/ImageUpload.tsx` | Toolbar image controls: upload / + Add Image (multi-file), focused image's Rotate / Replace / Remove, and the Layers dropdown (select, reorder, remove) when there are 2+ images. |
| `src/components/ConfigManager.tsx` | Saved layouts: load, save, update in place, delete, export JSON, import JSON; quick layouts from preloaded; integrates with store and localStorage. |
| `src/components/ShareButton.tsx` | Builds share URL from current monitors and image position (when present) via `buildShareUrl`, copies to clipboard. |
| `src/components/MobileShell.tsx` | Phone (&lt;768px) informational view: hero, read-only layout summary from URL hash, “open on desktop” message, “Open full editor” button. |
| `src/components/Toast.tsx` | Toast provider and trigger (success/error). |
| `src/components/InfoDialog.tsx` | “How it works” content. |
| `src/components/TroubleshootingGuide.tsx` | Wallpaper setup / troubleshooting modal. |
| `src/icons.tsx` | Shared SVG icon components. |
| **Styles** | |
| `src/index.css` | Tailwind imports. |
| **Scripts (dev)** | |
| `scripts/center-preloaded-layouts.mjs` | Centers layout strings at canvas center when adding preloaded layouts. |
| `scripts/measure-layout-encoding.mjs` | Compares base64url vs LZ layout encoding length. |

---

## 8. Component hierarchy (by tab)

- **Physical Layout tab:**  
  `Toolbar` (includes ConfigManager, ShareButton, ImageUpload) → flex row: `EditorCanvas` (main canvas) + `MonitorPresetsSidebar`.

- **Virtual Layout tab:**  
  `WindowsArrangementCanvas` only (uses same `monitors` and `windowsArrangement` from store).

- **Preview & Export tab:**  
  `PreviewPanel` (reads store and calls `generateOutput` for preview and download).

Modals (About, Welcome, InfoDialog, TroubleshootingGuide) are rendered in `App` and toggled by local state or store (`showHowItWorks`, `showTroubleshootingGuide`).

---

## 9. Key types (where they matter)

| Type | Defined in | Used for |
|------|------------|----------|
| `Monitor` | `types.ts` | In-store physical monitors; includes preset, physical position/size, ppi, rotation, bezels. |
| `MonitorPreset` | `types.ts` | Name, diagonal, aspect ratio, resolution; from presets or custom. |
| `SourceImage` | `types.ts` | One image layer: id, element, dimensions, physical transform, rotation. |
| `WindowsMonitorPosition` | `types.ts` | Virtual layout: monitorId, pixelX, pixelY. |
| `SavedConfig` | `types.ts` | Persisted layout: name, monitors (preset + physicalX/Y, rotation, displayName, bezels), optional imagePosition. |
| `SavedImagePosition` | `types.ts` | x, y, width, height, aspectRatio (for restore/bookmark). |
| `LayoutEntry` | `urlLayout.ts` | One monitor in share/preload encoding (preset + physicalX/Y + optional rotation, displayName, bezels). |

---

## 10. Design decisions (for context)

- **Single global store:** No Redux; one reducer + Context keeps data flow simple and undo/redo in one place.
- **Physical-first, virtual optional:** Default virtual arrangement is derived from physical (left-to-right, top-aligned). User can override in Virtual Layout tab.
- **Share via hash:** Layout encoded in `#layout=...` so links are self-contained; LZ compression keeps URLs shorter; legacy base64url still decoded.
- **No backend:** All state and output generation in the browser; persistence is localStorage, IndexedDB and the URL.
- **Session restore is a safety net:** one slot that a second tab can overwrite, so leaving with unsaved edits still warns.

---

*End of architecture document. When making significant structural changes, update this file and the “Last updated” date.*

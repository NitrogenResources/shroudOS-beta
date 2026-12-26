# Reality Forge — Complete Game Creation & Modding Suite

**Reality Forge** is a purpose-built Blockbench-style 3D modeler and full **Node Voxel Engine** modding suite. Beyond creating `.geo.json` and `.animation.json` assets with game-specific fields (`emissive`, `face`, `state`, `useOnTexture`) and Molang shaders intact, Reality Forge lets you directly build, edit, preview, test, and write **blocks, entities, items, particles & recipes**, **structures**, **advanced biomes & dimensions**, **UI screens (with interactive Test Mode), SYS_LOGS & localization**, **game events & achievements**, and **WAV audio** straight into your game workspace.

---

## 1. Directory Structure

```text
blockbench clone/
├── docs.md                   # This documentation file
├── Build-Installer.bat       # One-click Windows installer builder (builds Reality Forge Setup .exe into release/)
├── VoxelForge.bat            # One-click Windows standalone desktop window launcher
├── reality-forge-icon.png    # Flashlight emblem icon
├── build-standalone.mjs      # Cross-platform standalone app packager (stages lean runtime & runs electron-builder)
├── launch-app.mjs            # Cross-platform standalone app-window launcher (auto-builds & launches)
├── electron-main.cjs         # Electron desktop wrapper (native File menu & OS folder picker)
├── electron-builder.json     # Installer config for building a Windows .exe / macOS .dmg / Linux AppImage
├── server.mjs                # Standalone Express server (port 3090) with persistent Game Folder, recentRoots & TopMost modern Explorer folder picker
├── apiHandlers.mjs           # Shared API middleware for reading/saving game assets, sounds, lang & data
└── src/
    ├── types.ts              # TypeScript schemas for models, animations, game content, structures, biomes, UI, events & audio
    ├── fileIO.ts             # Standalone File Mode JSON/WAV/.lang exporter & auto-detector for imported files
    ├── WorkspaceSetupModal.tsx # First-run & header modal to Pick Game Folder OR Import Individual Files
    ├── builtinPresets.ts     # Reference presets for built-in biomes, dimensions, events & shroudOS UI screens
    ├── gameEngine.ts         # Faithful port of scripts/blockbench.js geometry, UV, Molang & animation math
    ├── InGameMaterial.ts     # Custom GLSL ShaderMaterial matching in-game emissive, ambient, flashlight & posterize shaders
    ├── Viewport3D.tsx        # Blockbench-style Three.js 3D viewport (checkered backdrop, floating tool strip, Display/Sim popover, clickable XYZ orientation gizmo, pivot mode & 60 FPS live cube drag preview)
    ├── UVTexturePanel.tsx    # Left Edit-mode panel: interactive drag-to-move 2D UV editor, N/E/S/W/U/D tabs, face tags & texture browser
    ├── AnimateLeftPanel.tsx  # Left Animate-mode panel: Animation clips list, Keyframe inspector, Molang variables & Crossfade preview
    ├── TimelineDock.tsx      # Full-width docked multi-bone Dopesheet Timeline (transport bar, ruler scrubbing, blue playhead, Molang wave bars & draggable diamond keyframes)
    ├── RightModelPanel.tsx   # Persistent right column: drag-scrubbable Transform/Element (or Bone Pivot) inspector above compact searchable Outliner
    ├── ItemTransformsEditor.tsx # Dedicated 1st/3rd-person Held Item Transform Studio (data/item_transforms.json + custom group presets)
    ├── itemTransformHelpers.ts # Exact Registry.resolveHeldItemTransform parity, default presets & item/block catalog helpers
    ├── OutlinerPanel.tsx     # Legacy outliner panel (kept for reference; replaced by RightModelPanel)
    ├── InspectorPanel.tsx    # Legacy inspector panel (kept for reference; replaced by UVTexturePanel + AnimateLeftPanel + RightModelPanel)
    ├── BottomDock.tsx        # Legacy floating dock (kept for reference; controls moved into Viewport3D Display popover & TimelineDock)
    ├── StructureEditor.tsx   # 3D voxel structure editor with Orbit & FPS Build Mode, 1–9 hotbar, delta Undo/Redo, Box Fill/Erase, Y-slice layers & biome spawn placement rules
    ├── StructureBlockStatePanel.tsx # Shared Block State inspector (Facing/Pipe Axis, Slab Bottom/Top/Double, Open/Powered/Lit bit 4, Top/Head bit 8, Variant 0–3 bits 4–5, raw meta)
    ├── structureBuildHelpers.ts # Game-accurate meta bit helpers, smart placement parity (index.js), slab combining, delta Undo/Redo, hotbar seeding, box bounds & integer coord/chunk packing
    ├── structureMeshBuilder.ts # Chunked face-culled cube builder, cached merged .geo.json model geometry baker & O(1) 3D DDA voxel raycaster
    ├── proceduralStructures.ts # Materializes kind="procedural" structures (spawn, castle, bunker, armory, office, tech, suburb, run_gauntlet, etc.) for 3D preview & baking
    ├── biomeLayouts.ts       # Exact room/variation generators + dynamic Architecture/Decorator rules matching scripts/world.js
    ├── WorldBiomeEditor.tsx  # Biome & Dimension editor with Advanced Rules Builder & custom .geo.json 3D rendering
    ├── GameContentEditor.tsx # Direct editor for Blocks, Entities (AI/Spawns/Loot), Items, Particles & Crafting Recipes
    ├── UIScreenEditor.tsx    # shroudOS CRT UI designer with live Interactive Test Mode, SYS_LOGS & texts/*.lang translator
    ├── EventsEditor.tsx      # World events (interval / biome_enter / manual) & achievements.json editor
    ├── SoundStudio.tsx       # WAV waveform DSP workstation (trim/normalize/fade/reverse) & retro synthesizer
    ├── AssetBrowserModal.tsx # Searchable loader for game entities, blocks, skin variants & Game Folder switcher
    ├── JsonModal.tsx         # Live raw JSON viewer/editor/exporter for .geo.json and .animation.json
    └── StudioApp.tsx         # Top-level 7-module IDE shell with global drag-and-drop routing
```

---

## 2. Installing & Running Reality Forge as a Standalone Program

Reality Forge is decoupled from any game directory—it ships without bundled game assets so you can install it anywhere on your PC and work in **two workflows**:

1. **Pick Game Folder (Direct Live Modding):** Browse to any compatible game root folder (containing `assets/` and `data/`). Reality Forge loads every entity, block, item, particle, recipe, structure, biome, UI screen, event, achievement, `.lang` file, and `.wav`/`.ogg` sound automatically and saves edits straight to disk (persisting recent folders in `~/.reality-forge.json`).
2. **Import Individual Files (File-Only Mode):** Leave no game folder connected (or click **Disconnect Folder**) and drag & drop individual `.geo.json`, `.animation.json`, `.png`, `.wav`, `.ogg`, `.lang`, structure, biome, dimension, UI, event, `sys_logs.json`, or `achievements.json` files anywhere onto the Reality Forge window. All **Save / Export** actions download modified files cleanly.

### Option A: Build an Installable Windows `.exe` (`Reality Forge Setup`)
Double-click **`blockbench clone\Build-Installer.bat`** on Windows, or run:
```bash
npm run build:installer
```
This stages a lean standalone runtime, builds the **NSIS Installer** + **Portable `.exe`** into `release/`, and opens the output folder when finished.

### Option B: Instant App Window Launch (`VoxelForge.bat` / `npm run studio`)
Double-click **`blockbench clone\VoxelForge.bat`** (or run `npm run studio`) to build and launch Reality Forge immediately in a standalone Chromium/Edge/Chrome app window. `launch-app.mjs` automatically rebuilds `dist/` whenever `src/`, `server.mjs`, `apiHandlers.mjs`, `package.json`, or `tsconfig.json` changes, purges stale browser/Electron HTTP, GPU, and CacheStorage caches before launch, and `server.mjs`/`apiHandlers.mjs` serve all API, bundle, and `/assets/*` routes with strict `Cache-Control: no-store` headers so game edits appear immediately.

---

## 3. Game Modding Modules

### Module 1: Models & Animations (`assets/models/`, `assets/animations/`)
- **Blockbench-Style Workspace:** Features a top-right blue **Edit | Animate** toggle, dark checkered 3D viewport backdrop in Studio lighting, floating top-left tool strip (`Select V`, `Move G/M`, `Scale S`, `Rotate R`, `Pivot P`, `Local/Global` space), top-right **Camera** & **Display/Sim** popover (pipeline, environment, Lights Out, Retro 32-Step, Flashlight, Wireframe, Pivots, 1×1 Cage, 1st-Person Hand preview, Block State/Meta), clickable bottom-right **XYZ orientation gizmo**, and compact status bar.
- **60 FPS Live Cube Drag Preview:** Moving, rotating, scaling, or repositioning a cube's pivot updates the 3D mesh and pivot crosshair immediately while dragging (zero React re-renders until release), with a live monospace delta readout HUD (`Δ Pos`, `Rot`, `Size`, `Pivot`). Also includes **drag-scrubbable** colored X/Y/Z axis strips in the right Transform panel.
- **Edit Mode Layout:** **Left** — interactive 2D **UV Editor** (click a face rect to select, drag to move UV with `Shift` for 0.5px snap, Box vs Per-Face toggle, `N/E/S/W/U/D` tabs, `uv_rotation`, collapsible face game tags) stacked above the searchable **Textures** browser (`entities` / `blocks` / `items` + local PNG import). **Right** — **Transform / Element** inspector stacked above the compact searchable **Outliner**.
- **Animate Mode Layout:** **Left** — **Animations** clip list (inline play/pause, new/dup/del, clip length/loop/override), **Keyframe** inspector (re-time, interpolation `linear`/`catmullrom`/`step`, XYZ/Molang expressions, convert between Keyframes & Molang), and **Molang Variables** (`q.ground_speed`, `q.yaw_speed`, `q.aim_pitch`, booleans, Crossfade blend). **Center Bottom** — full-width docked **Dopesheet Timeline** with transport bar, ruler scrubbing, vertical blue playhead, expandable bone rows (`Rotation`/`Position`/`Scale` + per-channel `+` keyframe button), continuous wave bars for Molang tracks, and horizontally draggable diamond keyframes (snaps `0.05s`, or `0.01s` holding `Shift`). **Right** — **Bone Pivot** over the **Outliner**.
- Supports all 3 engine pipelines: **Entity (Bedrock)**, **Block Entity**, and **Block Model (Quads/Faces)**—including custom `.geo.json` cube blocks with arbitrary texture dimensions (e.g. `32x16`, `32x32`).
- **Recursive Subfolder Support:** Indexes `.geo.json` and `.animation.json` files recursively across organized subfolders (`blocks/`, `entities/`, `items/`, `player/`, `shared/`), resolves both relative subpaths and bare filenames, preserves existing subfolder locations when saving bare asset names, and supports proportional-aspect 2D UV overlays matching any texture width/height.
- **1st-Person Viewmodel Preview (`player_hand.geo.json`):** Locks to the exact in-game 65° FOV camera (`Free Orbit` toggleable anytime), places the arm at the game's viewmodel offset/rotation with optional walk-bobbing sway, layers `animation.hand.idle` underneath additive attack/pistol clips, and previews any game weapon, tool, item, or block attached to `held_item`.
- Preserves custom Bone / Cube / Face attributes (`emissive`, `face`, `state`, `useOnTexture`) and unknown keys on save.
- Full Molang expression & keyframe animation preview with **Lights Out** / **Flashlight** / **Retro 32-Step** simulation.

### Module 1B: Held Items / Item Transforms (`data/item_transforms.json`)
- **Top-Bar Tab (`Held Items`):** Load any **item, 3D model item, tool, block, or entity block** from the game into **1st Person** (`player_hand.geo.json` / `player_hand_female.geo.json`, 65° FOV lock or Free Orbit, `spriteScale = isTool ? 0.58 : 0.42`, `blockScale = 0.34`, `held_item` + `+90° X`) or **3rd Person** (`player.geo.json` / `player_female.geo.json`, `rightItem` bone, `handXShift = -0.045` on Female rig, `spriteScale = isTool ? 0.56 : 0.42`, `blockScale = 0.36`).
- **Live 3D Gizmo & Scrubbable Vectors:** Drag directly with `Move (G)`, `Rotate (R)`, and `Scale (S)` gizmos (live HUD readout) or drag-scrub colored `X/Y/Z` strips for `offset`, `rotation` (`YXZ`), `scale`, and local `postOffset`. In 3rd Person, edit `holdPose` (`hold_item`, `hold_sword`, `hold_pistol`, `aim_pistol`) and `holdWeight` (`0–1`) while previewing animation clips (`idle`, `walk`, `run`, `shoot`, `reload`, `sword_swing_1/2/3`, `eat`, `drink`).
- **Groups (Presets) & Assignments:** Create, rename (double-click), filter, and delete custom groups across `firstPerson.types` and `thirdPerson.types` (core `default`, `block`, `model3d` groups are protected). Switch between editing a **Group Default** vs a per-item **Override** (`items.<id>`), promote overrides back to their group, copy `1P ↔ 3P`, assign any item/block's `transformType` directly to its JSON file via `/api/save-data`, and clean up redundant legacy inline `viewmodelTransform` / `thirdPersonTransform` fields.
- **API & File-Only Mode:** Uses `GET /api/item-transforms` and `POST /api/save-item-transforms` with `Cache-Control: no-store`, plus drag-and-drop import & download export for `item_transforms.json`.

### Module 2: Game Data (`data/blocks/`, `data/entities/`, `data/items/`, `data/particles/`, `recipes/`)
- **Blocks:** Edit optional numeric IDs (auto-assigned `1..65534` by the engine when omitted), physics boxes, solid/opaque, shapes, directional rotation, emissive/flashing/lightLevel/lightColor, break times, required tool, sounds, optional top-level `texture` / `color` (`${id}.png` auto-fallback when `model` is set without `faces`) or per-face textures, and jump directly to inspect the block's `.geo.json`.
- **Entities:** Configure speed, chaseSpeed, hitbox, aggro/leash range, attack stats, `lookReaction` (freeze/enrage/hurt), `lightReaction` (flee/burn), `spawnRules` (biomes/light/distance), `lootTable`, animations, and sounds.
- **Items:** Edit consumables, tools, armor, materials, and specials across `data/items/*.json`.
- **Particles:** Live animated preview canvas + Bedrock emitter/lifetime/velocity/gravity/billboard/gradient editor.
- **Recipes:** Visual 3×3 shaped crafting grid or shapeless ingredient list editor.

### Module 3: 3D Structure Editor (`data/structures/*.json`)
- **Two Editing Modes:** Switch seamlessly between **Orbit Mode** (with Place/Erase/Eyedropper, Rotate 90°, Fill Layer, Y-Slice, Facing Arrows, and World-Gen Placement rules) and a clean, terrain-free **FPS Build Mode** that collapses sidebars for editing large enclosed interiors (`dream_kids_room.json`, `dream_storm_castle.json`, etc.).
- **First-Person Fly Controls:** Click the viewport to lock mouse look (`Esc` unlocks without losing position), fly with `WASD` + `Space`/`Shift` (`Ctrl` for 3.2× boost), aim with a center crosshair + live cyan target/amber placement wireframe outlines, `Left-click` erase / `Right-click` place / `Middle-click` pick block+state, mouse wheel or `1–9` for the **9-slot Hotbar**, and `Tab` for the floating **Block State & Tools** drawer (with adjustable fly speed and quick block swap).
- **Game-Parity Smart Placement & Block State Panel:** Auto-matches `index.js` rules for camera-yaw facing (`faceTowardPlayer` & wall-attach aware), slab bottom/top/double combining (`meta & 3`: `0=bottom`, `1=top`, `2=double` same-type), pipe axis (`0=Y, 1=X, 2=Z`), and `onPlaceMetaMask` defaults. Explicit **Block State Panel** edits Facing/Axis, Slab position, **Open / Powered / Lit (bit 4)**, **Top / Head (bit 8)**, **Variant 0–3 (bits 4–5)**, and raw `meta` (0–255), with accurate 3D rendering for top/double slabs (double slabs are culled & instanced), swung open doors, `isPoweredOn` / `isTopPart` states, and `entityTextures` variants (e.g. `arcade_machine`).
- **Big-Build Productivity:** Indexed `Map` + flat `voxelGrid` state with **delta-based Undo/Redo** (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`, 150 steps), **Box Fill / Box Erase** (`[` sets Pos1, `]` sets Pos2, 3D wireframe bounds preview, 150k volume guard, single Undo step), `● Unsaved` indicator, and direct **Save JSON** (`Ctrl+S`) back to `data/structures/*.json`.
- **Large-Structure Performance:** Uses **16×H×16 chunked face-culled cube meshes** (single shared material per texture, ~69% fewer triangles on `prologue_town.json` and instant incremental chunk rebuilds on edits), **cached merged `.geo.json` geometries** rendered via `THREE.InstancedMesh`, **O(1) 3D DDA voxel raycasting** (replacing per-frame Three.js triangle raycasts in FPS and Orbit modes), **lazy JSON baking** (only on Save/Export/Rotate/Bake/Exit FPS), an **idle-gated FPS render loop**, and change-gated HUD readouts.
- **Procedural Blueprints:** Automatically materializes and renders **`kind: "procedural"`** structures (`spawn_room`, `dream_castle`, `dream_sanctuary`, `armory_vault`, `security_bunker`, `hotel_lobby`, `hotel_suite_deluxe`, `hotel_suite_parlor`, `office_complex`, `tech_*`, `suburb_*`, `forest_outpost`, `elevator_*`, `run_gauntlet`, plus custom `proceduralConfig` stamps/palettes) with **Bake to Voxels** support to convert procedural blueprints into static voxel files.

### Module 4: Biomes & Dimensions (`data/biomes/*.json`, `data/dimensions/*.json`)
- Switch between **Basic Settings** and **Advanced Architecture & Decorators** to design multi-room generator blueprints (`corridor_maze`, `open_hall`, `colonnade`, `partitioned`, `pitfall_grid`, `void_chasm`, `vaulted_atrium`, `pool_basin`, `hypostyle_flood`, `mezzanine_loft`, `banquet_hall`, `substation_bay`, `woodland_clearing`, `suburb_lot`, `citadel_keep`) plus surface/ceiling/wall/structure `decorators[]`, `layerProfile` floor depths, and `minDistFromSpawn` / `priority` worldgen rules.
- Click through every room archetype in 3D with custom `.geo.json` models and stamped structures.

### Module 5: UI Screens (Edit & Interactive Test Mode), SYS_LOGS & Localization
- Switch between **Edit Layout** and **Test Menu** in the CRT viewport to click buttons (`open_screen`, `close`, `back`, `toast`, `heal`, `trigger_event`, `command`, `set_var`), switch live tabs (`visibleTab`), type into `input` boxes, select slots, and inspect navigation history before testing in-game with `/ui <screen_id>`.
- Edit `data/sys_logs.json` decryption triggers and `texts/*.lang` translation keys.

### Module 6: World Events & Achievements (`data/events/*.json`, `data/achievements.json`)
- Define custom `interval`, `biome_enter`, or `manual` events (testable via `/event <event_id>`) and in-game achievement unlock triggers.

### Module 7: Audio Studio (`assets/sounds/**/*.{wav,ogg}`)
- Recursively browse, audition, import (`.wav`/`.ogg`/`.mp3`), trim, normalize, fade, reverse, or synthesize 16-bit PCM mono `.wav` files into `assets/sounds/` or any organized subfolder (`ambient/`, `blocks/`, `effects/`, `entities/`, `items/`, `music/`, `player/`, `ui/`).

---

## 4. Dream Variant: Monochrome Diner (`dream_diner`, Limbo Doors 201–300)

- **Dimension & Biome:** `data/dimensions/dream_diner.json` (`doorRanges: [{ min: 201, max: 300 }]`, `halfExtent: 36`, `ambientBiomeOverride: "diner"`, `dinerCrt: true`, `defaultSpawn: { x: -8.5, y: 4.0, z: 14.5 }`) paired with `data/biomes/diner.json`.
- **Expanded Voxel Layout (`51 × 10 × 45`):** Static structure `data/structures/dream_diner.json` stamped at `(-25, FLOOR_Y, -22)` inside a `#050505` void box (`diner_void_black`). Features:
  - **Main Dining Hall:** Checkered floor (`diner_tile_black`, `diner_tile_white`), 4 west void-window booths + 2 center island booths, L-shaped chrome counter (`diner_chrome`) with stools, cash register, kitchen bell, and southwest **Dead Jukebox Lounge** alcove.
  - **Commercial Kitchen & Walk-in Freezer:** Institutional gray tile (`diner_tile_gray`), open pass-through window, commercial stove line (`diner_stove`) with chrome exhaust hood, prep island, dishwashing sinks, and frosted walk-in freezer (`diner_freezer_wall`) with hidden Vespera Bleed floppy anomaly.
  - **Restroom Hallway & Two Bathrooms:** Tiled stalls (`diner_stall_wall`), toilets (`diner_toilet`), pedestal sinks (`diner_sink`), wall mirrors (`diner_mirror`), frozen wall clocks (`diner_clock`), and a corrupted bathroom menu anomaly.
  - **Connected Back Service Corridor & 8 Numbered Exit Doors:** Loops the Dining Hall, Bathrooms, and Kitchen together with 8 `diner_exit_door`s (`4` north corridor, `2` south foyer piers, `1` east kitchen lane, `1` inside the walk-in freezer).
- **Custom 3D Block Models (`assets/models/blocks/*.geo.json` + `.png` atlases):** `diner_bell`, `diner_pie_floppy`, `diner_menu`, `diner_mug`, `diner_stool`, `diner_register`, `diner_jukebox` (intact/broken texture swap via `scripts/mesher.js` on `meta & 4`), `diner_clock`, `diner_toilet`, `diner_sink`, and `diner_stove`.
- **Post-Process Shader (`index.js` `POST_FS`):** Driven by `uDinerCrt` and `uDinerCrimson` uniforms—applies strict grayscale monochrome contrast, subtle horizontal CRT scanlines, faint VHS static/tracking band, and smoothly blends into harsh high-contrast crimson during the Crimson Shift.
- **Entities & Mechanics:**
  - `10` `diner_patron` mannequins (`data/entities/diner_patron.json`, `assets/models/entities/diner_patron.geo.json`, `assets/animations/entities/diner_patron.animation.json`, `assets/textures/entities/diner_patron.png`) stationed across booths, counter lane, jukebox alcove, corridor, bathrooms, kitchen, and freezer. Frozen during monochrome/stunned states and stalking outside the player's FOV during Crimson Shift (`lookReaction.behavior = "freeze"`).
  - **Clues, Escalation & Black Blade:** Register, kitchen bell, corrupted menus, and pie/floppy anomalies reveal digits matching the winning `diner_exit_door` (`doorBadge` `1–99`). Wrong doors trigger/escalate Crimson Shift and nudge unseen patrons closer (solid-wall checked across `±22.5 × ±19.5`). Slashing a patron with `black_blade` stuns it (`6s`); slashing `diner_jukebox` shatters it and temporarily restores monochrome (`14s` cooldown).
- **Starter Synthesized Audio (`assets/sounds/`):** `ambient/diner_ambient_1.wav`, `effects/diner_jukebox_crimson.wav`, `effects/diner_shift_sting.wav`, `effects/diner_shatter.wav`, `effects/diner_bell.wav`, and `effects/diner_register.wav`.


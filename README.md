# Grand Exit

> **Pick a power, strike the pose, and vanish from Google Meet.**

**Grand Exit** is a Manifest V3 Chrome extension for Google Meet that replaces your webcam feed with a real-time processed video stream, tracks your hands and face locally with MediaPipe, and lets you leave a call with one of 16 cinematic, original hero or villain exits.

> [!NOTE]
> **v1.0.0 Release Ready:** All 12 phases are implemented, tested, and packaged locally (`grand-exit-v1.0.0.zip`).

<!-- Drop your recorded demo GIF at docs/demo.gif -->
![Grand Exit demo GIF placeholder](docs/demo.gif)
*Demo GIF placeholder — drop a short recording of a live vanish at `docs/demo.gif` before publishing.*

---

## Table of Contents

- [Pitch](#pitch)
- [How It Works](#how-it-works)
- [Features](#features)
- [Powers](#powers)
  - [Heroes](#heroes)
  - [Villains](#villains)
- [Architecture & Flows](#architecture--flows)
  - [1. Extension Architecture](#1-extension-architecture)
  - [2. Per-Frame Pipeline](#2-per-frame-pipeline)
  - [3. Power State Machine](#3-power-state-machine)
  - [4. Install & First Use](#4-install--first-use)
- [Folder Structure](#folder-structure)
- [Tech Stack](#tech-stack)
- [Install Steps](#install-steps)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Privacy & Security](#privacy--security)
- [Known Limits](#known-limits)
- [12-Phase Roadmap](#12-phase-roadmap)

---

## Pitch

Leaving a video call usually means awkwardly hunting for the red hang-up button while waving goodbye. **Grand Exit** turns sign-off into a moment.

It intercepts your local webcam stream inside Google Meet, runs on-device hand, pose, and face tracking, watches for the exact gesture of your armed power, plays a multi-stage original visual effect over a captured empty-room plate, and either leaves the call cleanly once you vanish or lets you reappear on cue.

Every frame, model, WASM binary, and font stays **100% local on your machine**—no backend, no cloud inference, no React runtime, and no third-party assets.

---

## How It Works

1. **MAIN-world camera swap (`camera-hook.js` at `document_start`)**: Wraps `MediaDevices.prototype.getUserMedia` for camera requests only (leaving audio tracks untouched and screen sharing completely alone). Frames flow via `MediaStreamTrackProcessor` (with a `setTimeout` video fallback — never `requestAnimationFrame`) so video keeps running in background tabs.
2. **CSP-isolated MediaPipe iframe (`tracker.html` + `tracker-bridge.js`)**: Because Google Meet enforces `require-trusted-types-for 'script'` and nonce-gated `script-src`, an isolated content script injects a hidden extension-origin `<iframe>` running under `'wasm-unsafe-eval'`. Downscaled `ImageBitmap` frames and feathered mask `ImageBitmap`s transfer zero-copy over a `MessageChannel` `MessagePort` with 1-in-flight backpressure and a 2.5 s watchdog.
3. **One Euro smoothing & clean-room plate**: Hand (×2), face (eye centers + yaw/pitch/roll), and segmentation run locally with GPU delegate + automatic CPU fallback. Capturing an empty room takes a 3-second countdown, checks no person is in frame, stores the per-pixel median of 30 frames strictly in memory, matches live background brightness, and warns if the camera moved or lighting shifted.
4. **Gesture engine & 16 original effects**: Only the selected power's detector runs per frame, using scale-invariant landmark geometry and motion history. All 16 Canvas 2D exits run inside a `960×540` virtual space scaled cleanly to any frame size, with mask depth layering (behind + in front of you), delayed live-video clones (`copies`), silhouette-edge tendrils (`tide`), head-tracked lens-burn beam (`optic`), circle-origin portal (`portal`), and automatic quality scaling below 24 FPS.
5. **Shadow DOM Meet panel**: Mounted in the isolated content-script world using `FontFace` API font registration so UI never leaks into outgoing video. Includes 3-step first-run onboarding, a draggable edge-snapping badge, settings saved in `chrome.storage.local`, and Mac Option-safe `event.code` shortcuts.

---

## Features

- **Drop-In Webcam Swap:** Transparently replaces the `MediaStream` returned to Google Meet with a processed `Canvas` stream—no virtual camera drivers or OS installers required.
- **On-Device Hand & Face Tracking:** Runs bundled `@mediapipe/tasks-vision` (Face Landmarker, Hand Landmarker, and person segmentation) entirely inside the browser.
- **16 Original Exit Powers:** 8 Hero powers and 8 Villain powers, each with a dedicated gesture trigger, charge feedback, custom procedural animation, and exit transition.
- **Clean-Room Plate & Vanish:** Captures a static empty-chair reference frame so particles, portals, smoke, and cuts reveal your actual room behind you before the call ends.
- **Smart Gesture Engine:** Debounced, confidence-gated state machine with hold-to-charge progress, cooldowns, and false-positive protection so casual hand gestures never accidentally eject you.
- **Practice Lab:** Standalone extension page to test webcam framing, capture your room plate, calibrate sensitivity, and rehearse every power safely outside a live call.
- **In-Meet Control Panel:** Lightweight, draggable, vanilla TypeScript UI injected into Meet to pick a power, arm/disarm, toggle auto-leave, or trigger an immediate reappear.
- **Zero-Remote-Code MV3 Bundle:** All WASM binaries, `.task` models, and fonts are bundled locally into the extension package to satisfy strict Manifest V3 CSP rules.
- **100% Original Visuals:** Every effect, particle system, lighting pass, icon, and UI element is procedurally generated—no film stills, logos, or comic art.

---

## Powers

> [!IMPORTANT]
> The **Inspiration** column is included strictly for documentation and design context. **The extension UI displays only the power names** (never franchise names or character references), and all visuals are 100% original.

### Heroes

| # | ID | Name | Inspiration | Gesture | Effect & Exit |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `optic` | **Optic burn** | Cyclops | Two fingers on temple | Eye beam follows my head, I look into the lens, frame burns white |
| 2 | `portal` | **Spark portal** | Doctor Strange | Draw circles with one hand | Spark-edged portal slides over me and shuts |
| 3 | `fade` | **Mind fade** | Professor X | Both hands on temples | Ripples bend the picture, I fade out |
| 4 | `slash` | **Triple slash** | Wolverine | Swipe a fist across the frame | Three cuts, my pieces fall |
| 5 | `strike` | **Sky strike** | Thor | One arm straight up | Lightning, then a colored beam lifts me out |
| 6 | `rings` | **Ring orbit** | Shang-Chi | Both fists together | Ten gold rings orbit, then collapse on me |
| 7 | `yank` | **Line yank** | Spider-Man | Palm up, little finger out | Line shoots up, goes tight, pulls me out |
| 8 | `blast` | **Palm blast** | Iron Man | Push palm at camera | Palm charges, flash, I launch upward |

### Villains

| # | ID | Name | Inspiration | Gesture | Effect & Exit |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | `pyre` | **Green pyre** | Doctor Doom | Raised open palm | Steel plates climb my body, green fire closes over me |
| 2 | `ash` | **Ash snap** | Thanos | Finger snap | I turn to ash and blow away |
| 3 | `crush` | **Metal crush** | Magneto | Raise both hands slowly | Shards seal around me and shrink to nothing |
| 4 | `copies` | **False copies** | Loki | Hand on chest, flick outward | Three of me, then none |
| 5 | `tide` | **Black tide** | Venom | Arms crossed | Living ink climbs up and drains off |
| 6 | `smoke` | **Smoke toss** | Green Goblin | Underarm toss | Green smoke bursts and clears to an empty chair |
| 7 | `cards` | **Card storm** | Joker | Draw a smile with both index fingers | Whirling cards hide me, then drop |
| 8 | `blur` | **Red blur** | Reverse-Flash | Shake both hands fast | Red lightning, I streak out sideways |

---

## Architecture & Flows

### 1. Extension Architecture

Grand Exit splits execution across Google Meet's page world (for `getUserMedia` interception and rendering), an isolated content script (for Meet UI anchoring and message bridging), extension pages (Practice Lab, Onboarding, Settings), and locally bundled MediaPipe assets.

```mermaid
flowchart TB
    classDef page fill:#1d4ed8,stroke:#93c5fd,stroke-width:2px,color:#ffffff
    classDef ext fill:#7c3aed,stroke:#c4b5fd,stroke-width:2px,color:#ffffff
    classDef engine fill:#0f766e,stroke:#5eead4,stroke-width:2px,color:#ffffff
    classDef asset fill:#b45309,stroke:#fcd34d,stroke-width:2px,color:#ffffff
    classDef ui fill:#be185d,stroke:#f9a8d4,stroke-width:2px,color:#ffffff

    subgraph MeetTab["Google Meet Tab"]
        MeetApp["Google Meet Web App<br/>(PeerConnection & Call UI)"]:::page
        CamHook["Camera Swap Bridge<br/>(getUserMedia Interceptor)"]:::page
        Content["Content Script<br/>(Isolated World Bridge)"]:::ext
        Panel["In-Meet Panel<br/>(Shadow DOM UI)"]:::ui
    end

    subgraph Runtime["Local Video & Gesture Runtime"]
        Camera["src/camera<br/>(Raw Stream & Capture)"]:::engine
        Tracking["src/tracking<br/>(Face & Hand Landmarks)"]:::engine
        Background["src/background<br/>(Clean Room Plate & Mask)"]:::engine
        Engine["src/engine<br/>(Gestures & State Machine)"]:::engine
        Effects["src/effects<br/>(Canvas 2D / Optional WebGL)"]:::engine
    end

    subgraph ExtPages["Extension Pages & Storage"]
        Practice["Practice Lab<br/>(src/practice)"]:::ui
        Onboard["Onboarding & Settings<br/>(src/ui)"]:::ui
        Storage[("chrome.storage.local<br/>(Settings & Keybinds)")]:::asset
    end

    subgraph LocalBundle["Bundled Local Assets (MV3 Safe)"]
        WASM["MediaPipe WASM Runtime"]:::asset
        Models["Face / Hand / Segmenter<br/>.task Models"]:::asset
        Fonts["Local Webfonts & Icons"]:::asset
    end

    MeetApp -->|"requests video track"| CamHook
    CamHook -->|"raw webcam stream"| Camera
    Camera --> Tracking
    Camera --> Background
    Tracking --> Engine
    Engine --> Effects
    Background --> Effects
    Effects -->|"captureStream() MediaStream"| CamHook
    CamHook -->|"processed track"| MeetApp

    Content <-->|"postMessage events"| Engine
    Content -->|"auto-leave trigger"| MeetApp
    Panel <--> Content
    Panel <--> Storage
    Practice --> Runtime
    Onboard <--> Storage

    WASM -.->|"offline load"| Tracking
    Models -.->|"offline load"| Tracking
    Fonts -.->|"offline load"| Panel
    Fonts -.->|"offline load"| Practice
```

### 2. Per-Frame Pipeline

Every animation frame flows strictly left-to-right from raw camera capture through local ML inference, gesture classification, effect compositing, and stream output.

```mermaid
flowchart LR
    classDef cam fill:#2563eb,stroke:#93c5fd,stroke-width:2px,color:#ffffff
    classDef track fill:#7c3aed,stroke:#ddd6fe,stroke-width:2px,color:#ffffff
    classDef gest fill:#d97706,stroke:#fde68a,stroke-width:2px,color:#111827
    classDef fx fill:#db2777,stroke:#fbcfe8,stroke-width:2px,color:#ffffff
    classDef out fill:#059669,stroke:#a7f3d0,stroke-width:2px,color:#ffffff
    classDef mem fill:#334155,stroke:#94a3b8,stroke-width:2px,color:#f8fafc

    Cam["Camera<br/>Raw Video Frame"]:::cam
    Track["Tracking<br/>Face & Hand Landmarks<br/>+ Person Mask"]:::track
    Gest["Gesture<br/>Pose Detection &<br/>Hold-to-Charge"]:::gest
    FX["Effect<br/>Hero / Villain Renderer<br/>(Canvas 2D / WebGL)"]:::fx
    Out["Output<br/>Processed Canvas Stream<br/>to Google Meet"]:::out
    Plate[("Clean Room Plate<br/>(Empty Chair Frame)")]:::mem

    Cam --> Track --> Gest --> FX --> Out
    Cam -.->|"live background / foreground"| FX
    Plate -.->|"revealed after vanish"| FX
    Out -.->|"next frame request"| Cam
```

### 3. Power State Machine

Powers are safe by default (`idle`). You must explicitly arm a power before its gesture can charge and fire. Once vanished, the extension either leaves the call (when auto-leave is enabled) or holds the empty chair until you reappear.

```mermaid
flowchart LR
    classDef idle fill:#475569,stroke:#cbd5e1,stroke-width:2px,color:#ffffff
    classDef armed fill:#2563eb,stroke:#93c5fd,stroke-width:2px,color:#ffffff
    classDef charging fill:#f59e0b,stroke:#fef08a,stroke-width:2px,color:#111827
    classDef firing fill:#ef4444,stroke:#fecaca,stroke-width:2px,color:#ffffff
    classDef vanished fill:#7c3aed,stroke:#ddd6fe,stroke-width:2px,color:#ffffff
    classDef reappear fill:#10b981,stroke:#a7f3d0,stroke-width:2px,color:#052e16
    classDef left fill:#0f172a,stroke:#f87171,stroke-width:2px,color:#fecaca

    Idle(["idle<br/>Passthrough feed"]):::idle
    Armed(["armed<br/>Watching power gesture"]):::armed
    Charging(["charging<br/>Gesture held / meter fills"]):::charging
    Firing(["firing<br/>Exit effect playing"]):::firing
    Vanished(["vanished<br/>Clean room plate visible"]):::vanished
    Reappearing(["reappearing<br/>Reverse transition"]):::reappear
    LeftCall(["left call<br/>Meet hang-up clicked"]):::left

    Idle -->|"select & arm power"| Armed
    Armed -->|"disarm / Esc"| Idle
    Armed -->|"gesture detected"| Charging
    Charging -->|"gesture dropped / Esc"| Armed
    Charging -->|"charge hits 100%"| Firing
    Firing -->|"exit complete"| Vanished
    Vanished -->|"manual reappear"| Reappearing
    Reappearing -->|"restore feed"| Armed
    Vanished -->|"auto-leave on"| LeftCall
```

### 4. Install & First Use

From local build to your first dramatic sign-off:

```mermaid
flowchart TD
    classDef build fill:#1e40af,stroke:#93c5fd,stroke-width:2px,color:#ffffff
    classDef chrome fill:#6d28d9,stroke:#c4b5fd,stroke-width:2px,color:#ffffff
    classDef prep fill:#0f766e,stroke:#5eead4,stroke-width:2px,color:#ffffff
    classDef live fill:#be123c,stroke:#fda4af,stroke-width:2px,color:#ffffff
    classDef done fill:#15803d,stroke:#86efac,stroke-width:2px,color:#ffffff

    S1["1. Build Locally<br/>npm install && npm run build"]:::build
    S2["2. Load Unpacked in Chrome<br/>chrome://extensions -> select dist/"]:::chrome
    S3["3. Onboarding & Camera Permission<br/>Verify local webcam access"]:::prep
    S4["4. Capture Clean Room Plate<br/>Step out for 2 seconds"]:::prep
    S5["5. Rehearse in Practice Lab<br/>Pick a power & tune sensitivity"]:::prep
    S6["6. Join Google Meet<br/>Open in-Meet panel & arm power"]:::live
    S7["7. Strike the Gesture<br/>Vanish & leave the call"]:::done

    S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7
```

---

## Folder Structure

```text
grand-exit/
├── public/
│   ├── manifest.json            # Manifest V3 config (CSP, permissions, content scripts)
│   ├── models/                  # Bundled MediaPipe .task models (hand, face, segmenter)
│   ├── wasm/                    # Bundled @mediapipe/tasks-vision WASM binaries
│   ├── fonts/                   # Bundled local webfonts (no Google Fonts CDN)
│   └── icons/                   # Original extension icons (16, 32, 48, 128px)
├── ui-kit/                      # Design reference: tokens, colors, typography, component specimens
│   ├── tokens.css               # Shared CSS variables, surfaces, spacing, motion curves
│   ├── components.html          # Interactive preview of buttons, meters, power cards, badges
│   └── README.md                # Visual guidelines (original aesthetic, power-name-only rules)
├── src/
│   ├── camera/                  # getUserMedia swap bridge, stream lifecycle, resolution & FPS control
│   ├── tracking/                # @mediapipe/tasks-vision wrapper (face, hands, segmentation, smoothing)
│   ├── background/              # Clean-room plate capture, empty-chair cache, edge feathering & vanish mask
│   ├── engine/                  # Per-frame loop, gesture recognizers, power state machine, hotkey & Meet bridge
│   ├── effects/                 # Shared particle/compositor helpers + 16 power modules
│   │   ├── heroes/              # optic, portal, fade, slash, strike, rings, yank, blast
│   │   └── villains/            # pyre, ash, crush, copies, tide, smoke, cards, blur
│   ├── ui/                      # In-Meet Shadow DOM panel, onboarding flow, settings view, popup
│   └── practice/                # Standalone Practice Lab page for testing gestures & previewing effects
├── vite.config.ts               # Multi-entry MV3 build bundling local assets into dist/
├── tsconfig.json                # Strict TypeScript config
├── package.json                 # Dependencies & build scripts
└── README.md                    # Project specification & roadmap (this file)
```

---

## Tech Stack

| Layer | Choice | Notes |
| :--- | :--- | :--- |
| **Language** | TypeScript (strict) | End-to-end typed landmarks, power configs, and state machine |
| **Build Tool** | Vite | Multi-entry bundling for MV3 pages, content script, and page-world hook |
| **Tracking / ML** | `@mediapipe/tasks-vision` | Hand Landmarker, Face Landmarker, and Selfie/Person Segmenter running locally |
| **Rendering** | Canvas 2D *(WebGL only if needed)* | Low-overhead procedural effects, mask compositing, and distortion passes |
| **UI** | Vanilla TypeScript + CSS (Shadow DOM) | **No React**, zero framework overhead, clean style isolation inside Meet |
| **Backend** | **None** | Fully local processing; settings persisted in `chrome.storage.local` |
| **Asset Strategy** | 100% bundled locally | WASM, `.task` models, and fonts packaged inside `dist/` for MV3 compliance |
| **Visuals & Copy** | 100% original | Power names only in UI; no film stills, logos, or comic art |

---

## Install Steps

### Option A — Load from release zip (`grand-exit-v1.0.0.zip`)

1. Unzip `grand-exit-v1.0.0.zip` — it extracts cleanly to a `grand-exit-v1.0.0/` folder.
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the extracted `grand-exit-v1.0.0/` folder.

### Option B — Build from source

1. **Prerequisites:** Node.js 20 LTS+, `npm` 10+, Google Chrome (desktop)
2. **Install & build:**
   ```bash
   git clone <repo-url> grand-exit
   cd grand-exit
   npm install
   npm run release
   ```
   - `npm test` runs the full automated test suite (state machine, all 16 gesture detectors, scaling/runtime helpers, settings defaults, screen-share guard, shortcut firing, and a 36,000-frame 20-minute stress check).
   - `npm run build` compiles TypeScript + Vite into `dist/` (all WASM, `.task` models, fonts, and OFL licenses bundled locally).
   - `npm run release` builds `dist/` and packages **`grand-exit-v1.0.0.zip`**.
3. **Load unpacked:** open `chrome://extensions` → enable **Developer mode** → click **Load unpacked** → select `dist/` (or unzip `grand-exit-v1.0.0.zip` and select `grand-exit-v1.0.0/`).

### First-use check
- Click the **Grand Exit** toolbar icon to open the **Practice page**, click **Use webcam**, mirror the looping stand-in tutorial, capture an empty room, and test your favorite power.
- Open a fresh `https://meet.google.com/new` tab (refresh any already-open Meet tab after installing), click the floating Grand Exit badge, and follow the 3-step walkthrough.

---

## Keyboard Shortcuts

Active on Google Meet and the Practice page (uses `event.code` so Option/Alt works reliably on macOS):

| Shortcut | Action |
| :--- | :--- |
| `Alt + Shift + 1..8` | Select and **fire** power 1–8 on the current side |
| `Alt + Shift + V` | Switch between **Heroes** and **Villains** |
| `Alt + Shift + 0` | **Come back** (reappear from `vanished` or rejoin) |
| `Alt + Shift + B` | Capture or **retake** the empty room plate |
| `Esc` | Cancel an active charge or close the open panel |

---

## Privacy & Security

- **100% On-Device Inference:** Webcam frames, facial landmarks, hand skeletons, and segmentation masks are processed strictly inside your browser tab.
- **No Backend, No Uploads, No Telemetry:** There are no servers, no analytics scripts, no crash-report uploads, and no network calls made by the extension at runtime.
- **Ephemeral Video & Plate Data:** Video frames are never recorded or persisted. The clean-room reference frame lives in tab memory only and is cleared when the tab closes.
- **Minimal MV3 Permissions:** Host access is restricted to `https://meet.google.com/*` plus extension-owned pages (`practice`, `tracker`, `onboarding`, `settings`). Settings use `chrome.storage.local` only.
- **No Remote Code:** All WASM binaries, ML models, and fonts are bundled inside the extension package to adhere strictly to Manifest V3 content security rules (only `wasm-unsafe-eval` is used for local MediaPipe execution).

### CSP & Trusted Types Spike (Google Meet)

Live response headers inspected from `https://meet.google.com/` confirm:

```http
content-security-policy: require-trusted-types-for 'script';report-uri /_/MeetingsUi/cspreport
content-security-policy: script-src 'nonce-...' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:;object-src 'none';base-uri 'self';report-uri /_/MeetingsUi/cspreport
cross-origin-opener-policy: same-origin-allow-popups
x-frame-options: SAMEORIGIN
```

- **Why direct MAIN-world MediaPipe fails:** Meet enforces both `require-trusted-types-for 'script'` and a nonce-gated `'strict-dynamic'` `script-src`, which blocks MediaPipe's dynamic WASM loader (`<script src=".../vision_wasm_internal.js">`) inside Meet's page world.
- **What worked (chosen architecture):**
  1. The ISOLATED-world content script (`tracker-bridge.js`) injects a hidden extension-origin iframe (`chrome-extension://<id>/tracker.html`, exposed via `web_accessible_resources` for `https://meet.google.com/*` only).
  2. Meet does **not** restrict `frame-src` or set `COEP: require-corp`, and `x-frame-options: SAMEORIGIN` only restricts framing *Meet*, not embedding an extension iframe.
  3. Inside `tracker.html`, MediaPipe runs under the extension's own CSP (`script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`) with full WebGL2 GPU delegate support (automatic CPU fallback) and zero Trusted Types interference.
  4. `tracker-bridge.js` creates a `MessageChannel`, sending `port2` to `tracker.html` and `port1` to MAIN-world `camera-hook.js`, so downscaled `ImageBitmap` video frames and feathered mask `ImageBitmap`s transfer zero-copy with 1-in-flight backpressure—never hopping through the isolated content script or blocking the 720p output stream.
- **Fallback alternatives considered:** An MV3 Offscreen Document (`chrome.offscreen`) avoids page DOM injection, but `chrome.runtime` messaging JSON-serializes payloads and cannot transfer `ImageBitmap` zero-copy.
- **Live verification note:** Header inspection verified Meet's exact policies; manual confirmation in a live Meet call is available by inspecting `window.__geTrackerState()` in DevTools once loaded unpacked.

---

## Known Limits

- **Lighting & Framing Sensitivity:** Low light, heavy backlighting, or tight head-only framing can reduce detection reliability—especially for full-arm or two-hand gestures (such as *Sky strike*, *Black tide*, or *Metal crush*).
- **Hardware Performance:** Running Face Landmarker, Hand Landmarker, person segmentation, and high-particle Canvas 2D effects simultaneously targets ~30 fps on modern laptops. Older CPUs or disabled hardware acceleration may throttle tracking rate or simplify particle counts.
- **Static Clean-Room Assumption:** The vanished empty-chair plate assumes a stationary camera and steady lighting. Moving your desk lamp, shifting your chair, or passing behind the lens after capture can leave visible seams.
- **Google Meet DOM Changes:** Anchoring the panel or triggering Meet's leave button relies on Meet's web UI selectors, which Google can update without notice. Manual hang-up always works as a fallback.
- **Injection Timing:** The camera swap must initialize before Meet requests `navigator.mediaDevices.getUserMedia`. Refreshing an already-open Meet tab after installing or updating the extension is required.
- **Canvas 2D vs. WebGL:** Canvas 2D is the default renderer for broad compatibility and predictable memory usage. Optional WebGL passes may be introduced only for specific heavy effects (distortion/lighting) if profiling warrants it.
- **Platform Scope:** Desktop Google Chrome (and compatible Chromium browsers) only. Mobile Google Meet apps are not supported.

---

## 12-Phase Roadmap

| Phase | Milestone | Deliverable Summary | Status |
| :---: | :--- | :--- | :---: |
| **1** | **README** | Project pitch, 16-power spec, colorful Mermaid diagrams, folder architecture, privacy model, and roadmap | **Done** |
| **2** | **Scaffold and UI kit** | Vite + TypeScript MV3 setup, local asset pipeline (WASM/models/fonts), and `ui-kit/` design reference | **Done** |
| **3** | **Camera swap** | Page-world `getUserMedia` bridge feeding a processed `Canvas` `MediaStream` into Google Meet | **Done** |
| **4** | **Tracking** | Local `@mediapipe/tasks-vision` integration for hands, face, and person segmentation with smoothing | **Done** |
| **5** | **Clean room and vanish** | Empty-chair background plate capture, feathering mask, vanish state, and reappear transition | **Done** |
| **6** | **Gesture engine** | Pose & motion recognizers, hold-to-charge meter, debouncing, cooldowns, and state machine | **Done** |
| **7** | **Effects and Ash snap** | Shared Canvas 2D compositor, particle pool, audio/timing hooks, and complete *Ash snap* vertical slice | **Done** |
| **8** | **Heroes** | Build all 8 hero powers (`optic`, `portal`, `fade`, `slash`, `strike`, `rings`, `yank`, `blast`) | **Done** |
| **9** | **Villains** | Build remaining 7 villain powers (`pyre`, `crush`, `copies`, `tide`, `smoke`, `cards`, `blur`) | **Done** |
| **10** | **Panel in Meet** | Shadow DOM floating panel, power picker (names only), arm toggle, shortcuts, and auto-leave button hook | **Done** |
| **11** | **Onboarding and settings** | First-run walkthrough, Practice Lab polish, sensitivity tuning, keybind customization, and `chrome.storage.local` | **Done** |
| **12** | **Release** | Performance profiling, leak audit, watermark/log cleanup, `grand-exit-v1.0.0.zip`, and v1.0 release | **Done** |

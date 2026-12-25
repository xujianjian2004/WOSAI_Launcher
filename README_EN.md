# WOSAI Launcher

English | [中文](README.md)

<p align="center">
  <img src="https://img.shields.io/github/v/release/xujianjian2004/WOSAI_Launcher?color=orange&label=release" />
  <img src="https://img.shields.io/badge/platform-Windows%20x64-blue" />
  <img src="https://img.shields.io/badge/electron-45-47848F" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="License"></a>
</p>

<p align="center">
  <a href="https://www.youtube.com/@aigc_tv" target="_blank"><img src="https://img.shields.io/badge/YouTube-AIGCTV-red?logo=youtube&logoColor=white" alt="YouTube"></a>
  <a href="https://space.bilibili.com/343804503" target="_blank"><img src="https://img.shields.io/badge/Bilibili-WOSAI-FF69B4?logo=bilibili&logoColor=white" alt="Bilibili"></a>
</p>

**WOSAI Launcher** is a Windows desktop launcher for ComfyUI, built for creators: it turns "install ComfyUI", "manage the Python environment", "manage extensions", "switch versions" and "watch your hardware" — all of which normally mean typing commands — into a graphical interface.

Current version **1.0.0**, licensed under GPL-3.0-only.

---

## What it does

Nine sidebar destinations plus one bottom entry:

| Destination     | Purpose                                                                                                                                                                                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboard**   | Start ComfyUI in one click (CPU / GPU), six directory shortcuts, live hardware panel, current version and banner; the version chip at the bottom jumps to the matching Stable/Dev list on the Versions page                                                                                                                               |
| **Console**     | Live logs, log export (plain `.txt` or a one-click `.zip` diagnostic bundle), clear (with undo), terminate process, one-click launch, open terminal; a port strip names whoever owns the port and ends it after a two-step confirm                                                                                                        |
| **Versions**    | Four tabs: **Kernel** (Stable / Dev history and switching), **Extensions** (enable, update, switch tag, uninstall), **Store** (search and install from the official registry, curated offline fallback), **Safe Upgrade** (in-place upgrade with automatic rollback, zip source sync, frontend version pin & rollback)                    |
| **Resources**   | Recommended plugin: install and update WOSAI-ComfyUI for front-end enhancements such as themes, layout, wiring, favourites and highlighting                                                                                                                                                                                               |
| **Workflows**   | Workflow library: folders as categories (traversal-guarded), import / rename / Recycle-Bin delete, graph→API export (exact when ComfyUI runs), missing-node check                                                                                                                                                                         |
| **Maintenance** | Five tabs: **Environment** (installed pip packages, mirror speed test), **Backup** (back up, restore, migrate), **Models** (multi-directory `extra_model_paths.yaml` manager), **Model Tools** (duplicate-model scan & cleanup, Civitai / HuggingFace / ModelScope metadata sidecars), **Package** (declarative manifest preview & apply) |
| **Settings**    | Two tabs: **General** (interface language, GitHub / PyPI / HF mirrors, GitHub Token with rate-limit hints, model sharing, HTTP proxy, global hotkeys, close behaviour, settings export/import), **Environment** (multi-environment roster, ComfyUI / Python / Git paths, launch arguments)                                                |
| **Appearance**  | Six colour themes with matching banners, starting on Dusk Black; a parked quick strip on the dashboard unfolds on click, the Appearance page applies on a single card click with the reveal; includes GPU render-compatibility recovery and a custom banner                                                                               |
| **About**       | Product info, update check & diagnostics, social & sponsor links, user agreement                                                                                                                                                                                                                                                          |

### Highlights

**1. All three ComfyUI layouts are supported**
The launcher detects the install layout and picks the interpreter itself:

| Layout         | Detected by                                        | Python used                                                                    |
| -------------- | -------------------------------------------------- | ------------------------------------------------------------------------------ |
| Desktop        | `standalone-env/` or `ComfyUI/.comfy_environment`  | `ComfyUI/.venv/Scripts/python.exe` (falls back to `standalone-env/python.exe`) |
| Portable       | `python_embeded/`                                  | `python_embeded/python.exe` (with `PYTHONHOME` injected)                       |
| Qiuye / HuiShi | `python/python.exe` (a full CPython, not embedded) | `python/python.exe` (**no** `PYTHONHOME` injected)                             |
| Custom         | path you type in Settings                          | your path                                                                      |

The ComfyUI install directory, the Python path and the Git path can all be overridden manually.

**2. Visual version management**
Browse the Stable and Dev commit histories and switch ComfyUI versions with one click. Switching asks for confirmation first and installs the dependencies for the detected layout afterwards (`pip install -r requirements.txt` for Desktop / Qiuye). When the network is slow, a GitHub mirror can be enabled, with several mirrors tried in turn.

**3. The full extension lifecycle**

- Search and install extensions from the official registry (`api.comfy.org`)
- Detect whether upstream has new commits: a clickable red **Update**, or a grey non-clickable **Latest**
- Bulk update everything at once
- Dependency health check: read each extension's `requirements.txt`, compare against the packages installed locally, then bulk-install what is missing
- Enable/disable extensions (the directory is renamed with a `.disabled` suffix — nothing is deleted), switch tags, and uninstall (moved into `.vlauncher-trash/` beside the launcher, outside `custom_nodes`, so ComfyUI never scans it and it can still be restored)

**4. Python environment management**
List and search installed packages, install / upgrade / uninstall, install from a `.whl` or from a source directory, run `pip check` for dependency conflicts, export and re-import a requirements list, and benchmark six PyPI mirrors (choosing one applies it immediately).

**5. Environment backup, restore and migration**
The unit of backup is the **environment root** — not the directory containing `python.exe`, which would produce a useless copy. Pre-checks cover size, file count and free space on the target drive; progress is reported and the job can be cancelled at any time. A safety backup before restoring is on by default and can be switched off.

**6. Six colour themes**
One full-dark palette (Dusk Black, the default) plus five light-paper palettes that carry their accent (Frost White / Pine Green / Aurora Purple / Sunset Orange / Glacier Cyan), each shipping its own banner, laid out in a single row. The tiles are accent-forward: a tall brand swatch makes every family identifiable at a glance. One click applies: the palette, banner and every surface reveal as a circle growing out of the card you clicked. A fresh install starts on Dusk Black. Below the picker, render compatibility escalates automatically on GPU/driver crashes (auto → compat → safe) and recovers itself after clean runs.

**7. ComfyUI from scratch**
No existing install needed: the first launch opens an install wizard that clones ComfyUI through mirrored sources, creates a venv and installs dependencies with live progress and cancel support, then registers the result as the default environment. The multi-environment roster (Settings → Environment) lets you keep several ComfyUI / Python combinations and switch in one click.

**8. Three languages**
Simplified Chinese / Traditional Chinese / English. The Traditional build is generated from the Simplified one with `npm run i18n:tw` (OpenCC), with a protected-terms table so brand words are never mistranslated.

**9. Configurable close action, with a system tray**
Closing the window offers **Quit / Minimize to tray / Cancel**, with a "Remember my choice" option that skips the prompt on later closes. When minimized the app lives in the system tray: a single click restores the window, the right-click menu has "Show window / Quit"; the tray icon is created on the first minimize and removed on quit.

**10. Liquid-glass overlays and motion**
Dialogs, popovers and toasts float over the content with a frosted liquid-glass backdrop. Switching sidebar pages slides the highlight indicator to the current item while the page rises and fades in, and a theme change reveals the new palette with a circle growing out of the card you clicked.

---

## Screenshots

<div align="center">

|                                                              Dashboard                                                               |                                                                 Console                                                                  |
| :----------------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------: |
| <img src="docs/images/启动.webp" width="480" alt="Dashboard: one-click launch, six directory shortcuts and the live hardware panel"> |  <img src="docs/images/控制台.webp" width="480" alt="Console: live logs, export, clear with undo, terminate process, one-click launch">  |
|        <img src="docs/images/稳定版本.webp" width="480" alt="Versions · Kernel: Stable branch commit history and switching">         |             <img src="docs/images/开发版本.webp" width="480" alt="Versions · Dev: Dev branch commit history and switching">              |
|    <img src="docs/images/安全升级.webp" width="480" alt="Versions · Safe Upgrade: in-place rollback, source sync, frontend pin">     | <img src="docs/images/插件.webp" width="480" alt="Versions · Extensions: enable, update, switch tag and uninstall installed extensions"> |
|       <img src="docs/images/安装插件.webp" width="480" alt="Versions · Store: search and install from the official registry">        |             <img src="docs/images/资源.webp" width="480" alt="Resources: install and update the recommended WOSAI-ComfyUI">              |
|         <img src="docs/images/工作流.webp" width="480" alt="Workflows: categories, import, API export, missing-node check">          |       <img src="docs/images/维护.webp" width="480" alt="Maintenance · Environment: installed pip packages and mirror speed test">        |
|                <img src="docs/images/备份.webp" width="480" alt="Maintenance · Backup: back up, restore and migrate">                |                <img src="docs/images/模型库.webp" width="480" alt="Maintenance · Models: multi-directory model library">                 |
|      <img src="docs/images/模型工具.webp" width="480" alt="Maintenance · Model Tools: duplicate cleanup and metadata sidecars">      |                 <img src="docs/images/整合包.webp" width="480" alt="Maintenance · Package: manifest preview and apply">                  |
|           <img src="docs/images/设置.webp" width="480" alt="Settings · General: language, mirrors, model sharing, proxy">            |           <img src="docs/images/设置_环境.webp" width="480" alt="Settings · Environment: roster, paths and launch arguments">            |
|               <img src="docs/images/主题.webp" width="480" alt="Appearance: six colour themes with matching banners">                |                      <img src="docs/images/关于.webp" width="480" alt="About: product info, update & social links">                      |

</div>

The screenshots are generated from the current build with `npm run docs:screenshots`, with no ComfyUI install, no network and no GPU required.

---

## Installation

### 1. Git runtime

Version management, updates and extension installs all need Git. Install or unpack a Windows Git build first.

### 2. Directory layout

Place the launcher in the ComfyUI install root (the directory that contains `ComfyUI/main.py`):

```text
ComfyUI_windows_portable/
├── ComfyUI/                 # ComfyUI source
│   ├── main.py
│   ├── custom_nodes/
│   ├── models/
│   └── ...
├── python_embeded/          # portable Python
├── git/                     # portable Git (bundled with some packages)
├── standalone-env/          # desktop environment
└── WOSAI_Launcher_1.0.0_windows_x64_<date>.exe
```

You can also put it elsewhere and set the absolute path under **Settings → Environment → ComfyUI install directory**. [INSTALL.txt](INSTALL.txt) ships next to the executable with the same short version of these steps.

### 3. Run

Double-click `WOSAI_Launcher_1.0.0_windows_x64_<date>.exe` (the file name ends with the build date). On first launch the environment, Python and Git are detected; then pick **GPU** or **CPU** on the dashboard and start.

---

## Usage

- **Dashboard**: the banner carries the product title; the six shortcut tiles open the root directory, custom nodes, input, output, workflows and models (for ComfyUI Desktop, the launcher scans the `Comfy Desktop` settings and the sibling `ComfyUI-Shared` folder so both the tiles and the launch args use the real shared input/output/models directories, falling back to the local `ComfyUI` folders; portable and 绘世 packages always point at their own in-install folders regardless of the global Desktop settings, and the tiles re-resolve whenever the active environment switches); the footer shows the current ComfyUI version (click it to jump to the matching Stable/Dev list on the Versions page), the CPU/GPU switch, the start button and the status. The hardware panel shows VRAM, memory and processor load as three gauges, and lists disk usage plus every GPU (multi-GPU / eGPU rigs list each card: NVIDIA cards report live VRAM, temperature, power and driver through nvidia-smi, while AMD / Intel adapters report model, VRAM and driver through CIM; the memory tile names the fitted DIMM model, and each drive carries an SSD / HDD / USB badge with model and bus in its tooltip); The runtime environment is laid out as a compact three-column grid showing Python, PyTorch, CUDA, Transformers, Diffusers, cuDNN, SageAttention, FFmpeg and Git versions, with label and value adjacent and a hairline between columns.
- **Console**: exporting logs opens a confirmation dialog offering two outputs — **export text (.txt)** or **build a diagnostic bundle (.zip)**; the bundle packages settings, environment info, render-guard state, the stall-probe log and the live console buffer for bug reports. A cleared log can be undone within 8 seconds. "Terminate process / One-click launch" carry text, while "open terminal / clear" are icon-only.
- **Versions → Extensions**: columns are Enabled / Extension / Repository / Version / Updated / Actions, and the dividers can be dragged to resize them; extensions with new commits float to the top under an "Updates available (N)" header; **Latest** is grey and not clickable, turning into a red **Update** only when a new commit is detected — and an unreachable upstream is honestly reported as unknown/offline instead of "up to date"; "Update all" carries a count badge and its icon spins while the batch runs.
- **Maintenance → Environment**: the search box filters the installed packages; picking a mirror in the dropdown applies it immediately and the speed test reports the latency of every source.
- **Maintenance → Models / Package**: the Models tab manages external model directories (auto-detects SD-WebUI layouts, maps their aliases, writes `extra_model_paths.yaml` without clobbering hand-maintained files); the Package tab takes a manifest JSON published by a creator, previews the diff against this machine and applies it (plugins and pip dependencies run automatically; core and models come with explicit manual guidance, and frozen packages like torch are never auto-upgraded).
- **Settings**: two tabs (General / Environment), each fitting one screen. The roster at the top of the Environment tab decides which environment the path fields below edit; the switcher in the title bar changes the active environment at any time (disabled while ComfyUI runs).
- **Appearance**: six palette cards in one row; a single click applies the palette across the whole UI (banner included) with the reveal; the active card carries a brand-coloured border and a check. Render compatibility offers auto / compat / safe pins below the picker. A parked palette strip sits at the top-right of the dashboard hero — click to unfold six dots to the left (hover for names), click a dot to switch; hover the hero to reveal "Change wallpaper / Restore theme banner" at the bottom-right.
- **Resources**: **Recommended plugin** installs and updates WOSAI-ComfyUI in one click, showing the installed version, commit and directory; restart ComfyUI afterwards.
- **About**: below the product info a row of five cards (Bilibili, QQ group, WeChat, Xiaohongshu, Sponsor), with GitHub as a repository link. Hovering a card previews its QR code; clicking opens a centered lightbox (the composite sponsor image is shown in full); Bilibili and Xiaohongshu open the profile pages.
- **Closing**: closing the window offers Quit / Minimize to tray / Cancel and can remember the choice; once minimized the app stays in the system tray, restored by a single click and quit from its right-click menu.

See [docs/UserGuide.md](docs/UserGuide.md) and [docs/UserGuide_CN.md](docs/UserGuide_CN.md) for the full walkthrough.

---

## Development

```bash
npm install          # install dependencies
npm run electron:dev # run Vite and Electron together
npm run build        # type-check with tsc, then build with Vite
```

In development Electron loads `http://127.0.0.1:5174/index.html` (`base: './'`).

You can also double-click `wosai-launcher.bat` in the repository root: it starts Vite on demand and then runs Electron from source, so the window always shows the current code (closing it leaves Vite running for a fast next start).

### Tests

```bash
npm test                      # the whole suite: 489 tests
node --test scripts/*.test.cjs  # same thing
```

| Test file                                             | Covers                                                                                                                             |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `encoding.test.cjs`                                   | Log decoding, ANSI stripping, emoji / control-character sanitising                                                                 |
| `environment.test.cjs`                                | Layout detection and Python / Git resolution for all four layouts                                                                  |
| `custom-nodes-service.test.cjs`                       | Listing, enabling, updating, uninstalling, path-escape guards                                                                      |
| `custom-nodes-list-cache.test.cjs`                    | 30s list cache and invalidation on every write path                                                                                |
| `custom-nodes-updates.test.cjs`                       | Multi-source ls-remote fallback, unreachable detection, detached-HEAD update re-attaches to the default branch                     |
| `pip-queue.test.cjs`, `maintenance-guards.test.cjs`   | Shared dependency-env mutex (FIFO / queueing / release), core-sync vs extension-update exclusion, kernel-upgrade single-flight     |
| `git-meta.test.cjs`                                   | Direct git metadata reads (loose / packed / delta / paragraph folding)                                                             |
| `ps-bridge-service.test.cjs`                          | WOSAI-ComfyUI install, adoption of manual installs, verification, ZIP extraction                                                   |
| `env-service.test.cjs`                                | pip operations, version lookup, requirements parsing                                                                               |
| `backup-service.test.cjs`                             | Backup / restore / migrate and the pre-checks                                                                                      |
| `hardware-stats.test.cjs`                             | Hardware sampling and degradation                                                                                                  |
| `environments.test.cjs`                               | Multi-environment model: migration / expand / collapse / path sanitising                                                           |
| `package-manifest.test.cjs`                           | Manifest validation, canonical hashing, diff state machine                                                                         |
| `render-guard.test.cjs`                               | GPU crash tiering and recovery decisions                                                                                           |
| `proxy-service.test.cjs`                              | Proxy normalisation and Chromium / env injection (leaves GIT_CONFIG_* untouched)                                                   |
| `update-service.test.cjs`                             | Self-update version compare, asset picking, SHA-256 verification                                                                   |
| `log-batcher.test.cjs`                                | 60ms log-stream batching and exit flush                                                                                            |
| `log-sink.test.cjs`                                   | Main-process console capture, ring buffer, rotated file sink                                                                       |
| `cli.test.cjs`                                        | Headless CLI JSON contract and semantic exit codes                                                                                 |
| `background-tasks.test.cjs`                           | Background-task reducer (backup pre-check must not pop the dock)                                                                   |
| `virtual-window.test.cjs`                             | Console virtualisation window maths                                                                                                |
| `kernel-channel.test.cjs`                             | Stable / Dev channel detection                                                                                                     |
| `theme-contrast.test.cjs`                             | Contrast, chroma and hue-separation plus retired-palette migration assertions for all six themes                                   |
| `theme-swatches.test.cjs`                             | Swatches match the theme order, colour triples are valid, Dusk ring override, labels in all three locales, strip CSS classes exist |
| `port-service.test.cjs`                               | netstat/tasklist parsing, --port normalisation, kill guards                                                                        |
| `net-guard.test.cjs`                                  | SSRF matrix, error-page sniffing, magic bytes, multi-source racing                                                                 |
| `experience-batch.test.cjs`                           | Accelerator grammar, settings whitelist migration, offline catalog shape                                                           |
| `workflow-service.test.cjs`                           | Path-escape matrix, graph/api detection, graph→API mapping                                                                         |
| `modeltools-service.test.cjs`                         | Size bucketing, three-source parser fixtures, display names                                                                        |
| `upgrade-service.test.cjs`                            | Rollback phase matrix, sync protection surface, frontend history                                                                   |
| `tailwind-theme.test.cjs`                             | Theme tokens must resolve per element (guards against a frozen `@theme`)                                                           |
| `lucide-icons.test.cjs`                               | Every lucide icon name exists in the installed version                                                                             |
| `main-wiring.test.cjs`                                | IPC contract cross-check (handlers / generated preload / senders)                                                                  |
| `security-audit.test.cjs`                             | Source and history scanning rules                                                                                                  |
| `license.test.cjs`                                    | The GPL text and the install guide ship with every release                                                                         |
| `ipc-contract.test.cjs`                               | Unique IPC channels, Window.electronAPI / contract cross-check, single defaults source                                             |
| `git-command.test.cjs`                                | git subcommand whitelist and read-only rules, proxy argument rewriting, timeout                                                    |
| `child-run.test.cjs`                                  | Child-process output capture, failure codes, timeout kill                                                                          |
| `log-package-service.test.cjs`                        | Diagnostic bundle credential redaction and file collection                                                                         |
| `comfy-installer.test.cjs`                            | Install preflight, mirror candidate order, pip index arguments                                                                     |
| `announcement-service.test.cjs`                       | Announcement normalisation, cache TTL, offline fallback                                                                            |
| `stall-probe.test.cjs`                                | Event-loop stall probe                                                                                                             |
| `model-path-service.test.cjs`                         | YAML generation / protection and library discovery                                                                                 |
| `banner-service.test.cjs`                             | Banner crop reads and custom banner validation                                                                                     |
| `comfy-identity.test.cjs`                             | ComfyUI process command-line identity and pidfile                                                                                  |
| `comfy-log-writer.test.cjs`                           | Log teeing and rotation                                                                                                            |
| `custom-nodes-deps-lock.test.cjs`                     | pip dependency-lock classification (zh/en output)                                                                                  |
| `github-stable-fallback.test.cjs`                     | Local tag fallback when the GitHub API is rate-limited                                                                             |
| `launch-args.test.cjs`, `launch-preset-sync.test.cjs` | Launch arguments, environment pairs, preset table sync                                                                             |
| `quick-directories.test.cjs`, `fs-actions.test.cjs`   | ComfyUI-Shared / Comfy Desktop quick-directory scanning and fallback, shared-dir absolute-path allow-list and traversal guards     |
| `safe-url.test.cjs`                                   | External URL allow-list and commit link building                                                                                   |
| `settings-io.test.cjs`                                | Settings sanitising: control chars, URL checks, field whitelist                                                                    |
| `theme-reveal-guard.test.cjs`                         | Theme reveal commit timing and cleanup                                                                                             |
| `update-signature.test.cjs`                           | Update manifest canonical signing, anti-rollback, freshness                                                                        |

### Security checks

```bash
npm run security:check          # scan the source tree
npm run security:history        # scan the commit history
npm run security:install-hooks  # enable the local pre-commit / pre-push hooks
```

### Documentation images

The screenshots in `docs/images/` are generated from the current build:

```bash
npm run build
npm run docs:screenshots
```

Every IPC call is stubbed, so it needs no ComfyUI install and no network.

### Release build

```bash
npm run release:build   # audit → build → package → verify
```

Output lands in `dist-electron/release-<version>-<date>-<timestamp>/` and contains the portable exe, the zip, `SHA256SUMS_*.txt`, `security-audit.json` and `release-manifest.json`.

The release policy requires a numeric `major.minor.patch` version; a version lower than an existing tag or GitHub Release is allowed (it only warns and does not block), while a Release with the same tag is still never overwritten.

---

## Tech stack

|                   | Version                 |
| ----------------- | ----------------------- |
| Electron          | 45.6.0 (Chromium 156)   |
| React / React DOM | 19.3.1                  |
| TypeScript        | 5.9.3                   |
| Vite              | 8.4.1                   |
| Tailwind CSS      | 4.3.5 (`@theme inline`) |
| electron-builder  | 26.18.0                 |

---

## Project layout

```text
electron/            main process (CommonJS)
  main.cjs             window, IPC registration, starting ComfyUI
  ipc-contract.cjs     single source of truth for IPC channels (preload + wiring tests read it)
  preload.cjs          renderer bridge, generated from the contract
  environment.cjs      layout detection and Python / Git resolution
  comfy-installer.cjs  from-scratch install engine (mirrored clone / venv / pip)
  custom-nodes-service.cjs  extension list / enable / update / install / uninstall
  git-meta.cjs         direct git metadata reads (HEAD / refs / pack idx, no spawn)
  env-service.cjs      pip package queries and operations
  backup-service.cjs   backup / restore / migrate
  model-path-service.cjs  extra_model_paths.yaml model-library manager
  package-manifest.cjs declarative package manifest validation & diff (pure functions)
  environments.cjs     multi-environment model (migration / expand / collapse / path sanitising)
  render-guard.cjs     GPU crash tiering and recovery state machine
  proxy-service.cjs    HTTP proxy (Chromium / env vars)
  update-service.cjs   launcher self-update (Releases check / SHA-256 / atomic replace)
  announcement-service.cjs  announcement fetch (multi-source + TTL)
  log-batcher.cjs      60ms log-stream batching
  log-sink.cjs         main-process console capture and file sink
  log-package-service.cjs  one-click diagnostic bundle
  stall-probe.cjs      event-loop stall probe
  cli.cjs              headless CLI (--wosai-cli, JSON + exit codes)
  net-fetch.cjs        main-process fetch honouring the session proxy
  hardware-stats.cjs   CPU / VRAM / memory / disk / GPU
  ps-bridge-service.cjs     WOSAI node install and update
  encoding.cjs         log decoding and character sanitising
  comfy-launch.cjs     launch arguments and environment builder
  comfy-probe.cjs      readiness probe (/system_stats + port ownership)
  comfy-stop.cjs       stop ComfyUI (identity-checked process termination)
  window-factory.cjs   main window creation and navigation guards
  window-state.cjs / tray.cjs  window state memory and tray
  ipc-index.cjs        single registration entry for all 18 IPC domains
  terminal-script.cjs  terminal script generator
  defaults.json        single source of default settings
  ipc/                 per-domain IPC handlers
components/         renderer pages
  Dashboard.tsx        dashboard
  Console.tsx          console (text export / diagnostic bundle)
  Versions.tsx         versions (kernel / extensions / store / safe upgrade)
  UpgradePanel.tsx     in-place rollback, source sync, frontend pin
  Workflows.tsx        workflow library (categories / import / API export)
  MaintenancePage.tsx  maintenance (environment / backup / models / model tools / package)
  ModelsPage.tsx       model-library manager
  ModelToolsPage.tsx   duplicates scan & metadata sidecars
  PackagePage.tsx      manifest preview & apply
  ResourcesPage.tsx    resources (WOSAI nodes)
  AppearancePage.tsx   appearance (six palettes + render compatibility + custom banner)
  Settings.tsx         settings (general / environment)
  EnvManager.tsx       multi-environment roster
  SetupWizard.tsx      ComfyUI install wizard
  BackgroundDock.tsx   floating background-task dock
  UpdateSection.tsx    launcher self-update section
  About.tsx            about
  AppChrome.tsx / AppSidebar.tsx / AppTitleBar.tsx / AppOverlays.tsx  shell (nav, title bar, overlays)
  (sub-components such as VersionRow / EnvMirrorPanel / EnvTaskLog / HardwareTile live beside their page)
hooks/              renderer state hooks (logs, environment, version switch, process control, render guard)
types/              TypeScript type groups re-exported from types.ts
styles/             style slices (tokens / base / components / animations) imported by index.css
services/           front-end services (themes, GitHub, mirrors, background tasks, error text)
scripts/            build, audit, test and release scripts
i18n/               zh/ · zh-TW/ · en/ (shell / settings / system groups)
public/             icon, logo, six theme banners, social & sponsor QR images
docs/               design documents and user manuals
```

---

## Known limitations

- Windows x64 only.
- Extension tasks are globally exclusive: while one clone is running, other extension operations report "a task is already running".
- `.vlauncher-trash/` (beside the launcher, not inside `custom_nodes`) only grows; uninstalled extensions must be restored or removed from it by hand.
- Interface language and theme live in `localStorage` (per installed instance) and do not travel with `launcher-settings.json` to another machine.

---

## License and credits

This project is licensed under the **GPL-3.0-only**. See [LICENSE](LICENSE).

- Includes [Electron](https://electronjs.org/) (MIT); the license copy is in [LICENSE.electron.txt](LICENSE.electron.txt).
- Icons come from [Lucide](https://lucide.dev/) (ISC); the GitHub mark on the About page is Octicons' `mark-github` (MIT).
- Traditional Chinese conversion uses [OpenCC JS](https://github.com/BYVoid/OpenCC-js) (Apache-2.0).

See [NOTICE.md](NOTICE.md) for the modification notice and third-party components, [SECURITY.md](SECURITY.md) for the security policy, and [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

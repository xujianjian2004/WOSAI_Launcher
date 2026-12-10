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

Six sidebar destinations plus two bottom entries:

| Destination | Purpose |
|---|---|
| **Dashboard** | Start ComfyUI in one click (CPU / GPU), six directory shortcuts, live hardware panel, current version and banner |
| **Console** | Live logs, export logs, clear (with undo), terminate process, one-click launch, open terminal |
| **Versions** | Three tabs: **Kernel** (Stable / Dev history and switching), **Extensions** (enable, update, switch tag, uninstall), **Store** (search and install from the official registry) |
| **Resources** | Recommended plugin: install and update WOSAI-ComfyUI for front-end enhancements such as themes, layout, wiring, favourites and highlighting |
| **Maintenance** | Two tabs: **Environment** (installed pip packages, mirror speed test), **Backup** (back up, restore, migrate) |
| **Settings** | Interface language, model sharing, launch arguments, environment, network |
| **Theme** | Six colour themes with matching banners, starting on Dusk Black; follows the Windows light/dark setting on request |
| **About** | Product info, social & sponsor links, user agreement |

### Highlights

**1. All three ComfyUI layouts are supported**
The launcher detects the install layout and picks the interpreter itself:

| Layout | Detected by | Python used |
|---|---|---|
| Desktop | `standalone-env/` or `ComfyUI/.comfy_environment` | `ComfyUI/.venv/Scripts/python.exe` (falls back to `standalone-env/python.exe`) |
| Portable | `python_embeded/` | `python_embeded/python.exe` (with `PYTHONHOME` injected) |
| Qiuye / HuiShi | `python/python.exe` (a full CPython, not embedded) | `python/python.exe` (**no** `PYTHONHOME` injected) |
| Custom | path you type in Settings | your path |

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
Frost White / Pine Green / Clear Sky Blue / Aurora Purple / Sunset Orange / Dusk Black, each with its own banner, ordered as a day running from morning to night. A fresh install starts on Dusk Black; picking **Follow system** hands the choice to Windows and switches between Dusk Black and Frost White as the desktop flips, without a restart. An explicit palette always ignores the system setting. Switching reveals the new palette with a circle that grows out of the card you clicked.

**7. Three languages**
Simplified Chinese / Traditional Chinese / English. The Traditional build is generated from the Simplified one with `npm run i18n:tw` (OpenCC), with a protected-terms table so brand words are never mistranslated.

**8. Configurable close action, with a system tray**
Closing the window offers **Quit / Minimize to tray / Cancel**, with a "Remember my choice" option that skips the prompt on later closes. When minimized the app lives in the system tray: a single click restores the window, the right-click menu has "Show window / Quit"; the tray icon is created on the first minimize and removed on quit.

**9. Liquid-glass overlays and motion**
Dialogs, popovers and toasts float over the content with a frosted liquid-glass backdrop. Switching sidebar pages slides the highlight indicator to the current item while the page rises and fades in, and a theme change reveals the new palette with a circle growing out of the card you clicked.

---

## Screenshots

<div align="center">

| Dashboard | Console |
|:---:|:---:|
| <img src="docs/images/启动.webp" width="480" alt="Dashboard: one-click launch, six directory shortcuts and the live hardware panel"> | <img src="docs/images/控制台.webp" width="480" alt="Console: live logs, export, clear with undo, terminate process, one-click launch"> |
| <img src="docs/images/稳定版本.webp" width="480" alt="Versions · Kernel: Stable branch commit history and switching"> | <img src="docs/images/开发版本.webp" width="480" alt="Versions · Dev: Dev branch commit history and switching"> |
| <img src="docs/images/插件.webp" width="480" alt="Versions · Extensions: enable, update, switch tag and uninstall installed extensions"> | <img src="docs/images/安装插件.webp" width="480" alt="Versions · Store: search and install from the official registry"> |
| <img src="docs/images/资源.webp" width="480" alt="Resources: install and update the recommended WOSAI-ComfyUI"> | <img src="docs/images/维护.webp" width="480" alt="Maintenance · Environment: installed pip packages and mirror speed test"> |
| <img src="docs/images/备份.webp" width="480" alt="Maintenance · Backup: back up, restore and migrate"> | <img src="docs/images/设置.webp" width="480" alt="Settings: interface language, model sharing, launch arguments, environment and network"> |
| <img src="docs/images/主题.webp" width="480" alt="Theme: six colour themes with matching banners"> | <img src="docs/images/关于.webp" width="480" alt="About: product info, social & sponsor links and the user agreement"> |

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
└── WOSAI_Launcher_1.0.0_windows_x64.exe
```

You can also put it elsewhere and set the absolute path under **Settings → Environment → ComfyUI install directory**. [INSTALL.txt](INSTALL.txt) ships next to the executable with the same short version of these steps.

### 3. Run

Double-click `WOSAI_Launcher_1.0.0_windows_x64.exe`. On first launch the environment, Python and Git are detected; then pick **GPU** or **CPU** on the dashboard and start.

---

## Usage

- **Dashboard**: the banner carries the product title; the six shortcut tiles open the root directory, custom nodes, input, output, workflows and models; the footer shows the current ComfyUI version, the CPU/GPU switch, the start button and the status. The hardware panel shows VRAM, memory and processor load as three gauges, and lists disk usage plus the GPU model, temperature, power draw and driver, live.
- **Console**: exporting logs opens a confirmation dialog and then the system save dialog; a cleared log can be undone within 8 seconds. "Terminate process / One-click launch" carry text, while "open terminal / clear" are icon-only.
- **Versions → Extensions**: columns are Enabled / Extension / Repository / Version / Updated / Actions, and the dividers can be dragged to resize them; extensions with new commits float to the top under an "Updates available (N)" header; **Latest** is grey and not clickable and only turns into a red **Update** when a new commit is detected; "Update all" carries a count badge and its icon spins while the batch runs.
- **Maintenance → Environment**: the search box filters the installed packages; picking a mirror in the dropdown applies it immediately and the speed test reports the latency of every source.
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
npm test                      # the whole suite: 96 tests
node --test scripts/*.test.cjs  # same thing
```

| Test file | Covers |
|---|---|
| `encoding.test.cjs` | Log decoding, ANSI stripping, emoji / control-character sanitising |
| `environment.test.cjs` | Layout detection and Python / Git resolution for all four layouts |
| `custom-nodes-service.test.cjs` | Listing, enabling, updating, uninstalling, path-escape guards |
| `ps-bridge-service.test.cjs` | WOSAI-ComfyUI install, adoption of manual installs, verification, ZIP extraction |
| `env-service.test.cjs` | pip operations, version lookup, requirements parsing |
| `backup-service.test.cjs` | Backup / restore / migrate and the pre-checks |
| `hardware-stats.test.cjs` | Hardware sampling and degradation |
| `theme-contrast.test.cjs` | Contrast, chroma and gold/orange separation for all six themes |
| `tailwind-theme.test.cjs` | Theme tokens must resolve per element (guards against a frozen `@theme`) |
| `lucide-icons.test.cjs` | Every lucide icon name exists in the installed version |
| `security-audit.test.cjs` | Source and history scanning rules |
| `license.test.cjs` | The GPL text and the install guide ship with every release |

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

The release policy requires a new numeric `major.minor.patch` version that does not collide with an existing tag; rebuilding the same version is refused.

---

## Tech stack

| | Version |
|---|---|
| Electron | 45.6.0 (Chromium 156) |
| React / React DOM | 19.3.1 |
| TypeScript | 5.9.3 |
| Vite | 8.4.1 |
| Tailwind CSS | 4.3.5 (`@theme inline`) |
| electron-builder | 26.18.0 |

The batch plan, the breakages hit and the acceptance data for the stack upgrade are recorded in [docs/TechStackUpgrade_202612.md](docs/TechStackUpgrade_202612.md).

---

## Project layout

```text
electron/            main process (CommonJS)
  main.cjs             window, IPC registration, starting ComfyUI
  preload.cjs          renderer bridge
  environment.cjs      layout detection and Python / Git resolution
  custom-nodes-service.cjs  extension list / enable / update / install / uninstall
  env-service.cjs      pip package queries and operations
  backup-service.cjs   backup / restore / migrate
  hardware-stats.cjs   CPU / VRAM / memory / disk / GPU
  ps-bridge-service.cjs     WOSAI node install and update
  encoding.cjs         log decoding and character sanitising
components/         renderer pages
  Dashboard.tsx        dashboard
  Console.tsx          console
  Versions.tsx         versions (kernel / extensions / store)
  MaintenancePage.tsx  maintenance (environment / backup)
  ResourcesPage.tsx    resources (WOSAI nodes)
  AppearancePage.tsx   theme
  About.tsx            about
services/           front-end services (themes, GitHub, mirrors, error text)
scripts/            build, audit, test and release scripts
i18n/               zh.json / zh-TW.json / en.json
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

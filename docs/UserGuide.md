# WOSAI Launcher User Manual

[English](UserGuide.md) | [中文](UserGuide_CN.md)

This manual follows the order of the sidebar in the launcher, providing a detailed introduction to the functions and operations of each page.

The sidebar holds seven main pages plus two entries at the bottom (Appearance / About):

| #   | Page                             | Purpose                                                                                                                                                         |
| --- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | [▶️ Dashboard](#1-dashboard)     | Start ComfyUI, watch the hardware                                                                                                                               |
| 2   | [🖥️ Console](#2-console)         | Live logs, export & diagnostic bundle, process control                                                                                                          |
| 3   | [📚 Versions](#3-versions)       | Kernel history, installed extensions, extension store, safe upgrade                                                                                             |
| 4   | [📦 Resources](#4-resources)     | Recommended plugin: install and update WOSAI-ComfyUI                                                                                                            |
| 5   | [🗂️ Workflows](#5-workflows)     | Workflow categories, import, API export, missing-node check                                                                                                     |
| 6   | [🧰 Maintenance](#6-maintenance) | Python packages, backup, model library, model tools, package manifests                                                                                          |
| 7   | [⚙️ Settings](#7-settings)       | General (language / mirrors / GitHub token / sharing / proxy / hotkeys / close behaviour / settings export-import) and Environment (roster / paths / arguments) |
| —   | [🎨 Appearance](#8-appearance)   | Six colour themes, dashboard quick strip, custom banner, render compatibility                                                                                   |
| —   | [ℹ️ About](#9-about)             | Product info, update check, social & sponsor links, legal notice                                                                                                |

---

## 1. ▶️ Dashboard

The homepage of the launcher, used for daily basic operations.

### Core Features

- **Status Monitoring**: Displays the current status (`Stopped`, `Starting`, `Running`, `Stopping`) in the bottom right corner.
- **Mode Switching**:
    - **CPU**: Uses only CPU for computation, suitable for environments without a dedicated GPU (slower).
    - **GPU**: Uses NVIDIA GPU acceleration, recommended mode.
    - The mode is remembered between launches and cannot be changed while ComfyUI is running.
- **One-Click Start/Stop**: Click the large play button in the bottom right corner to start ComfyUI; click it again to stop it.
- **Quick Directories**: Six tiles open the ComfyUI root, `custom_nodes`, `input`, `output`, the user workflow folder and `models`.
- **Hardware Panel**: VRAM, memory and processor load shown as three live gauges, plus disk usage and every GPU (multi-GPU / eGPU cards are listed individually: NVIDIA shows live VRAM, temperature, power and driver, AMD / Intel show model, VRAM and driver). The memory tile names the installed DIMM model and spec, and each drive carries an SSD / HDD / USB badge (hover for model and bus).
- **Version Footer**: The launcher version and the currently checked-out ComfyUI commit, with its date. **Clicking the commit jumps to the Versions page**, landing on the Stable / Dev list the commit belongs to.

### Operation Demo

1.  Confirm the mode is set to **GPU** (if you have an NVIDIA card).
2.  Click the green **Play Button**.
3.  The status changes to "Starting", then "Running", and ComfyUI is then reachable in the browser.

> ![Dashboard Screenshot](images/启动.webp)

---

## 2. 🖥️ Console

A place to view background logs, used for troubleshooting and advanced operations.

### Core Features

- **Log Output**: Real-time display of Python console output from the ComfyUI backend. If generation errors or missing nodes will be shown here (in red text).
- **Start / Stop**: Launch ComfyUI or terminate the running process from this page.
- **Open Terminal**: Click the "Open Terminal" button to open an independent CMD window. This window is pre-configured with Python and Git environment variables, allowing you to directly run commands like `pip install package_name` to install missing dependencies.
- **Export Logs**: The confirmation dialog offers two outputs — **export text (.txt)** for the plain log, or **build a diagnostic bundle (.zip)**: settings, environment info, render-guard state, the stall-probe log and the live console buffer, saved to the Desktop by default and ready to attach to a bug report.
- **Clear Logs**: Clears the current screen display. The previous buffer can be restored with **Undo** in the bottom-left corner within 8 seconds.
- **Port strip**: a slim line under the header shows who owns the ComfyUI port (process + PID), ends it after a two-step confirm, and re-checks on demand. At launch a busy port steps upward automatically and names the owners in the log.

> ![Console Overview](images/控制台.webp)

---

## 3. 📚 Versions

Four tabs: the ComfyUI kernel history, the extensions you already have, the extension store, and safe upgrade.

### 3.1 Kernel

- **Branch Switching**: Toggle between `Stable` and `Dev` (Development) branches via the top tabs.
- **Version List**: Displays the Git commit history, including update messages and dates. The list loads in pages.
- **Current Version**: The header shows the remote address, the current branch and the active commit.
- **Switch Version**: Click the **"Switch"** button next to any historical version and confirm. The launcher runs the Git commands to roll the kernel back or forward, then installs the dependencies for the detected layout.
- **GitHub Proxy**: Toggle in the top right corner. If you experience slow downloads in mainland China, please **enable** the proxy to use a mirror source for acceleration.

> ![Stable Version List](images/稳定版本.webp)
> ![Dev Version List](images/开发版本.webp)

### 3.2 Extensions (installed)

- **Columns**: Enabled / Extension / Repository / Version / Updated / Actions. The repository link opens the repo; hovering the version id shows that commit's message; drag a header divider to rebalance the columns, double-click it to reset.
- **Pending updates on top**: Extensions with new commits float to the top under a "Updates available (N)" header, newest first.
- **Enable / Disable**: The switch in each row renames the folder with a `.disabled` suffix. Nothing is deleted, so disabling is always reversible.
- **Update**: Rows default to a grey, non-clickable **Latest**; only a repository with new commits turns into a red **Update** that upgrades on click. The same "Latest" label is shown while the check is still running.
- **Update All**: Updates every pending extension, one repository at a time; the button icon spins while it runs and the badge counts what is pending.
- **Dependencies**: Reads each extension's `requirements.txt`, compares it against the packages installed in the environment and offers to install what is missing.
- **Tags**: Switch to another version tag of the extension.
- **Uninstall**: Moves the folder into `.vlauncher-trash/` next to the launcher, outside `custom_nodes`, so ComfyUI never loads it and it can still be restored by hand.

> ![Installed Extensions](images/插件.webp)

### 3.3 Install (store)

- Searches the official extension registry (`api.comfy.org`).
- Enter a repository URL directly to install a plugin that is not in the registry.
- The install progress is reported as a percentage.

> ![Extension Store](images/安装插件.webp)

### 3.4 Safe Upgrade

- **In-place kernel upgrade**: snapshots the current commit and a `pip freeze` manifest first, then fetch / checkout / install dependencies; any failed step rolls the environment back automatically and the report says exactly what was restored (with the snapshot path for manual recovery).
- **Source package sync**: for installs without a `.git` — downloads the official source zip and overwrites source files only; custom_nodes, models, user data and git history are never touched.
- **Frontend pin**: list, pin and roll back the ComfyUI web frontend (`comfyui-frontend-package`) independently of the kernel; the last 10 pins are kept as history.

> ![Safe Upgrade](images/安全升级.webp)

---

## 4. 📦 Resources

**Recommended plugin**: install and update [WOSAI-ComfyUI](https://github.com/xujianjian2004/WOSAI-ComfyUI), which adds front-end enhancements such as themes, layout, wiring, favourites and highlighting. See the [installation guide](WOSAIInstallation.md).

- **Directory**: The detected `custom_nodes/WOSAI-ComfyUI` path. It is read-only; the launcher decides where the node goes.
- **Install / Update**: Downloads the newest commit of the public `main` branch, installs the Python dependencies and verifies that the nodes register.
- **Adoption**: If a copy was installed by hand (through Git or a node manager), installing replaces it with the official build and keeps the old folder as a backup.
- **Restart**: After a successful install or update, restart ComfyUI and refresh the browser with Ctrl+F5.

> ![Resources Page](images/资源.webp)

---

## 5. 🗂️ Workflows

Central management of your ComfyUI user workflows under `user/default/workflows` — **subfolders are categories**.

- **Categories & list**: filter by category, sorted by modification time; `.json` files are parsed, `.png` workflows are listed for ComfyUI to open.
- **Import / rename / delete**: import dedups names; deletion goes to the Recycle Bin; every path is traversal-guarded.
- **API export**: one click converts graph JSON to API format (`*.api.json`); exact widget naming when ComfyUI runs (via `/object_info`), honest approximation counts otherwise.
- **Missing-node check**: per-workflow comparison against the live node list, red badge with the count (requires ComfyUI running).

> ![Workflows Page](images/工作流.webp)

---

## 6. 🧰 Maintenance

Five tabs: the Python environment, its backups, the model library, model tools and package manifests. Long jobs (backup, pip installs, extension installs, manifest apply, the install wizard) surface a progress dock in the bottom-right corner — it appears only after you trigger a job and can be dismissed once done.

### 6.1 Environment

- **Package list**: Every package installed in the detected environment, searchable and filterable.
- **Install / Upgrade**: Enter a package name, pick a version from the index and install. The index is queried directly, so it is faster than asking pip.
- **Install .whl / from source**: Install a local wheel file or a source directory.
- **Uninstall**: Removes a package. Other packages may depend on it, so ComfyUI can fail to start afterwards.
- **Conflict check**: Runs `pip check` and reports the number of broken requirements.
- **Export / Import List**: Write the current package set to a `requirements.txt` and restore it later.
- **Mirror speed test**: Benchmarks the PyPI mirrors and applies the chosen one immediately.
- **Task log**: Every operation streams its output into the log panel; long jobs can be cancelled.

> ![Environment Page](images/维护.webp)

### 6.2 Backup

- **Three modes**: **Backup** copies the environment elsewhere, **Restore** overwrites the environment from a backup, **Migrate** copies it to a new location without deleting the original.
- **Pre-checks**: The launcher measures the environment size, the file count and the free space on the target drive before copying, and warns when the space is tight.
- **Safety backup**: A restore first saves the current environment next to it as `<env>.bak-<timestamp>`, so a bad restore can be undone.
- **Progress and cancel**: The copy reports progress and can be stopped mid-way; already-copied files stay in the target.
- **History**: The last backup / restore / migrate runs are listed and can be reopened.

> ![Backup Page](images/备份.webp)

### 6.3 Models

- **Multiple directories**: add any number of external model folders, enable / disable / remove them; everything is written into ComfyUI's `extra_model_paths.yaml`.
- **Auto-discovery**: point it at an SD-WebUI-style folder (`models/Stable-diffusion`, `models/Lora`, …) and the layout is recognised and mapped onto ComfyUI's categories.
- **Safety**: only files carrying the `# Managed by WOSAI` marker are owned by the launcher; a hand-maintained `extra_model_paths.yaml` triggers an explicit overwrite confirmation.

> ![Models Page](images/模型库.webp)

### 6.4 Model Tools

- **Duplicate cleanup**: files are bucketed by size first; only same-size candidates are streamed through SHA-256. Groups are shown with the first file kept by default; deletion is two-step confirmed and goes to the Recycle Bin (stale sidecars travel with the model).
- **Model metadata**: search Civitai / HuggingFace / ModelScope by model name; Civitai candidates expose trigger words, versions and file hashes; one click saves a `<model>.wosai.json` sidecar next to the file.

> ![Model Tools](images/模型工具.webp)

### 6.5 Package

- **Declarative updates**: paste a manifest JSON published by a creator (core / plugin / model / dependency targets with checksums), **preview** the diff against this machine, then **apply**.
- **Honest execution**: plugins and pip dependencies run automatically (ComfyUI must be stopped before applying); core and model steps come with explicit manual guidance; frozen packages such as torch are never auto-upgraded.
- **Integrity**: canonical SHA-256 validation — malformed fields or hash mismatches fail at the preview and apply stages.

> ![Package Page](images/整合包.webp)

---

## 7. ⚙️ Settings

Two tabs (General / Environment), each fitting one screen; the page remembers the tab you last used.

### 7.1 General

- **Interface language**: Simplified Chinese / Traditional Chinese / English as three cards — one click applies immediately.
- **Network**:
    - **Git mirror**: speeds up version switching and the PS node download.
    - **PyPI mirror**: speeds up pip installs.
    - **HuggingFace mirror**: speeds up model and dataset downloads.
- **Model Sharing (Model Symlink)**:
    - **Scenario**: several ComfyUI installs without redownloading gigabytes of models.
    - **Action**: enter the shared model folder and click "Link"; the launcher creates a symbolic link so the current ComfyUI reads the shared models directly.
- **HTTP(S) proxy**: a local proxy address (e.g. `http://127.0.0.1:7890`) routes Chromium's own requests, the pip / HuggingFace environment variables and git subprocesses through it at once.
- **GitHub token**: raises the API limit to 5000/h so the version list never freezes on anonymous throttling; a built-in Test button verifies it.
- **Operation habits**: global hotkeys (show/hide window, start/stop ComfyUI — click the field and press a combo) and the remembered close behaviour (ask / tray / quit).
- **Settings portability**: export / import preferences as one JSON (whitelisted network, launch-arg and hotkey fields; never the environment roster or machine paths).

### 7.2 Environment

- **Multi-environment roster**: keep several ComfyUI + Python combinations; the starred one is active. Add / rename / remove here, or switch any time from the title-bar switcher (disabled while ComfyUI runs).
- **Path editing**: the ComfyUI directory and the Python / Git overrides below apply to the starred environment only. Leave empty to auto-detect; desktop installs can be pointed at `D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI`.
- **Detection**: the detected layout, ComfyUI directory, Python and Git are shown read-only, with a button to re-detect.
- **Launch Arguments**: custom flags such as `--enable-manager`, `--port 8888`, `--preview-method auto`.

> ![Settings Screenshot](images/设置.webp)
> ![Settings · Environment](images/设置_环境.webp)

---

## 8. 🎨 Appearance

Six colour themes, each with its own banner, laid out in a single row; the tiles are accent-forward, showing a tall brand swatch.

- **Dashboard quick strip**: the top-right corner of the dashboard hero parks a pill showing the current palette; click it to unfold six dots to the left (hover for names) and click a dot to switch. Clicking outside, pressing Esc or tabbing away folds it back.

- One full-dark palette — **Dusk Black** — plus five light-paper palettes that carry their accent: **Frost White** / **Pine Green** / **Aurora Purple** / **Sunset Orange** / **Glacier Cyan**.
- A fresh install starts on **Dusk Black**.
- **One click applies**: the palette and the banner reveal as a circle growing out of the card you clicked; re-clicking the active card is a no-op.
- The banner and every surface (title bar, rail, content area) always switch together.
- **Custom banner**: hovering the dashboard hero reveals "Change wallpaper / Restore theme banner" at the bottom-right (plus a "Custom" badge while a custom banner is active); picking a local image (PNG / JPEG / WEBP, ≤4 MB) opens a **crop dialog** — the frame is the final banner ratio (2010:720), with drag-to-pan, wheel / slider zoom (1–4×) and rule-of-thirds guides. Nothing lands until you hit Apply; Cancel keeps the theme banner. "Restore theme banner" is always available, and successful actions are confirmed with a red check note.
- **Render compatibility**: auto / compat / safe. On a GPU or driver failure the launcher steps down automatically and climbs back after clean runs; you can also pin a mode here. Changing the render mode takes effect after a restart.

> ![Appearance Page](images/主题.webp)

---

## 9. ℹ️ About

Product information and links.

- **Publisher**: WOSAI STUDIO ｜ 穿山阅海, with a "repository" GitHub link.
- **Social & sponsor links**: a row of five cards — Bilibili (@穿山阅海), QQ group, WeChat, Xiaohongshu and Sponsor. Hovering a card previews its QR code; clicking opens a centered lightbox. Bilibili and Xiaohongshu open their profile pages. The sponsor card is a composite QR, shown in full in the viewport-capped lightbox with square corners.
- **Legal notice**: The full legal notice fits on one screen and is readable without scrolling.

> ![About Page](images/关于.webp)

---

## Appendix: Closing the window and the system tray

Clicking the window's close button opens a "choose how to close" dialog: **Quit / Minimize to tray / Cancel**, with a "Remember this action" checkbox that skips the prompt on later closes.

- **Quit**: ends the launcher process and stops a running ComfyUI when needed.
- **Minimize to tray**: hides the window and keeps a tray icon in the notification area; a single click restores the window, and the right-click menu has "Show window / Quit". The tray icon is created on the first minimize and removed on quit.
- **Cancel**: stays put and does nothing.

# WOSAI Launcher User Manual

[English](UserGuide.md) | [中文](UserGuide_CN.md)

This manual follows the order of the sidebar in the launcher, providing a detailed introduction to the functions and operations of each page.

The launcher has six pages in the sidebar and two entries at the bottom:

| # | Page | Purpose |
|---|---|---|
| 1 | [▶️ Dashboard](#1-dashboard) | Start ComfyUI, watch the hardware |
| 2 | [🖥️ Console](#2-console) | Live logs and process control |
| 3 | [📚 Versions](#3-versions) | Kernel history, installed extensions, extension store |
| 4 | [📦 Resources](#4-resources) | Recommended plugin: install and update WOSAI-ComfyUI |
| 5 | [🧰 Maintenance](#5-maintenance) | Python packages, environment backup |
| 6 | [⚙️ Settings](#6-settings) | Language, model sharing, arguments, environment, network |
| — | [🎨 Theme](#7-theme) | Six colour themes |
| — | [ℹ️ About](#8-about) | Product info, social & sponsor links, user agreement |

---

## 1. ▶️ Dashboard
The homepage of the launcher, used for daily basic operations.

### Core Features
*   **Status Monitoring**: Displays the current status (`Stopped`, `Starting`, `Running`, `Stopping`) in the bottom right corner.
*   **Mode Switching**:
    *   **CPU**: Uses only CPU for computation, suitable for environments without a dedicated GPU (slower).
    *   **GPU**: Uses NVIDIA GPU acceleration, recommended mode.
    *   The mode is remembered between launches and cannot be changed while ComfyUI is running.
*   **One-Click Start/Stop**: Click the large play button in the bottom right corner to start ComfyUI; click it again to stop it.
*   **Quick Directories**: Six tiles open the ComfyUI root, `custom_nodes`, `input`, `output`, the user workflow folder and `models`.
*   **Hardware Panel**: VRAM, memory and processor load shown as three live gauges, plus disk usage and GPU temperature / power / driver.
*   **Version Footer**: The launcher version and the currently checked-out ComfyUI commit, with its date.

### Operation Demo
1.  Confirm the mode is set to **GPU** (if you have an NVIDIA card).
2.  Click the green **Play Button**.
3.  The status changes to "Starting", then "Running", and the browser will automatically open the ComfyUI interface.

> ![Dashboard Screenshot](images/启动.webp)

---

## 2. 🖥️ Console
A place to view background logs, used for troubleshooting and advanced operations.

### Core Features
*   **Log Output**: Real-time display of Python console output from the ComfyUI backend. If generation errors or missing nodes will be shown here (in red text).
*   **Start / Stop**: Launch ComfyUI or terminate the running process from this page.
*   **Open Terminal**: Click the "Open Terminal" button to open an independent CMD window. This window is pre-configured with Python and Git environment variables, allowing you to directly run commands like `pip install package_name` to install missing dependencies.
*   **Export Logs**: Save the current output to a `.txt` file. A confirmation dialog shows how many lines will be written before the system save dialog opens.
*   **Clear Logs**: Clears the current screen display. The previous buffer can be restored with **Undo** in the bottom-left corner within 8 seconds.

> ![Console Overview](images/控制台.webp)

---

## 3. 📚 Versions
Three tabs: the ComfyUI kernel history, the extensions you already have, and the extension store.

### 3.1 Kernel
*   **Branch Switching**: Toggle between `Stable` and `Dev` (Development) branches via the top tabs.
*   **Version List**: Displays the Git commit history, including update messages and dates. The list loads in pages.
*   **Current Version**: The header shows the remote address, the current branch and the active commit.
*   **Switch Version**: Click the **"Switch"** button next to any historical version and confirm. The launcher runs the Git commands to roll the kernel back or forward, then installs the dependencies for the detected layout.
*   **GitHub Proxy**: Toggle in the top right corner. If you experience slow downloads in mainland China, please **enable** the proxy to use a mirror source for acceleration.

> ![Stable Version List](images/稳定版本.webp)
> ![Dev Version List](images/开发版本.webp)

### 3.2 Extensions (installed)
*   **Columns**: Enabled / Extension / Repository / Version / Updated / Actions. The repository link opens the repo; hovering the version id shows that commit's message; drag a header divider to rebalance the columns, double-click it to reset.
*   **Pending updates on top**: Extensions with new commits float to the top under a "Updates available (N)" header, newest first.
*   **Enable / Disable**: The switch in each row renames the folder with a `.disabled` suffix. Nothing is deleted, so disabling is always reversible.
*   **Update**: Rows default to a grey, non-clickable **Latest**; only a repository with new commits turns into a red **Update** that upgrades on click. The same "Latest" label is shown while the check is still running.
*   **Update All**: Updates every pending extension, one repository at a time; the button icon spins while it runs and the badge counts what is pending.
*   **Dependencies**: Reads each extension's `requirements.txt`, compares it against the packages installed in the environment and offers to install what is missing.
*   **Tags**: Switch to another version tag of the extension.
*   **Uninstall**: Moves the folder into `.vlauncher-trash/` next to the launcher, outside `custom_nodes`, so ComfyUI never loads it and it can still be restored by hand.

> ![Installed Extensions](images/插件.webp)

### 3.3 Install (store)
*   Searches the official extension registry (`api.comfy.org`).
*   Enter a repository URL directly to install a plugin that is not in the registry.
*   The install progress is reported as a percentage.

> ![Extension Store](images/安装插件.webp)

---

## 4. 📦 Resources
**Recommended plugin**: install and update [WOSAI-ComfyUI](https://github.com/xujianjian2004/WOSAI-ComfyUI), which adds front-end enhancements such as themes, layout, wiring, favourites and highlighting. See the [installation guide](WOSAIInstallation.md).

*   **Directory**: The detected `custom_nodes/WOSAI-ComfyUI` path. It is read-only; the launcher decides where the node goes.
*   **Install / Update**: Downloads the newest commit of the public `main` branch, installs the Python dependencies and verifies that the nodes register.
*   **Adoption**: If a copy was installed by hand (through Git or a node manager), installing replaces it with the official build and keeps the old folder as a backup.
*   **Restart**: After a successful install or update, restart ComfyUI and refresh the browser with Ctrl+F5.

> ![Resources Page](images/资源.webp)

---

## 5. 🧰 Maintenance
Two tabs: the Python environment and its backups.

### 5.1 Environment
*   **Package list**: Every package installed in the detected environment, searchable and filterable.
*   **Install / Upgrade**: Enter a package name, pick a version from the index and install. The index is queried directly, so it is faster than asking pip.
*   **Install .whl / from source**: Install a local wheel file or a source directory.
*   **Uninstall**: Removes a package. Other packages may depend on it, so ComfyUI can fail to start afterwards.
*   **Conflict check**: Runs `pip check` and reports the number of broken requirements.
*   **Export / Import List**: Write the current package set to a `requirements.txt` and restore it later.
*   **Mirror speed test**: Benchmarks the PyPI mirrors and applies the chosen one immediately.
*   **Task log**: Every operation streams its output into the log panel; long jobs can be cancelled.

> ![Environment Page](images/维护.webp)

### 5.2 Backup
*   **Three modes**: **Backup** copies the environment elsewhere, **Restore** overwrites the environment from a backup, **Migrate** copies it to a new location without deleting the original.
*   **Pre-checks**: The launcher measures the environment size, the file count and the free space on the target drive before copying, and warns when the space is tight.
*   **Safety backup**: A restore first saves the current environment next to it as `<env>.bak-<timestamp>`, so a bad restore can be undone.
*   **Progress and cancel**: The copy reports progress and can be stopped mid-way; already-copied files stay in the target.
*   **History**: The last backup / restore / migrate runs are listed and can be reopened.

> ![Backup Page](images/备份.webp)

---

## 6. ⚙️ Settings
Global configuration and environment management.

*   **Interface language**: Simplified Chinese / Traditional Chinese / English. The choice applies immediately.
*   **Model Sharing (Model Symlink)**:
    *   **Scenario**: If you have multiple ComfyUI packages and don't want to redownload gigabytes of models.
    *   **Action**: Enter the path of your shared model folder and click "Link". The launcher creates a symbolic link, allowing the current ComfyUI to read the shared models directly.
*   **Launch Arguments**:
    *   Enter custom commands, such as `--enable-manager` (enable manager), `--port 8888` (change port), `--preview-method auto` (preview mode).
*   **Environment Settings**:
    *   **ComfyUI Install Directory**: Leave empty to auto-detect. Desktop installs can be pointed at `D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI`.
    *   **Detection**: The detected layout, ComfyUI directory, Python and Git are shown read-only, with a button to re-detect.
    *   **Python / Git Overrides**: If you prefer not to use the portable package's built-in environment, specify the paths to your local `Python.exe` and `Git.exe` here.
*   **Network Settings**:
    *   **Git mirror**: Speeds up version switching and the PS node download.
    *   **PyPI mirror**: Speeds up the installation of Python dependency packages (pip).
    *   **HuggingFace mirror**: Speeds up the download of AI models and datasets.

> ![Settings Screenshot](images/设置.webp)

---

## 7. 🎨 Theme
Six colour themes, each with its own banner.

*   **Frost White** / **Pine Green** / **Clear Sky Blue** / **Aurora Purple** / **Sunset Orange** / **Dusk Black**: ordered as one day, from morning to night.
*   A fresh install starts on **Dusk Black**.
*   **Follow system** hands the choice to Windows: Dusk Black on a dark desktop, Frost White on a light one, switching as the setting changes and without a restart. Picking a specific card ignores the system again.
*   Click a theme card to apply it. The new palette is revealed with a circle that grows out of the card you clicked.
*   The banner changes with the theme.

> ![Theme Page](images/主题.webp)

---

## 8. ℹ️ About
Product information and links.

*   **Publisher**: WOSAI STUDIO ｜ 穿山阅海, with a "repository" GitHub link.
*   **Social & sponsor links**: a row of five cards — Bilibili (@穿山阅海), QQ group, WeChat, Xiaohongshu and Sponsor. Hovering a card previews its QR code; clicking opens a centered lightbox. Bilibili and Xiaohongshu open their profile pages. The sponsor card is a composite QR, shown in full in the viewport-capped lightbox with square corners.
*   **User Agreement**: The full agreement fits on one screen and is readable without scrolling.

> ![About Page](images/关于.webp)

---

## Appendix: Closing the window and the system tray

Clicking the window's close button opens a "choose how to close" dialog: **Quit / Minimize to tray / Cancel**, with a "Remember this action" checkbox that skips the prompt on later closes.

*   **Quit**: ends the launcher process and stops a running ComfyUI when needed.
*   **Minimize to tray**: hides the window and keeps a tray icon in the notification area; a single click restores the window, and the right-click menu has "Show window / Quit". The tray icon is created on the first minimize and removed on quit.
*   **Cancel**: stays put and does nothing.

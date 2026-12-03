# Notices / 声明

## License / 许可证

WOSAI Launcher is licensed under the GNU General Public License v3.0 only (`GPL-3.0-only`). See [LICENSE](./LICENSE)

WOSAI Launcher 使用 GNU General Public License v3.0 only (`GPL-3.0-only`) 授权。详情请见 [LICENSE](./LICENSE)。

## Modification Notice / 修改说明

This project contains modifications by WOSAI STUDIO.

本项目包含 WOSAI STUDIO 的修改内容。

Modified date / 修改日期: 2026-12-02

Major changes / 主要修改:

- Rebuilt the interface on React 19, Vite 8 and Tailwind CSS 4, with six interchangeable colour themes.
- Split the sidebar into Dashboard, Console, Versions, Resources, Maintenance and Settings, plus Appearance and About.
- Added extension management: install from the official registry, update, switch tags, uninstall, and a dependency health check.
- Added Python environment management: package list, install / upgrade / uninstall, conflict check, requirements export and import, and mirror benchmarking.
- Added environment backup, restore and migration with pre-checks, progress and cancellation.
- Added PS Bridge node installation and update, including adoption of a manually installed copy.
- Replaced the homepage announcement strip with a bundled per-theme banner.
- Added public-source packaging hygiene, release verification and security documentation.

## Source Availability / 源码提供

Release binaries or ZIP packages should be accompanied by the corresponding source code for the exact release tag or commit.

发布 EXE 或 ZIP 时，应同时提供该发布版本对应 tag 或 commit 的完整源码。

## Third-Party Plugin Notice / 第三方插件说明

The launcher installs ComfyUI PS Bridge Nodes from the public repository `https://github.com/AIGCTV/comfyui-ps-bridge-nodes` at the user's request. That plugin is not licensed by this repository and is not bundled in a release. If a release bundles that plugin or a modified copy of it, confirm and follow the plugin's own license and any required author permissions first.

启动器会按用户操作从公开仓库 `https://github.com/AIGCTV/comfyui-ps-bridge-nodes` 安装 ComfyUI PS Bridge Nodes。该插件不由本仓库授权，也不会随发布包一起打包。如果发布包中直接打包该插件或其修改版，请先确认并遵守插件自身许可证以及可能需要的原作者授权。

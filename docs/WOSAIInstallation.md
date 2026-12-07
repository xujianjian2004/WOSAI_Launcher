# WOSAI-ComfyUI 推荐安装插件 / Recommended plugin

## 使用

在**资源**页找到 **推荐安装插件**。该插件为 ComfyUI 前端提供配色、布局、连线、收藏、高亮等增强能力。启动器自动识别当前便携包，安装位置为：

```text
ComfyUI/custom_nodes/WOSAI-ComfyUI
```

1. 关闭 ComfyUI，点击“重新检查”。
2. 点击“安装节点”；已由启动器安装过的节点显示“更新节点”。
3. 等待下载、依赖安装和节点注册验证完成。
4. 重启 ComfyUI，浏览器按 Ctrl+F5 刷新。

安装来源固定为 [公开仓库 main](https://github.com/xujianjian2004/WOSAI-ComfyUI)。每次先解析提交号，再下载该提交的源码 ZIP。版本号相同而提交号不同，仍会更新。此功能不依赖 GitHub Release 或本地 Git。

节点版本与启动器版本独立编号：节点版本取自仓库 `pyproject.toml`，与启动器的版本号无关。

## 环境和网络

- 使用设置页指定的 Python；留空则按识别到的环境类型解析（桌面版虚拟环境 / 桌面版 standalone-env / 便携版 `python_embeded` / 秋枼・绘世内置 Python）。
- 要求 Python 3.9 以上；安装依赖后导入包并检查 `NODE_CLASS_MAPPINGS`，确认节点确实注册成功。
- 不自动升级 ComfyUI。
- 下载源码沿用 GitHub 镜像设置；查询最新提交仍访问 GitHub API。依赖安装沿用 PyPI 镜像设置。
- 错误详情保留在资源页，完整子进程输出写入启动器控制台。

## 旧安装和用户数据

- 仅检查目标 `WOSAI-ComfyUI` 目录；未安装时提示安装。其它插件目录（包括旧的 PS 节点）互不影响。
- 目标目录若是手动安装的副本（`pyproject.toml` 中的项目名为 `WOSAI-ComfyUI`），启动器会**接管**它：安装时用官方版本替换，旧目录完整保留在该次操作的备份路径中。
- 其它内容的目录一律不动，需人工处理。
- 已管理的源码被修改或删除时，不覆盖用户修改。请手动保存修改后处理该目录，再执行全新安装。
- 正常更新保留用户新增文件、运行数据及空目录。与新源码发生路径冲突时停止。
- 安装记录 `.vlauncher-install.json` 保存来源、提交、版本、时间和源码 SHA-256 清单；这是后续更新的文件保护依据。

## 暂存、备份和失败恢复

暂存目录位于启动器所在目录下的 `.vlauncher-ps-bridge`，在 `custom_nodes` 之外。每次操作使用独立目录，旧版本保存在该操作目录的 `backup` 中；不会自动清理。

在目录切换之前失败，现有节点目录保持原状。切换失败会尝试恢复旧目录。依赖安装发生在共享 Python 环境，节点文件回退不自动回退 Python 包。

若出现 `RECOVERY_REQUIRED`：

1. 关闭所有启动器和 ComfyUI 实例。
2. 查看 `.vlauncher-ps-bridge/pending.json` 中的目标、暂存及备份路径。
3. 保留目标目录中的现有文件；如需恢复，将目标目录手动移到安全位置，再将记录中的备份移回目标位置。
4. 确认目标完整后，手动处理 `pending.json`。安装锁存在且程序已退出时，可核对后单独移除 `install.lock`。
5. 重新启动启动器并检查。

启动器不递归删除目录。确认备份和暂存不再需要后，由用户手动清理。

## 验证命令

```text
npm run test:ps-bridge
npx tsc --noEmit
node --check electron/main.cjs
node --check electron/ps-bridge-service.cjs
```

测试在 `.cache/ps-bridge-tests` 下使用独立目录和本地 HTTP 模拟服务，不操作真实节点，不自动清理测试目录。覆盖首次安装、相同提交、同版本新提交、数据保留、冲突、旧节点、进程互斥、失败恢复、网络错误和 ZIP 路径校验。

打包时 `electron/ps-bridge-probe.py` 必须通过 `asarUnpack` 放到 `app.asar.unpacked`，因为外部 Python 无法读取 Electron 的 ASAR 虚拟路径。

## English quick guide

Open **Resources → Recommended plugin**. It adds front-end enhancements to ComfyUI such as themes, layout, wiring, favourites and highlighting. Stop ComfyUI, check the detected directory, and click **Install nodes** or **Update nodes**. Restart ComfyUI and hard-refresh the browser afterwards.

The installer follows the public repository's `main` branch and pins each download to a commit. It uses the configured ComfyUI Python, GitHub download mirror and PyPI mirror. It does not install ComfyUI itself.

A copy that was installed by hand at the target path is adopted: installing replaces it with the official build and keeps the old folder as a backup. Modified source and conflicting user files require manual handling. Staging files and backups remain under `.vlauncher-ps-bridge`, outside `custom_nodes`. Review `pending.json` if a directory switch was interrupted. Node rollback does not roll back shared Python dependencies. No directory is recursively deleted.
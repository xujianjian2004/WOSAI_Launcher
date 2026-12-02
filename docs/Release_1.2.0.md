# WOSAI Launcher 1.2.0 发布说明

发布日期：2026-12-02（Asia/Taipei）。

- 界面整体重写为 React 19 + Vite 8 + Tailwind CSS 4，六套配色主题各带一张横幅，切换时以圆形揭示动画过渡。
- 侧栏重排为启动 / 控制台 / 版本 / 资源 / 维护 / 设置六项，底部为外观与关于两入口。
- 版本页拆成三个子页：内核（Stable / Dev 提交历史与切换）、插件（启停 / 更新 / 换版 / 卸载 / 依赖体检）、安装插件（官方 Registry 搜索与安装）。
- 资源页承载 PS Bridge 节点的安装与更新，固定提交下载、环境探测、源码修改保护与失败恢复；详见 [PS Bridge 安装说明](PSBridgeInstallation.md)。
- 维护页承载 Python 环境管理与环境备份、还原、迁移，含预检、进度与中途取消。
- 设置页补齐界面语言、模型共享、启动参数、环境检测与四个镜像源开关。
- 移除主页公告条与 RunningHub 页面及其接口；启动器不再拉取任何远程配置，横幅与公告随程序打包。
- 启动器版本统一为 1.2.0；打包钩子设置图标、AIGCTV 元数据及 Windows 文件/产品版本；修复失败时停止发布构建。

## 打包规范

执行 `npm run release:build`。每次创建独立的前端构建和发布目录，保留旧产物，不清空目录。

发布目录位于 `dist-electron/release-1.2.0-20261202-<timestamp>/`，包含：

- `V_comfyui_launcher_1.2.0_windows_x64_20261202.exe`：单文件便携版。
- `V_comfyui_launcher_portable_1.2.0_windows_x64_20261202.zip`：解压版。
- `win-unpacked/`：与 ZIP 对应的应用目录。
- `release-manifest.json`：版本、构建日期、允许文件、排除内容、运行配置和签名状态。

打包内容为生产前端、Electron 应用代码、生产依赖、公开图片和构建版本信息。解压目录附带 GPL 许可证 `LICENSE`、`NOTICE.md`、安装说明 `INSTALL.txt` 以及 Electron/Chromium 许可证 `LICENSE.electron.txt`。`electron/ps-bridge-probe.py` 和 7-Zip 运行文件保持 ASAR 解包配置。

不打包私有 `.env`、用户设置、ComfyUI、模型、已安装的 PS 节点、测试脚本与测试数据、日志、缓存或 Git 元数据。应用首次启动时读取或生成用户自己的本地设置。PS 节点由用户在资源页主动下载安装。

保持项目现有未签名配置，发布 SHA-256 校验文件。生产前端关闭源码映射，并移除 console/debugger。

## 验证和发布

发布前运行 PS Bridge 测试、TypeScript 检查、生产界面检查、ASAR 文件清单及敏感内容审计，检查 EXE 图标和文件/产品版本。测试报告和截图保存在 `.cache`，不作为运行包发布。

审核通过后将源码提交到 `main`，创建对应的 `v1.2.0` tag，使用该 tag 生成完整源码 ZIP。GitHub Release 同时提供 EXE、解压版 ZIP、源码 ZIP 和 SHA-256 校验文件。

PS Bridge 安装和界面验证不代表已完成 Photoshop/Vplugins 全链路验证。

审计排除两项已核验的第三方运行库误报：`node-7z-archive/lib/createSfx.js` 中 `pwd` 是根据 `__dirname` 生成的路径变量；`whatwg-url/lib/url-state-machine.js` 中 `password` 从 `this.base` 复制 URL 字段。它们不含实际凭据；审计报告记录文件哈希。

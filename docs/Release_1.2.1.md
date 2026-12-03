# WOSAI Launcher 1.2.1 发布说明

发布日期：2026-12-03（Asia/Taipei）。

补丁版本。应用功能与 1.2.0 一致，二进制仅版本戳不同；改动集中在构建与发布链路：

- 发布脚本改为在发布列表中定位刚创建的草稿。GitHub 的 `GET /releases/tags/{tag}` 对草稿返回 404，此前会在附件上传完成后报错，只能手工收尾，脚本永远走不到公开那一步。
- 发布校验解包出的临时目录在流程结束后删除；此前每校验一次会在 `.cache` 残留约 755 MB，几轮打包就堆积到 GB 级。同时在 `.cache` 不存在时先创建，`release:verify` 可在干净树上单独运行。

源码包由 `v1.2.1` tag 生成，包含以上修复。

## 打包规范

执行 `npm run release:build`。每次创建独立的前端构建和发布目录，保留旧产物；构建全程离线——Electron 取 `node_modules/electron/dist`，NSIS 与 7-Zip 工具链取项目内 `vendor/electron-builder` 缓存。

发布目录位于 `dist-electron/release-1.2.1-<YYYYMMDD>-<timestamp>/`，包含：

- `WOSAI_Launcher_1.2.1_windows_x64_<YYYYMMDD>.exe`：单文件便携版。
- `WOSAI_Launcher_portable_1.2.1_windows_x64_<YYYYMMDD>.zip`：解压版。
- `win-unpacked/`：与 ZIP 对应的应用目录。
- `release-manifest.json`：版本、构建日期、允许文件、排除内容、运行配置和签名状态。

打包内容为生产前端、Electron 应用代码、生产依赖、公开图片和构建版本信息，附 `LICENSE`、`NOTICE.md`、`INSTALL.txt`、`LICENSE.electron.txt`；`electron/ps-bridge-probe.py` 保持 ASAR 解包配置。不打包私有 `.env`、用户设置、ComfyUI、模型、已安装的 PS 节点、测试脚本与测试数据、日志、缓存或 Git 元数据。

保持未签名配置，发布 SHA-256 校验文件；生产前端关闭源码映射并移除 console/debugger。

## 验证和发布

发布前运行 PS Bridge 测试、TypeScript 检查、ASAR 文件清单及敏感内容审计，核对 EXE 图标、公司名 WOSAI STUDIO、产品名 WOSAI 万象启动器以及文件/产品版本。

`npm run release:publish` 先建草稿，逐个比对 GitHub 返回的 SHA-256 与大小，全部一致才公开。PS Bridge 安装和界面验证不代表已完成 Photoshop/Vplugins 全链路验证。

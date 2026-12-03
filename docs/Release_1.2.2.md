# WOSAI Launcher 1.2.2 发布说明

发布日期：2026-12-03（Asia/Taipei）。

功能与稳定性版本。应用行为有两处可见变化，其余是内部重构。

## 界面

- 默认配色改为**暮色黑**；外观页新增**跟随系统**：深色桌面用暮色黑、浅色桌面用凝霜白，系统设置改变时实时跟随，无需重启。选择具体配色后即退出跟随。
- 外观页底部不再显示版权行。
- 修复浅色配色与暮色黑互切时的轻微卡顿：窗口外框不再在切换瞬间重绘，配色切换本身也不在动画里等待横幅解码。

## 内部

- `electron/main.cjs` 从 1938 行拆到 466 行，按领域拆成 `electron/ipc/` 下的 window、comfy、settings、env、backup、custom-nodes 六个模块；ComfyUI 子进程由 comfy 模块独占管理。
- 新增 `scripts/main-wiring.test.cjs`：用假 Electron 加载真实入口，校验 preload 调用的每个通道都有 handler、每个监听通道都确有发送，并在重复注册时直接失败。
- 修复窗口背景色持久化：读取/写入函数缺少模块级 `fs` 引用，异常被 `try/catch` 吞掉，此前从未生效。
- npm 包名改为 `wosai-launcher`。

## 打包与验证

`npm run release:build` 全程离线：Electron 取 `node_modules/electron/dist`，NSIS 与 7-Zip 工具链取 `vendor/electron-builder`。产物位于 `dist-electron/release-1.2.2-<YYYYMMDD>-<timestamp>/`：

- `WOSAI_Launcher_1.2.2_windows_x64_<YYYYMMDD>.exe`：单文件便携版。
- `WOSAI_Launcher_portable_1.2.2_windows_x64_<YYYYMMDD>.zip`：解压版。
- `release-manifest.json`、`security-audit.json`、`SHA256SUMS_1.2.2_<YYYYMMDD>.txt`。

发布前跑 PS Bridge 测试、TypeScript 检查、ASAR 清单与敏感内容审计，核对图标、公司名 WOSAI STUDIO、产品名 WOSAI 万象启动器与文件/产品版本。

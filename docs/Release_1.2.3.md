# WOSAI Launcher 1.2.3 发布说明

发布日期：2026-12-03（Asia/Taipei）。

## 界面

- 硬件资源：显存不再是独立磁贴，而是并进右侧 GPU 卡片作为标题数字（百分比 + 已用/总量），下面仍是 PyTorch / 其他 / 可用的分段条以及温度、功耗、驱动。
- 空出的那一格改为**运行环境**：Python、PyTorch、CUDA、Transformers，取自 ComfyUI 实际使用的解释器。
- 硬件资源标题右侧新增**复制信息**，一键把硬件与运行环境汇总成纯文本复制到剪贴板，方便贴到反馈里。

## 修复

- 插件更新、批量更新没有反应：拆分主进程时 `extensionBusy` / `extensionInstallProgress` 没有随 handler 迁走，调用即抛 `ReferenceError`。
- 环境页安装包、安装 wheel、源码安装没有反应：`runPipTask` 与备份任务互斥时引用对方的模块变量（`backupTask` / `envTask`），同样在启动前抛错。现在两个模块各自导出 `isRunning()`，由主进程互相注入。
- 环境页不再吞掉失败：安装失败或被 IPC 拒绝都会给出错误提示，而不是看着像按钮失灵。

## 内部

- `main.cjs` 拆分为 `electron/ipc/` 下的 window、comfy、settings、env、backup、custom-nodes 六个模块。
- `scripts/main-wiring.test.cjs` 在假 Electron 上加载真实入口，校验通道齐全、无重复注册，并实际调用依赖模块状态的 handler。

## 打包与验证

`npm run release:build` 全程离线（本地 Electron + `vendor/electron-builder`）。产物位于 `dist-electron/release-1.2.3-<YYYYMMDD>-<timestamp>/`，含便携版 EXE、解压版 ZIP、`release-manifest.json`、`security-audit.json` 与 `SHA256SUMS_1.2.3_<YYYYMMDD>.txt`。

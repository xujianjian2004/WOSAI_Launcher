# WOSAI Launcher 1.2.4 发布说明

发布日期：2026-12-03（Asia/Taipei）。

## 修复

- 卸载插件后的备份目录不再放在 `custom_nodes` 里。ComfyUI 启动时会扫描该目录下的每一个子目录，旧的 `.vlauncher-trash` 因此仍会被当作可疑插件探测。
  - 新位置：启动器目录下的 `.vlauncher-trash\`，与 `.vlauncher-ps-bridge`、`.launcher` 同级，完全在 `ComfyUI\` 之外。
  - 老版本残留在 `custom_nodes\.vlauncher-trash` 里的内容会在下次打开插件页或执行卸载时自动迁移过去，同名条目不覆盖。
- 卸载确认弹窗、README 与用户手册里的路径说明同步更新（中 / 繁 / 英）。

## 打包与验证

`npm run release:build` 全程离线。产物位于 `dist-electron/release-1.2.4-<YYYYMMDD>-<timestamp>/`，含便携版 EXE、解压版 ZIP、`release-manifest.json`、`security-audit.json` 与 `SHA256SUMS_1.2.4_<YYYYMMDD>.txt`。

测试覆盖：安装/卸载/启停、回收站位置断言、旧位置自动迁移、通道装配、主题与 i18n。
# Contributing / 贡献指南

## Development Setup / 开发环境

Install dependencies and run the app from the launcher directory:

```powershell
npm install
npm run electron:dev
```

在启动器目录安装依赖并运行开发环境：

```powershell
npm install
npm run electron:dev
```

## Build Checks / 构建检查

Run the source build before submitting changes:

```powershell
npm run build
```

提交前请运行源码构建检查：

```powershell
npm run build
```

Use Electron packaging commands only when you need to produce a distributable:

```powershell
npm run electron:build
npm run electron:build:portable
```

只有需要生成分发包时才运行 Electron 打包命令。

## Repository Hygiene / 仓库清洁

Do not commit:

- `node_modules/`
- `dist/` or `dist-electron/`
- local config such as `.env.local` or `launcher-settings.json`
- build logs, caches, packaged Electron runtime files, or local working copies
- real API keys, tokens, passwords, or user-specific paths

请勿提交依赖目录、构建产物、本地配置、日志缓存、打包运行时文件、真实密钥或用户本地路径。

## Pull Requests / PR 规范

Keep changes focused. Include a short summary, validation commands, and screenshots for visible UI changes. Update templates or documentation when behavior changes.

请保持变更聚焦。PR 中请包含简短说明、验证命令；如果涉及界面变化，请附截图。行为变化时同步更新模板或文档。

## Configuration / 配置说明

Use `launcher-settings.example.json` as the template for the launcher settings, and copy the values into the ignored `launcher-settings.json` for development. The launcher reads no secrets from the environment, so `.env.example` stays empty.

请使用 `launcher-settings.example.json` 作为启动器设置的模板，把真实值复制到已忽略的 `launcher-settings.json` 中用于开发。启动器不从环境变量读取任何密钥，因此 `.env.example` 保持为空。

## Documentation Images / 文档配图

The screenshots in `docs/images/` are generated from the current build, not captured by hand:

```powershell
npm run build
npm run docs:screenshots
```

The script stubs every IPC call, so it needs no ComfyUI install and no network. Rerun it whenever the interface changes, and only when it does.

`docs/images/` 里的截图由当前构建自动生成，不是手工截取的：

```powershell
npm run build
npm run docs:screenshots
```

脚本会模拟全部 IPC 调用，因此不需要安装 ComfyUI，也不需要联网。界面有变化时重新生成一次即可。

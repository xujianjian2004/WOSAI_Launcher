# WOSAI 万象启动器

[English](README_EN.md) | 中文

<p align="center">
  <img src="https://img.shields.io/github/v/release/xujianjian2004/WOSAI_Launcher?color=orange&label=release" />
  <img src="https://img.shields.io/badge/platform-Windows%20x64-blue" />
  <img src="https://img.shields.io/badge/electron-45-47848F" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--only-blue.svg" alt="License"></a>
</p>

<p align="center">
  <a href="https://www.youtube.com/@aigc_tv" target="_blank"><img src="https://img.shields.io/badge/YouTube-AIGCTV-red?logo=youtube&logoColor=white" alt="YouTube"></a>
  <a href="https://space.bilibili.com/343804503" target="_blank"><img src="https://img.shields.io/badge/Bilibili-WOSAI-FF69B4?logo=bilibili&logoColor=white" alt="Bilibili"></a>
</p>

**WOSAI 万象启动器** 是一款面向创作者的 Windows 桌面端 ComfyUI 启动器：把「装 ComfyUI」「管 Python 环境」「管插件」「换版本」「看硬件」这些原本要敲命令的活儿，收进一个图形界面。

当前版本 **1.0.0**，GPL-3.0-only 授权。

---

## 功能一览

侧栏共六项，外加底部两个入口：

| 入口 | 做什么 |
|---|---|
| **启动** | 一键拉起 ComfyUI（CPU / GPU 切换）、六个目录快捷方式、硬件资源实时面板、当前版本与横幅 |
| **控制台** | 实时日志、导出日志、清空（可撤销）、终止进程、一键启动、打开终端 |
| **版本** | 三个子页：**内核**（Stable / Dev 分支历史与切换）、**插件**（已装插件的启停 / 更新 / 换版 / 卸载）、**安装插件**（官方 Registry 搜索与安装） |
| **资源** | 推荐安装插件：WOSAI-ComfyUI 的安装与更新，提供配色、布局、连线、收藏、高亮等前端增强能力 |
| **维护** | 两个子页：**环境**（已装 pip 包管理、镜像源测速）、**备份**（备份 / 还原 / 迁移） |
| **设置** | 界面语言、模型共享、启动参数、环境设置、网络设置 |
| **主题** | 六套配色主题 + 对应横幅，默认暮色黑；可选「跟随系统」自动适配 Windows 深浅色 |
| **关于** | 产品信息、社媒与赞助入口、用户协议 |

### 亮点

**1. 三种 ComfyUI 布局都能管**
启动器自动识别安装结构并挑选解释器：

| 布局 | 特征 | 使用的 Python |
|---|---|---|
| 桌面版 | `standalone-env/` 或 `ComfyUI/.comfy_environment` | `ComfyUI/.venv/Scripts/python.exe`（缺失时回退 `standalone-env/python.exe`） |
| 便携版 | `python_embeded/` | `python_embeded/python.exe`（注入 `PYTHONHOME`） |
| 秋枼 / 绘世 | `python/python.exe`（完整 CPython，非嵌入式） | `python/python.exe`（**不注入** `PYTHONHOME`） |
| 自定义 | 设置里手动指定 | 你填的路径 |

也可以在设置里手动覆盖 ComfyUI 安装目录、Python 路径、Git 路径。

**2. 可视化版本管理**
直接浏览 Stable / Dev 的提交历史，一键切换 ComfyUI 版本；切换前会二次确认，切换后按布局自动装依赖（桌面版 / 绘世走 `pip install -r requirements.txt`）。网络慢时可开启 GitHub 镜像，走多级镜像回退。

**3. 插件全生命周期**
- 从官方 Registry（`api.comfy.org`）搜索并安装扩展
- 检测上游是否有新提交：有则显示红色可点的「更新」，没有则显示灰色不可点的「最新」
- 一键批量更新
- 依赖体检：逐个读插件的 `requirements.txt`，比对本机已装包，列出缺失项并批量补装
- 启停插件（目录加 `.disabled` 后缀，不删文件）、切换 tag、卸载（移入启动器目录下的 `.vlauncher-trash/`，在 `custom_nodes` 之外，ComfyUI 不会扫描到，仍可手动还原）

**4. Python 环境管理**
已装包列表 + 搜索、安装 / 升级 / 卸载 `.whl` / 从源码目录安装、`pip check` 依赖冲突检测、清单导出与导入还原、六个 PyPI 镜像源测速（选源即生效）。

**5. 环境备份 / 还原 / 迁移**
备份单位是**环境根目录**（不是 `python.exe` 所在目录，否则备份出来是废的）。支持预检（体积、文件数、目标盘剩余空间）、进度显示、随时取消；还原前自动备份默认开启，可取消勾选。

**6. 六套配色主题**
凝霜白 / 青松绿 / 晴空蓝 / 霞光紫 / 落日橙 / 暮色黑，每套自带横幅，颜色与横幅按「清晨 → 夜晚」的时间流排列。首次启动停在暮色黑；选「跟随系统」后交给 Windows 决定，桌面切深色/浅色时在暮色黑与凝霜白之间实时跟随，无需重启；选中具体配色后不再理会系统设置。切换时新配色会从你点中的那张卡片扩散开来。

**7. 三语界面**
简体中文 / 繁體中文 / English。繁體由 `npm run i18n:tw` 从简体自动生成（OpenCC），品牌词有保护表，不会被误转。

**8. 关闭方式可选，可常驻托盘**
点窗口关闭会弹出选择框：**直接退出 / 最小化到托盘 / 取消**，可勾选「记住此操作」跳过后续询问。选择最小化后程序缩到系统托盘，托盘图标单击唤回主窗口、右键菜单可「显示主窗口 / 退出」，托盘在首次最小化时才创建、退出时自动移除。

**9. 液态玻璃浮层与切换动效**
弹窗、气泡与轻提示采用毛玻璃（液态玻璃）质感浮于内容之上；侧栏切换页面时高亮指示条滑动到当前项、页面内容以轻微上移淡入过渡；主题切换以点击处为圆心扩散揭示。

---

## 界面预览

<div align="center">

| 启动 | 控制台 |
|:---:|:---:|
| <img src="docs/images/启动.webp" width="480" alt="启动页：一键启动、六个目录快捷入口与硬件资源面板"> | <img src="docs/images/控制台.webp" width="480" alt="控制台：实时日志、导出、清空（可撤销）、终止进程、一键启动"> |
| <img src="docs/images/稳定版本.webp" width="480" alt="版本 · 内核：Stable 分支提交历史与一键切换"> | <img src="docs/images/开发版本.webp" width="480" alt="版本 · 开发版本：Dev 分支提交历史与切换"> |
| <img src="docs/images/插件.webp" width="480" alt="版本 · 插件：已装插件的启停、更新、换版与卸载"> | <img src="docs/images/安装插件.webp" width="480" alt="版本 · 安装插件：官方 Registry 搜索与安装"> |
| <img src="docs/images/资源.webp" width="480" alt="资源：推荐安装 / 更新 WOSAI-ComfyUI"> | <img src="docs/images/维护.webp" width="480" alt="维护 · 环境：已装 pip 包管理与镜像源测速"> |
| <img src="docs/images/备份.webp" width="480" alt="维护 · 备份：备份 / 还原 / 迁移"> | <img src="docs/images/设置.webp" width="480" alt="设置：界面语言、模型共享、启动参数、环境与网络"> |
| <img src="docs/images/主题.webp" width="480" alt="主题：六套配色主题与横幅"> | <img src="docs/images/关于.webp" width="480" alt="关于：产品信息、社媒与赞助入口及用户协议"> |

</div>

截图由当前构建通过 `npm run docs:screenshots` 自动生成，无需安装 ComfyUI、不联网、不用 GPU。

---

## 安装

### 1. Git 运行环境

版本管理、更新与插件安装都依赖 Git，请先安装或解压一份 Windows 版 Git。

### 2. 目录结构

把启动器放在 ComfyUI 安装根目录里（该目录下应有 `ComfyUI/main.py`）：

```text
ComfyUI_windows_portable/
├── ComfyUI/                 # ComfyUI 源码
│   ├── main.py
│   ├── custom_nodes/
│   ├── models/
│   └── ...
├── python_embeded/          # 便携版 Python
├── git/                     # 便携版 Git（部分整合包自带）
├── standalone-env/          # 桌面版环境
└── WOSAI_Launcher_1.0.0_windows_x64.exe
```

也可以放在别处，然后在 **设置 → 环境设置 → ComfyUI 安装目录** 里填绝对路径。同一份简短说明也随程序一起分发，见 [INSTALL.txt](INSTALL.txt)。

### 3. 运行

双击 `WOSAI_Launcher_1.0.0_windows_x64.exe`。首次启动会检测环境、Python 与 Git，随后在首页选择 **GPU** 或 **CPU** 并启动。

---

## 使用

- **首页**：顶部横幅显示产品标题；左侧六格快捷入口分别打开 根目录 / 自定义插件 / 输入图片 / 输出图片 / 工作流 / 模型；底部显示当前 ComfyUI 版本、CPU/GPU 开关、启动按钮与状态；硬件资源面板以显存 / 内存 / 处理器三个仪表实时显示占用率，并列出磁盘占用与 GPU 型号、温度、功耗与驱动版本。
- **控制台**：导出日志会先弹确认框再唤起系统另存对话框；清空后可 8 秒内撤销；「终止进程 / 一键启动」带文字，「打开终端 / 清空」只留图标。
- **版本 → 插件**：列为 启用 / 插件名 / 仓库链接 / 版本 ID / 更新日期 / 操作，列宽可拖动调整；有更新的插件自动置顶并标注「待更新（N 个）」；「最新」灰色不可点，检测到新提交才变红色「更新」；工具栏右侧「一键更新」带待更新数量角标，更新期间图标转动。
- **维护 → 环境**：搜索框过滤已装包；右侧镜像源下拉选中即生效，测速结果显示各源延迟。
- **资源**：「推荐安装插件」一键安装 / 更新 WOSAI-ComfyUI，显示已装版本、提交号与安装目录，更新后重启 ComfyUI 生效。
- **关于**：产品信息下方一行五张卡片（Bilibili、QQ 群、微信号、小红书、赞助），GitHub 以仓库链接显示；悬停卡片预览二维码，点击在居中灯箱中放大查看（赞助为合图，灯箱完整显示），Bilibili / 小红书点击直达主页。
- **关闭窗口**：关闭时可选「直接退出 / 最小化到托盘 / 取消」并记住该选择；最小化后常驻系统托盘，单击托盘图标唤回、右键菜单退出。

更多细节见 [docs/UserGuide_CN.md](docs/UserGuide_CN.md) 与 [docs/UserGuide.md](docs/UserGuide.md)。

---

## 开发

```bash
npm install          # 安装依赖
npm run electron:dev # 起 Vite + Electron 开发环境
npm run build        # tsc 类型检查 + vite 产物构建
```

开发时 Electron 走 `http://127.0.0.1:5174/index.html`（`base: './'`）。

也可以直接双击根目录的 `wosai-launcher.bat`：它会按需启动 Vite，再用源码运行 Electron，界面即为当前代码（关闭窗口后 Vite 继续驻留，下次秒开）。

### 测试

```bash
npm test                       # 全部测试：96 项
node --test scripts/*.test.cjs  # 同上
```

| 测试文件 | 覆盖 |
|---|---|
| `encoding.test.cjs` | 日志解码、ANSI 剥离、emoji/控制符清洗 |
| `environment.test.cjs` | 四种布局识别与 Python / Git 解析 |
| `custom-nodes-service.test.cjs` | 插件启停、更新、卸载、目录越界防护 |
| `ps-bridge-service.test.cjs` | WOSAI-ComfyUI 安装、接管、校验与 ZIP 解包 |
| `env-service.test.cjs` | pip 操作、版本查询、清单解析 |
| `backup-service.test.cjs` | 备份 / 还原 / 迁移与预检 |
| `hardware-stats.test.cjs` | 硬件采样与降级 |
| `theme-contrast.test.cjs` | 六套主题的对比度 / 彩度 / 金橙分离断言 |
| `tailwind-theme.test.cjs` | 主题令牌必须逐元素解析（防止 `@theme` 冻结） |
| `lucide-icons.test.cjs` | 所有 lucide 图标名在当前版本存在 |
| `security-audit.test.cjs` | 源码 / 历史扫描规则 |
| `license.test.cjs` | GPL 正文与安装说明随每次发布一起打包 |

### 安全检查

```bash
npm run security:check          # 扫描源码
npm run security:history        # 扫描提交历史
npm run security:install-hooks  # 启用本地 pre-commit / pre-push
```

### 文档配图

`docs/images/` 里的截图由当前构建自动生成：

```bash
npm run build
npm run docs:screenshots
```

脚本会模拟全部 IPC 调用，因此不需要安装 ComfyUI，也不需要联网。

### 打包发布

```bash
npm run release:build   # 完整发布：审计 → 构建 → 打包 → 校验
```

产物落在 `dist-electron/release-<版本>-<日期>-<时间戳>/`，包含 portable exe、zip、`SHA256SUMS_*.txt`、`security-audit.json` 与 `release-manifest.json`。

发布策略要求版本号必须是新的数字三元组（`major.minor.patch`）且不能与已有 tag 重复；同版本重建会被拒绝。

---

## 技术栈

| | 版本 |
|---|---|
| Electron | 45.6.0（Chromium 156） |
| React / React DOM | 19.3.1 |
| TypeScript | 5.9.3 |
| Vite | 8.4.1 |
| Tailwind CSS | 4.3.5（`@theme inline`） |
| electron-builder | 26.18.0 |

技术栈升级的批次划分、断点与验收记录见 [docs/TechStackUpgrade_202612.md](docs/TechStackUpgrade_202612.md)。

---

## 项目结构

```text
electron/            主进程（CommonJS）
  main.cjs             窗口、IPC 注册、启动 ComfyUI
  preload.cjs          渲染进程桥接
  environment.cjs      四种布局识别与 Python / Git 解析
  custom-nodes-service.cjs  插件列表 / 启停 / 更新 / 安装 / 卸载
  env-service.cjs      pip 包查询与操作
  backup-service.cjs   备份 / 还原 / 迁移
  hardware-stats.cjs   CPU / 显存 / 内存 / 磁盘 / GPU
  ps-bridge-service.cjs     WOSAI 节点安装与更新
  encoding.cjs         日志解码与字符清洗
components/         渲染进程页面
  Dashboard.tsx        首页
  Console.tsx          控制台
  Versions.tsx         版本（内核 / 插件 / 安装插件）
  MaintenancePage.tsx  维护（环境 / 备份）
  ResourcesPage.tsx    资源（WOSAI 节点）
  AppearancePage.tsx   主题
  About.tsx            关于
services/           前端服务（主题、GitHub、镜像源、错误文案）
scripts/            构建、审计、测试与发布脚本
i18n/               zh.json / zh-TW.json / en.json
public/             图标、LOGO、六套主题横幅、社媒与赞助二维码
docs/               设计文档与用户手册
```

---

## 已知限制

- 仅支持 Windows x64。
- 插件任务全局互斥：一次克隆期间，其它插件操作会提示「已有任务在跑」。
- `.vlauncher-trash/`（在启动器目录下，不在 `custom_nodes` 里）只增不减，卸载的插件需要手动从该目录还原或清理。
- 界面语言、主题等偏好存在 `localStorage`（按安装实例），不随 `launcher-settings.json` 迁移到其它机器。

---

## 许可与致谢

本项目以 **GPL-3.0-only** 授权，详见 [LICENSE](LICENSE)。

- 包含 [Electron](https://electronjs.org/)（MIT），许可副本见 [LICENSE.electron.txt](LICENSE.electron.txt)。
- 图标素材来自 [Lucide](https://lucide.dev/)（ISC）；关于页的 GitHub 标志为 Octicons 的 `mark-github`（MIT）。
- 繁體中文转换使用 [OpenCC JS](https://github.com/BYVoid/OpenCC-js)（Apache-2.0）。

修改声明与第三方组件说明见 [NOTICE.md](NOTICE.md)，安全策略见 [SECURITY.md](SECURITY.md)，贡献指南见 [CONTRIBUTING.md](CONTRIBUTING.md)。

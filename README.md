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

侧栏共九项，外加底部一个入口：

| 入口       | 做什么                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **启动**   | 一键拉起 ComfyUI（CPU / GPU 切换）、六个目录快捷方式、硬件资源实时面板、当前版本与横幅；底部版本号可点击直达版本页对应分支                                                                                                                                   |
| **控制台** | 实时日志、导出日志（纯文本 `.txt` / 一键报障诊断包 `.zip`）、清空（可撤销）、终止进程、一键启动、打开终端；顶部端口诊断条（占用者点名、两步确认结束占用）                                                                                                    |
| **版本**   | 四个子页：**内核**（Stable / Dev 分支历史与切换）、**插件**（已装插件的启停 / 更新 / 换版 / 卸载）、**安装插件**（官方 Registry 搜索与安装，断网回退内置清单）、**安全升级**（就地升级自动回滚 / 源码包增量同步 / 前端版本固定与回滚）                       |
| **资源**   | 推荐安装插件：WOSAI-ComfyUI 的安装与更新，提供配色、布局、连线、收藏、高亮等前端增强能力                                                                                                                                                                     |
| **工作流** | ComfyUI 工作流库：文件夹即分类（越界防护）、导入 / 重命名 / 回收站删除、图 → API 格式导出（运行时 object_info 精确化）、缺失节点检查                                                                                                                         |
| **维护**   | 五个子页：**环境**（已装 pip 包管理、镜像源测速）、**备份**（备份 / 还原 / 迁移）、**模型库**（`extra_model_paths.yaml` 多目录管理）、**模型工具**（重复模型扫描清理、Civitai / HuggingFace / 魔搭元数据 sidecar）、**整合包**（声明式 manifest 预览与应用） |
| **设置**   | 两个 tab：**通用**（界面语言、GitHub / PyPI / HF 镜像、GitHub Token 与限流提示、模型共享、HTTP 代理、全局快捷键、关闭行为、配置导入 / 导出）、**环境**（多环境名册、ComfyUI 目录 / Python / Git、启动参数）                                                  |
| **外观**   | 六套配色主题 + 对应横幅，默认暮色黑；启动页右上角收纳式调色条展开即切，外观页单击卡片即应用，切换时从点击处扩散揭示；附 GPU 渲染兼容（崩溃自动降级 / 回升）与自定义横幅                                                                                      |
| **关于**   | 产品信息、检查更新与一键报障入口、社媒与赞助入口、法律声明                                                                                                                                                                                                   |

### 亮点

**1. 三种 ComfyUI 布局都能管**
启动器自动识别安装结构并挑选解释器：

| 布局        | 特征                                              | 使用的 Python                                                                |
| ----------- | ------------------------------------------------- | ---------------------------------------------------------------------------- |
| 桌面版      | `standalone-env/` 或 `ComfyUI/.comfy_environment` | `ComfyUI/.venv/Scripts/python.exe`（缺失时回退 `standalone-env/python.exe`） |
| 便携版      | `python_embeded/`                                 | `python_embeded/python.exe`（注入 `PYTHONHOME`）                             |
| 秋枼 / 绘世 | `python/python.exe`（完整 CPython，非嵌入式）     | `python/python.exe`（**不注入** `PYTHONHOME`）                               |
| 自定义      | 设置里手动指定                                    | 你填的路径                                                                   |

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
一套全深（暮色黑，默认）加五套浅纸面色强调（凝霜白 / 青松绿 / 霞光紫 / 落日橙 / 冰川青），每套自带横幅，单行排布、单击即应用——新配色连同横幅从你点中的那张卡片扩散开来，默认停在暮色黑。色板为强调色主导的大色块瓦片，一眼可辨。主题页下方还提供「渲染兼容」：GPU / 驱动异常时自动降级（auto → compat → safe），恢复干净运行后自动回升。

**7. ComfyUI 从零安装**
没有现成安装也能用：首次启动弹出安装向导，选择目录后自动走「多源镜像克隆 → 创建 venv → pip 安装依赖」全流程，进度与日志实时可见、可随时取消；装完自动登记为默认环境。配合多环境名册（设置 → 环境），可在多个 ComfyUI / Python 组合间一键切换。

**8. 三语界面**
简体中文 / 繁體中文 / English。繁體由 `npm run i18n:tw` 从简体自动生成（OpenCC），品牌词有保护表，不会被误转。

**9. 关闭方式可选，可常驻托盘**
点窗口关闭会弹出选择框：**直接退出 / 最小化到托盘 / 取消**，可勾选「记住此操作」跳过后续询问。选择最小化后程序缩到系统托盘，托盘图标单击唤回主窗口、右键菜单可「显示主窗口 / 退出」，托盘在首次最小化时才创建、退出时自动移除。

**10. 液态玻璃浮层与切换动效**
弹窗、气泡与轻提示采用毛玻璃（液态玻璃）质感浮于内容之上；侧栏切换页面时高亮指示条滑动到当前项、页面内容以轻微上移淡入过渡；主题切换以点击处为圆心扩散揭示。

---

## 界面预览

<div align="center">

|                                                   启动                                                    |                                                             控制台                                                             |
| :-------------------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------------------------------: |
|   <img src="docs/images/启动.webp" width="480" alt="启动页：一键启动、六个目录快捷入口与硬件资源面板">    | <img src="docs/images/控制台.webp" width="480" alt="控制台：端口占用探测、实时日志、导出、清空（可撤销）、终止进程、一键启动"> |
|    <img src="docs/images/稳定版本.webp" width="480" alt="版本 · 内核：Stable 分支提交历史与一键切换">     |                <img src="docs/images/开发版本.webp" width="480" alt="版本 · 开发版本：Dev 分支提交历史与切换">                 |
| <img src="docs/images/安全升级.webp" width="480" alt="版本 · 安全升级：就地升级回滚、源码同步、前端固定"> |               <img src="docs/images/插件.webp" width="480" alt="版本 · 插件：已装插件的启停、更新、换版与卸载">                |
|     <img src="docs/images/安装插件.webp" width="480" alt="版本 · 安装插件：官方 Registry 搜索与安装">     |                    <img src="docs/images/资源.webp" width="480" alt="资源：推荐安装 / 更新 WOSAI-ComfyUI">                     |
|     <img src="docs/images/工作流.webp" width="480" alt="工作流：分类、导入、API 导出与缺失节点检查">      |             <img src="docs/images/维护.webp" width="480" alt="维护 · 环境：已装 pip 包管理、镜像源测速与任务日志">             |
|            <img src="docs/images/备份.webp" width="480" alt="维护 · 备份：备份 / 还原 / 迁移">            |             <img src="docs/images/模型库.webp" width="480" alt="维护 · 模型库：extra_model_paths.yaml 多目录管理">             |
|     <img src="docs/images/模型工具.webp" width="480" alt="维护 · 模型工具：重复清理与元数据 sidecar">     |                    <img src="docs/images/整合包.webp" width="480" alt="维护 · 整合包：manifest 预览与应用">                    |
|    <img src="docs/images/设置.webp" width="480" alt="设置 · 通用：界面语言、镜像加速、模型共享、代理">    |                <img src="docs/images/设置_环境.webp" width="480" alt="设置 · 环境：多环境名册、目录与启动参数">                |
|    <img src="docs/images/主题.webp" width="480" alt="外观：六套配色、自定义横幅、窗口材质与渲染兼容">     |                       <img src="docs/images/关于.webp" width="480" alt="关于：产品信息、更新与社媒入口">                       |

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
└── WOSAI_Launcher_1.0.0_windows_x64_<日期>.exe
```

也可以放在别处，然后在 **设置 → 环境设置 → ComfyUI 安装目录** 里填绝对路径。同一份简短说明也随程序一起分发，见 [INSTALL.txt](INSTALL.txt)。

### 3. 运行

双击 `WOSAI_Launcher_1.0.0_windows_x64_<日期>.exe`（文件名末尾是打包日期）。首次启动会检测环境、Python 与 Git，随后在首页选择 **GPU** 或 **CPU** 并启动。

---

## 使用

- **首页**：顶部横幅显示产品标题；左侧六格快捷入口分别打开 根目录 / 自定义插件 / 输入图片 / 输出图片 / 工作流 / 模型（ComfyUI 桌面版会自动扫描 `Comfy Desktop` 配置与 `ComfyUI-Shared`，并让快捷入口和启动参数指向真实的共享输入 / 输出 / 模型目录，无共享目录时回退本地；便携包 / 绘世包始终指向包内自身目录，不受桌面版全局配置影响；切换环境后快捷入口自动重新解析）；底部显示当前 ComfyUI 版本（点击可跳转到版本页对应的稳定 / 开发分支）、CPU/GPU 开关、启动按钮与状态；硬件资源面板以显存 / 内存 / 处理器三个仪表实时显示占用率，并列出磁盘占用与全部 GPU（多卡 / eGPU 逐张展示：NVIDIA 经 nvidia-smi 采集实时显存、温度、功耗与驱动，AMD / Intel 经 CIM 采集型号、显存与驱动；内存卡片显示内存条型号与规格，磁盘卡片为每块盘标注 SSD / HDD / USB 类型，悬停可看型号与总线）；运行环境以三列网格展示 Python / PyTorch / CUDA / Transformers / Diffusers / cuDNN / SageAttention / FFmpeg / Git 版本（标签与数值紧邻、列间细竖线分隔）。
- **控制台**：导出日志先弹确认框，可在同一对话框里选「导出文本 (.txt)」或「生成诊断包 (.zip)」——诊断包打包设置、环境信息、渲染守卫状态、卡顿探针与控制台缓冲，直存磁盘便于报障；清空后可 8 秒内撤销；「终止进程 / 一键启动」带文字，「打开终端 / 清空」只留图标。
- **版本 → 插件**：列为 启用 / 插件名 / 仓库链接 / 版本 ID / 更新日期 / 操作，列宽可拖动调整；有更新的插件自动置顶并标注「待更新（N 个）」；「最新」灰色不可点，检测到新提交才变红色「更新」；网络异常导致远端不可达时如实标注「未知 / 不可达」，不会谎报最新；工具栏右侧「一键更新」带待更新数量角标，更新期间图标转动。
- **维护 → 环境**：搜索框过滤已装包；右侧镜像源下拉选中即生效，测速结果显示各源延迟。
- **维护 → 模型库 / 整合包**：模型库管理多个外置模型目录（自动识别 SD WebUI 目录结构并映射别名，写 `extra_model_paths.yaml`，不覆盖手工维护的文件）；整合包页粘贴 UP 主发布的 manifest JSON，预览与本机差异后一键应用（插件 / 依赖自动执行，内核与模型给出明确的手动指引，torch 等冻结包永不自动升级）。
- **设置**：两个 tab（通用 / 环境），单屏完整显示；「环境」tab 顶部的多环境名册决定下方路径编辑的是哪套环境，标题栏的环境切换器可随时切换（运行中禁止切换）。
- **资源**：「推荐安装插件」一键安装 / 更新 WOSAI-ComfyUI，显示已装版本、提交号与安装目录，更新后重启 ComfyUI 生效。
- **外观**：一行六张色板卡片（强调色大色块），单击即应用（含横幅与整窗配色），当前主题以主题色边框 + 勾标标识；「渲染兼容」支持自动 / 兼容 / 安全三档手动固定。首页横幅右上角常驻收纳态调色条，点击向左展开六色色点、悬停显示配色名、单击即切换；悬停横幅时右下角出现「更换壁纸 / 恢复主题横幅」。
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
npm test                       # 全部测试：501 项
node --test scripts/*.test.cjs  # 同上
```

| 测试文件                                              | 覆盖                                                                                |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `encoding.test.cjs`                                   | 日志解码、ANSI 剥离、emoji/控制符清洗                                               |
| `environment.test.cjs`                                | 四种布局识别与 Python / Git 解析                                                    |
| `custom-nodes-service.test.cjs`                       | 插件启停、更新、卸载、目录越界防护                                                  |
| `custom-nodes-list-cache.test.cjs`                    | 插件列表 30s TTL 缓存与写操作失效                                                   |
| `custom-nodes-updates.test.cjs`                       | 多源 ls-remote 兜底与不可达判定、游离 HEAD 更新自动归队默认分支                     |
| `pip-queue.test.cjs`、`maintenance-guards.test.cjs`   | 依赖环境互斥队列（FIFO / 排队 / 释放）、核心依赖同步与插件更新互斥、内核升级单飞    |
| `git-meta.test.cjs`                                   | git 元数据直读（loose / packed / delta / 段落折叠）                                 |
| `wosai-service.test.cjs`                              | WOSAI-ComfyUI 安装、接管、校验与 ZIP 解包                                           |
| `env-service.test.cjs`                                | pip 操作、版本查询、清单解析                                                        |
| `backup-service.test.cjs`                             | 备份 / 还原 / 迁移与预检                                                            |
| `hardware-stats.test.cjs`                             | 硬件采样与降级                                                                      |
| `environments.test.cjs`                               | 多环境模型：迁移 / 展开 / 折叠 / 路径消毒                                           |
| `package-manifest.test.cjs`                           | 整合包 manifest 校验、canonical 哈希、diff 状态机                                   |
| `render-guard.test.cjs`                               | GPU 崩溃分级降级与回升决策                                                          |
| `proxy-service.test.cjs`                              | 代理归一化与 Chromium / 环境变量注入（不触碰 GIT_CONFIG_*）                         |
| `update-service.test.cjs`                             | 自更新版本比较、资产选择、SHA-256 校验                                              |
| `log-batcher.test.cjs`                                | 日志流 60ms 批处理与退出冲刷                                                        |
| `log-sink.test.cjs`                                   | 主进程 console 捕获、环形缓冲与轮转落盘                                             |
| `cli.test.cjs`                                        | 无头 CLI 的 JSON 契约与语义化退出码                                                 |
| `background-tasks.test.cjs`                           | 后台任务 reducer（含备份预检不弹浮窗）                                              |
| `virtual-window.test.cjs`                             | 控制台虚拟化窗口计算                                                                |
| `kernel-channel.test.cjs`                             | 稳定 / 开发分支判定                                                                 |
| `theme-contrast.test.cjs`                             | 六套主题的对比度 / 彩度 / 色相分离与退役主题迁移断言                                |
| `theme-swatches.test.cjs`                             | 配色色板与主题列表同序、色板取色合法、暮色黑选中环、三语名称与调色条样式类存在性    |
| `port-service.test.cjs`                               | 端口解析（netstat / tasklist 对拍）、--port 归一、结束防御                          |
| `net-guard.test.cjs`                                  | SSRF 矩阵、错误页嗅探、魔数、多源竞速下载                                           |
| `experience-batch.test.cjs`                           | 快捷键语法、配置白名单迁移、离线插件清单形状                                        |
| `workflow-service.test.cjs`                           | 工作流路径越界防护、graph/api 识别、graph→api 映射                                  |
| `modeltools-service.test.cjs`                         | 重复分桶、三源元数据解析 fixture、显示名                                            |
| `upgrade-service.test.cjs`                            | 回滚相位矩阵、源码同步保护面、前端历史                                              |
| `tailwind-theme.test.cjs`                             | 主题令牌必须逐元素解析（防止 `@theme` 冻结）                                        |
| `lucide-icons.test.cjs`                               | 所有 lucide 图标名在当前版本存在                                                    |
| `main-wiring.test.cjs`                                | IPC 契约三方对账（handler / preload / 发送面）                                      |
| `security-audit.test.cjs`                             | 源码 / 历史扫描规则                                                                 |
| `license.test.cjs`                                    | GPL 正文与安装说明随每次发布一起打包                                                |
| `ipc-contract.test.cjs`                               | IPC 通道唯一性、`Window.electronAPI` 与契约三方对账、默认设置单一来源               |
| `git-command.test.cjs`                                | git 子命令白名单与只读约束、代理参数改写与超时                                      |
| `child-run.test.cjs`                                  | 子进程输出捕获、失败码与超时终止                                                    |
| `log-package-service.test.cjs`                        | 诊断包凭据脱敏与文件收集                                                            |
| `comfy-installer.test.cjs`                            | 安装预检、镜像候选顺序与 pip 源参数                                                 |
| `announcement-service.test.cjs`                       | 公告规整、缓存 TTL 与离线回退                                                       |
| `stall-probe.test.cjs`                                | 事件循环卡顿探针                                                                    |
| `model-path-service.test.cjs`                         | yaml 生成 / 保护与目录发现                                                          |
| `banner-service.test.cjs`                             | 横幅裁剪读取与自定义横幅校验                                                        |
| `comfy-identity.test.cjs`                             | ComfyUI 进程命令行身份判定与 pidfile                                                |
| `comfy-log-writer.test.cjs`                           | 日志分流转写与轮转                                                                  |
| `custom-nodes-deps-lock.test.cjs`                     | pip 依赖锁错误分类（中英文输出）                                                    |
| `github-stable-fallback.test.cjs`                     | GitHub API 限流时的本地 tag 回退                                                    |
| `launch-args.test.cjs`、`launch-preset-sync.test.cjs` | 启动参数生成、环境变量与预设表同步                                                  |
| `quick-directories.test.cjs`、`fs-actions.test.cjs`   | ComfyUI-Shared / Comfy Desktop 快捷目录扫描与回退、共享目录绝对路径白名单与越界防护 |
| `safe-url.test.cjs`                                   | 外链白名单与 commit 链接构造                                                        |
| `settings-io.test.cjs`                                | 设置清洗：控制符、URL 校验与白名单字段                                              |
| `theme-reveal-guard.test.cjs`                         | 主题揭示动画同步提交与清理                                                          |
| `update-signature.test.cjs`                           | 更新清单规范化签名、防回滚与新版本校验                                              |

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

若 Electron 离屏渲染无法启动（部分环境下 GPU 进程崩溃后窗口不产出画面），改用 Edge CDP 回退。该路径要求构建产物经 http 提供（Edge 会以 CORS 拦截 `file://` 的模块脚本）：

```bash
npm run build
npx vite preview --port 4173 --host 127.0.0.1 --strictPort &
npm run docs:screenshots:edge
```

两条路径共用同一份夹具（`scripts/capture-docs-fixtures.cjs`）与同一组镜头，产出逐张对应。

### 打包发布

```bash
npm run release:build   # 完整发布：审计 → 构建 → 打包 → 校验
```

产物落在 `dist-electron/release-<版本>-<日期>-<时间戳>/`，包含 portable exe、zip、`SHA256SUMS_*.txt`、`security-audit.json` 与 `release-manifest.json`。

发布策略要求版本号是数字三元组（`major.minor.patch`）；允许版本号低于已有 tag 或 GitHub Release（只告警，不阻断），同 tag 的 Release 仍不会被覆盖。

---

## 技术栈

|                   | 版本                     |
| ----------------- | ------------------------ |
| Electron          | 45.6.0（Chromium 156）   |
| React / React DOM | 19.3.1                   |
| TypeScript        | 5.9.3                    |
| Vite              | 8.4.1                    |
| Tailwind CSS      | 4.3.5（`@theme inline`） |
| electron-builder  | 26.18.0                  |

---

## 项目结构

```text
electron/            主进程（CommonJS）
  main.cjs             窗口、IPC 注册、启动 ComfyUI
  ipc-contract.cjs     IPC 通道单一来源（preload 生成 + 接线测试对账）
  preload.cjs          渲染进程桥接（由契约生成）
  environment.cjs      四种布局识别与 Python / Git 解析
  comfy-installer.cjs  ComfyUI 从零安装引擎（镜像克隆 / venv / pip）
  custom-nodes-service.cjs  插件列表 / 启停 / 更新 / 安装 / 卸载
  git-meta.cjs         git 元数据直读（HEAD / refs / pack idx，免 spawn）
  env-service.cjs      pip 包查询与操作
  backup-service.cjs   备份 / 还原 / 迁移
  model-path-service.cjs  extra_model_paths.yaml 模型库管理
  package-manifest.cjs 整合包 manifest 校验与 diff（纯函数）
  environments.cjs     多环境数据模型（迁移 / 展开 / 折叠 / 路径消毒）
  render-guard.cjs     GPU 崩溃分级降级与回升状态机
  proxy-service.cjs    HTTP 代理（Chromium / 环境变量）
  update-service.cjs   启动器自更新（Releases 检查 / SHA-256 / 原子替换）
  announcement-service.cjs  公告拉取（多源 + TTL）
  log-batcher.cjs      日志流批处理（60ms 窗口）
  log-sink.cjs         主进程 console 捕获与落盘
  log-package-service.cjs  一键报障诊断包
  stall-probe.cjs      事件循环卡顿探针
  cli.cjs              无头 CLI（--wosai-cli，JSON + 退出码）
  net-fetch.cjs        主进程 fetch（遵守 session 代理）
  hardware-stats.cjs   CPU / 显存 / 内存 / 磁盘 / GPU
  wosai-service.cjs     WOSAI 节点安装与更新
  encoding.cjs         日志解码与字符清洗
  comfy-launch.cjs     启动参数与环境构建
  comfy-probe.cjs      就绪探测（/system_stats + 端口归属）
  comfy-stop.cjs       停止 ComfyUI（身份校验后结束进程）
  window-factory.cjs   主窗口创建与导航守卫
  window-state.cjs / tray.cjs  窗口状态记忆与托盘
  ipc-index.cjs        18 个 IPC 域的统一注册入口
  terminal-script.cjs  终端脚本生成
  defaults.json        默认设置单一来源
  ipc/                 各功能域的 IPC handler
components/         渲染进程页面
  Dashboard.tsx        首页
  Console.tsx          控制台（导出文本 / 诊断包）
  Versions.tsx         版本（内核 / 插件 / 安装插件 / 安全升级）
  UpgradePanel.tsx     安全升级（就地升级回滚 / 源码同步 / 前端固定）
  Workflows.tsx        工作流库（分类 / 导入 / API 导出 / 缺失节点）
  MaintenancePage.tsx  维护（环境 / 备份 / 模型库 / 模型工具 / 整合包）
  ModelsPage.tsx       模型库管理
  ModelToolsPage.tsx   模型工具（查重 / 元数据 sidecar）
  PackagePage.tsx      整合包 manifest 预览与应用
  ResourcesPage.tsx    资源（WOSAI 节点）
  AppearancePage.tsx   外观（六套配色 + 渲染兼容 + 自定义横幅）
  Settings.tsx         设置（通用 / 环境）
  EnvManager.tsx       多环境名册
  SetupWizard.tsx      ComfyUI 安装向导
  BackgroundDock.tsx   后台任务浮窗
  UpdateSection.tsx    启动器自更新区
  About.tsx            关于
  AppChrome.tsx / AppSidebar.tsx / AppTitleBar.tsx / AppOverlays.tsx  外壳（导航、标题栏、浮层）
  （其余子组件 VersionRow / EnvMirrorPanel / EnvTaskLog / HardwareTile 等按页面就近拆分）
hooks/              渲染进程状态钩子（日志、环境、版本切换、进程控制、渲染保护）
types/              TypeScript 类型分组，types.ts 统一重导出
styles/             样式分片（tokens / base / components / animations），由 index.css 引入
services/           前端服务（主题、GitHub、镜像源、后台任务、错误文案）
scripts/            构建、审计、测试与发布脚本
i18n/               zh/ · zh-TW/ · en/（shell / settings / system 三组）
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

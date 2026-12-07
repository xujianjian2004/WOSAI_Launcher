# 环境维护 / 备份迁移 · 迁移方案文档

> 源项目：`D:\comfyui_envtools`（ComfyUI 环境维护小工具 v3.0.3，PySide6 桌面程序）
> 目标项目：`D:\V-comfyui-launcher`（WOSAI 万象启动器，Electron + React）
> 本文只做**能力盘点与迁移设计**，附高保真设计稿 `environment-backup-mockup.html`。实现阶段按第 11 节分批落地。
>
> **当前状态（2026-12）**：P0–P3 均已实现，见 §10.5。文中 P0 行写的「备份页为占位页」是当时的阶段状态，现由 P2 取代；界面与行为以代码（`components/EnvironmentPage.tsx`、`components/BackupPage.tsx`、`electron/env-service.cjs`、`electron/backup-service.cjs`）为准。

---

## 1. 目标

把源项目里「环境维护」和「备份迁移」两块能力迁进启动器，让用户在同一个程序里完成：

- 看清当前 ComfyUI 的 Python 环境装了什么、装在哪；
- 换源、装包、升级、卸载、查冲突、导入导出依赖清单；
- 把整个 Python 环境备份到别的盘、从备份还原、或迁移到新位置。

判定标准：**功能不缩水、交互更顺手、与启动器既有主题/日志/设置体系一致**，并且不引入第二套 Python 环境解析逻辑。

---

## 2. 源项目盘点

### 2.1 架构

| 层 | 文件 | 说明 |
|---|---|---|
| UI | `app/ui/page_env.py`（25 KB）、`app/ui/page_snapshot.py`（15 KB） | Qt 页面，含卡片布局、进度、日志回调 |
| 服务 | `app/services/env_service.py`（9.6 KB） | 组装层：档案 → 调用 core |
| 核心 | `app/core/packages.py`、`files.py`、`mirrors.py`、`pypi_versions.py` | 纯 Python，无 Qt 依赖，**可直接照搬逻辑** |
| 配置 | `app/config.py` | 档案（Profile）持久化到 `settings.json` |

关键设计：**所有 pip 操作都走 `python -m pip`，禁止直接调 `pip.exe`**，保证作用在档案指定的解释器上（`packages.py` 顶部注释）。这一条要原样继承。

### 2.2 能力清单（环境页）

| 能力 | 源实现 | 关键细节 |
|---|---|---|
| 已装包列表 | `packages.freeze()` → `python -m pip freeze` | 解析三种行：`name==ver`、`-e ...`、`name @ url`；URL 安装的包从文件名反推版本（`version_from_url`），否则版本列为空 |
| 实时过滤 | UI 侧过滤已加载列表 | 不重新跑 pip |
| 包名规范化 | `normalize_name()` | 按 PEP 503：小写、`-_.` 归一，用于"是否已装"比对 |
| 镜像源切换 | `mirrors.MIRRORS`（6 个源）+ `test_all()` | HEAD 请求测延迟（秒），串行 5s 超时，TLS 校验开启 |
| 版本查询 | `pypi_versions.fetch_versions()` | **直接抓镜像 simple 页面解析锚点**（0.3~1s），比 `pip index versions`（约 3s）快一个量级；`packages.query_versions()` 作为兜底 |
| 安装 / 升级 | `pip install [-U] [-i mirror] spec` | 成功后写历史记录（按包名去版本约束） |
| 安装 .whl | `pip install <whl 路径>` | 先校验文件存在 |
| 源码安装 | 目录内若有 `requirements.txt` 走 `-r`，否则 `pip install <dir>` | |
| 卸载 | `pip uninstall -y name` | 列表右键菜单触发 |
| 冲突检测 | `pip check` | 退出码 0 = 无冲突 |
| 导出 / 还原库列表 | `pip freeze > requirements.txt` / `pip install -r` | 还原带进度回调（0.1 → 1.0） |
| 任务日志 | 页面底部共享日志面板 | 复制 / 清空 / 导出 |

### 2.3 能力清单（备份页）

| 能力 | 源实现 | 关键细节 |
|---|---|---|
| 三种模式 | 单选：备份 / 还原 / 迁移 | 源/目标标签随模式变化：备份=环境→备份目录、还原=备份→环境、迁移=环境→新位置 |
| 源目录 | 备份/迁移固定为档案 `python.exe` 所在目录；还原可选 | 避免误操作 |
| 目标目录 | 目录选择器 | 选择后立即刷新剩余空间 |
| 环境体积 | `files.dir_size()` | `os.scandir` 递归，每 2000 项 sleep 1ms 让出 GIL |
| 剩余空间 | `shutil.disk_usage().free` | 三档提示：< 环境大小 → 红色"空间不足"并二次确认；< 2× → 黄色谨慎；否则绿色"空间充足" |
| 复制 | `robocopy src dst /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NP /MT:16` | 返回码 0–7 都算成功，≥8 才失败；超时放宽到 7 天 |
| 进度 | 预扫源文件总数 → 解析 robocopy 输出 `N Copied` 行 → n/total | 粗粒度但可用 |
| 二次确认 | 每种模式文案不同 | 还原明确写"已存在同名文件会被覆盖，建议先关 ComfyUI"；迁移明确写"不删除源目录" |

---

## 3. 迁移原则

1. **不重复解析环境**：源项目有自己的 Profile（多档案、每个档案存 python 路径）。启动器已有 `electron/environment.cjs`，能识别 4 种布局并解析出 `python.exe`（桌面版 `.venv` → `standalone-env`、便携版 `python_embeded`、秋枼/绘世 `python/`、自定义）。迁移后**只认当前安装目录**，不引入第二套档案模型。
2. **不重复存镜像设置**：启动器设置里已有 `usePypiMirror` / `pypiMirrorUrl`（`components/Settings.tsx` 已有 4 个预设）。环境页的"镜像源"块**读写同一份设置**，不新建第二份配置。
3. **Qt 线程模型 → Node 异步 + 流式事件**：源项目用工作线程 + 信号；启动器用 `spawn` + 逐行事件推送到渲染进程。
4. **重操作要能取消**：源项目靠超时兜底；迁移后必须支持取消（robocopy 用 `taskkill /T` 杀进程树），并且关闭窗口时拦截。
5. **只读操作不阻塞 UI**：`pip freeze`、目录扫描、测速全部异步，页面先渲染骨架。

---

## 4. 目标架构

```
渲染进程 (React)
 ├─ MaintenancePage.tsx          维护页外壳（复用 Versions 的 .ui-tabs 分段切换）
 │   ├─ EnvironmentPanel.tsx     环境：已装包 / 镜像 / 安装升级 / 工具
 │   ├─ BackupPanel.tsx          备份：模式 / 路径 / 预检 / 进度
 │   └─ TaskLog.tsx              任务日志（复制 / 清空 / 导出）
 └─ preload.cjs 暴露的 IPC

主进程 (Electron)
 ├─ env-service.cjs      freeze / versions / install / whl / source / uninstall / check / export / restore
 ├─ mirror-service.cjs   镜像表 + 测速（HEAD）
 ├─ backup-service.cjs   dirScan / diskFree / robocopy(备份|还原|迁移) / 取消
 └─ main.cjs             IPC 注册 + 事件转发（task-log / task-progress / task-done）
```

数据流（以"安装 numpy==2.1.0"为例）：

```
按钮 → ipcRenderer.invoke('env-install', {spec})
      → main: 校验 spec → spawn(python, ['-m','pip','install','-i',mirror,spec])
      → stdout/stderr 逐行 → webContents.send('task-log', {taskId, line})
      → 关闭 → invoke 返回 {ok, code}
渲染进程：日志滚动 + 结束刷新已装包列表
```

任务互斥：与现有 `extensionBusy` 同构，增加 `taskBusy`，同一时间只允许一个 pip / robocopy 任务。

---

## 5. 功能设计 · 环境维护

### 5.1 布局（1440×900 基准）

```
┌ 环境 ────────────────────────────────────────────────┐
│ [搜索已装包…]  共 128 个包 · Python 3.13.15 · 当前镜像：阿里云   [刷新] │
├──────────────────────────────┬───────────────────────┤
│ 已安装包（表格，虚拟滚动）        │ 镜像源                 │
│  包名          版本      操作  │  当前镜像 [阿里云 ▾] [测速] [选用] │
│  numpy         2.1.0      …   │  延迟：阿里云 31ms · 清华 48ms …  │
│  torch         2.8.0      …   ├───────────────────────┤
│  …                            │ 安装 / 升级             │
│                               │  库名 [numpy____] 版本 [2.1.0 ▾]  │
│                               │  [安装] [安装 .whl] [源码安装]     │
│                               ├───────────────────────┤
│                               │ 工具                   │
│                               │  [冲突检测] [导出清单]             │
│                               │  [还原清单] [刷新已装包]           │
└──────────────────────────────┴───────────────────────┘
```

- 左栏吃满剩余宽度，右栏固定 420px；窄于 1100px 时上下堆叠。
- 表格列：包名（可复制）、版本（等宽字体、右对齐）、操作（卸载/复制名，hover 出现）。
- 顶部信息条显示 Python 版本与当前镜像，取自 `getEnvironmentInfo`（已有 IPC）。

### 5.2 关键交互

| 场景 | 行为 |
|---|---|
| 输入库名 | 600ms 防抖 → 查该包可用版本（优先 simple 页面，失败再 `pip index versions`）；查询中版本下拉显示"查询中…" |
| 已装同名包 | 版本下拉默认选中已装版本，"安装"按钮变"升级到 x.y.z"（源项目同款逻辑） |
| 安装 | 确认条（不是弹窗）：`将安装 numpy==2.1.0（镜像 阿里云）`，主按钮执行 |
| 卸载 | 必须二次确认，列出影响（其他包可能依赖它） |
| 还原清单 | 先预览文件内容前 20 行 + 包数量，再执行 |
| 冲突检测 | 结果直接写进任务日志，绿色/红色状态条提示"无冲突 / 发现 3 处冲突" |
| 长任务 | 顶部出现细进度条 + 可取消按钮；日志面板自动滚动 |

### 5.3 异常与空态

- 未解析到 Python：整页替换为空态卡片「未找到可用的 Python 解释器」+「去设置」按钮（复用现有缺失解释器的提示文案）。
- `pip freeze` 失败：显示错误首行 + 「查看完整日志」。
- 镜像测速全失败：提示"当前网络无法访问任何镜像，将使用官方源"。

---

## 6. 功能设计 · 备份 / 还原 / 迁移

### 6.1 布局

```
┌ 操作模式 ──────────────────────────────────────────────┐
│  (●) 备份  环境 → 备份目录    ( ) 还原  备份 → 环境    ( ) 迁移  环境 → 新位置 │
├ 路径 ─────────────────────────────────────────────────┤
│ 源（环境 python 目录）：D:\…\ComfyUI\.venv\Scripts      [浏览…] │
│ 目标（备份目录）      ：[________________________]      [浏览…] │
├ 预检 ─────────────────────────────────────────────────┤
│ 环境大小 0.01 GB · 目标盘剩余 322 GB · ✅ 空间充足        │
│ ⚠ 还原会覆盖目标目录中的同名文件，建议先关闭 ComfyUI      │
├───────────────────────────────────────────────────────┤
│ [开始备份]   进行中：[████████░░ 62%]  9 812 / 15 800 文件 · 取消 │
└───────────────────────────────────────────────────────┘
```

### 6.2 三种模式的行为差异

| 模式 | 源 | 目标 | 结束提示 |
|---|---|---|---|
| 备份 | 固定为当前环境的 Python 目录（只读展示） | 用户选 | "已备份到 …（XX GB）" |
| 还原 | 用户选备份目录 | 固定为当前环境 | "已还原，建议重启 ComfyUI" |
| 迁移 | 固定 | 用户选 | "已复制到新位置，源目录未删除" |

### 6.3 预检与安全

1. **磁盘空间**：`fs.statfs(目标盘)` 与环境体积比较，三档（不足 / 不足 2 倍 / 充足），不足时必须二次确认。
2. **目标校验**：目标目录不能位于源目录内部（避免自我递归），不能是盘根（避免整盘复制），还原时目标必须是合法 Python 目录（含 `python.exe`）。
3. **前置阻断**：ComfyUI 正在运行时禁止还原/迁移（文件被占用），提示先停止；备份允许（只读）。
4. **还原前自动备份（新增）**：勾选项「还原前先把当前环境备份到 <环境目录>.bak-<时间戳>」，默认勾选。源项目没有这一步，是迁移后要补的最大安全缺口。
5. **可取消**：`taskkill /PID <pid> /T /F`，取消后提示"已复制部分文件保留在目标目录"。

### 6.4 进度

- 启动前扫描源目录文件数（异步，带"正在统计…"），得到 total。
- robocopy 输出里解析 `N Copied` 行 → `N / total`；同时显示已复制 MB（可选）。
- 扫描耗时用 `fs.opendir` 递归，每 2000 项 `await new Promise(setImmediate)` 让出事件循环（对应源项目让出 GIL 的做法）。

---

## 7. IPC 契约

| 通道 | 入参 | 返回 |
|---|---|---|
| `env-freeze` | — | `{ ok, packages: [{name, version}], python }` |
| `env-versions` | `{ name }` | `{ ok, versions: string[], source: 'simple' \| 'pip' }` |
| `env-install` | `{ spec, upgrade? }` | `{ ok, code }` |
| `env-install-whl` | `{ path }` | `{ ok, code }` |
| `env-install-source` | `{ dir }` | `{ ok, code }` |
| `env-uninstall` | `{ name }` | `{ ok, code }` |
| `env-check` | — | `{ ok, conflicts: string[] }` |
| `env-export` | `{ path? }` | `{ ok, path }`（未给路径则弹保存框） |
| `env-import` | `{ path }` | `{ ok, code }` |
| `mirror-test` | — | `{ [name]: ms \| null }` |
| `backup-info` | `{ path }` | `{ envBytes, freeBytes }` |
| `backup-run` | `{ mode, source, target, safetyCopy? }` | `{ ok, code, bytes }` |
| `task-cancel` | `{ taskId }` | `{ ok }` |

事件：`task-log`（逐行）、`task-progress`（0–1 + 计数）、`task-done`（结果），均带 `taskId`，渲染进程按任务号归并。

---

## 8. 关键实现要点

1. **pip 一律 `-m pip`**：`spawn(python, ['-m','pip','install', ...])`，不拼字符串、不经 shell；`spec` 用 `^[A-Za-z0-9._\-\[\]=<>!~+]+$` 校验，拒绝空格与分号。
2. **镜像只在有配置时传 `-i`**：沿用 `settings.usePypiMirror` / `pypiMirrorUrl`，与环境页"选用"按钮写同一份设置。
3. **版本查询走 simple 页面**：`GET {index}/{name}/` 解析 `<a>` 锚点，`{name}-{version}-…` 取版本段；失败回退 `pip index versions`（解析 `Available versions:`）。
4. **robocopy 调用**：`/E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /NFL /NDL /NP /MT:16`；返回码 0–7 视为成功、≥8 失败；超时按 7 天计（等同不限时）。
5. **进程统一收口**：复用 `custom-nodes-service.cjs` 里已修好的 `run()` 约定（settle-on-timeout、UTF-8/GBK 解码、行回调），抽成 `electron/task-runner.cjs` 供环境与备份共用。
6. **长路径**：Windows 260 字符限制，robocopy 与 Node 都可能失败；路径超过 240 字符时提示选择更短的目录。

---

## 9. 安全

- **命令注入**：全部 `spawn` 数组参数；包名/版本正则白名单；whl 与源码目录必须是用户通过选择器拿到的绝对路径且存在。
- **路径逃逸**：还原/迁移的目标目录不得是源目录的父级或子级，不得是盘根；所有路径 `path.resolve` 后再比较。
- **破坏性操作**：还原默认叠加"自动备份"；迁移永不删除源（与源项目一致，并在 UI 上明写）。
- **凭据**：日志行过滤 `-i https://user:pass@…` 形态的 URL（源项目未处理，这里补齐）。

---

## 10. 与现有功能的协作

| 现有能力 | 复用方式 |
|---|---|
| `environment.cjs`（4 种布局 + Python 解析） | 环境页/备份页的 python 与目录来源，不新增解析 |
| `AppSettings.usePypiMirror/pypiMirrorUrl` | 环境页镜像块读写同一字段 |
| 控制台日志 / 通知条 | 页面内独立任务日志；里程碑事件（安装完成、备份完成）走右上角通知 |
| `runExtensionTask` 的互斥锁思路 | 新增 `taskBusy`，pip 与扩展操作互斥（都要写同一个 venv） |
| `.ui-tabs` 分段切换 | 维护页「环境 / 备份」切换，和「内核 / 插件 / 安装插件」一致 |
| `fs.statfs`（hardware-stats 已用） | 备份页磁盘剩余空间 |

导航入口：侧栏新增 **维护**（扳手图标），内含两段。子页默认停在「环境」。

---

## 10.5 实施状态

| 阶段 | 状态 | 落地内容 |
|---|---|---|
| P0 | ✅ 已实现 | 侧栏新增「维护」入口，内含「环境」「备份」两个子页；环境页只读：223 个包（`pip freeze`，约 0.35s）、实时搜索、Python 版本/解释器/环境类型、镜像测速（6 个源并发 HEAD）与「选用」（写入现有 `pypiMirrorUrl`）；备份页为占位页，明确标注未开放 |
| P1 | ✅ 已实现 | 安装 / 升级（版本下拉自动查询，走镜像 simple 页面）/ .whl / 源码（自动识别 requirements.txt）/ 卸载（二次确认）/ pip check（冲突行高亮）/ 清单导出与还原（系统对话框）；所有 pip 操作串行流式输出到页内任务日志，支持取消（taskkill /T），完成自动刷新包列表 |
| P2 | ✅ 已实现 | 备份 / 还原 / 迁移三种模式；预检（环境体积 + 文件数 + 目标盘剩余，三档空间提示）；robocopy /MT:16 复制并按文件行推进进度；可取消（taskkill /T）；还原前自动备份 `<环境>.bak-<时间戳>` 且默认开启；源/目标互相包含与空目录校验 |
| P3 | ✅ 已实现 | 「依赖体检」：按各插件 requirements.txt 与 `pip freeze` 比对（名称级），插件页弹窗列出缺包并可一键补装（复用流式 pip 任务）；「备份历史」：成功记录写入 `launcher-data/backup-history.json`，备份页在日志区第二个标签展示，可打开目标目录、可清空 |

实现文件（P2 追加）：`electron/backup-service.cjs`（环境根解析、目录扫描、robocopy 行解析与取消）、`components/BackupPage.tsx`、IPC `backup-precheck` / `backup-run` / `backup-cancel` + `backup-task` 事件流。

实现文件（P1 追加）：`electron/main.cjs`（`env-install` / `env-install-whl` / `env-install-source` / `env-uninstall` / `env-check` / `env-export` / `env-import` / `env-task-cancel` + `env-task` 事件流）、`env-service.cjs`（spec/name 白名单、`runStreaming`、`pipArgs`、`parseCheck`、`queryVersions`）。

实现文件：`electron/env-service.cjs`（freeze 解析、版本反推、镜像测速）、`components/EnvironmentPage.tsx`、`components/BackupPage.tsx`、`services/mirrorSources.ts`（设置页与环境页共用的镜像清单）、`scripts/env-service.test.cjs`。

## 11. 分阶段计划

| 阶段 | 范围 | 验收 |
|---|---|---|
| P0 | 维护页外壳 + 环境页只读（已装包、搜索、Python/镜像信息）+ 镜像测速 | 128 个包 1 秒内列出；测速结果与手动 `curl` 一致 |
| P1 | 安装 / 升级 / .whl / 源码 / 卸载 / 冲突检测 / 导出导入清单 + 任务日志 | 装一个真实包并在 `pip freeze` 里看到；取消能停住 pip |
| P2 | 备份 / 还原 / 迁移 + 预检 + 进度 + 取消 + 还原前自动备份 | 备份 `.venv` 后在目标盘能直接 `python -c "import torch"`；取消后进程树无残留 |
| P3 | 依赖体检（缺失依赖清单，插件页一键补装）、备份历史列表 | 插件缺依赖可在弹窗里一次补装；备份页历史标签能看到最近记录 |

---

## 12. 测试计划

- **纯函数单测**（不联网）：`freeze` 行解析（`==` / `@ url` / `-e`）、`version_from_url`、包名规范化、版本排序、robocopy 行解析、spec 校验、路径包含判断。
- **进程级测试**：用 `python -c` 伪造输出验证 `run()` 的编码与超时；robocopy 用临时目录跑小样本（已存在的 `ps-bridge` 测试同款思路）。
- **手工验收**：备份 24 GB 环境计时、取消后残留检查、还原后启动 ComfyUI。

---

## 13. 待确认问题（已定）

1. 入口放在侧栏「维护」，与「设置」分开。
2. 暂不支持多套环境档案；启动器当前是单环境。
3. 还原前自动备份默认开启，可在备份页关闭。
4. 备份产物由备份页的历史标签管理：可打开目标目录、可清空记录。

# 技术栈升级分析报告

日期：2026-12-02　｜　对象：V-comfyui-launcher（WOSAI 万象启动器）v1.2.0
方法：`npm outdated` 实测 + 源码静态分析（Electron 主进程 API、CSS 结构、测试基线）

> 本文是 2026-12-02 当天的升级记录，正文保留当时的产物名与版本号。此后命名已统一为 `WOSAI Launcher` / `WOSAI_Launcher_*`，包标识改为 `wosai-launcher`；版本基线已于 2026-12 重置为 1.0.0，产物路径与版本号以 `docs/Release_1.0.0.md` 为准（原 1.2.x 发布说明已删除，可从 Git 历史取回）。当前依赖版本以 `package.json` 为准，正文的「现状快照」只代表升级前的状态。

---

## 1. 现状快照

| 层 | 组件 | 当前 | 说明 |
|---|---|---|---|
| 运行时 | Electron | **28.3.3** | 已停止维护（官方只维护最近三个大版本） |
| 渲染 | React / React DOM | 18.3.1 | 18 已进入维护期 |
| 语言 | TypeScript | 5.8.3 | 5.9 为 5.x 末版 |
| 构建 | Vite | 4.5.14 | 4.x 已 EOL |
| 构建 | @vitejs/plugin-react | 4.7.0 | |
| 样式 | Tailwind CSS | 3.4.17 | 3.x 仍在维护，但 4.x 已是主线 |
| 打包 | electron-builder | 24.13.3 | |
| 构建机 | Node | 26.13.1 | 满足 Vite 8（^20.19 或 ≥22.12）与 Electron 45（≥22.12） |

规模：13 个页面组件、`index.css` 666 行（26 处 `@apply`、`@layer base/components` 两级）、79 项自动化测试（node:test）、`tsc --noEmit` 与 `vite build` 常跑。

---

## 2. 落后清单（`npm outdated` 实测 22 项）

| 包 | 当前 | 最新 | 跨大版本 | 影响面 |
|---|---|---|---|---|
| electron | 28.3.3 | **45.6.0** | 是 | 运行时内核、安全补丁 |
| vite | 4.5.14 | **8.4.1** | 是 | 构建 |
| @vitejs/plugin-react | 4.7.0 | **6.3.1** | 是 | 构建 |
| tailwindcss | 3.4.17 | **4.3.5** | 是 | 全部样式 |
| react / react-dom | 18.3.1 | **19.3.1** | 是 | 渲染层 |
| @types/react(-dom) | 18.3.x | 19.3.x | 是 | 类型 |
| typescript | 5.8.3 | 7.0.2（5.x 末版 5.9.3） | 是 | 类型检查 |
| lucide-react | 0.263.1 | 1.86.0 | 是 | 图标 API |
| electron-builder | 24.13.3 | 26.18.0 | 是 | 打包 |
| yauzl | 2.10.0 | 3.4.0 | 是 | PS 节点 ZIP 校验 |
| javascript-obfuscator | 4.2.2 | 5.11.0 | 是 | 发布脚本（非运行时） |
| rcedit | 4.0.1 | 5.0.2 | 是 | 图标/版本资源 |
| cross-env / concurrently / wait-on | 7 / 8 / 7 | 10 / 10 / 9.5 | 是 | 仅 npm scripts |
| sharp | 0.34.5 | 0.35.6 | 否 | 构建期图片处理 |
| autoprefixer | 10.4.20 | 10.7.1 | 否 | 随 Tailwind 4 可能移除 |
| terser / png-to-ico / react-window | 5.44 / 3.0 / 2.2.3 | 5.51 / 3.0.2 / 2.5.4 | 否 | 低风险 |

---

## 3. 逐项可行性

### 3.1 Electron 28 → 45　【改动面 M，风险 中低，收益 高】

- **兼容性基础**：主进程仅用到 `app / BrowserWindow / ipcMain / dialog / shell` 与 `child_process`，没有 `protocol`、`nativeTheme`、`@electron/remote`、原生模块（sharp 只在构建期用），无 `appendSwitch` 之类易被移除的开关。跨 17 个大版本升级的主要风险点是 Chromium 行为，而不是 API。
- **收益**：安全补丁（28 已不接收 CVE 修复）、新版 Chromium 对 View Transitions / `@property` 等的稳定性、Vulkan/DirectComposition 等渲染改进。
- **必须同步**：`electron-builder` 24 → 26（24 对高版本 Electron 的打包支持缺失）。
- **回归重点**：无边框窗口拖拽区（`WebkitAppRegion`）、最大化/最小化、`showOpenDialog` 默认目录、`shell.openPath`、单实例锁、外部链接拦截、portable 启动时的相对路径。
- **前提**：npm 包 `engines` 要求 Node ≥22.12，本机 26.13.1 满足。

### 3.2 Vite 4 → 8 + plugin-react 6　【改动面 S，风险 低】

- 配置只用 `base: './'`、`server.port/host/strictPort`、`build.minify: 'terser'` 与产物命名，没有 `manualChunks`、`optimizeDeps` 特调，迁移成本低。
- 需注意：Rollup 5 的产物拆分、`terser` 选项校验更严；`base: './'` 在 Electron `file://` 下的相对路径行为要复测（当前已依赖它）。
- 与 Electron 分批做，避免"构建变了 + 内核变了"同时排障。

### 3.3 Tailwind 3 → 4　【改动面 L，风险 中高，收益 中】

需要改的地方是全项目唯一的大工程：

1. `postcss.config.cjs` 换成 `@tailwindcss/postcss`（autoprefixer 由 v4 内置）；
2. `index.css` 顶部的 `@tailwind base/components/utilities` 改为 `@import "tailwindcss"`；
3. 自定义色阶（`gray.750/850/950`、`blue/purple` 品牌梯度）从 `tailwind.config.cjs` 迁到 `@theme` 变量；`tailwind.config.cjs` 的 `content` 改为自动探测；
4. 26 处 `@apply` 逐条核对（v4 对 `@apply` 与 `@layer` 的解析规则有变）；
5. 六个主题 + 三个页面（启动 / 外观 / 关于）做视觉回归，重点看 `--surface-*`、`--wash`、`--nav-active-*` 这些语义变量在浅纸/深色两套下的表现。

收益主要是构建速度与未来维护；**如果只为"能用"，不升也可**。

### 3.4 React 18 → 19　【改动面 S–M，风险 中低】

- 组件均以 `React.FC<Props>` 显式声明，`children` 已显式写在 `ThemeProvider` 等类型里，不受 19 的 props 变化影响。
- `react-window` 2.5.4 与 `lucide-react` 1.86 均声明支持 React 19。
- 重点复测：`flushSync` 位于 `startViewTransition` 回调内（主题揭示），19 的批处理时序需要实测；StrictMode 双调用下 `setThemeId` 的幂等（已用 `if (next === themeId) return` 挡住）。
- `lucide-react` 0.x → 1.x 是**独立风险**：图标命名有重命名/移除（此前已踩过 `CircleHelp` 不存在），需要逐个核对 12 个导入文件里的图标名。

### 3.5 TypeScript 5.8 → 7.0　【不建议现在升】

7.0 是原生编译器，属于语义级替换，诊断输出与增量行为都可能与 5.x 不同；本项目靠 `tsc --noEmit` 作为门禁，贸然切换会把"代码有问题"和"编译器变了"混在一起。
建议先升到 **5.9.3**（同大版本，零风险），等 7.x 生态稳定再单独评估。

### 3.6 其它

- `yauzl` 2 → 3：主入口仍是 CJS，但 `open/lazyEntries` 的回调与校验细节有变化，PS 节点安装的 ZIP 校验路径需要回归（有 20 项 ps-bridge 测试覆盖，成本可接受）。
- `electron-builder` 26：`afterPack`、portable 目标配置兼容；`files` 白名单不变。
- `concurrently / cross-env / wait-on / rcedit / javascript-obfuscator`：只影响脚本与发布产物，可随批次顺带升级。
- `electron-packager` 17 在 `scripts/build-release.cjs` 中没有被调用（实际走 electron-builder），属于可删除的死依赖。

---

## 4. 建议路线

### 方案 B（推荐）：分四批，每批独立提交、独立验证

| 批次 | 内容 | 改动面 | 验证 |
|---|---|---|---|
| ① 构建链 | vite 8、plugin-react 6、typescript 5.9.3、terser/sharp 等 minor | S | `tsc` + 79 测试 + `vite build` + Electron 里加载 dist 冒烟 |
| ② 内核与打包 | electron 45、electron-builder 26、yauzl 3；顺带删 `electron-packager` | M | 无框窗口、对话框、外链、单实例、portable 包启动 |
| ③ 渲染层 | react/react-dom 19、@types 19、lucide 1.86、react-window 2.5 | S–M | 主题揭示动画（View Transition）、控制台滚动、列表虚拟化 |
| ④ 样式层 | tailwindcss 4 + @tailwindcss/postcss，重写 config→@theme | L | 六主题 × 三页面截图对比、暗/浅两套语义变量 |

顺序理由：先换"不改变行为"的构建链，再换内核，再换框架，最后才是改动最大的样式——出问题时能一眼定位在哪一层。

### 方案 A（保守）：只做 ① ②，样式与 React 不动
适合只想拿安全补丁、不想承担视觉回归的场景。

### 方案 C（激进）：一次全上，含 TS 7
不建议：Tailwind 4 的视觉回归与 TS 7 的诊断变化会互相干扰，排障成本远高于收益。

---

## 5. 每批的验收清单

1. `node node_modules/typescript/bin/tsc --noEmit`
2. `node --test scripts/*.test.cjs`（当前 79 项全绿）
3. `node node_modules/vite/bin/vite.js build`，再以 `file://` 加载 `dist/index.html` 冒烟
4. 启动页 / 外观页 / 关于页 / 控制台 四张截图（1200×800 与 1000×700）
5. 主题切换揭示动画（圆周扩散）正常、`prefers-reduced-motion` 下降级
6. PS 节点状态卡片、版本页、维护页各点一次
7. 最后跑一次 `node scripts/build-release.cjs` 出 portable 包并启动

## 6. 风险与回滚

- 每批一个分支 + 一次提交，`package.json`/`package-lock.json` 成对变更；
- 版本号用 `^` 时先在本地 `npm ci` 复现，再提交锁文件；
- Tailwind 批若视觉回归不通过，直接回退 `tailwindcss@3.4.17` 与 `postcss.config.cjs`，其余批次不受影响；
- 发布前保留上一版 portable 包用于对比。

## 7. 结论

**可以升级，且 Electron 这一项应当尽快做**（28 已无安全更新）。整体推荐走方案 B：先构建链、再内核、再 React、最后 Tailwind；TypeScript 停在 5.9.3，等 7.x 成熟单独评估。

---

## 附录 A：第 ② 批执行记录（Electron 45，2026-12-02）

### 变更

| 项 | 变更前 | 变更后 |
|---|---|---|
| electron | ^28.1.0（实装 28.3.3 / Chromium 120） | **^45.6.0（Chromium 156）** |
| electron-builder | ^24.9.1 | **^26.18.0** |
| electron-packager | ^17.1.2 | **删除**（`scripts/build-release.cjs` 实际走 electron-builder，从未调用 packager） |
| yauzl | ^2.10.0 | **^3.4.0**（3.0 的破坏性变更只影响自定义 `RandomAccessReader`，我们用默认实现，API 不变） |
| `build.win.sign` | `null` | **删除**（builder 26 的 schema 不再接受该键，会直接报 "configuration.win should be one of these: null"） |
| `.npmrc` | 无 | 新增：`electron_mirror` / `electron_builder_binaries_mirror` 指向 npmmirror |

### 为什么需要 .npmrc

本机实测：Electron 二进制从 GitHub Release 拉取，4MB 耗时 21.5s（`npm install` 会长时间停在 "Downloading Electron binary..."）；同一文件走 npmmirror 只要 0.37s，差约 60 倍。已把两个二进制源固定到 npmmirror，registry 不变。

### 验收结果

| 项 | 结果 |
|---|---|
| `tsc --noEmit` | 通过 |
| `node --test scripts/*.test.cjs` | 79/79 通过（首轮出现过一次 `EPERM rename` 抖动，单独重跑与连续三轮全量均通过，判定为 Windows 文件占用偶发） |
| `vite build` | 通过，产物与升级前同量级（js 334 kB / css 49 kB） |
| 开发态 Electron 45 启动 | 通过，`Electron/45.6.0`、`Chrome/156.0.8078.114` |
| 无框窗口拖拽区 | `WebkitAppRegion: drag` 仍在，标题栏按钮齐全 |
| 最小化 / 最大化 / 还原 | 实测 1200×802 → 最大化 2560×1392 → 还原 → 最小化 → 恢复，全部正常 |
| 主题揭示动画 | `startViewTransition` 可用，`::view-transition-new(root)` 的 clip-path 动画正常（Chromium 156） |
| PS 节点状态卡片 | 正常返回 `installed 0.3.6`（yauzl 3 未影响 ZIP 校验路径，20 项 ps-bridge 测试全绿） |
| 渲染进程异常 | 重新加载后无任何 exception / console error |
| 四个主要页面截图 | 启动 / 控制台 / 版本 / 维护，无布局错位、无样式丢失 |
| `electron-builder --win dir` | 通过，`afterPack` 正常写入图标与版本资源 |
| `electron-builder --win portable` | 通过，产出 `V_comfyui_launcher_1.2.0.exe`（111 MB），双击可启动并渲染 |
| 完整 `build-release.cjs` | **未执行**：该脚本按发布策略拒绝同版本重建（需要先升版本号并打标签），属于发版决策，不在升级批次内 |

### 备注

- builder 26 提示 `signAndEditExecutable: false` 会连图标/版本资源编辑一起跳过，并建议改用 `signExecutable: false`。当前保持原样：`scripts/afterPack.cjs` 已用 rcedit 自行写入图标与版本信息，行为不变；若以后去掉 afterPack 里的 rcedit，可一并切换到 `signExecutable: false`。
- 下一批（① 构建链：Vite 8 / plugin-react 6 / TS 5.9.3）尚未开始，可直接在此提交之上继续。

---

## 附录 B：第 ① 批执行记录（构建链，2026-12-02）

### 变更

| 项 | 变更前 | 变更后 |
|---|---|---|
| vite | ^4.4.5（实装 4.5.14） | **^8.4.1** |
| @vitejs/plugin-react | ^4.0.3 | **^6.3.1** |
| typescript | ^5.0.2（实装 5.8.3） | **^5.9.3**（5.x 末版，按计划不越到 7.x） |
| terser | ^5.44.1 | ^5.51.4 |
| sharp | ^0.34.5 | ^0.35.6 |
| autoprefixer | ^10.4.20 | ^10.7.1 |
| png-to-ico | ^3.0.1 | ^3.0.2 |
| wait-on / concurrently / cross-env | 7 / 8 / 7 | 9.5.1 / 10.1.0 / 10.1.0 |

未动：`rcedit`（4.x，只在 `afterPack` 里写图标与版本号，属打包链路，留给后续批次）、`tailwindcss` 3.4.17（下一批 ④ 再动）、React 18（批次 ③）。

`vite.config.ts` **零改动**即可工作：`base: './'`、`server.port/host/strictPort`、`build.minify: 'terser'` 与产物命名在 Vite 8 的 schema 中均未变。

### 验收结果

| 项 | 结果 |
|---|---|
| `tsc --noEmit`（TS 5.9.3） | 通过，无新增诊断 |
| `node --test scripts/*.test.cjs` | 79/79 通过 |
| `vite build` | 通过，1259 modules，js 336 KB / css 47 KB（与升级前基本持平，gzip 103 KB）；产物中无 dev-only 字符串（`react-dom.development`、`Warning: ` 均为 0） |
| 开发服务器 | Vite 8.4.1 在 127.0.0.1:5174 正常启动，`strictPort` 生效 |
| 开发态应用 | Electron 45 加载 Vite 8 的 dev server 正常渲染 |
| 渲染进程异常 | 重新加载后零 exception / console error |
| 主题揭示动画 | View Transition 正常；`prefers-reduced-motion` 下降级为瞬时（2ms 应用，无运行中过渡） |
| PS 节点状态卡片 | 正常返回 `installed 0.3.6` |
| 六个页面截图 | 启动 / 外观 / 版本 / 维护 / 控制台 / 关于：无错位、无样式丢失、协议双栏折行正常 |
| 打包（portable） | `electron-builder --win portable` 通过，产出 exe 可启动并完整渲染（`file://` 下相对路径正常，验证了 `base: './'` 在 Vite 8 仍然成立） |

### 备注

- Vite 8 报的产物大小口径与 Vite 4 略有差异（Vite 8 报 352.94 kB，实际文件 336,351 字节），比较体积时以文件实际大小为准。
- 下一批：③ React 19（含 lucide 1.x 图标名核对）；④ Tailwind 4 是改动最大的一批，需要六主题视觉回归。

### 遗留

- `.cache/v8-portable/win-unpacked`（约 388 MB）在打包后删除失败，疑似仍有文件句柄未释放；该目录在 `.gitignore` 内，不影响仓库，可在本机重启后清理。
---

## 附录 C：第 ③ 批执行记录（React 19，2026-12-02）

### 变更

| 项 | 变更前 | 变更后 |
|---|---|---|
| react / react-dom | ^18.2.0（实装 18.3.1） | **^19.3.1** |
| @types/react / @types/react-dom | 18.3.x | **19.3.x** |
| lucide-react | ^0.263.1 | **^1.86.0** |
| react-window | ^2.2.3 | **^2.5.4** |
| 新增 components/icons/GithubMark.tsx | — | 自带 GitHub 标志（Octicons mark-github，MIT） |
| 新增 scripts/lucide-icons.test.cjs | — | 图标名守卫测试 |

### 图标名核对结果

全项目共 **49 个** lucide 图标（分布在 12 个文件）。逐个与 lucide-react 1.86.0 的导出比对：**48 个存在，唯一缺失的是 Github** —— lucide 1.x 删除了全部品牌图标（Github / Twitter 等）。

处理方式：把 GitHub 猫头标志自带到 components/icons/GithubMark.tsx（继承 currentColor，与旁边的 lucide 图标一致），关于页改用它。

并把这套核对固化成测试 scripts/lucide-icons.test.cjs：以后再升 lucide 大版本时，图标缺失会直接让测试失败，而不是等到界面出现空白格子。

### 验收结果

| 项 | 结果 |
|---|---|
| tsc --noEmit（@types/react 19） | 通过，无新增诊断（组件早已显式声明 props，未触发 19 的 children / 隐式 any 变化） |
| node --test scripts/*.test.cjs | **81/81 通过**（79 + 新增 2 条图标守卫） |
| vite build | 通过；产物 js 420 KB / gzip 128 KB（React 18 时为 336 KB / 103 KB，**React 19 体积增加约 25%**）；产物中仍无 dev-only 代码 |
| 开发态应用 | Vite 8 dev server + Electron 45 正常渲染 |
| 渲染进程 | 重新加载后零 exception / console error（React 19 对 props / ref 更严格，未触发任何警告） |
| 主题揭示动画 | View Transition 正常；prefers-reduced-motion 下降级为瞬时（2ms） |
| 五个页面截图 | 启动 / 控制台 / 版本 / 资源 / 关于：无错位、无样式丢失、列表项完整、无空白断层 |
| GitHub 标志 | 关于页与打包版均渲染为清晰的猫头标志，非空白 / 方框 |
| 打包（portable） | electron-builder --win portable 通过，exe 启动并完整渲染，关于页图标齐全 |

### 备注

- GitHub 标志是填充式图形，与 lucide 的描边图标在视觉重量上略有差异（可选优化：改用 24px 版 octicon 或调整颜色深浅）。
- react-window 升到 2.5.4 未引入新警告；版本页表格由普通 DOM 渲染，未受影响。
- 下一批只剩 ④ Tailwind 4：改动面最大，需要六主题 × 三页面的视觉回归，建议单独一批、单独验证。

### 遗留

- .cache/r19-portable/win-unpacked（约 399 MB）与上一批的 .cache/v8-portable/win-unpacked（约 388 MB）删除失败（Windows 文件句柄未释放），两者都在 .gitignore 内，重启后可清理。
---

## 附录 D：第 ④ 批执行记录（Tailwind 4，2026-12-02）

### 变更

| 项 | 变更前 | 变更后 |
|---|---|---|
| tailwindcss | ^3.4.17 | **^4.3.5** |
| 新增 @tailwindcss/vite | — | **^4.3.5**（Vite 插件，取代 PostCSS 管线） |
| autoprefixer | ^10.7.1 | 删除（Tailwind 4 自带前缀处理） |
| tailwind.config.cjs | 139 行配置 | **删除**，内容迁入 index.css 的 @theme |
| postcss.config.cjs | tailwind + autoprefixer | **删除** |
| vite.config.ts | plugins: [react()] | plugins: [react(), tailwindcss()] |
| index.css | @tailwind base/components/utilities | @import "tailwindcss" + @source + @theme |

### 迁移要点

1. **颜色仍是运行时变量。** 主题切换器在 <html> 上改写 `--gray-900` 等三元组，Tailwind 只是引用它们：
   `--color-gray-900: rgb(var(--gray-900));`
2. **Tailwind 4 不再支持 `<alpha-value>`。** 照搬 v3 的写法会生成
   `color-mix(in srgb, rgb(var(--gray-700) / <alpha-value>) 70%, transparent)`——浏览器直接丢弃这条声明，
   所有带透明度的颜色（`border-gray-700/70`、`bg-red-600/80`…）会失效。去掉占位符后，
   同样的修饰符编译成合法的 `color-mix(in srgb, rgb(var(--gray-700)) 70%, transparent)`。
3. **`@apply` 不能引用自定义类。** `.ui-btn-primary { @apply ui-btn … }` 在 v4 会失败，
   改成把基础配方写成一个选择器列表（.ui-btn, .ui-btn-primary, …），类名契约不变。
4. **`placeholder:` 变体在 `@apply` 里会被丢掉。** v3 的 `@apply placeholder:text-gray-500`
   在 v4 里静默消失，输入框占位文字退回正文颜色。改为手写 `.ui-field::placeholder { color: var(--color-gray-500) }`。
5. **圆角刻度按 v3 数值对齐**，避免升级后转角变大：--radius-sm 0.125rem、DEFAULT/md 0.25rem、lg 0.375rem、xl 0.5rem。

### 验收结果

| 项 | 结果 |
|---|---|
| `tsc --noEmit` | 通过 |
| `node --test scripts/*.test.cjs` | **81/81 通过** |
| `vite build` | 通过；css 47 KB → 61 KB（gzip 9.4 → 11.8 KB，v4 的 preflight 与主题变量更多） |
| 六主题配色 | 逐一核对：卡片背景、边框、品牌色、导航高亮与各主题 anchor 完全一致（canvas 为设计上的浅纸工作区，非主题 page 色） |
| 组件类声明审计 | 逐条核对 .ui-btn / .ui-btn-* / .ui-icon-btn / .ui-card / .ui-panel / .ui-row* / .ui-field / .ui-toggle / .ui-page-title / .ui-section-title 的编译结果，属性齐全 |
| 占位符颜色 | 深色 rgb(177,160,166)、浅色 rgb(99,99,99)，与正文有明显区分（迁移后曾退化为正文色，已修） |
| 启动页 / 设置页截图 | 深浅两套主题均无错位、无样式丢失 |
| 主题揭示动画 | View Transition 正常（与本批无关，仍可用） |
| 打包（portable） | electron-builder --win portable 通过，exe 启动并完整渲染；设置页占位符颜色正确 |

### 备注

- v4 的 preflight 与 v3 不同（默认边框色改为 currentColor、placeholder 默认色不同），本项目所有边框都显式给了颜色，因此没有受影响。
- `.cache` 下三个打包中间目录（v8/r19/tw4 的 win-unpacked）删除失败，Windows 文件句柄未释放；均在 .gitignore 内，重启后可清理。

### 收尾

方案 B 四批全部完成：① 构建链（Vite 8 / plugin-react 6 / TS 5.9.3）、② 内核与打包（Electron 45 / builder 26）、
③ 渲染层（React 19 / lucide 1.86）、④ 样式层（Tailwind 4）。TypeScript 仍停在 5.9.3，等 7.x 成熟再单独评估。
---

## 附录 E：Tailwind 4 迁移后的配色修正（2026-12-02）

### 现象

升级后浅纸工作区（霞光紫、青松绿、晴空蓝、落日橙）出现「反差过强」：画布是浅色纸面，卡片却仍是主题自己的深色（霞光紫的卡片实测 `#3A1D27`），画布与卡片的对比度高达 **12.7:1**，而「外观」页的预览色块（由 `workspaceTokens` 直接算出）始终是浅色——预览与实际对不上。

### 原因

不是配色本身变了，而是 Tailwind 4 的编译方式变了：

| | 编译结果 | 变量在哪一层替换 |
|---|---|---|
| Tailwind 3 | `.bg-gray-800 { background-color: rgb(var(--gray-800) / 1) }` | 在**元素**上替换，画布的 `--gray-800` 覆盖能传到每张卡片 |
| Tailwind 4 | `.bg-gray-800 { background-color: var(--color-gray-800) }` | `--color-gray-800: rgb(var(--gray-800))` 声明在 `:root`，自定义属性会**在声明处**把 var() 解析掉，于是整棵树继承的是升级前就冻结的深色值 |

换句话说，`index.css` 里给浅色画布准备的那套 `--gray-*` 覆盖（`html.light, .ui-canvas:not(.is-dark)`）在 v4 下对所有 Tailwind 工具类失效了，只有画布自身因为带内联 `canvasTokens` 才是浅色。

### 修正

- `index.css`：`@theme` 改为 **`@theme inline`**——Tailwind 把取值直接写进工具类（`background-color: rgb(var(--gray-800))`），替换重新回到元素层，覆盖恢复生效。
- `index.css`：`.ui-field::placeholder` 改用 `rgb(var(--gray-400))`（v3 的占位符基准色，比先前的 gray-500 更轻），同样走元素层。
- 新增 `scripts/tailwind-theme.test.cjs`：断言 `@theme inline` 存在、调色板没有写死颜色、没有任何规则通过 `var(--color-*)` 读取主题色（那会把调色板冻结在 `:root`）。

### 结果

| 主题 | 画布 | 卡片 | 画布↔卡片对比度 |
|---|---|---|---|
| 霞光紫 | `#F1E9EC` | `#3A1D27` → **`#FCFBFB`** | 12.71 → **1.15** |
| 青松绿 | `#ECF1E9` | **`#FBFCFB`** | → 1.1x |
| 晴空蓝 | `#E9EDF1` | **`#FBFBFC`** | → 1.1x |
| 落日橙 | `#F1ECE9` | **`#FCFBFB`** | → 1.1x |
| 暮色黑（自带深色） | `#1A212E` | `#202635` | 1.07（不变） |

界面重新回到「外观」页预览所展示的那套纸面配色，层级改由发丝描边承担（描边/卡片 1.31–1.37），文字对比度保持不变（正文 15.9:1，辅助文字 7.7:1）。暮色黑不受影响。

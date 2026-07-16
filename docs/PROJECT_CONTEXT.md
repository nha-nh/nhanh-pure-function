# nhanh-pure-function 项目概览与开发约定

> 新对话开始时，请先完整阅读本文件。本文只描述整个项目长期有效的信息，不记录某个具体功能、类、方法、临时分支或当前任务状态。

## 1. 项目定位

`nhanh-pure-function` 是一个以浏览器为主要运行环境的 TypeScript 工具库，提供动画、二进制数据转换、浏览器 API、Canvas 可视化、DOM 交互、文件操作、格式化、数学计算、类型工具、通用工具和数据验证等能力。

| 项目 | 当前值 |
| --- | --- |
| npm 包名 | `nhanh-pure-function` |
| 当前版本 | `4.6.3` |
| 许可证 | MIT |
| 主要语言 | TypeScript |
| 主要运行环境 | 浏览器 |
| 源码入口 | `src/index.ts` |
| 构建目录 | `dist` |
| 发布内容 | `dist` |

项目倾向提供可直接组合的工具和浏览器能力封装。新增公共能力时，应保持通用、干净、职责单一，避免把具体业务协议或过早抽象放入核心库。

## 2. 目录结构

```text
nhanh-pure-function/
├─ src/                 TypeScript 源码
│  ├─ Animate/          动画与数值过渡
│  ├─ Blob/             二进制数据与图像转换
│  ├─ Browser/          浏览器 API 封装
│  ├─ Canvas/           Canvas 坐标轴与时间轴
│  ├─ Element/          DOM 交互
│  ├─ File/             文件读取、选择和下载
│  ├─ Format/           数据与字符串格式化
│  ├─ Math/             几何、坐标和 GIS 计算
│  ├─ Types/            TypeScript 工具类型
│  ├─ Utility/          通用工具函数
│  ├─ Valid/            数据验证与几何判断
│  ├─ Constant.ts       公共常量
│  ├─ index.less        库级样式
│  └─ index.ts          npm 根入口
├─ test/                已有 Jest 测试
├─ docs/                项目文档
├─ dist/                构建产物，不应手工编辑
├─ README.md            用户文档与模块说明
├─ package.json         包信息、脚本和发布入口
├─ tsconfig.json        TypeScript 配置
├─ vite.config.mts      Vite 库构建配置
├─ jest.config.ts       已有 Jest 配置
└─ babel.config.json    Babel 配置
```

`node_modules`、`dist` 和 `coverage` 已被 Git 忽略。`.env` 可能包含环境信息，检查项目时不要输出或提交其中的敏感内容。

## 3. 源码模块

| 模块 | 主要职责 | 结构特点 |
| --- | --- | --- |
| `Animate` | 动画调度、振荡器、数值过渡和贝塞尔缓动 | 通过模块 `index.ts` 导出 |
| `Blob` | Base64、Data URL、ArrayBuffer、Uint8Array、File 与图像 URL 转换 | 面向浏览器二进制数据 |
| `Browser` | FPS、剪贴板、打印区域、标签页通信、窗口、声音和 WebSocket | 包含 `modules/` 子模块 |
| `Canvas.Axis` | 坐标轴、图层、覆盖物、几何图形、交互创建和视图适配 | 项目中规模最大的子系统之一 |
| `Canvas.TimeAxis` | 时间轴初始化、拖拽、时间提示、曲线和渐变填充 | 从根入口单独导出 |
| `Element` | 滚动结束、外部点击、拖放和全屏 | 直接操作 DOM 与事件 |
| `File` | 文件读取、文件选择、下载、进度和中止 | 使用 fetch、XHR、Blob 和 DOM API |
| `Format` | 百分比、千分位、单位、URL 文件名、时间戳和字符串格式化 | 纯数据转换为主 |
| `Math` | 经纬度与平面坐标转换、点线距离和圆弧计算 | 服务于 GIS 和可视化场景 |
| `Types` | 必填、可选、深度可选和可变等类型工具 | 只包含 TypeScript 类型 |
| `Utility` | 空闲调度、条件等待、对象合并、UUID、防抖、颜色、快捷键和撤销重做 | 通用能力集合，包含子模块 |
| `Valid` | 数字数组、误差范围、点在多边形、直线与矩形和数据类型判断 | 数据结构与几何验证 |
| `Constant` | 扩展名、MIME、单位、纸张尺寸和窗口目标等常量 | 位于 `src/Constant.ts` |
| `_Tip` | 注册提示处理器，并根据 Promise 结果执行链式提示 | 直接定义在 `src/index.ts` |

README 是公开模块和用法的主要说明；源码是最终事实来源。README 与实现不一致时，应先核对源码和声明输出，再决定更新代码还是文档。

## 4. 导出和命名方式

根入口 `src/index.ts` 通过 barrel export 暴露主要模块：

```ts
export * from "./Constant";
export * from "./Animate";
export * from "./Blob";
export * from "./Browser";
export * from "./Canvas/Axis";
export * from "./Canvas/TimeAxis";
export * from "./Element";
export * from "./File";
export * from "./Format";
export * from "./Math";
export * from "./Types";
export * from "./Utility";
export * from "./Valid";
```

公共符号通常采用 `_模块_功能` 命名，例如 `_Animate_Schedule`、`_Browser_CopyToClipboard`、`_File_Select`、`_Format_Percentage`、`_Math_LngLatToPlane`、`_Utility_Debounce` 和 `_Valid_DataType`。

新增能力时优先遵循所在模块的既有命名、文件组织和导出方式，不要仅为了统一外观而大范围重命名历史 API。模块代码较多时可以放在独立文件或 `modules/` 下，再由模块 `index.ts` 导出。

## 5. 技术栈与 TypeScript 配置

主要工具：

- TypeScript `5.7`
- Vite `6`
- `vite-plugin-dts`
- `vite-plugin-checker`
- `vite-tsconfig-paths`
- `vite-plugin-css-injected-by-js`
- Less
- Jest、ts-jest 和 babel-jest（已有测试基础设施）

`tsconfig.json` 的关键设置是 `target: "ESNext"`、`module: "ESNext"`、`declaration: true`、`strict: true` 和 `moduleResolution: "bundler"`。

`moduleResolution: "bundler"` 与当前 Vite 库构建方式匹配，也避免继续使用已弃用的旧 Node 模块解析模式。不要为了消除弃用提示改回 `node` 或 `node10`，也不需要用 `ignoreDeprecations` 掩盖已经迁移完成的问题。

项目启用了严格类型检查。新增源码应尽量使用明确类型、泛型和原生平台类型，不应通过大范围 `any`、类型断言或关闭检查来绕过错误。

## 6. 构建与发布

Vite 使用库模式，以 `src/index.ts` 为入口，生成：

- `dist/index.es.js`
- `dist/index.cjs.js`
- `dist/index.d.ts`

`package.json` 分别通过 `main`、`module` 和 `types` 指向这些入口，并且只发布 `dist`。

CSS 通过 `vite-plugin-css-injected-by-js` 注入构建产物。声明文件由 `vite-plugin-dts` 生成，并保留模块化结构。检查声明导出时应沿 `export *` 链路核对，不要只在根声明文件中搜索符号文本。

常用命令：

```powershell
npm install
npm run watch
npm run build
npm run build:dev
```

`dist` 是生成目录。不要直接修改其中的 JavaScript 或声明文件；需要修正输出时应修改 `src` 或构建配置后重新构建。

## 7. 验证规则

项目已有测试文件和 Jest 配置，但对 Codex 有以下明确约束：

- 除非用户明确要求，或者 Codex 先提出建议并获得用户明确同意，否则不得安装、添加、运行或调用任何测试框架。
- 未经同意，不得创建测试文件。
- 不得擅自删除已有测试、测试配置或测试依赖。
- 默认使用类型检查、编译、构建、静态检查和人工检查验证改动。

默认验证命令：

```powershell
.\node_modules\.bin\tsc.cmd --noEmit
npm run build
git diff --check
git status --short
```

根据改动范围，还应检查：

- 新公共符号是否沿模块入口和根入口正确导出。
- `dist` 中 ESM、CJS 和声明是否生成成功。
- 声明文件中的导出链是否完整。
- README 是否需要同步更新。
- 是否意外修改了依赖、锁文件、测试或无关模块。

只有用户授权后才能运行 `npm test`。

## 8. 代码和 API 约定

### 公共 API

- 公共函数、类、类型、配置字段、属性和方法应写清晰 JSDoc。
- 公开命名优先遵循 `_模块_功能` 约定和所在模块的历史风格。
- 公共能力应通用、干净、可组合，避免绑定具体业务后端或页面流程。
- 大型实现应拆到独立文件，通过模块入口导出，不要继续膨胀已有 `index.ts`。
- 新增根级导出前先判断它是否属于已有模块；通常应先从模块 `index.ts` 导出。

### 设计边界

- 拒绝没有现实需求的扩展点、状态、配置和抽象层。
- 不替调用方实现明显属于业务协议的逻辑。
- 对维持内部不变量所必需的输入和状态进行运行时校验。
- 对常见错误给出明确错误；不需要为完全无意义的调用构建复杂恢复机制。
- 修改已有 API 时考虑向后兼容，不随意改变已发布函数的参数、返回值和命名。

### 浏览器环境

许多模块依赖 DOM、Canvas、File、Blob、URL、XMLHttpRequest、BroadcastChannel、Clipboard、WebSocket 或 `requestAnimationFrame`。设计和类型检查时要明确浏览器环境，不要无意中引入只在 Node.js 中存在的运行时 API 或类型。

例如计时器类型优先使用平台无关的 `ReturnType<typeof setTimeout>`，而不是在浏览器工具代码中强依赖 `NodeJS.Timeout`。

## 9. 文件编码与编辑注意事项

项目中文内容使用 UTF-8。Windows PowerShell 的默认读取方式可能把部分中文显示成乱码，但终端乱码不等于文件已损坏。

建议使用：

```powershell
Get-Content -Encoding UTF8 README.md
```

或使用 Node.js、编辑器等明确支持 UTF-8 的工具读取。不要仅凭一次乱码输出就批量重写历史文件。

编辑时还应遵守：

- 使用精确文件路径和最小修改范围。
- 保留用户已有或无关的工作区改动。
- 不使用 `git reset --hard`、`git checkout --` 等破坏性方式清理工作区。
- 提交前运行 `git diff --check`。
- 不把生成目录、覆盖率目录、临时文件或凭据加入 Git。

## 10. 新对话的推荐了解顺序

新对话不要依赖旧聊天记忆，应按以下顺序建立上下文：

1. 完整阅读本文件。
2. 阅读 `README.md`，了解面向用户的模块和示例。
3. 阅读 `package.json`、`tsconfig.json` 和 `vite.config.mts`，确认当前版本、构建和类型配置。
4. 阅读 `src/index.ts`，确认真实根导出。
5. 运行 `git status -sb` 和 `git log -8 --oneline`，了解当前分支和改动；不要把这些临时状态写回本项目概览。
6. 根据用户任务进入对应模块，先读模块 `index.ts` 和直接依赖，不要无目的遍历全部源码。
7. 修改前确认需求边界、公共 API、兼容性和验证方式。
8. 修改后按第 7 节执行允许的验证，并清楚报告没有运行哪些检查。

## 11. 文档维护原则

本文件用于长期项目介绍，不用于记录某次开发任务的进度。

适合写入本文件的信息：

- 项目定位和模块职责
- 长期有效的目录与导出结构
- 技术栈、构建和发布方式
- 公共代码约定
- 测试与验证规则
- 新对话的通用了解顺序

不应写入本文件的信息：

- 某一个类或方法的详细设计
- 当前功能的实现进度
- 临时分支、worktree、提交 SHA 或审查结果
- 尚未确认的方案和待办事项
- 会随着单次任务结束而失效的上下文

具体功能的设计、实施计划和任务交接应放在独立文档中，避免让项目概览快速过期。

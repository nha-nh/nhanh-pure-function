# 项目上下文与 Codex 交接说明

> 新对话开始时，请先完整阅读本文件，再根据“当前开发状态”核对 Git 分支和工作区。
> 快照日期：2026-07-15。

## 1. 项目定位

- npm 包名：`nhanh-pure-function`
- 当前版本：`4.6.3`
- 项目目标：提供以浏览器为主要运行环境的 TypeScript 工具函数。
- 代码风格：公开符号通常使用 `_模块_功能` 命名，例如 `_File_Select`、`_File_ChunkUploader`。
- 根入口：`src/index.ts`，各模块通常通过自己的 `index.ts` 作为 barrel export。
- 发布内容：只发布 `dist`。

主要源码模块：

- `Animate`
- `Blob`
- `Browser`
- `Canvas`
- `Element`
- `File`
- `Format`
- `Math`
- `Types`
- `Utility`
- `Valid`

## 2. 技术栈与构建

- TypeScript `5.7`
- Vite `6`
- `vite-plugin-dts` 生成声明文件
- 构建目标：ESM、CJS 和 TypeScript 声明
- `tsconfig.json` 使用 `moduleResolution: "bundler"`
- `tsconfig.json` 开启 `strict`、`declaration`，目标为 `ESNext`

常用命令：

```powershell
.\node_modules\.bin\tsc.cmd --noEmit
npm run build
git diff --check
git status --short
```

`npm run build` 应生成：

- `dist/index.es.js`
- `dist/index.cjs.js`
- `dist/index.d.ts`

声明文件保持模块化结构，并不会把所有符号文本内联到根声明：

```text
dist/index.d.ts
  -> export * from './File'
dist/File/index.d.ts
  -> export * from './chunkUploader'
dist/File/chunkUploader.d.ts
  -> 具体公开类型和类
```

不要因为根 `dist/index.d.ts` 没有直接出现某个符号名称，就误判为未导出。

## 3. 必须遵守的项目规则

### 测试规则

- 除非用户明确要求，或者 Codex 先提出建议并获得用户明确同意，否则不得安装、添加、运行或调用任何测试框架。
- 未经同意，不得创建测试文件。
- 项目已有 Jest 和 `test/`，但这不代表可以自行运行 `npm test` 或 Jest。
- 默认验证方式是类型检查、编译、构建、声明检查、静态检查和人工检查。
- 不得擅自删除已有测试或测试依赖。

### 实现偏好

- 所有公共类都应保持通用、干净，拒绝过度设计。
- 只有已经形成广泛共识、且确实属于核心职责的能力才进入通用类。
- 公共类、配置、类型字段、属性和方法必须写清晰 JSDoc。
- 代码较多时可以单独建文件，不必把所有功能堆进模块 `index.ts`。
- 不替用户隐藏错误调用；只校验维持内部不变量所必需的输入和状态。
- 不擅自修改无关代码、依赖、构建配置或用户已有改动。

### 文件编码注意事项

部分旧文件在 Windows PowerShell 的 `Get-Content` 输出中可能显示为乱码，但文件实际内容未必损坏。例如 Node.js 能正确读取 `package.json` 的中文描述。不要仅凭终端显示就批量重写旧文件；编辑前先使用 UTF-8 感知方式确认实际编码。

## 4. 分片上传功能的已确认设计

设计文档：

- `docs/superpowers/specs/2026-07-15-chunk-uploader-design.md`

实施计划：

- `docs/superpowers/plans/2026-07-15-chunk-uploader.md`

目标类：

```ts
new _File_ChunkUploader<TResult>({
  chunkSize,
  concurrency,
  retryCount,
  retryDelay,
  onChange,
});
```

核心职责：

- 文件切片
- 固定并发 worker 调度
- 单片进度和整体快照
- 软暂停与恢复
- 取消和 `AbortSignal`
- 单片自动重试
- 上传完其他分片后汇总失败
- `retryFailed()` 只重试失败片
- 调用方提供 `completedChunks` 后跳过已上传片
- 返回按分片索引排序的完整结果

明确不属于核心类的职责：

- HTTP 请求协议
- 文件哈希，包括 `crypto.subtle.digest`
- 服务端上传会话初始化、查询、合并或终止
- IndexedDB、OPFS、文件句柄等浏览器持久化
- 多文件上传队列
- 动态修改分片大小或并发数

这些差异由调用方提供的 handler 和外部业务逻辑适配。文件哈希也由调用方自行实现。

### 关键行为

- 默认 `concurrency = 3`。
- 默认 `retryCount = 0`，因为核心类不知道后端接口是否幂等。
- 默认 `retryDelay = 0`。
- 单片最终失败不会立即终止其他分片；队列排空后整体进入 `failed`。
- 用户通过 `retryFailed()` 决定是否重试失败片。
- `pause()` 是软暂停：不终止正在执行的 handler，只阻止新尝试开始。
- `cancel()` 才触发 abort，并立即拒绝当前上传 Promise。
- 同一实例同时只允许一个上传任务；新文件必须先 `reset()`。
- 多文件并行使用多个实例。
- `completedChunks` 由调用方从服务端或自己的持久化层获得；核心类不负责保存它。
- 恢复索引必须先整批验证整数、唯一和范围，再修改内部记录，避免半更新。
- 空文件是合法输入，应完成并返回空结果。

### 主要公开方法

- `upload(file, handler, options?)`
- `pause()`
- `resume()`
- `cancel(reason?)`
- `retryFailed()`
- `reset()`

上传 handler 收到的上下文包含文件、分片、索引、分片编号、字节范围、总片数、`AbortSignal` 和 `reportProgress()`。

## 5. 当前 Git 与工作区状态

### 主工作区

- 路径：`C:\Users\Administrator\Desktop\nhanh-pure-function`
- 原主分支快照：`main` at `e2ee5e1`
- `main` 相对 `origin/main` 领先 3 个已确认文档提交：
  - `bd11e2c docs: 设计分片上传类`
  - `1e692b0 docs: 补充分片断点续传设计`
  - `e2ee5e1 docs: add chunk uploader implementation plan`
- 本交接文档从该快照创建独立分支 `codex/project-context-handoff`。

### 分片上传功能 worktree

- 路径：`C:\Users\Administrator\Desktop\nhanh-pure-function\.worktrees\chunk-uploader`
- 分支：`codex/chunk-uploader`
- 当前提交：`05cc9af`
- 当前工作树：干净
- `.worktrees/` 已加入 `.gitignore`。
- worktree 中的 `node_modules` 是指向主工作区 `node_modules` 的本地 junction，不进入 Git。原因是 `tsconfig.json` 的相对 `typeRoots` 在 worktree 中否则找不到依赖类型。

功能分支提交：

```text
20b6ad8 feat(file): add chunk uploader contracts
2e7213f feat(file): implement chunk upload scheduling
57d15be fix(file): gate chunk retries while paused
ebdf5ac feat(file): add chunk upload controls
b826918 fix(file): guard chunk upload reentrancy
05cc9af docs(file): document chunk uploader
```

功能分支修改范围：

- `src/File/chunkUploader.ts`
- `src/File/index.ts`
- `README.md`

## 6. 当前功能完成度与未决问题

四个实施任务都已完成，并分别经过实现代理自查、任务级规格审查和代码质量审查。最近一次控制器验证结果：

- `tsc --noEmit` 通过
- `npm run build` 通过
- ESM、CJS、声明文件生成成功
- 声明导出链正确
- `git diff --check` 通过
- 未创建测试文件，未运行测试框架

但是整分支终审结论为 `With fixes`，功能分支当前不应合并。终审发现 3 个 Important：

1. **失败片进度未归零**
   最终失败片可能保留最后一次尝试上报的 `uploadedBytes`。整体 getter 又汇总所有记录，因此 failed 状态可能显示虚高甚至 100% 的进度。设计定义只应统计 completed 和 active 分片。建议最终标记 `failed` 前把该片进度归零。

2. **软暂停存在同步重入窗口**
   waiter 被 `resume()` 释放后，`onChange` 可以同步再次调用 `pause()`；旧 continuation 仍可能启动 handler。`uploading` 通知中的同步 pause 也有同类风险。建议让暂停等待循环重检状态，并在真正调用 handler 前重新建立暂停边界，同时保留 generation/attempt 检查。

3. **迟到非法进度的校验顺序错误**
   `reportProgress()` 目前先验证 `NaN/Infinity`，再判断 generation/attempt 是否过期。已取消或旧尝试的迟到回调因此可能抛异常，而不是被完全忽略。建议先判断回调是否仍属于当前活动尝试，仅对有效回调校验参数。

这三项都体现了设计语义与实施计划细节之间的冲突。继续修改前，应请用户确认“以设计语义为准”并修复三项 Important。推荐这样处理。

终审还记录了一个非阻塞 Minor：`retryDelay` 定时器不可取消，长延迟任务 cancel/reset 后可能暂时保留旧任务引用，直到定时器到期。generation 已阻止状态污染，因此它是资源生命周期优化，不是正确性缺陷。按照“通用、干净、避免过度设计”的偏好，默认先不处理，除非用户明确要求。

## 7. 新对话的推荐接手步骤

1. 阅读本文件、分片上传设计和实施计划。
2. 运行：

   ```powershell
   git worktree list
   git -C .worktrees/chunk-uploader status -sb
   git -C .worktrees/chunk-uploader log --oneline -8
   ```

3. 向用户确认是否允许“设计语义优先”，修复上述 3 个 Important；不要默认处理 retry timer Minor。
4. 在 `codex/chunk-uploader` worktree 中一次性完成修复。
5. 不创建或运行测试；使用类型检查、完整构建、声明检查、`git diff --check` 和静态时序复核。
6. 再做一次整分支只读审查。
7. 只有终审无 Critical/Important 后，才进入合并、提交或推送功能分支的步骤。

## 8. 交接时不要做的事

- 不要在 `main` 上直接继续实现分片上传。
- 不要把文档分支和功能 worktree 当作同一个分支。
- 不要删除或重建用户已有 worktree。
- 不要用 `git reset --hard`、`git checkout --` 等破坏性命令清理状态。
- 不要为了类型声明文本匹配去修改 Vite/dts 构建配置。
- 不要把 HTTP、哈希、合并或持久化塞进 `_File_ChunkUploader`。
- 不要未经用户同意创建测试文件或运行 Jest。

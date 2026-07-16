# 分片上传类 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `File` 模块中新增协议无关的 `_File_ChunkUploader`，支持切片、并发、进度、软暂停、取消、失败重试和调用方提供的已完成分片恢复。

**Architecture:** 全部公开类型与实现集中在 `src/File/modules/chunkUploader.ts`，并通过 `src/File/modules/index.ts` 汇总导出。类只调度调用方提供的 handler；`src/File/index.ts` 负责导出 modules，README 说明用法，不引入后端协议或持久化职责。

**Tech Stack:** TypeScript 5.7、浏览器 `Blob`/`File`/`AbortController`、Vite 6。

## Global Constraints

- 不安装依赖，不修改 `package.json` 或 `package-lock.json`。
- 不创建测试文件，不安装、运行或调用 Jest 等测试框架。
- 验证仅使用 `tsc --noEmit`、`npm run build`、声明检查、`git diff --check` 和人工静态核对。
- 默认值固定为：`concurrency = 3`、`retryCount = 0`、`retryDelay = 0`。
- 软暂停不终止活动 handler；只有 `cancel()` 触发 `AbortSignal`。
- 一个实例同时只允许一个任务，重新上传新文件前必须显式 `reset()`。
- HTTP、哈希、上传会话、合并、服务端查询及浏览器文件持久化不进入核心类。
- 所有公开类、配置、类型字段、属性和方法都写完整 JSDoc。
- 内部注释只解释并发调度、状态转换、任务代次隔离和迟到回调。

## File Map

- Create: `src/File/modules/chunkUploader.ts` — 公开契约、状态、错误和调度器。
- Create: `src/File/modules/index.ts` — File 子模块统一导出入口。
- Modify: `src/File/index.ts:1` — 导出新能力。
- Modify: `README.md:173` — File 模块说明和最小示例。
- Reference: `docs/superpowers/specs/2026-07-15-chunk-uploader-design.md`。

---

### Task 1: 建立类型契约、校验和状态快照

**Files:**
- Create: `src/File/modules/chunkUploader.ts`

**Interfaces:**
- Consumes: 原生 `Blob | File`、`AbortSignal`。
- Produces: 设计文档中的全部公开类型、`ChunkUploadError` 和类状态基础。

- [ ] **Step 1: 写入公开类型及逐字段 JSDoc**

必须精确提供以下签名，并给每个公开字段写用途说明：

```ts
export type ChunkUploaderState =
  | "idle" | "uploading" | "paused" | "failed" | "completed" | "cancelled";
export type ChunkStatus = "pending" | "uploading" | "completed" | "failed";

export interface ChunkUploaderOptions {
  chunkSize: number;
  concurrency?: number;
  retryCount?: number;
  retryDelay?: number;
  onChange?: (snapshot: ChunkUploaderSnapshot) => void;
}

export interface ChunkUploadContext {
  file: Blob | File;
  chunk: Blob;
  index: number;
  partNumber: number;
  totalChunks: number;
  start: number;
  end: number;
  size: number;
  signal: AbortSignal;
  reportProgress(uploadedBytes: number): void;
}

export type ChunkUploadHandler<TResult = unknown> =
  (context: ChunkUploadContext) => Promise<TResult>;
export interface CompletedChunk<TResult> { index: number; result: TResult; }
export interface ChunkUploadOptions<TResult> {
  completedChunks?: readonly CompletedChunk<TResult>[];
}

export interface ChunkSnapshot {
  readonly index: number;
  readonly partNumber: number;
  readonly start: number;
  readonly end: number;
  readonly size: number;
  readonly status: ChunkStatus;
  readonly attempts: number;
  readonly uploadedBytes: number;
  readonly error?: unknown;
}

export interface ChunkUploaderSnapshot {
  readonly state: ChunkUploaderState;
  readonly progress: number;
  readonly totalBytes: number;
  readonly uploadedBytes: number;
  readonly totalChunks: number;
  readonly completedChunks: number;
  readonly failedChunks: number;
  readonly activeChunks: number;
  readonly pendingChunks: number;
  readonly chunks: readonly ChunkSnapshot[];
}
```

- [ ] **Step 2: 添加内部记录、错误类型和配置校验**

```ts
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type ChunkRecord<TResult> = Mutable<ChunkSnapshot> & { result?: TResult };

export class ChunkUploadError extends Error {
  readonly failedChunks: readonly ChunkSnapshot[];
  readonly completedChunks: readonly ChunkSnapshot[];

  constructor(failed: readonly ChunkSnapshot[], completed: readonly ChunkSnapshot[]) {
    super(`${failed.length} 个分片上传失败`);
    this.name = "ChunkUploadError";
    this.failedChunks = failed;
    this.completedChunks = completed;
  }
}
```

实现以下校验：

- `assertPositiveInteger`：用于 `chunkSize`、`concurrency`。
- `assertNonNegativeInteger`：用于 `retryCount`。
- `assertNonNegativeNumber`：用于 `retryDelay`。
- 非有限或非整数值抛 `TypeError`；范围错误抛 `RangeError`；不自动修正。

- [ ] **Step 3: 建立类字段和构造函数**

```ts
export class _File_ChunkUploader<TResult = unknown> {
  readonly chunkSize: number;
  readonly concurrency: number;
  readonly retryCount: number;
  readonly retryDelay: number;

  private readonly onChange?: (snapshot: ChunkUploaderSnapshot) => void;
  private _state: ChunkUploaderState = "idle";
  private _file?: Blob | File;
  private records: ChunkRecord<TResult>[] = [];
  private handler?: ChunkUploadHandler<TResult>;
  private controller?: AbortController;
  private generation = 0;
  private rejectCurrent?: (reason?: unknown) => void;
  private readonly resumeWaiters = new Set<() => void>();

  constructor(options: ChunkUploaderOptions) {
    const {
      chunkSize, concurrency = 3, retryCount = 0, retryDelay = 0, onChange,
    } = options;
    assertPositiveInteger(chunkSize, "chunkSize");
    assertPositiveInteger(concurrency, "concurrency");
    assertNonNegativeInteger(retryCount, "retryCount");
    assertNonNegativeNumber(retryDelay, "retryDelay");
    this.chunkSize = chunkSize;
    this.concurrency = concurrency;
    this.retryCount = retryCount;
    this.retryDelay = retryDelay;
    this.onChange = onChange;
  }
}
```

- [ ] **Step 4: 实现只读 getter 和快照复制**

实现 `state`、`file`、`progress`、`totalBytes`、`uploadedBytes`、`totalChunks`、`completedChunks`、`failedChunks`、`activeChunks`、`pendingChunks`、`chunks`，全部带 JSDoc。

```ts
get uploadedBytes(): number {
  return this.records.reduce((sum, item) => sum + item.uploadedBytes, 0);
}
get progress(): number {
  if (this.totalBytes === 0) return this._state === "completed" ? 100 : 0;
  return Number(((this.uploadedBytes / this.totalBytes) * 100).toFixed(2));
}
get chunks(): readonly ChunkSnapshot[] {
  return this.records.map(({ result: _result, ...item }) => ({ ...item }));
}
```

`emit()` 生成完整快照。外部 `onChange` 异常不得破坏调度状态：捕获后用 `queueMicrotask` 异步上抛。

- [ ] **Step 5: 实现切片和 completedChunks 恢复**

`createRecords(file)` 使用 `Math.ceil(file.size / chunkSize)` 创建偏移记录；空文件返回空数组。

`applyCompleted(records, completed)` 验证索引为整数、无重复且不越界，然后设置：

```ts
record.status = "completed";
record.uploadedBytes = record.size;
record.result = item.result;
```

- [ ] **Step 6: 类型检查并提交基础结构**

Run: `.\node_modules\.bin\tsc.cmd --noEmit`

Expected: exit code `0`。

```powershell
git add -- src/File/modules/chunkUploader.ts
git commit -m "feat(file): add chunk uploader contracts"
```

---

### Task 2: 实现上传调度、进度和失败处理

**Files:**
- Modify: `src/File/modules/chunkUploader.ts`

**Interfaces:**
- Consumes: Task 1 的记录、getter、切片和恢复方法。
- Produces: `upload()`、固定并发 worker、单片重试和有序结果。

- [ ] **Step 1: 实现 upload 初始化**

```ts
upload(
  file: Blob | File,
  handler: ChunkUploadHandler<TResult>,
  options: ChunkUploadOptions<TResult> = {},
): Promise<TResult[]> {
  if (this._state !== "idle") {
    return Promise.reject(new Error("当前实例已有上传任务，请先 reset"));
  }
  const records = this.createRecords(file);
  try { this.applyCompleted(records, options.completedChunks ?? []); }
  catch (error) { return Promise.reject(error); }
  this._file = file;
  this.handler = handler;
  this.records = records;
  return this.startRun(records.filter((item) => item.status === "pending"));
}
```

- [ ] **Step 2: 实现 startRun 和固定 worker 池**

`startRun(queue)` 创建新的 `AbortController` 和 generation，将状态设为 `uploading`，保存当前 reject，然后启动 `Math.min(concurrency, Math.max(queue.length, 1))` 个 worker。

同时在本任务实现 worker 依赖的私有暂停原语；Task 3 只添加公开的 `pause()` / `resume()`：

```ts
private waitWhilePaused(): Promise<void> {
  if (this._state !== "paused") return Promise.resolve();
  return new Promise((resolve) => this.resumeWaiters.add(resolve));
}

private releaseResumeWaiters(): void {
  const waiters = [...this.resumeWaiters];
  this.resumeWaiters.clear();
  waiters.forEach((resolve) => resolve());
}

private delayRetry(): Promise<void> {
  if (this.retryDelay === 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, this.retryDelay));
}
```

每个 worker 共享同一队列并同步 `shift()`：

```ts
while (queue.length > 0 && generation === this.generation) {
  await this.waitWhilePaused();
  if (generation !== this.generation) return;
  const record = queue.shift();
  if (record) await this.runChunk(record, generation);
}
```

worker 全部结束后：有失败片则进入 `failed` 并 reject `ChunkUploadError`；否则进入 `completed` 并 resolve `records.map(item => item.result as TResult)`。空文件和全部恢复的任务通过空队列直接完成。

- [ ] **Step 3: 实现单片执行与每轮独立重试**

`runChunk(record, generation)` 使用局部 `runAttempts`，每次 `retryFailed()` 都重新获得 `retryCount + 1` 次尝试。

handler 上下文必须精确构造为：

```ts
{
  file: this._file,
  chunk: this._file.slice(record.start, record.end),
  index: record.index,
  partNumber: record.partNumber,
  totalChunks: this.records.length,
  start: record.start,
  end: record.end,
  size: record.size,
  signal: this.controller.signal,
  reportProgress,
}
```

失败且仍可重试时，将状态改回 `pending`、进度归零并等待 `retryDelay`；重试耗尽后设为 `failed`，worker 继续取其他分片。

- [ ] **Step 4: 实现安全进度报告**

`reportProgress(value)` 必须：

- 非有限数抛 `TypeError`。
- 夹取到 `0..record.size`。
- 单次尝试内只增不减。
- generation、record 状态或 attempts 不匹配时忽略。
- handler resolve 后强制设置为 `record.size`。

使用当前尝试编号隔离上一次尝试的迟到进度：

```ts
const attempt = record.attempts;
const reportProgress = (value: number): void => {
  if (!Number.isFinite(value)) throw new TypeError("uploadedBytes 必须是有限数");
  if (
    generation !== this.generation ||
    record.status !== "uploading" ||
    record.attempts !== attempt
  ) return;
  const clamped = Math.min(record.size, Math.max(0, value));
  record.uploadedBytes = Math.max(record.uploadedBytes, clamped);
  this.emit();
};
```

- [ ] **Step 5: 类型检查和人工调度核对**

Run: `.\node_modules\.bin\tsc.cmd --noEmit`

Expected: exit code `0`。

人工确认：worker 数不超过并发值；结果按索引返回；恢复分片不进入队列；失败片不阻止其他分片。

- [ ] **Step 6: 提交核心调度**

```powershell
git add -- src/File/modules/chunkUploader.ts
git commit -m "feat(file): implement chunk upload scheduling"
```

---

### Task 3: 实现暂停控制、取消、失败重试和复用边界

**Files:**
- Modify: `src/File/modules/chunkUploader.ts`

**Interfaces:**
- Consumes: Task 2 的 `startRun()`、generation、`waitWhilePaused()` 和 `releaseResumeWaiters()`。
- Produces: `pause()`、`resume()`、`cancel()`、`retryFailed()`、`reset()`。

- [ ] **Step 1: 实现软暂停公开控制**

`pause()` 只把 `uploading` 改为 `paused`，活动 handler 不受影响。`resume()` 先恢复 `uploading`，再调用 `releaseResumeWaiters()`。其他状态调用两方法均为 no-op。

- [ ] **Step 2: 实现 cancel 和 AbortError**

`cancel(reason)` 仅处理 `uploading | paused`：

1. 保存并清空 `rejectCurrent`。
2. 递增 generation。
3. 调用 `controller.abort(reason)`。
4. 把仍为 `uploading` 的记录恢复为 `pending` 且进度归零。
5. 状态改为 `cancelled`，释放 waiters 并 emit。
6. 立即 reject 当前 Promise，错误 `name = "AbortError"`。

generation 必须先变化，确保不遵守 signal 的 handler 迟到完成时也不能写入状态。

- [ ] **Step 3: 实现 retryFailed**

```ts
retryFailed(): Promise<TResult[]> {
  if (this._state !== "failed") {
    return Promise.reject(new Error("只有 failed 状态可以重试失败分片"));
  }
  const failed = this.records.filter((item) => item.status === "failed");
  failed.forEach((item) => {
    item.status = "pending";
    item.uploadedBytes = 0;
    item.error = undefined;
  });
  return this.startRun(failed);
}
```

- [ ] **Step 4: 实现 reset**

`uploading | paused` 时抛 `Error`。其他状态递增 generation，清空 controller、handler、file、records、reject 和 waiters，将状态恢复 `idle` 并 emit。

- [ ] **Step 5: 类型检查和状态机人工核对**

Run: `.\node_modules\.bin\tsc.cmd --noEmit`

Expected: exit code `0`。

人工确认：软暂停不 abort；取消立即 reject；迟到回调被 generation 隔离；失败重试保留成功结果；非 idle 重复 upload 被拒绝。

- [ ] **Step 6: 提交控制行为**

```powershell
git add -- src/File/modules/chunkUploader.ts
git commit -m "feat(file): add chunk upload controls"
```

---

### Task 4: 导出、文档和完整验证

**Files:**
- Create: `src/File/modules/index.ts`
- Modify: `src/File/index.ts:1`
- Modify: `README.md:173`

**Interfaces:**
- Consumes: Task 3 完成的类及公开类型。
- Produces: npm 根入口导出和用户文档。

- [ ] **Step 1: 在 File 模块导出**

创建 `src/File/modules/index.ts`：

```ts
export * from "./chunkUploader";
```

在 `src/File/index.ts` 的 import 后添加：

```ts
export * from "./modules";
```

根入口已有 `export * from "./File";`，不修改 `src/index.ts`。

- [ ] **Step 2: 更新 README**

File 表格增加：

```md
| `_File_ChunkUploader` | 通用分片上传调度器（并发、进度、暂停、取消、失败重试） |
```

特性增加“支持调用方提供已完成分片，只上传剩余部分”。添加最小示例：

```ts
const uploader = new _File_ChunkUploader<PartResult>({
  chunkSize: 5 * 1024 * 1024,
  concurrency: 3,
  onChange: ({ progress }) => console.log(progress),
});
const results = await uploader.upload(file, uploadPart, { completedChunks });
await mergeUpload(results);
```

说明初始化、HTTP、哈希、合并及 `completedChunks` 来源由调用方负责。

- [ ] **Step 3: 执行类型检查和完整构建**

Run: `.\node_modules\.bin\tsc.cmd --noEmit`

Expected: exit code `0`。

Run: `npm run build`

Expected: Vite 成功生成 ESM、CJS 和声明文件。

- [ ] **Step 4: 检查声明导出和空白错误**

Run: `Select-String -Path .\dist\index.d.ts -Pattern '_File_ChunkUploader|ChunkUploadError|CompletedChunk'`

Expected: 三个符号均出现在声明文件。

Run: `git diff --check`

Expected: exit code `0`，无空白错误。

- [ ] **Step 5: 最终范围核对**

Run: `git diff -- src/File/modules/chunkUploader.ts src/File/modules/index.ts src/File/index.ts README.md`

确认没有测试文件、测试命令、新依赖、HTTP、哈希、IndexedDB、OPFS 或文件句柄逻辑；全部公开成员有 JSDoc。

- [ ] **Step 6: 提交导出与文档**

```powershell
git add -- src/File/modules/chunkUploader.ts src/File/modules/index.ts src/File/index.ts README.md
git commit -m "docs(file): document chunk uploader"
```

- [ ] **Step 7: 交付前重新验证**

依次执行：

```powershell
.\node_modules\.bin\tsc.cmd --noEmit
npm run build
git status --short
```

Expected: 类型检查和构建成功，工作区无未提交文件。向用户明确报告未创建测试文件、未运行测试框架。

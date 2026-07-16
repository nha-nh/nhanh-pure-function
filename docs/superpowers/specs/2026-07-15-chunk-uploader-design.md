# 分片上传类设计

## 背景与目标

`nhanh-pure-function` 是面向浏览器的 TypeScript 工具库。新增的分片上传能力归入 `File` 模块，负责与后端协议无关的文件切片和并发调度。

设计目标：

- 保持通用、干净，不假设 HTTP 客户端或后端协议。
- 一个实例同时管理一个上传任务，状态转换明确、可预测。
- 支持并发、进度、软暂停、继续、取消和失败片重试。
- 对会破坏内部状态的错误调用快速失败，不自动猜测或修复用户意图。

## 非目标

核心类不负责：

- 文件或分片哈希。
- HTTP 请求、URL、请求头或表单字段。
- 后端上传会话的初始化、合并、查询或清理。
- 秒传、服务端断点查询和浏览器文件持久化。
- 多文件队列。
- 动态修改分片大小或并发数。

调用方可以在 `upload()` 前后完成初始化和合并，并在分片处理函数内自由使用 `fetch`、`XMLHttpRequest`、Axios、自定义 SDK 或哈希算法。

核心类可以接收调用方提供的已完成分片，以支持跨页面断点续传；这些记录如何保存、从何处查询以及如何验证原文件，均由调用方负责。

## 文件组织

- 新增 `src/File/modules/chunkUploader.ts`：类、公开类型和错误类型。
- 新增 `src/File/modules/index.ts`：统一导出 File 子模块。
- 修改 `src/File/index.ts`：导出分片上传能力。
- 修改 `README.md`：添加简洁的使用说明。

除统一的 `modules` 目录外，不再拆分额外的内部目录或类型文件。

## 公开 API

### 类名

```ts
export class _File_ChunkUploader<TResult = unknown> {
  constructor(options: ChunkUploaderOptions);
}
```

类上的 `TResult` 表示单个分片 handler 的返回类型。需要把分片响应（例如 ETag）交给后续合并接口时，调用方可显式指定；不关心返回值时保留默认的 `unknown`。

### 构造配置

```ts
export interface ChunkUploaderOptions {
  /** 分片大小，单位为字节 */
  chunkSize: number;
  /** 并发通道数，默认 3 */
  concurrency?: number;
  /** 初次失败后的重试次数，默认 0 */
  retryCount?: number;
  /** 重试间隔，单位毫秒，默认 0 */
  retryDelay?: number;
  /** 任意状态、进度或分片变化时触发 */
  onChange?: (snapshot: ChunkUploaderSnapshot) => void;
}
```

`retryCount` 默认是 `0`。核心类无法假设任意后端接口具有幂等性，自动重试必须由调用方明确开启。

### 分片处理函数

```ts
export type ChunkUploadHandler<TResult = unknown> = (
  context: ChunkUploadContext,
) => Promise<TResult>;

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
```

- `index` 从 `0` 开始。
- `partNumber` 从 `1` 开始，便于适配常见后端分片编号。
- `reportProgress()` 接收当前分片已上传的绝对字节数。
- handler 成功后，即使没有报告进度，该分片也自动计为全部上传。
- `signal` 仅在 `cancel()` 时触发；软暂停不会中止活动 handler。

### 已完成分片

```ts
export interface CompletedChunk<TResult> {
  /** 已完成分片的零基索引 */
  index: number;
  /** 该分片原来的上传结果，例如 ETag */
  result: TResult;
}

export interface ChunkUploadOptions<TResult> {
  /** 已经由服务端或其他可靠来源确认完成的分片 */
  completedChunks?: readonly CompletedChunk<TResult>[];
}
```

该输入只用于恢复调度状态，不代表核心类会查询服务端或持久化文件。调用方负责确认当前文件、分片大小和上传会话与这些记录匹配。

### 状态和快照

```ts
export type ChunkUploaderState =
  | "idle"
  | "uploading"
  | "paused"
  | "failed"
  | "completed"
  | "cancelled";

export type ChunkStatus =
  | "pending"
  | "uploading"
  | "completed"
  | "failed";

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

外部只能获得快照，不能修改内部队列或分片状态。

### 只读属性

实例公开以下只读配置和运行状态：

```ts
readonly chunkSize: number;
readonly concurrency: number;
readonly retryCount: number;
readonly retryDelay: number;

readonly state: ChunkUploaderState;
readonly file?: Blob | File;
readonly progress: number;
readonly totalBytes: number;
readonly uploadedBytes: number;
readonly totalChunks: number;
readonly completedChunks: number;
readonly failedChunks: number;
readonly activeChunks: number;
readonly pendingChunks: number;
readonly chunks: readonly ChunkSnapshot[];
```

### 方法

```ts
upload(
  file: Blob | File,
  handler: ChunkUploadHandler<TResult>,
  options?: ChunkUploadOptions<TResult>,
): Promise<TResult[]>;
```

- 仅允许在 `idle` 状态调用。
- 按 `chunkSize` 切片，并以不超过 `concurrency` 的并发数调用 handler。
- 最终结果按分片索引排列，不受完成顺序影响。
- `completedChunks` 中的分片直接标记为完成，不调用 handler，并计入初始进度和最终结果。
- 如果所有分片都已完成，直接 resolve 完整结果，不调用 handler。
- 所有分片成功后进入 `completed` 并 resolve。
- 队列处理结束但存在失败分片时进入 `failed`，并 reject `ChunkUploadError`。
- 空文件是有效输入：不调用 handler，直接以空结果数组完成。

```ts
pause(): void;
```

软暂停。停止派发新分片，当前活动 handler 继续执行。非 `uploading` 状态调用时不做任何操作。

```ts
resume(): void;
```

从 `paused` 状态恢复派发。其他状态调用时不做任何操作。

```ts
cancel(reason?: unknown): void;
```

停止派发并触发活动 handler 的 `AbortSignal`，状态进入 `cancelled`，当前 `upload()` Promise 以 `AbortError` reject。handler 是否真正终止网络请求由调用方负责。终态重复调用不做任何操作。

```ts
retryFailed(): Promise<TResult[]>;
```

- 仅允许在 `failed` 状态调用。
- 复用首次 `upload()` 保存的 handler，仅重新调度失败分片。
- 重试开始后状态回到 `uploading`。
- 全部成功后 resolve 完整、有序的分片结果。
- 仍有失败片时再次 reject `ChunkUploadError`。

```ts
reset(): void;
```

清理文件、队列、结果、错误和进度，使实例回到 `idle`。`uploading` 或 `paused` 状态调用时抛出错误；调用方应先完成或取消任务。

## 调度与进度

1. `upload()` 创建分片描述，不提前复制整个文件内容；每片使用 `Blob.slice()`。
2. 验证并应用 `completedChunks`，恢复对应结果和已完成进度。
3. 调度器只在 `activeChunks < concurrency` 时派发剩余分片。
4. 单片 handler reject 后，按 `retryCount` 和 `retryDelay` 重试。
5. 重试耗尽后把该片标记为 `failed`，同时继续调度其他待处理分片。
6. 所有可执行分片结束后统一判断完成或失败。
7. `uploadedBytes` 等于已完成分片字节数加活动分片已报告字节数。
8. `progress` 为 `uploadedBytes / totalBytes * 100`；空文件完成时为 `100`。
9. 每次重试开始时，该片的活动进度归零；已成功分片的进度不回退。

`reportProgress()` 的值限制在 `0` 到当前分片大小之间，并在单次尝试内保持单调不减。任务取消或分片结束后的迟到进度报告会被忽略。

## 错误与错误调用

只处理会破坏内部不变量的误用，并快速失败：

- `chunkSize`、`concurrency` 必须是大于 `0` 的有限整数。
- `retryCount` 必须是非负有限整数。
- `retryDelay` 必须是非负有限数。
- `completedChunks` 的索引必须是有效整数、没有重复且没有越界。
- 非 `idle` 状态调用 `upload()`，返回 rejected Promise。
- 非 `failed` 状态调用 `retryFailed()`，返回 rejected Promise。
- 活动或暂停状态调用 `reset()`，抛出错误。
- 取消后使用内部任务标识忽略迟到的 handler 结果和进度通知。

配置错误使用标准 `TypeError` 或 `RangeError`，非法状态使用标准 `Error`。不建立细分的自定义错误体系。

唯一的业务错误类型是：

```ts
export class ChunkUploadError extends Error {
  readonly failedChunks: readonly ChunkSnapshot[];
  readonly completedChunks: readonly ChunkSnapshot[];
}
```

它用于让调用方决定提示、重试或放弃，不负责推断下一步动作。

明确不实现自动排队、自动覆盖、自动取消、自动重置、错误配置自动修正或基于调用顺序猜测用户意图。

## 单实例规则

一个实例同时只管理一个任务：

- 非 `idle` 状态不能再次调用 `upload()`。
- `completed`、`failed` 或 `cancelled` 后必须显式 `reset()` 才能上传新文件。
- 多文件并发应创建多个实例。

这避免不同文件共享队列、进度、结果和取消信号。

## 跨页面断点续传边界

跨页面恢复由调用方编排：

1. 恢复或查询后端上传会话。
2. 获取服务端已确认完成的分片及对应结果。
3. 重新取得原文件，并按业务规则验证文件身份。
4. 使用相同的 `chunkSize` 创建上传器。
5. 调用 `upload(file, handler, { completedChunks })`，只上传剩余分片。

核心类不使用 IndexedDB、OPFS、File System Access API 或 `localStorage`，也不计算哈希。服务端或业务层是已完成分片的事实来源。

## 注释要求

实现中的公开类、错误类、配置字段、类型字段、只读属性和公开方法必须带有说明用途、参数、返回值及关键行为的 JSDoc。内部代码只在并发调度、状态转换、任务代次隔离和迟到回调处理等非显然逻辑处添加解释性注释，避免重复描述代码本身。

## 使用示例

```ts
const session = await initializeUpload(file);

type ChunkResult = Awaited<ReturnType<typeof uploadChunkToBackend>>;

const uploader = new _File_ChunkUploader<ChunkResult>({
  chunkSize: 5 * 1024 * 1024,
  concurrency: 3,
  onChange(snapshot) {
    renderProgress(snapshot.progress);
  },
});

try {
  const completedChunks = await queryCompletedChunks(session);
  const chunkResults = await uploader.upload(
    file,
    async (context) => uploadChunkToBackend(session, context),
    { completedChunks },
  );

  await mergeFile(session, chunkResults);
} catch (error) {
  if (error instanceof ChunkUploadError && shouldRetry(error.failedChunks)) {
    const chunkResults = await uploader.retryFailed();
    await mergeFile(session, chunkResults);
  }
}
```

哈希由调用方在 `upload()` 前计算整个文件，或在 handler 内计算单个分片。核心类不依赖 `crypto.subtle.digest` 或任何哈希库。

## 验证策略

遵循项目的测试框架规则，本次不创建测试文件，也不运行 Jest。实现后使用：

- TypeScript 类型检查。
- Vite 完整构建。
- Git diff 静态检查。
- 人工核对状态转换、并发上限、结果排序、软暂停、取消和失败重试路径。

/** 分片上传器的整体生命周期状态。 */
export type ChunkUploaderState =
  | "idle"
  | "uploading"
  | "paused"
  | "failed"
  | "completed"
  | "cancelled";

/** 单个分片的上传状态。 */
export type ChunkStatus = "pending" | "uploading" | "completed" | "failed";

/** 创建分片上传器时使用的配置。 */
export interface ChunkUploaderOptions {
  /** 每个分片的最大字节数。 */
  chunkSize: number;
  /** 同时上传的最大分片数，默认为 3。 */
  concurrency?: number;
  /** 单个分片失败后的重试次数，默认为 0。 */
  retryCount?: number;
  /** 两次重试之间的等待毫秒数，默认为 0。 */
  retryDelay?: number;
  /** 上传器状态变化时接收只读状态快照的回调。 */
  onChange?: (snapshot: ChunkUploaderSnapshot) => void;
}

/** 分片上传处理函数接收的当前分片上下文。 */
export interface ChunkUploadContext {
  /** 当前上传任务的原始文件或二进制对象。 */
  file: Blob | File;
  /** 当前待上传的分片内容。 */
  chunk: Blob;
  /** 当前分片从 0 开始的索引。 */
  index: number;
  /** 当前分片从 1 开始的序号。 */
  partNumber: number;
  /** 当前上传任务的分片总数。 */
  totalChunks: number;
  /** 当前分片在原始文件中的起始字节偏移。 */
  start: number;
  /** 当前分片在原始文件中的结束字节偏移，不包含该位置。 */
  end: number;
  /** 当前分片的字节数。 */
  size: number;
  /** 用于感知当前上传任务取消操作的信号。 */
  signal: AbortSignal;
  /**
   * 报告当前分片已经上传的字节数。
   *
   * @param uploadedBytes 当前分片已经上传的字节数。
   */
  reportProgress(uploadedBytes: number): void;
}

/**
 * 上传单个分片的异步处理函数。
 *
 * @typeParam TResult 分片上传成功后返回的结果类型。
 * @param context 当前分片的上传上下文。
 * @returns 分片上传成功后的结果。
 */
export type ChunkUploadHandler<TResult = unknown> = (
  context: ChunkUploadContext,
) => Promise<TResult>;

/**
 * 已经完成上传的分片及其结果。
 *
 * @typeParam TResult 分片上传成功后返回的结果类型。
 */
export interface CompletedChunk<TResult> {
  /** 已完成分片从 0 开始的索引。 */
  index: number;
  /** 已完成分片对应的上传结果。 */
  result: TResult;
}

/**
 * 启动一次分片上传时使用的配置。
 *
 * @typeParam TResult 分片上传成功后返回的结果类型。
 */
export interface ChunkUploadOptions<TResult> {
  /** 可选的已完成分片，用于恢复上传进度。 */
  completedChunks?: readonly CompletedChunk<TResult>[];
}

/** 单个分片对外暴露的只读状态快照。 */
export interface ChunkSnapshot {
  /** 当前分片从 0 开始的索引。 */
  readonly index: number;
  /** 当前分片从 1 开始的序号。 */
  readonly partNumber: number;
  /** 当前分片在原始文件中的起始字节偏移。 */
  readonly start: number;
  /** 当前分片在原始文件中的结束字节偏移，不包含该位置。 */
  readonly end: number;
  /** 当前分片的字节数。 */
  readonly size: number;
  /** 当前分片的上传状态。 */
  readonly status: ChunkStatus;
  /** 当前分片已经进行的上传尝试次数。 */
  readonly attempts: number;
  /** 当前分片已经上传的字节数。 */
  readonly uploadedBytes: number;
  /** 当前分片最近一次失败时记录的错误。 */
  readonly error?: unknown;
}

/** 分片上传器对外暴露的完整只读状态快照。 */
export interface ChunkUploaderSnapshot {
  /** 上传器当前所处的生命周期状态。 */
  readonly state: ChunkUploaderState;
  /** 整体上传进度百分比，取值范围为 0 到 100。 */
  readonly progress: number;
  /** 原始文件的总字节数。 */
  readonly totalBytes: number;
  /** 所有分片已经上传的字节数之和。 */
  readonly uploadedBytes: number;
  /** 当前上传任务的分片总数。 */
  readonly totalChunks: number;
  /** 已经完成上传的分片数。 */
  readonly completedChunks: number;
  /** 当前上传失败的分片数。 */
  readonly failedChunks: number;
  /** 当前正在上传的分片数。 */
  readonly activeChunks: number;
  /** 当前等待上传的分片数。 */
  readonly pendingChunks: number;
  /** 所有分片的只读状态快照。 */
  readonly chunks: readonly ChunkSnapshot[];
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type ChunkRecord<TResult> = Mutable<ChunkSnapshot> & { result?: TResult };

/** 表示一个或多个分片最终上传失败的错误。 */
export class ChunkUploadError extends Error {
  /** 最终上传失败的分片快照。 */
  readonly failedChunks: readonly ChunkSnapshot[];

  /** 上传任务终止前已经完成的分片快照。 */
  readonly completedChunks: readonly ChunkSnapshot[];

  /**
   * 创建分片上传失败错误。
   *
   * @param failed 最终上传失败的分片快照。
   * @param completed 上传任务终止前已经完成的分片快照。
   */
  constructor(
    failed: readonly ChunkSnapshot[],
    completed: readonly ChunkSnapshot[],
  ) {
    super(`${failed.length} 个分片上传失败`);
    this.name = "ChunkUploadError";
    this.failedChunks = failed;
    this.completedChunks = completed;
  }
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new TypeError(`${name} 必须是有限整数`);
  }
  if (value <= 0) {
    throw new RangeError(`${name} 必须大于 0`);
  }
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new TypeError(`${name} 必须是有限整数`);
  }
  if (value < 0) {
    throw new RangeError(`${name} 不能小于 0`);
  }
}

function assertNonNegativeNumber(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${name} 必须是有限数值`);
  }
  if (value < 0) {
    throw new RangeError(`${name} 不能小于 0`);
  }
}

/**
 * 管理浏览器文件或二进制对象的分片上传状态。
 *
 * @typeParam TResult 分片上传成功后返回的结果类型。
 */
export class _File_ChunkUploader<TResult = unknown> {
  /** 每个分片的最大字节数。 */
  readonly chunkSize: number;

  /** 同时上传的最大分片数。 */
  readonly concurrency: number;

  /** 单个分片失败后的重试次数。 */
  readonly retryCount: number;

  /** 两次重试之间的等待毫秒数。 */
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

  /**
   * 创建一个分片上传器。
   *
   * @param options 分片大小、并发数、重试策略和状态回调配置。
   */
  constructor(options: ChunkUploaderOptions) {
    const {
      chunkSize,
      concurrency = 3,
      retryCount = 0,
      retryDelay = 0,
      onChange,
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

  /** 获取上传器当前所处的生命周期状态。 */
  get state(): ChunkUploaderState {
    return this._state;
  }

  /** 获取当前上传任务的原始文件；任务尚未建立时返回 undefined。 */
  get file(): Blob | File | undefined {
    return this._file;
  }

  /** 获取整体上传进度百分比，保留两位小数。 */
  get progress(): number {
    if (this.totalBytes === 0) return this._state === "completed" ? 100 : 0;
    return Number(((this.uploadedBytes / this.totalBytes) * 100).toFixed(2));
  }

  /** 获取原始文件的总字节数。 */
  get totalBytes(): number {
    return this._file?.size ?? 0;
  }

  /** 获取所有分片已经上传的字节数之和。 */
  get uploadedBytes(): number {
    return this.records.reduce((sum, item) => sum + item.uploadedBytes, 0);
  }

  /** 获取当前上传任务的分片总数。 */
  get totalChunks(): number {
    return this.records.length;
  }

  /** 获取已经完成上传的分片数。 */
  get completedChunks(): number {
    return this.records.filter((item) => item.status === "completed").length;
  }

  /** 获取当前上传失败的分片数。 */
  get failedChunks(): number {
    return this.records.filter((item) => item.status === "failed").length;
  }

  /** 获取当前正在上传的分片数。 */
  get activeChunks(): number {
    return this.records.filter((item) => item.status === "uploading").length;
  }

  /** 获取当前等待上传的分片数。 */
  get pendingChunks(): number {
    return this.records.filter((item) => item.status === "pending").length;
  }

  /** 获取不包含内部上传结果的分片状态副本。 */
  get chunks(): readonly ChunkSnapshot[] {
    return this.records.map(({ result: _result, ...item }) => ({ ...item }));
  }

  private emit(): void {
    if (!this.onChange) return;

    const snapshot: ChunkUploaderSnapshot = {
      state: this.state,
      progress: this.progress,
      totalBytes: this.totalBytes,
      uploadedBytes: this.uploadedBytes,
      totalChunks: this.totalChunks,
      completedChunks: this.completedChunks,
      failedChunks: this.failedChunks,
      activeChunks: this.activeChunks,
      pendingChunks: this.pendingChunks,
      chunks: this.chunks,
    };

    try {
      this.onChange(snapshot);
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  }

  private createRecords(file: Blob | File): ChunkRecord<TResult>[] {
    const totalChunks = Math.ceil(file.size / this.chunkSize);
    return Array.from({ length: totalChunks }, (_, index) => {
      const start = index * this.chunkSize;
      const end = Math.min(start + this.chunkSize, file.size);
      return {
        index,
        partNumber: index + 1,
        start,
        end,
        size: end - start,
        status: "pending",
        attempts: 0,
        uploadedBytes: 0,
      };
    });
  }

  private applyCompleted(
    records: ChunkRecord<TResult>[],
    completed: readonly CompletedChunk<TResult>[],
  ): void {
    const indexes = new Set<number>();

    for (const item of completed) {
      if (!Number.isInteger(item.index)) {
        throw new TypeError("completedChunks 的索引必须是整数");
      }
      if (item.index < 0 || item.index >= records.length) {
        throw new RangeError("completedChunks 的索引超出分片范围");
      }
      if (indexes.has(item.index)) {
        throw new RangeError("completedChunks 不能包含重复索引");
      }
      indexes.add(item.index);
    }

    for (const item of completed) {
      const record = records[item.index];
      record.status = "completed";
      record.uploadedBytes = record.size;
      record.result = item.result;
    }
  }
}

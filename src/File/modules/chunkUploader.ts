/** 分片上传任务的整体生命周期状态。 */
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

/** 将类型的只读属性转换为内部可变属性。 */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** 分片调度过程中使用的可变记录及其上传结果。 */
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

/**
 * 断言配置值为大于零的有限整数。
 *
 * @param value 需要校验的配置值。
 * @param name 用于错误信息的配置名称。
 */
function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new TypeError(`${name} 必须是有限整数`);
  }
  if (value <= 0) {
    throw new RangeError(`${name} 必须大于 0`);
  }
}

/**
 * 断言配置值为非负有限整数。
 *
 * @param value 需要校验的配置值。
 * @param name 用于错误信息的配置名称。
 */
function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new TypeError(`${name} 必须是有限整数`);
  }
  if (value < 0) {
    throw new RangeError(`${name} 不能小于 0`);
  }
}

/**
 * 断言配置值为非负有限数值。
 *
 * @param value 需要校验的配置值。
 * @param name 用于错误信息的配置名称。
 */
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

  /** 上传状态发生变化时调用的外部监听函数。 */
  private readonly onChange?: (snapshot: ChunkUploaderSnapshot) => void;

  /** 上传器当前所处的生命周期状态。 */
  private _state: ChunkUploaderState = "idle";

  /** 当前上传任务使用的原始文件或二进制对象。 */
  private _file?: Blob | File;

  /** 当前任务中所有分片的内部可变记录。 */
  private records: ChunkRecord<TResult>[] = [];

  /** 当前任务用于上传单个分片的处理函数。 */
  private handler?: ChunkUploadHandler<TResult>;

  /** 当前任务用于传播取消操作的控制器。 */
  private controller?: AbortController;

  /** 用于隔离不同任务及迟到异步回调的任务代次。 */
  private generation = 0;

  /** 当前上传 Promise 的拒绝函数，用于在取消时立即结束任务。 */
  private rejectCurrent?: (reason?: unknown) => void;

  /** 暂停期间等待恢复信号的 worker 唤醒函数集合。 */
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

  /**
   * 启动一次分片上传任务。
   *
   * @param file 需要上传的原始文件或二进制对象。
   * @param handler 负责上传单个分片的异步处理函数。
   * @param options 已完成分片等本次上传配置。
   * @returns 按分片索引排序的上传结果。
   */
  upload(
    file: Blob | File,
    handler: ChunkUploadHandler<TResult>,
    options: ChunkUploadOptions<TResult> = {},
  ): Promise<TResult[]> {
    if (this._state !== "idle") {
      return Promise.reject(new Error("当前实例已有上传任务，请先 reset"));
    }

    const records = this.createRecords(file);
    try {
      this.applyCompleted(records, options.completedChunks ?? []);
    } catch (error) {
      return Promise.reject(error);
    }

    this._file = file;
    this.handler = handler;
    this.records = records;
    return this.startRun(
      records.filter((item) => item.status === "pending"),
    );
  }

  /** 暂停领取新分片和开始新的上传尝试；当前活动请求会继续执行。 */
  pause(): void {
    if (this._state !== "uploading") return;

    this._state = "paused";
    this.emit();
  }

  /** 恢复已经暂停的上传任务并释放等待开始上传的 worker。 */
  resume(): void {
    if (this._state !== "paused") return;

    this._state = "uploading";
    this.releaseResumeWaiters();
    this.emit();
  }

  /**
   * 取消当前上传任务并立即拒绝对应的 Promise。
   *
   * @param reason 传递给当前取消信号的可选原因。
   */
  cancel(reason?: unknown): void {
    if (this._state !== "uploading" && this._state !== "paused") return;

    const reject = this.rejectCurrent;
    this.rejectCurrent = undefined;
    this.generation += 1;
    this.controller?.abort(reason);

    this.records.forEach((item) => {
      if (item.status !== "uploading") return;
      item.status = "pending";
      item.uploadedBytes = 0;
    });

    this._state = "cancelled";
    this.releaseResumeWaiters();
    this.emit();

    const error = new Error("上传任务已取消");
    error.name = "AbortError";
    reject?.(error);
  }

  /**
   * 重新上传上一次任务中最终失败的分片，并保留已经成功的结果。
   *
   * @returns 按分片索引排序的完整上传结果。
   */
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

  /**
   * 清空已经结束的上传任务并将实例恢复为初始状态。
   *
   * @throws 当前任务仍在上传或暂停时抛出错误。
   */
  reset(): void {
    if (this._state === "uploading" || this._state === "paused") {
      throw new Error("上传任务进行中，无法 reset");
    }

    this.generation += 1;
    this.controller = undefined;
    this.handler = undefined;
    this._file = undefined;
    this.records = [];
    this.rejectCurrent = undefined;
    this.resumeWaiters.clear();
    this._state = "idle";
    this.emit();
  }

  /** 生成当前状态快照并通知外部监听函数。 */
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

  /**
   * 根据文件大小和分片大小创建初始分片记录。
   *
   * @param file 需要划分为分片的原始文件或二进制对象。
   * @returns 按索引排列的初始分片记录。
   */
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

  /**
   * 校验并应用调用方提供的已完成分片及其结果。
   *
   * @param records 当前任务的全部分片记录。
   * @param completed 调用方确认已经上传完成的分片。
   * @throws 已完成分片索引不是整数、越界或重复时抛出错误。
   */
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

  /**
   * 为待上传队列创建新任务代次并启动固定数量的 worker。
   *
   * @param queue 当前任务中等待上传的分片队列。
   * @returns 按分片索引排列的完整上传结果。
   */
  private startRun(queue: ChunkRecord<TResult>[]): Promise<TResult[]> {
    this.controller = new AbortController();
    const generation = ++this.generation;
    this._state = "uploading";

    return new Promise<TResult[]>((resolve, reject) => {
      this.rejectCurrent = reject;
      this.emit();
      const workerCount = Math.min(
        this.concurrency,
        Math.max(queue.length, 1),
      );
      const workers = Array.from({ length: workerCount }, () =>
        this.runWorker(queue, generation),
      );

      void Promise.all(workers).then(() => {
        // 新一代任务负责自己的结算，旧 worker 不得覆盖其状态。
        if (generation !== this.generation) return;

        this.rejectCurrent = undefined;
        const chunks = this.chunks;
        const failed = chunks.filter((item) => item.status === "failed");
        if (failed.length > 0) {
          this._state = "failed";
          this.emit();
          reject(
            new ChunkUploadError(
              failed,
              chunks.filter((item) => item.status === "completed"),
            ),
          );
          return;
        }

        const results = this.records.map((item) => item.result as TResult);
        this._state = "completed";
        this.emit();
        resolve(results);
      });
    });
  }

  /**
   * 持续从共享队列领取分片，直至队列为空或任务代次失效。
   *
   * @param queue 所有 worker 共享的待上传分片队列。
   * @param generation 当前 worker 所属的任务代次。
   */
  private async runWorker(
    queue: ChunkRecord<TResult>[],
    generation: number,
  ): Promise<void> {
    // 所有 worker 共享同一队列；同步 shift 保证每个分片只被领取一次。
    while (queue.length > 0 && generation === this.generation) {
      await this.waitWhilePaused();
      if (generation !== this.generation) return;
      const record = queue.shift();
      if (record) await this.runChunk(record, generation);
    }
  }

  /**
   * 执行单个分片的上传、进度更新及失败重试流程。
   *
   * @param record 当前需要上传的分片记录。
   * @param generation 当前上传流程所属的任务代次。
   */
  private async runChunk(
    record: ChunkRecord<TResult>,
    generation: number,
  ): Promise<void> {
    let runAttempts = 0;

    while (
      runAttempts <= this.retryCount &&
      generation === this.generation
    ) {
      await this.waitWhilePaused();
      if (generation !== this.generation) return;

      const file = this._file!;
      const handler = this.handler!;
      const signal = this.controller!.signal;
      const totalChunks = this.records.length;
      runAttempts += 1;
      record.status = "uploading";
      record.attempts += 1;
      record.error = undefined;
      const attempt = record.attempts;
      this.emit();

      if (
        generation !== this.generation ||
        record.status !== "uploading" ||
        record.attempts !== attempt
      ) {
        return;
      }

      const reportProgress = (value: number): void => {
        if (!Number.isFinite(value)) {
          throw new TypeError("uploadedBytes 必须是有限数");
        }
        // 旧代或旧尝试的迟到回调不得污染当前分片进度。
        if (
          generation !== this.generation ||
          record.status !== "uploading" ||
          record.attempts !== attempt
        ) {
          return;
        }
        const clamped = Math.min(record.size, Math.max(0, value));
        record.uploadedBytes = Math.max(record.uploadedBytes, clamped);
        this.emit();
      };

      try {
        const result = await handler({
          file,
          chunk: file.slice(record.start, record.end),
          index: record.index,
          partNumber: record.partNumber,
          totalChunks,
          start: record.start,
          end: record.end,
          size: record.size,
          signal,
          reportProgress,
        });

        if (
          generation !== this.generation ||
          record.status !== "uploading" ||
          record.attempts !== attempt
        ) {
          return;
        }
        record.result = result;
        record.status = "completed";
        record.uploadedBytes = record.size;
        this.emit();
        return;
      } catch (error) {
        if (
          generation !== this.generation ||
          record.attempts !== attempt
        ) {
          return;
        }

        record.error = error;
        if (runAttempts <= this.retryCount) {
          record.status = "pending";
          record.uploadedBytes = 0;
          this.emit();
          if (generation !== this.generation) return;
          await this.delayRetry();
          continue;
        }

        record.status = "failed";
        this.emit();
        return;
      }
    }
  }

  /**
   * 在上传器暂停时等待恢复信号，未暂停时立即完成。
   *
   * @returns 恢复上传后完成的 Promise。
   */
  private waitWhilePaused(): Promise<void> {
    if (this._state !== "paused") return Promise.resolve();
    return new Promise((resolve) => this.resumeWaiters.add(resolve));
  }

  /** 释放并清空所有等待恢复信号的 worker。 */
  private releaseResumeWaiters(): void {
    const waiters = [...this.resumeWaiters];
    this.resumeWaiters.clear();
    waiters.forEach((resolve) => resolve());
  }

  /**
   * 按配置的重试间隔延迟下一次上传尝试。
   *
   * @returns 重试等待结束后完成的 Promise。
   */
  private delayRetry(): Promise<void> {
    if (this.retryDelay === 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, this.retryDelay));
  }
}

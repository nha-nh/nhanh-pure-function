/** 仅将 source 中非 undefined 的属性写入 target */
function assignDefined<T extends object>(target: T, source: Partial<T>): void {
  for (const key of Object.keys(source) as (keyof T)[]) {
    if (source[key] !== undefined) {
      (target as Record<keyof T, unknown>)[key] = source[key];
    }
  }
}

/** ping 配置 */
interface WebSocketClientPingConfig {
  /** 是否启用 */
  enabled?: boolean;
  /** 间隔（毫秒） */
  interval?: number;
  /** 发送内容 */
  content?: string;
}

/** WebSocket 客户端配置 */
interface WebSocketClientConfig {
  url?: string;
  /** true 启用并采用默认参数，或传入具体配置 */
  ping?: boolean | WebSocketClientPingConfig;
  /** 最大重试次数，默认 3 */
  maxRetryCount?: number;
  /** 重试间隔（毫秒），默认 1000 */
  retryInterval?: number;
}

/** 不可重试的关闭码 */
const NON_RETRYABLE_CODES = new Set([1000, 1001, 1002, 1003, 1007, 1008, 1009, 1010]);

/** WebSocket客户端 */
export class _Browser_WebSocketClient {
  /** WebSocket地址 */
  url?: string;
  /** WebSocket实例 */
  socket?: WebSocket;
  /** 连接回调 */
  onopen?: (ev: Event) => any;
  /** 接收消息回调 */
  onmessage?: (ev: MessageEvent) => any;
  /** 错误回调 */
  onerror?: (ev: Event) => any;
  /**
   * 关闭回调：仅在当前活跃连接关闭时触发
   * 主动 stop() 或 start() 覆盖旧连接产生的 close 不会转发
   * 业务方可通过 willRetry 属性判断库是否已进入自动重试
   */
  onclose?: (ev: CloseEvent) => any;
  /** 重试回调：每次即将发起重连时触发，参数为当前累计重试次数；可用于业务层音效/提示等 */
  onretry?: (currentCount: number) => void;

  /** ping 配置 */
  readonly pingConfig = {
    /** 是否启用 */
    enabled: false,
    /** 间隔（毫秒） */
    interval: 1000 * 30,
    /** 发送内容 */
    content: "ping",
  };
  /** ping 定时器 */
  private pingTimer?: ReturnType<typeof setInterval>;

  /** 重试配置 */
  readonly retryConfig = {
    /** 最大次数 */
    maxCount: 3,
    /** 当前次数 */
    currentCount: 0,
    /** 间隔（毫秒） */
    interval: 1000,
  };

  /** pending 的重试定时器，用于 stop()/start() 时取消尚未触发的重试 */
  private retryTimer?: ReturnType<typeof setTimeout>;

  /** 是否准备完毕 */
  get ready() {
    return this.socket?.readyState === WebSocket.OPEN;
  }
  /** 是否有 pending 的重试（只读） */
  get willRetry() {
    return !!this.retryTimer;
  }

  constructor(config?: WebSocketClientConfig) {
    if (!config) return;
    const { url, ping, maxRetryCount, retryInterval } = config;
    if (ping !== undefined) {
      if (typeof ping === "boolean") this.pingConfig.enabled = ping;
      else assignDefined(this.pingConfig, ping);
    }
    assignDefined(this.retryConfig, {
      maxCount: maxRetryCount,
      interval: retryInterval,
    });
    if (url) this.start(url);
  }

  /** 开始ping */
  private startPing() {
    const { interval, content, enabled } = this.pingConfig;
    if (!enabled) return;
    this.pingTimer = setInterval(() => {
      if (this.ready) {
        this.socket?.send(content);
      } else {
        console.warn("WebSocket未就绪，无法发送ping");
      }
    }, interval);
  }
  /** 取消尚未触发的重试 */
  private cancelRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }
  /** 开始重试 */
  private startRetry() {
    const { maxCount, interval, currentCount } = this.retryConfig;
    if (maxCount <= currentCount) {
      console.error("WebSocket重试次数已用完");
      this.retryConfig.currentCount = 0;
      return;
    }
    this.retryConfig.currentCount++;
    this.cancelRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.start(this.url!);
    }, interval);
    // 透传重试信号，业务层可自行决定用途（音效、提示、埋点等），不侵入类本身逻辑
    // 放在 retryTimer 设置之后，确保回调中读 willRetry 为 true
    this.onretry?.(this.retryConfig.currentCount);
  }
  /** 根据关闭码决定是否自动重试
   * 1000=正常关闭 1001=离开 1002~1004=协议/数据层不可重试错误
   * 1007~1010=业务/策略错误，重试意义不大；其余（1006/1011/1012/1013/1014 等）重试
   */
  private shouldRetry(code: number): boolean {
    return !NON_RETRYABLE_CODES.has(code);
  }
  /** 开始 */
  start(url: string) {
    // 取消尚未触发的重试，避免旧 setTimeout 干扰本次 start
    this.cancelRetry();
    this.stop();
    const socket = new WebSocket(url);
    this.socket = socket;
    this.url = url;

    socket.onopen = (ev) => {
      if (this.socket !== socket) return;
      console.log("WebSocket已连接");
      this.startPing();
      this.retryConfig.currentCount = 0;
      this.onopen?.(ev);
    };

    socket.onmessage = (ev) => {
      if (this.socket !== socket) return;
      this.onmessage?.(ev);
    };

    socket.onerror = (err) => {
      if (this.socket !== socket) return;
      console.error("WebSocket错误:", err);
      // ping 定时器由 onclose 统一清理，这里只透传错误信号
      this.onerror?.(err);
    };

    socket.onclose = (ev) => {
      console.log("WebSocket已关闭");
      const isCurrent = this.socket === socket;
      if (isCurrent) {
        clearInterval(this.pingTimer);
        // 可重试关闭码 → 调用 startRetry 设置 retryTimer
        if (this.shouldRetry(ev.code)) {
          this.startRetry();
        }
        // 只转发当前连接的 close 事件，旧 socket 的异步 close 不泄漏给业务方
        // 业务方可通过 this.willRetry 判断是否在重试
        this.onclose?.(ev);
      }
    };
  }
  /** 停止 */
  stop() {
    clearInterval(this.pingTimer);
    this.socket?.close();
    this.socket = undefined;
    // 主动 stop 时也要清掉 pending 的重试，避免后续误触发
    this.cancelRetry();
  }
  /** 发送信息 */
  send: WebSocket["send"] = (data) => {
    if (!this.ready) return false;
    this.socket?.send(data);
    return true;
  };
}

import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import amqp, { Channel, ChannelModel, ConsumeMessage } from "amqplib";
import { Model } from "mongoose";
import { CrawlMode, CrawlQueueEnvelope, CrawlTaskType, MonitorStatus } from "@btb/shared";
import { config } from "./config";
import { TikTokCrawlerService } from "./tiktok-crawler.service";
import { AnalyticsService } from "./analytics.service";
import { ChannelAnalyticsService } from "./channel-analytics.service";
import { OrchestrationService } from "./orchestration.service";

const TIKTOK_PROFILE_CRAWL_QUEUE = "tiktok-profile-crawl";
const TIKTOK_VIDEO_COMMENTS_CRAWL_QUEUE = "tiktok-video-comments-crawl";
const TIKTOK_VIDEO_DOWNLOAD_QUEUE = "tiktok-video-download";
const ANALYTICS_PROCESS_QUEUE = "analytics-process";
const DLQ_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private connection?: ChannelModel;
  private channels = new Map<string, Channel>();

  constructor(
    @Inject(TikTokCrawlerService) private readonly crawler: TikTokCrawlerService,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
    @Inject(ChannelAnalyticsService) private readonly channelAnalytics: ChannelAnalyticsService,
    @Inject(OrchestrationService) private readonly orchestration: OrchestrationService,
    @InjectModel("TikTokMonitor") private readonly monitors: Model<any>
  ) {}

  async onModuleInit() {
    const connection = await this.connectWithRetry();
    this.connection = connection;
    for (const queue of [TIKTOK_PROFILE_CRAWL_QUEUE, TIKTOK_VIDEO_COMMENTS_CRAWL_QUEUE, TIKTOK_VIDEO_DOWNLOAD_QUEUE, ANALYTICS_PROCESS_QUEUE]) {
      const channel = await connection.createChannel();
      this.channels.set(queue, channel);
      await this.assertRetryTopology(channel, queue);
      const prefetch = this.prefetchFor(queue);
      await channel.prefetch(prefetch);
      await channel.consume(queue, (message) => this.handleMessage(queue, message), { noAck: false });
      console.log(`[Queue] Consumer ready queue=${queue} prefetch=${prefetch}`);
    }
    this.orchestration.setPublisher((message) => this.publishTask(message));
    console.log("[Queue] RabbitMQ consumers ready");
  }

  async onModuleDestroy() {
    for (const channel of this.channels.values()) await channel.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
  }

  async publishTask(message: CrawlQueueEnvelope) {
    const queue = this.queueNameForTask(message.type);
    const channel = this.channels.get(queue) ?? await this.connection?.createChannel();
    if (!channel) throw new Error("RabbitMQ channel is not ready");
    if (!this.channels.has(queue)) {
      this.channels.set(queue, channel);
      await this.assertRetryTopology(channel, queue);
    }
    channel.sendToQueue(queue, Buffer.from(JSON.stringify(message)), {
      contentType: "application/json",
      persistent: true,
      messageId: message.taskId
    });
    console.log(`[Queue] Published task queue=${queue} ${this.describeMessage(message)}`);
  }

  private async connectWithRetry(attempts = 30) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await amqp.connect(config.rabbitmqUrl);
      } catch (error) {
        lastError = error;
        console.error(`[Queue] RabbitMQ connection failed (${attempt}/${attempts}), retrying...`);
        await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * attempt, 5000)));
      }
    }
    throw lastError;
  }

  private async handleMessage(queue: string, message: ConsumeMessage | null) {
    const channel = this.channels.get(queue);
    if (!message || !channel) return;
    const payload = this.parseMessage<CrawlQueueEnvelope>(message);
    console.log(`[Queue] Received queue=${queue} deliveryTag=${message.fields.deliveryTag} ${this.describeMessage(payload)}`);
    const task: any = await this.orchestration.claimTask(payload.taskId);
    if (!task) {
      console.log(`[Queue] Ack skipped queue=${queue} taskId=${payload.taskId} reason=not_claimable`);
      channel.ack(message);
      return;
    }
    const startedAt = Date.now();
    console.log(`[Queue] Claimed queue=${queue} ${this.describeTask(task)} attempt=${task.attempt}/${task.maxAttempts}`);
    try {
      const stats = await this.runTask(task);
      await this.orchestration.completeTask(task, stats);
      await this.markMonitorTaskSuccess(task);
      console.log(`[Queue] Completed queue=${queue} ${this.describeTask(task)} durationMs=${Date.now() - startedAt} stats=${this.safeJson(stats)}`);
      channel.ack(message);
    } catch (error: any) {
      const failure = this.classifyError(error);
      console.error(`[Queue] Failed queue=${queue} ${this.describeTask(task)} durationMs=${Date.now() - startedAt} retryable=${failure.retryable} kind=${failure.kind} reason=${failure.reason}`);
      if (failure.retryable && (task.attempt ?? 1) < (task.maxAttempts ?? this.maxAttemptsFor(task.type))) {
        await this.orchestration.releaseTaskForRetry(task, failure.reason, failure.kind);
        const delayMs = this.retryDelayMs(failure.kind, task.attempt ?? 1);
        await this.publishRetry(channel, `${queue}.retry`, {
          ...payload,
          attempt: (task.attempt ?? 1) + 1,
          lastError: failure.reason,
          retryReason: failure.kind
        }, delayMs);
        console.warn(`[Queue] Retry scheduled queue=${queue}.retry ${this.describeTask(task)} nextAttempt=${(task.attempt ?? 1) + 1}/${task.maxAttempts} delayMs=${delayMs}`);
      } else {
        await this.orchestration.failTask(task, failure.reason, failure.kind);
        await this.markMonitorTaskFailure(task, failure.reason);
        await this.publishDeadLetter(channel, `${queue}.dlq`, { ...payload, lastError: failure.reason, retryReason: failure.kind });
        console.error(`[Queue] Dead-lettered queue=${queue}.dlq ${this.describeTask(task)} attempts=${task.attempt}/${task.maxAttempts}`);
      }
      channel.ack(message);
    }
  }

  private async runTask(task: any): Promise<Record<string, unknown>> {
    if (task.type === CrawlTaskType.PROFILE_DISCOVERY) {
      const result = await this.crawler.crawlProfileDiscovery({ ...task.input, runId: task.runId });
      const childTasks = [];
      const isMonitorRefresh = task.input?.crawlMode === CrawlMode.MONITOR_REFRESH;
      const isMonitorBootstrap = task.input?.crawlMode === CrawlMode.MONITOR_BOOTSTRAP;
      const isMonitorRun = isMonitorRefresh || isMonitorBootstrap;
      const newAwemeIds = new Set(result.newAwemeIds ?? []);
      const childVideos = isMonitorRefresh ? result.videos.filter((video) => newAwemeIds.has(video.awemeId)) : result.videos;
      for (const video of childVideos) {
        const crawlComments = isMonitorRun ? task.input?.crawlCommentsForNewVideos === true : task.input?.crawlComments !== false;
        const downloadVideos = isMonitorRun ? task.input?.downloadNewVideos === true : task.input?.downloadVideos !== false;
        const analyzeVideos = isMonitorRun ? task.input?.analyzeNewVideos !== false : true;
        if (crawlComments) {
          childTasks.push({
            runId: task.runId,
            username: task.username,
            type: CrawlTaskType.VIDEO_COMMENTS,
            awemeId: video.awemeId,
            taskInput: { ...task.input, awemeId: video.awemeId, profileId: `${task.username}-comments-${video.awemeId}` }
          });
        }
        if (downloadVideos) {
          childTasks.push({
            runId: task.runId,
            username: task.username,
            type: CrawlTaskType.VIDEO_DOWNLOAD,
            awemeId: video.awemeId,
            taskInput: { ...task.input, username: task.username, awemeId: video.awemeId, profileId: `${task.username}-download-${video.awemeId}`, proxyUrl: task.input?.proxyUrl, persistSession: task.input?.persistSession }
          });
        }
        if (analyzeVideos) {
          childTasks.push({
            runId: task.runId,
            username: task.username,
            type: CrawlTaskType.VIDEO_ANALYTICS,
            awemeId: video.awemeId,
            taskInput: { awemeId: video.awemeId },
            maxAttempts: 5
          });
        }
      }
      await this.orchestration.addProgressTotals(task.runId, {
        videos: childVideos.length,
        comments: childTasks.filter((item) => item.type === CrawlTaskType.VIDEO_COMMENTS).length,
        downloads: childTasks.filter((item) => item.type === CrawlTaskType.VIDEO_DOWNLOAD).length,
        analytics: childTasks.filter((item) => item.type === CrawlTaskType.VIDEO_ANALYTICS).length
      });
      const queued = await this.orchestration.enqueueChildTasks(childTasks);
      console.log(`[Queue] Profile child tasks runId=${task.runId} username=${task.username} videos=${result.videos.length} new=${newAwemeIds.size} queued=${queued}`);
      return { videos: result.videos.length, newVideos: newAwemeIds.size, childTasksQueued: queued, monitorCommentSamples: result.monitorCommentSamples ?? 0 };
    }

    if (task.type === CrawlTaskType.VIDEO_COMMENTS) {
      const result = await this.crawler.crawlVideoCommentsTask(task.input, async () => undefined);
      if ((result.comments ?? 0) > 0) {
        const batchTask = await this.orchestration.createChildTask({
          runId: task.runId,
          username: task.username,
          type: CrawlTaskType.COMMENT_ANALYTICS_BATCH,
          awemeId: task.awemeId,
          taskInput: { awemeId: task.awemeId },
          maxAttempts: 5
        });
        if (batchTask.inserted) {
          await this.orchestration.addProgressTotals(task.runId, { analytics: 1 });
          await this.orchestration.enqueueTask(batchTask.taskId);
        }
      }
      return result;
    }

    if (task.type === CrawlTaskType.VIDEO_DOWNLOAD) {
      return this.crawler.downloadVideoTask(task.input);
    }

    if (task.type === CrawlTaskType.VIDEO_ANALYTICS) {
      await this.analytics.processVideo(task.awemeId);
      return { videosAnalyzed: 1 };
    }

    if (task.type === CrawlTaskType.COMMENT_ANALYTICS_BATCH) {
      return this.analytics.processCommentsForVideo(task.awemeId);
    }

    if (task.type === CrawlTaskType.CHANNEL_ANALYTICS) {
      const force = task.input?.force === true;
      const result = await this.channelAnalytics.runChannelAnalytics(task.username, force, {
        runId: task.runId,
        taskId: task.taskId,
        attempt: task.attempt
      });
      if (result.status === "SKIPPED") return { channelSkipped: 1, reason: result.reason };
      return { channelAnalyzed: 1 };
    }

    throw new Error(`Unknown task type: ${task.type}`);
  }

  private async assertRetryTopology(channel: Channel, mainQueue: string) {
    await channel.assertQueue(mainQueue, { durable: true });
    await channel.assertQueue(`${mainQueue}.retry`, {
      durable: true,
      arguments: {
        "x-dead-letter-exchange": "",
        "x-dead-letter-routing-key": mainQueue
      }
    });
    await channel.assertQueue(`${mainQueue}.dlq`, {
      durable: true,
      arguments: {
        "x-message-ttl": DLQ_TTL_MS
      }
    });
  }

  private queueNameForTask(type: CrawlTaskType | string) {
    if (type === CrawlTaskType.PROFILE_DISCOVERY) return TIKTOK_PROFILE_CRAWL_QUEUE;
    if (type === CrawlTaskType.VIDEO_COMMENTS) return TIKTOK_VIDEO_COMMENTS_CRAWL_QUEUE;
    if (type === CrawlTaskType.VIDEO_DOWNLOAD) return TIKTOK_VIDEO_DOWNLOAD_QUEUE;
    return ANALYTICS_PROCESS_QUEUE;
  }

  private prefetchFor(queue: string) {
    if (queue === ANALYTICS_PROCESS_QUEUE) return Number(process.env.ANALYTICS_CONCURRENCY ?? 4);
    if (queue === TIKTOK_VIDEO_DOWNLOAD_QUEUE) return Number(process.env.DOWNLOAD_CONCURRENCY ?? 2);
    return Number(process.env.CRAWL_CONCURRENCY ?? 1);
  }

  private async markMonitorTaskSuccess(task: any) {
    const mode = task.input?.crawlMode;
    if (task.type !== CrawlTaskType.PROFILE_DISCOVERY || (mode !== CrawlMode.MONITOR_BOOTSTRAP && mode !== CrawlMode.MONITOR_REFRESH)) return;
    const now = new Date();
    const cadenceMinutes = Number(task.input?.cadenceMinutes ?? config.monitorDefaultCadenceMinutes);
    const setPayload: Record<string, unknown> = {
      status: MonitorStatus.ACTIVE,
      enabled: true,
      lastRunId: task.runId,
      lastRunAt: now,
      lastStatus: "COMPLETED",
      nextRunAt: new Date(now.getTime() + cadenceMinutes * 60 * 1000),
      consecutiveFailures: 0,
      updatedAt: now
    };
    if (mode === CrawlMode.MONITOR_BOOTSTRAP) {
      setPayload.baselineRunId = task.runId;
      setPayload.baselineAt = now;
    }
    await this.monitors.updateOne(
      { username: task.username },
      {
        $set: setPayload,
        $unset: { lastError: "", lockedAt: "", lockedBy: "" }
      }
    );
  }

  private async markMonitorTaskFailure(task: any, error: string) {
    const mode = task.input?.crawlMode;
    if (task.type !== CrawlTaskType.PROFILE_DISCOVERY || (mode !== CrawlMode.MONITOR_BOOTSTRAP && mode !== CrawlMode.MONITOR_REFRESH)) return;
    const monitor: any = await this.monitors.findOne({ username: task.username }).lean();
    const failures = Number(monitor?.consecutiveFailures ?? 0) + 1;
    const paused = failures >= config.monitorMaxConsecutiveFailures;
    const now = new Date();
    const setPayload: Record<string, unknown> = {
      status: paused ? MonitorStatus.PAUSED_BY_SYSTEM : MonitorStatus.ACTIVE,
      lastRunId: task.runId,
      lastRunAt: now,
      lastStatus: "FAILED",
      lastError: error,
      consecutiveFailures: failures,
      updatedAt: now
    };
    if (!paused) setPayload.nextRunAt = new Date(now.getTime() + Math.min(60, failures * 15) * 60 * 1000);
    await this.monitors.updateOne(
      { username: task.username },
      {
        $set: setPayload,
        $unset: { lockedAt: "", lockedBy: "", ...(paused ? { nextRunAt: "" } : {}) }
      }
    );
  }

  private parseMessage<T>(message: ConsumeMessage): T {
    return JSON.parse(message.content.toString("utf8")) as T;
  }

  private async publishRetry(channel: Channel, queue: string, payload: unknown, delayMs: number) {
    channel.sendToQueue(queue, Buffer.from(JSON.stringify(payload)), {
      contentType: "application/json",
      persistent: true,
      expiration: String(delayMs)
    });
  }

  private async publishDeadLetter(channel: Channel, queue: string, payload: unknown) {
    channel.sendToQueue(queue, Buffer.from(JSON.stringify(payload)), {
      contentType: "application/json",
      persistent: true
    });
  }

  private describeMessage(message: Partial<CrawlQueueEnvelope>) {
    return `runId=${message.runId} taskId=${message.taskId} type=${message.type} username=${message.username} awemeId=${message.awemeId ?? "-"} attempt=${message.attempt ?? "-"}/${message.maxAttempts ?? "-"}`;
  }

  private describeTask(task: any) {
    return `runId=${task.runId} taskId=${task.taskId} type=${task.type} username=${task.username} awemeId=${task.awemeId ?? "-"} status=${task.status}`;
  }

  private safeJson(value: unknown) {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  private classifyError(error: any) {
    const reason = error?.message ?? String(error);
    const normalized = reason.toLowerCase();
    if (normalized.startsWith("channel_analytics_retryable")) return { retryable: true, kind: "channel_analytics_retryable", reason };
    if (normalized.startsWith("channel_analytics_permanent")) return { retryable: false, kind: "channel_analytics_permanent", reason };
    if (normalized.includes("captcha_blocked")) return { retryable: true, kind: "captcha", reason };
    if (normalized.includes("not found") || normalized.includes("private") || normalized.includes("invalid username")) {
      return { retryable: false, kind: "non_retryable", reason };
    }
    if (normalized.includes("video_download_failed: no_url") || normalized.includes("no playable video url")) {
      return { retryable: false, kind: "download_no_url", reason };
    }
    if (normalized.includes("video_download_failed") && normalized.includes("status 403")) {
      return { retryable: false, kind: "download_forbidden", reason };
    }
    if (normalized.includes("parse") || normalized.includes("validation")) return { retryable: false, kind: "parse", reason };
    return { retryable: true, kind: "transient", reason };
  }

  private retryDelayMs(kind: string, attempt: number) {
    if (kind === "captcha") return 10 * 60 * 1000;
    return [30_000, 120_000, 600_000][Math.max(0, Math.min(attempt - 1, 2))];
  }

  private maxAttemptsFor(type: CrawlTaskType | string) {
    return type === CrawlTaskType.VIDEO_ANALYTICS || type === CrawlTaskType.COMMENT_ANALYTICS_BATCH ? 5 : 3;
  }
}

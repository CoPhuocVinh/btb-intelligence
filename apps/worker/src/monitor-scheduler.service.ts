import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { randomUUID } from "node:crypto";
import { Model } from "mongoose";
import { CrawlMode, CrawlRunStatus, CrawlTaskType, MonitorStatus } from "@btb/shared";
import { config } from "./config";
import { OrchestrationService } from "./orchestration.service";

@Injectable()
export class MonitorSchedulerService implements OnModuleInit, OnModuleDestroy {
  private interval?: NodeJS.Timeout;
  private readonly workerId = `worker-${process.pid}-${Math.random().toString(16).slice(2)}`;

  constructor(
    @InjectModel("TikTokMonitor") private readonly monitors: Model<any>,
    @InjectModel("TikTokCrawlRun") private readonly runs: Model<any>,
    @Inject(OrchestrationService) private readonly orchestration: OrchestrationService
  ) {}

  onModuleInit() {
    this.interval = setInterval(
      () => this.tick().catch((error) => console.error("[MonitorScheduler] failed:", error.message)),
      Math.max(10, config.monitorSchedulerIntervalSeconds) * 1000
    );
  }

  onModuleDestroy() {
    if (this.interval) clearInterval(this.interval);
  }

  private async tick() {
    const now = new Date();
    const staleBefore = new Date(Date.now() - config.monitorLockTimeoutMinutes * 60 * 1000);
    const due = await this.monitors.find({
      enabled: true,
      status: MonitorStatus.ACTIVE,
      nextRunAt: { $lte: now },
      $or: [{ lockedAt: { $exists: false } }, { lockedAt: null }, { lockedAt: { $lt: staleBefore } }]
    }).sort({ nextRunAt: 1 }).limit(10).lean();

    for (const monitor of due) await this.enqueueRefresh(monitor).catch((error) => console.error("[MonitorScheduler] enqueue failed:", error.message));
  }

  private async enqueueRefresh(monitor: any) {
    const now = new Date();
    const claimed: any = await this.monitors.findOneAndUpdate(
      {
        username: monitor.username,
        enabled: true,
        status: MonitorStatus.ACTIVE,
        nextRunAt: { $lte: now },
        $or: [{ lockedAt: { $exists: false } }, { lockedAt: null }, { lockedAt: { $lt: new Date(Date.now() - config.monitorLockTimeoutMinutes * 60 * 1000) } }]
      },
      { $set: { lockedAt: now, lockedBy: this.workerId, updatedAt: now } },
      { new: true }
    ).lean();
    if (!claimed) return;

    const runId = randomUUID();
    const input = {
      ...this.monitorInput(claimed),
      crawlMode: CrawlMode.MONITOR_REFRESH,
      runId
    };
    await this.runs.create({
      runId,
      username: claimed.username,
      status: CrawlRunStatus.PENDING,
      input,
      progress: this.emptyProgress({ profile: 1 }),
      createdAt: now,
      updatedAt: now,
      expireAt: this.daysFromNow(90)
    });
    const task = await this.orchestration.createChildTask({
      runId,
      username: claimed.username,
      type: CrawlTaskType.PROFILE_DISCOVERY,
      taskInput: input,
      maxAttempts: 3
    });
    await this.orchestration.enqueueTask(task.taskId);
    console.log(`[MonitorScheduler] Refresh enqueued username=${claimed.username} runId=${runId}`);
  }

  private monitorInput(monitor: any) {
    return {
      username: monitor.username,
      profileId: monitor.profileId || monitor.username,
      proxyUrl: monitor.proxyUrl,
      cadenceMinutes: monitor.cadenceMinutes ?? config.monitorDefaultCadenceMinutes,
      refreshVideoLimit: monitor.refreshVideoLimit ?? config.monitorDefaultRefreshVideoLimit,
      maxVideosSafetyLimit: monitor.maxVideosSafetyLimit ?? config.monitorMaxVideosSafetyLimit,
      monitorCommentRefreshWindowDays: monitor.monitorCommentRefreshWindowDays ?? config.monitorCommentRefreshWindowDays,
      monitorMaxSampleCommentsPerVideo: monitor.monitorMaxSampleCommentsPerVideo ?? config.monitorMaxSampleCommentsPerVideo,
      commentRefreshThreshold: monitor.commentRefreshThreshold ?? config.monitorCommentRefreshThreshold,
      commentRefreshCadenceMinutes: monitor.commentRefreshCadenceMinutes ?? config.monitorCommentRefreshCadenceMinutes,
      crawlCommentsForNewVideos: monitor.crawlCommentsForNewVideos !== false,
      downloadNewVideos: monitor.downloadNewVideos === true,
      analyzeNewVideos: monitor.analyzeNewVideos !== false,
      persistSession: true
    };
  }

  private emptyProgress(seed: Partial<Record<string, number>> = {}) {
    const bucket = (total = 0) => ({ total, completed: 0, failed: 0, skipped: 0 });
    return {
      profile: bucket(seed.profile ?? 0),
      videos: bucket(seed.videos ?? 0),
      comments: bucket(seed.comments ?? 0),
      downloads: bucket(seed.downloads ?? 0),
      analytics: bucket(seed.analytics ?? 0)
    };
  }

  private daysFromNow(days: number) {
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }
}

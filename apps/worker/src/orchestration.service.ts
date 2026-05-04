import { Inject, Injectable, OnModuleInit } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import {
  buildCrawlTaskId,
  CrawlQueueEnvelope,
  CrawlRunStatus,
  CrawlTaskStatus,
  CrawlTaskType
} from "@btb/shared";

type PublishFn = (message: CrawlQueueEnvelope) => Promise<void>;

const FINAL_STATUSES = [CrawlTaskStatus.COMPLETED, CrawlTaskStatus.FAILED, CrawlTaskStatus.SKIPPED];
const TASK_TTL_DAYS = 30;
const RUN_TTL_DAYS = 90;

@Injectable()
export class OrchestrationService implements OnModuleInit {
  private publish?: PublishFn;

  constructor(
    @InjectModel("TikTokCrawlRun") private readonly runs: Model<any>,
    @InjectModel("TikTokCrawlTask") private readonly tasks: Model<any>
  ) {}

  onModuleInit() {
    // Publisher is attached by QueueService after RabbitMQ channels are ready.
  }

  setPublisher(publish: PublishFn) {
    this.publish = publish;
  }

  async claimTask(taskId: string) {
    const now = new Date();
    const updated: any = await this.tasks.findOneAndUpdate(
      {
        taskId,
        status: CrawlTaskStatus.PENDING
      },
      {
        $set: { status: CrawlTaskStatus.RUNNING, startedAt: now, updatedAt: now },
        $inc: { attempt: 1 }
      },
      { new: true }
    ).lean();
    if (!updated) return undefined;
    await this.runs.updateOne(
      { runId: updated.runId },
      { $set: { status: CrawlRunStatus.RUNNING, startedAt: new Date(), updatedAt: now } }
    );
    console.log(`[Orchestration] Task claimed runId=${updated.runId} taskId=${updated.taskId} type=${updated.type} awemeId=${updated.awemeId ?? "-"} attempt=${updated.attempt}/${updated.maxAttempts}`);
    return updated;
  }

  async completeTask(task: any, stats: Record<string, unknown> = {}) {
    await this.finalizeTask(task, CrawlTaskStatus.COMPLETED, stats);
  }

  async failTask(task: any, error: string, retryReason?: string, stats: Record<string, unknown> = {}) {
    await this.finalizeTask(task, CrawlTaskStatus.FAILED, stats, error, retryReason);
  }

  async releaseTaskForRetry(task: any, error: string, retryReason?: string) {
    await this.tasks.updateOne(
      { taskId: task.taskId, status: CrawlTaskStatus.RUNNING },
      {
        $set: {
          status: CrawlTaskStatus.PENDING,
          error,
          retryReason,
          updatedAt: new Date()
        },
        $unset: { finishedAt: "" }
      }
    );
    console.log(`[Orchestration] Task released for retry runId=${task.runId} taskId=${task.taskId} type=${task.type} reason=${retryReason ?? "-"} error=${error}`);
  }

  async skipTask(task: any, stats: Record<string, unknown> = {}) {
    await this.finalizeTask(task, CrawlTaskStatus.SKIPPED, stats);
  }

  async createChildTask(input: {
    runId: string;
    username: string;
    type: CrawlTaskType;
    awemeId?: string;
    cid?: string;
    taskInput?: Record<string, unknown>;
    maxAttempts?: number;
  }) {
    const taskId = await buildCrawlTaskId(input);
    const now = new Date();
    const created = await this.tasks.updateOne(
      { taskId },
      {
        $setOnInsert: {
          taskId,
          runId: input.runId,
          username: input.username,
          type: input.type,
          status: CrawlTaskStatus.PENDING,
          awemeId: input.awemeId,
          cid: input.cid,
          input: input.taskInput,
          attempt: 0,
          maxAttempts: input.maxAttempts ?? this.maxAttemptsFor(input.type),
          createdAt: now,
          updatedAt: now,
          expireAt: this.daysFromNow(TASK_TTL_DAYS)
        }
      },
      { upsert: true }
    );
    console.log(`[Orchestration] Child task ${created.upsertedCount > 0 ? "created" : "exists"} runId=${input.runId} taskId=${taskId} type=${input.type} awemeId=${input.awemeId ?? "-"} cid=${input.cid ?? "-"}`);
    return { taskId, inserted: created.upsertedCount > 0 };
  }

  async enqueueTask(taskId: string) {
    if (!this.publish) throw new Error("Queue publisher is not ready");
    const task: any = await this.tasks.findOneAndUpdate(
      { taskId, status: CrawlTaskStatus.PENDING },
      { $set: { queuedAt: new Date(), updatedAt: new Date() } },
      { new: true }
    ).lean();
    if (!task) return false;
    await this.publish({
      runId: task.runId,
      taskId: task.taskId,
      type: task.type,
      username: task.username,
      awemeId: task.awemeId,
      cid: task.cid,
      input: task.input,
      attempt: task.attempt + 1,
      maxAttempts: task.maxAttempts ?? this.maxAttemptsFor(task.type)
    });
    console.log(`[Orchestration] Task enqueued runId=${task.runId} taskId=${task.taskId} type=${task.type} awemeId=${task.awemeId ?? "-"} attempt=${task.attempt + 1}/${task.maxAttempts ?? this.maxAttemptsFor(task.type)}`);
    return true;
  }

  async enqueueChildTasks(tasks: Array<Parameters<OrchestrationService["createChildTask"]>[0]>) {
    const inserted: string[] = [];
    for (const taskInput of tasks) {
      const task = await this.createChildTask(taskInput);
      if (task.inserted) inserted.push(task.taskId);
    }
    for (const taskId of inserted) await this.enqueueTask(taskId);
    return inserted.length;
  }

  async addProgressTotals(runId: string, totals: Partial<Record<"profile" | "videos" | "comments" | "downloads" | "analytics", number>>) {
    const inc: Record<string, number> = {};
    for (const [key, value] of Object.entries(totals)) {
      if (value) inc[`progress.${key}.total`] = value;
    }
    if (Object.keys(inc).length) {
      await this.runs.updateOne({ runId }, { $inc: inc, $set: { updatedAt: new Date() } });
      console.log(`[Orchestration] Progress totals runId=${runId} inc=${JSON.stringify(inc)}`);
    }
  }

  async recomputeRunStatus(runId: string) {
    const run: any = await this.runs.findOne({ runId }).lean();
    if (!run) return;
    const progress = await this.recomputeProgressFromTasks(run);
    const buckets = ["profile", "videos", "comments", "downloads", "analytics"];
    const allFinal = buckets.every((bucket) => {
      const item = progress[bucket] ?? {};
      return (item.completed ?? 0) + (item.failed ?? 0) + (item.skipped ?? 0) >= (item.total ?? 0);
    });
    if (!allFinal) return;
    const failed = buckets.reduce((sum, bucket) => sum + (progress[bucket]?.failed ?? 0), 0);
    const completed = buckets.reduce((sum, bucket) => sum + (progress[bucket]?.completed ?? 0), 0);
    const profileFailed = (progress.profile?.failed ?? 0) > 0 && (progress.profile?.completed ?? 0) === 0;
    const status = failed === 0
      ? CrawlRunStatus.COMPLETED
      : profileFailed || completed === 0
        ? CrawlRunStatus.FAILED
        : CrawlRunStatus.PARTIAL_FAILED;
    const updated = await this.runs.updateOne(
      { runId, status: { $nin: [CrawlRunStatus.COMPLETED, CrawlRunStatus.PARTIAL_FAILED, CrawlRunStatus.FAILED] } },
      { $set: { status, finishedAt: new Date(), updatedAt: new Date(), expireAt: this.daysFromNow(RUN_TTL_DAYS) } }
    );
    if (updated.modifiedCount > 0) console.log(`[Orchestration] Run finalized runId=${runId} status=${status} failed=${failed} completed=${completed}`);
  }

  async markStaleRunningTasksFailed(maxRunningMs: number) {
    const staleBefore = new Date(Date.now() - maxRunningMs);
    const staleTasks = await this.tasks.find({ status: CrawlTaskStatus.RUNNING, updatedAt: { $lt: staleBefore } }).limit(100).lean();
    for (const task of staleTasks) {
      await this.failTask(task, "Task timed out by reaper", "stale_task");
    }
  }

  async recomputeStaleRuns(maxRunningMs: number) {
    const staleBefore = new Date(Date.now() - maxRunningMs);
    const runs = await this.runs.find({ status: { $in: [CrawlRunStatus.PENDING, CrawlRunStatus.RUNNING] }, updatedAt: { $lt: staleBefore } }).limit(100).lean();
    for (const run of runs) await this.recomputeRunStatus(run.runId);
  }

  private async finalizeTask(task: any, status: CrawlTaskStatus, stats: Record<string, unknown> = {}, error?: string, retryReason?: string) {
    const now = new Date();
    const progressPath = this.progressPathFor(task.type, status);
    const updated = await this.tasks.updateOne(
      { taskId: task.taskId, status: { $nin: FINAL_STATUSES } },
      {
        $set: {
          status,
          stats,
          error,
          retryReason,
          finishedAt: now,
          updatedAt: now
        }
      }
    );
    if (updated.modifiedCount > 0) {
      await this.runs.updateOne(
        { runId: task.runId },
        { $inc: { [progressPath]: 1 }, $set: { updatedAt: now } }
      );
      console.log(`[Orchestration] Task finalized runId=${task.runId} taskId=${task.taskId} type=${task.type} status=${status} progress=${progressPath} stats=${this.safeJson(stats)} error=${error ?? "-"}`);
      await this.maybeMarkVideoDone(task);
      await this.recomputeRunStatus(task.runId);
    }
  }

  private async recomputeProgressFromTasks(run: any) {
    const current = run.progress ?? {};
    const bucket = (total = 0) => ({ total, completed: 0, failed: 0, skipped: 0 });
    const progress: any = {
      profile: bucket(),
      videos: bucket(),
      comments: bucket(),
      downloads: bucket(),
      analytics: bucket()
    };
    const tasks: any[] = await this.tasks.find({ runId: run.runId }).select("type status awemeId").lean();
    const videoTaskGroups = new Map<string, any[]>();

    for (const task of tasks) {
      const group = this.progressGroupFor(task.type);
      progress[group].total += 1;
      if (task.status === CrawlTaskStatus.COMPLETED) progress[group].completed += 1;
      if (task.status === CrawlTaskStatus.FAILED) progress[group].failed += 1;
      if (task.status === CrawlTaskStatus.SKIPPED) progress[group].skipped += 1;
      if (task.awemeId && [CrawlTaskType.VIDEO_COMMENTS, CrawlTaskType.VIDEO_DOWNLOAD, CrawlTaskType.VIDEO_ANALYTICS].includes(task.type)) {
        const groupTasks = videoTaskGroups.get(task.awemeId) ?? [];
        groupTasks.push(task);
        videoTaskGroups.set(task.awemeId, groupTasks);
      }
    }

    progress.videos = bucket(Math.max(current.videos?.total ?? 0, videoTaskGroups.size));
    for (const groupTasks of videoTaskGroups.values()) {
      if (groupTasks.some((task) => !FINAL_STATUSES.includes(task.status))) continue;
      if (groupTasks.some((task) => task.status === CrawlTaskStatus.FAILED)) progress.videos.failed += 1;
      else if (groupTasks.some((task) => task.status === CrawlTaskStatus.SKIPPED)) progress.videos.skipped += 1;
      else progress.videos.completed += 1;
    }

    if (this.safeJson(progress) !== this.safeJson(current)) {
      await this.runs.updateOne({ runId: run.runId }, { $set: { progress, updatedAt: new Date() } });
    }
    return progress;
  }

  private progressGroupFor(type: CrawlTaskType | string) {
    return type === CrawlTaskType.PROFILE_DISCOVERY
      ? "profile"
      : type === CrawlTaskType.VIDEO_COMMENTS
        ? "comments"
        : type === CrawlTaskType.VIDEO_DOWNLOAD
          ? "downloads"
          : "analytics";
  }

  private async maybeMarkVideoDone(task: any) {
    if (!task.awemeId) return;
    const videoTasks = await this.tasks.find({
      runId: task.runId,
      awemeId: task.awemeId,
      type: { $in: [CrawlTaskType.VIDEO_COMMENTS, CrawlTaskType.VIDEO_DOWNLOAD, CrawlTaskType.VIDEO_ANALYTICS] }
    }).select("type status").lean();
    if (!videoTasks.length || videoTasks.some((item: any) => !FINAL_STATUSES.includes(item.status))) return;
    const hasFailed = videoTasks.some((item: any) => item.status === CrawlTaskStatus.FAILED);
    const anchor = await this.tasks.updateOne(
      { runId: task.runId, awemeId: task.awemeId, type: CrawlTaskType.VIDEO_ANALYTICS, videoDoneCounted: { $ne: true } },
      { $set: { videoDoneCounted: true, updatedAt: new Date() } }
    );
    if (anchor.modifiedCount > 0) {
      await this.runs.updateOne(
        { runId: task.runId },
        { $inc: { [hasFailed ? "progress.videos.failed" : "progress.videos.completed"]: 1 }, $set: { updatedAt: new Date() } }
      );
      console.log(`[Orchestration] Video finalized runId=${task.runId} awemeId=${task.awemeId} status=${hasFailed ? "FAILED" : "COMPLETED"}`);
    }
  }

  private safeJson(value: unknown) {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  private progressPathFor(type: CrawlTaskType | string, status: CrawlTaskStatus) {
    const group = type === CrawlTaskType.PROFILE_DISCOVERY
      ? "profile"
      : type === CrawlTaskType.VIDEO_COMMENTS
        ? "comments"
        : type === CrawlTaskType.VIDEO_DOWNLOAD
          ? "downloads"
          : "analytics";
    const field = status === CrawlTaskStatus.COMPLETED ? "completed" : status === CrawlTaskStatus.SKIPPED ? "skipped" : "failed";
    return `progress.${group}.${field}`;
  }

  private maxAttemptsFor(type: CrawlTaskType | string) {
    return type === CrawlTaskType.VIDEO_ANALYTICS || type === CrawlTaskType.COMMENT_ANALYTICS_BATCH ? 5 : 3;
  }

  private daysFromNow(days: number) {
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }
}

import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Query, Req, UseGuards, UnauthorizedException, Res } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";
import { randomUUID } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import {
  buildCrawlTaskId,
  calcLeadRate,
  CrawlMode,
  CrawlRunStatus,
  CrawlTaskStatus,
  CrawlTaskType,
  MonitorBootstrapDepth,
  MonitorStatus,
  normalizeTikTokUsername
} from "@btb/shared";
import { JwtAuthGuard } from "./auth.guard";
import { config } from "./config";
import { publishTaskMessage, queueNameForTask } from "./queue";

type StrategyBucket = {
  key: string;
  label: string;
  videos: number;
  views: number;
  engagementSum: number;
  comments: number;
  leads: number;
  riskMentions: number;
  samples: string[];
};

@Controller()
export class AppController {
  constructor(
    @InjectModel("User") private readonly users: Model<any>,
    @InjectModel("Competitor") private readonly competitors: Model<any>,
    @InjectModel("TikTokProfile") private readonly profiles: Model<any>,
    @InjectModel("TikTokProfileSnapshot") private readonly snapshots: Model<any>,
    @InjectModel("TikTokVideo") private readonly videos: Model<any>,
    @InjectModel("TikTokComment") private readonly comments: Model<any>,
    @InjectModel("TikTokVideoAnalysis") private readonly analyses: Model<any>,
    @InjectModel("TikTokCrawlJob") private readonly crawlJobs: Model<any>,
    @InjectModel("TikTokCrawlRun") private readonly crawlRuns: Model<any>,
    @InjectModel("TikTokCrawlTask") private readonly crawlTasks: Model<any>,
    @InjectModel("TikTokMonitor") private readonly monitors: Model<any>,
    @InjectModel("TikTokVideoSnapshot") private readonly videoSnapshots: Model<any>
  ) {}

  @Post("auth/login")
  async login(@Body() body: { username?: string; password?: string }) {
    const user = await this.users.findOne({ username: body.username });
    if (!user || !(await bcrypt.compare(body.password ?? "", user.passwordHash))) {
      throw new UnauthorizedException("Invalid credentials");
    }
    const token = jwt.sign({ sub: user._id.toString(), username: user.username }, config.jwtSecret, { expiresIn: "7d" });
    return { token, user: { username: user.username } };
  }

  @UseGuards(JwtAuthGuard)
  @Get("auth/me")
  me(@Req() req: any) {
    return { user: { username: req.user.username } };
  }

  @UseGuards(JwtAuthGuard)
  @Post("competitors")
  async createCompetitor(@Body() body: { username: string; displayName?: string; note?: string }) {
    const username = normalizeTikTokUsername(body.username);
    return this.competitors.findOneAndUpdate(
      { username },
      { $set: { username, displayName: body.displayName, note: body.note, active: true, updatedAt: new Date() } },
      { upsert: true, new: true }
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get("competitors")
  async listCompetitors() {
    const competitors = await this.competitors.find({ active: true }).sort({ createdAt: -1 }).lean();
    const latestSnapshots = await Promise.all(
      competitors.map(async (competitor) => this.snapshots.findOne({ username: competitor.username }).sort({ snapshotAt: -1 }).lean())
    );
    return competitors.map((competitor, index) => ({ ...competitor, latestSnapshot: latestSnapshots[index] }));
  }

  @UseGuards(JwtAuthGuard)
  @Post("crawl/tiktok/profile")
  async crawlProfile(@Body() body: any) {
    const username = normalizeTikTokUsername(body.username ?? "");
    if (!username) throw new BadRequestException("username is required");
    const crawlMode = Object.values(CrawlMode).includes(body.crawlMode) ? body.crawlMode : CrawlMode.QUICK;
    const runId = randomUUID();
    const input = {
      username,
      crawlMode,
      limitVideos: Number(body.limitVideos ?? 50),
      maxVideosSafetyLimit: Number(body.maxVideosSafetyLimit ?? config.monitorMaxVideosSafetyLimit),
      maxCommentsPerVideo: Number(body.maxCommentsPerVideo ?? 200),
      crawlComments: body.crawlComments !== false,
      crawlReplies: body.crawlReplies === true,
      maxRepliesPerComment: Number(body.maxRepliesPerComment ?? 20),
      replyLeadOnly: body.replyLeadOnly !== false,
      downloadVideos: body.downloadVideos !== false,
      persistSession: body.persistSession ?? crawlMode !== CrawlMode.QUICK,
      profileId: body.profileId,
      proxyUrl: body.proxyUrl
    };
    const taskId = await buildCrawlTaskId({ runId, type: CrawlTaskType.PROFILE_DISCOVERY, username });
    const now = new Date();
    await this.crawlRuns.create({
      runId,
      username,
      status: CrawlRunStatus.PENDING,
      input,
      progress: this.emptyProgress({ profile: 1 }),
      createdAt: now,
      updatedAt: now,
      expireAt: this.daysFromNow(90)
    });
    await this.crawlTasks.updateOne(
      { taskId },
      {
        $setOnInsert: {
          taskId,
          runId,
          username,
          type: CrawlTaskType.PROFILE_DISCOVERY,
          status: CrawlTaskStatus.PENDING,
          input,
          attempt: 0,
          maxAttempts: 3,
          createdAt: now,
          updatedAt: now,
          expireAt: this.daysFromNow(30)
        }
      },
      { upsert: true }
    );
    try {
      await this.markTaskQueuedAndPublish({ runId, taskId, type: CrawlTaskType.PROFILE_DISCOVERY, username, input, maxAttempts: 3 });
    } catch (error: any) {
      await this.crawlRuns.updateOne({ runId }, { $set: { status: CrawlRunStatus.FAILED, error: error.message, finishedAt: new Date(), updatedAt: new Date() } });
      throw error;
    }
    return { runId, jobId: runId, status: CrawlRunStatus.PENDING, input };
  }

  @UseGuards(JwtAuthGuard)
  @Get("crawl/jobs/:id")
  async getCrawlJob(@Param("id") id: string) {
    const run = await this.crawlRuns.findOne({ runId: id }).lean();
    if (run) return this.legacyJobFromRun(run);
    return this.crawlJobs.findOne({ jobId: id }).lean();
  }

  @UseGuards(JwtAuthGuard)
  @Get("crawl/runs")
  async crawlRunsList() {
    return this.crawlRuns.find().sort({ createdAt: -1 }).limit(100).lean();
  }

  @UseGuards(JwtAuthGuard)
  @Get("crawl/runs/:runId")
  async crawlRun(@Param("runId") runId: string) {
    const run = await this.crawlRuns.findOne({ runId }).lean();
    if (!run) throw new NotFoundException("Crawl run not found");
    const [tasksSummary, recentErrors] = await Promise.all([
      this.crawlTasks.aggregate([
        { $match: { runId } },
        { $group: { _id: { type: "$type", status: "$status" }, count: { $sum: 1 } } }
      ]),
      this.crawlTasks.find({ runId, error: { $exists: true, $ne: "" } }).sort({ updatedAt: -1 }).limit(10).lean()
    ]);
    return { run, tasksSummary, recentErrors };
  }

  @UseGuards(JwtAuthGuard)
  @Get("crawl/runs/:runId/tasks")
  async crawlRunTasks(@Param("runId") runId: string, @Query("type") type?: string, @Query("status") status?: string, @Query("awemeId") awemeId?: string) {
    return this.crawlTasks.find({
      runId,
      ...(type ? { type } : {}),
      ...(status ? { status } : {}),
      ...(awemeId ? { awemeId } : {})
    }).sort({ createdAt: 1 }).limit(500).lean();
  }

  @UseGuards(JwtAuthGuard)
  @Post("crawl/tasks/:taskId/retry")
  async retryTask(@Param("taskId") taskId: string) {
    const task: any = await this.crawlTasks.findOne({ taskId }).lean();
    if (!task) throw new NotFoundException("Crawl task not found");
    if (task.status !== CrawlTaskStatus.FAILED) return task;
    await this.crawlTasks.updateOne(
      { taskId },
      { $set: { status: CrawlTaskStatus.PENDING, error: undefined, retryReason: undefined, queuedAt: undefined, updatedAt: new Date() } }
    );
    await this.markTaskQueuedAndPublish({
      runId: task.runId,
      taskId,
      type: task.type,
      username: task.username,
      awemeId: task.awemeId,
      cid: task.cid,
      input: task.input,
      attempt: task.attempt ?? 0,
      maxAttempts: task.maxAttempts ?? (task.type?.includes("ANALYTICS") ? 5 : 3)
    });
    return this.crawlTasks.findOne({ taskId }).lean();
  }

  @UseGuards(JwtAuthGuard)
  @Post("monitors")
  async createMonitor(@Body() body: any) {
    const username = normalizeTikTokUsername(body.username ?? "");
    if (!username) throw new BadRequestException("username is required");
    const now = new Date();
    const monitorConfig = this.monitorConfigFromBody(username, body);
    const existing: any = await this.monitors.findOne({ username }).lean();
    const forceBootstrap = body.forceBootstrap === true;
    if (!forceBootstrap && existing?.enabled && [MonitorStatus.BOOTSTRAPPING, MonitorStatus.ACTIVE].includes(existing.status)) {
      return { monitor: existing, run: null, alreadyEnabled: true };
    }
    const useExistingBaseline = !forceBootstrap && (body.useExistingBaseline === true || Boolean(existing?.baselineAt));
    const status = useExistingBaseline ? MonitorStatus.ACTIVE : MonitorStatus.BOOTSTRAPPING;
    await this.monitors.findOneAndUpdate(
      { username },
      {
        $set: {
          ...monitorConfig,
          enabled: true,
          status,
          ...(useExistingBaseline ? { nextRunAt: this.minutesFromNow(monitorConfig.cadenceMinutes), baselineAt: existing.baselineAt } : {}),
          updatedAt: now
        },
        $setOnInsert: { createdAt: now, consecutiveFailures: 0 }
      },
      { upsert: true, new: true }
    );
    let run: any;
    if (!useExistingBaseline) {
      run = await this.createMonitorRun(username, CrawlMode.MONITOR_BOOTSTRAP, monitorConfig);
    }
    const monitor = await this.monitors.findOne({ username }).lean();
    return { monitor, run };
  }

  @UseGuards(JwtAuthGuard)
  @Get("monitors")
  async listMonitors() {
    return this.monitors.find().sort({ updatedAt: -1 }).limit(500).lean();
  }

  @UseGuards(JwtAuthGuard)
  @Get("monitors/:username")
  async getMonitor(@Param("username") username: string) {
    const monitor = await this.monitors.findOne({ username: normalizeTikTokUsername(username) }).lean();
    if (!monitor) throw new NotFoundException("Monitor not found");
    return monitor;
  }

  @UseGuards(JwtAuthGuard)
  @Patch("monitors/:username")
  async updateMonitor(@Param("username") username: string, @Body() body: any) {
    const normalized = normalizeTikTokUsername(username);
    const monitor = await this.monitors.findOneAndUpdate(
      { username: normalized },
      { $set: { ...this.monitorPatchFromBody(body), updatedAt: new Date() } },
      { new: true }
    ).lean();
    if (!monitor) throw new NotFoundException("Monitor not found");
    return monitor;
  }

  @UseGuards(JwtAuthGuard)
  @Post("monitors/:username/run-now")
  async runMonitorNow(@Param("username") username: string) {
    const normalized = normalizeTikTokUsername(username);
    const monitor: any = await this.monitors.findOne({ username: normalized }).lean();
    if (!monitor) throw new NotFoundException("Monitor not found");
    const run = await this.createMonitorRun(normalized, CrawlMode.MONITOR_REFRESH, monitor);
    await this.monitors.updateOne(
      { username: normalized },
      { $set: { lastRunId: run.runId, lastRunAt: new Date(), updatedAt: new Date() } }
    );
    return run;
  }

  @UseGuards(JwtAuthGuard)
  @Post("monitors/:username/bootstrap")
  async bootstrapMonitor(@Param("username") username: string, @Body() body: any) {
    const normalized = normalizeTikTokUsername(username);
    const monitor: any = await this.monitors.findOneAndUpdate(
      { username: normalized },
      { $set: { ...this.monitorConfigFromBody(normalized, body), enabled: true, status: MonitorStatus.BOOTSTRAPPING, updatedAt: new Date() } },
      { new: true }
    ).lean();
    if (!monitor) throw new NotFoundException("Monitor not found");
    return this.createMonitorRun(normalized, CrawlMode.MONITOR_BOOTSTRAP, monitor);
  }

  @UseGuards(JwtAuthGuard)
  @Post("monitors/:username/pause")
  async pauseMonitor(@Param("username") username: string) {
    return this.setMonitorStatus(username, MonitorStatus.PAUSED, false);
  }

  @UseGuards(JwtAuthGuard)
  @Post("monitors/:username/resume")
  async resumeMonitor(@Param("username") username: string) {
    const normalized = normalizeTikTokUsername(username);
    const monitor: any = await this.monitors.findOneAndUpdate(
      { username: normalized },
      { $set: { enabled: true, status: MonitorStatus.ACTIVE, nextRunAt: new Date(), consecutiveFailures: 0, updatedAt: new Date() }, $unset: { lastError: "" } },
      { new: true }
    ).lean();
    if (!monitor) throw new NotFoundException("Monitor not found");
    return monitor;
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/overview")
  async overview() {
    const [totalCompetitors, totalVideos, totalComments, totalLeads, latestJobs, topViralVideos] = await Promise.all([
      this.competitors.countDocuments(),
      this.videos.countDocuments(),
      this.comments.countDocuments(),
      this.comments.countDocuments({ isLead: true }),
      this.crawlRuns.find().sort({ createdAt: -1 }).limit(8).lean(),
      this.videos.find().sort({ playCount: -1 }).limit(8).lean()
    ]);
    return { totalCompetitors, totalVideos, totalComments, totalLeads, leadRate: calcLeadRate(totalLeads, totalComments), latestJobs, topViralVideos };
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/overview/trends")
  async overviewTrends(@Query("days") days = "30") {
    const daysValue = this.clampDays(days);
    const since = this.startOfDay(new Date(Date.now() - (daysValue - 1) * 24 * 60 * 60 * 1000));
    const [videoRows, commentRows, latestVideoRaw, latestCommentRaw, latestSnapshotRaw] = await Promise.all([
      this.videos.aggregate([
        { $match: { crawledAt: { $gte: since } } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$crawledAt", timezone: config.defaultTimezone } },
            videos: { $sum: 1 },
            totalViews: { $sum: { $ifNull: ["$playCount", 0] } }
          }
        }
      ]),
      this.comments.aggregate([
        { $match: { crawledAt: { $gte: since } } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$crawledAt", timezone: config.defaultTimezone } },
            comments: { $sum: 1 },
            leads: { $sum: { $cond: ["$isLead", 1, 0] } }
          }
        }
      ]),
      this.videos.findOne().sort({ crawledAt: -1 }).select("crawledAt").lean(),
      this.comments.findOne().sort({ crawledAt: -1 }).select("crawledAt").lean(),
      this.snapshots.findOne().sort({ snapshotAt: -1 }).select("snapshotAt").lean()
    ]);
    const latestVideo: any = latestVideoRaw;
    const latestComment: any = latestCommentRaw;
    const latestSnapshot: any = latestSnapshotRaw;
    const byDate = new Map<string, any>();
    for (const date of this.dateKeys(daysValue)) byDate.set(date, { date, videos: 0, comments: 0, leads: 0, totalViews: 0 });
    for (const row of videoRows) Object.assign(byDate.get(row._id) ?? {}, { videos: row.videos ?? 0, totalViews: row.totalViews ?? 0 });
    for (const row of commentRows) Object.assign(byDate.get(row._id) ?? {}, { comments: row.comments ?? 0, leads: row.leads ?? 0 });
    return {
      days: daysValue,
      timezone: config.defaultTimezone,
      points: Array.from(byDate.values()),
      lastUpdatedAt: this.maxDate([latestVideo?.crawledAt, latestComment?.crawledAt, latestSnapshot?.snapshotAt])
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/competitors")
  async dashboardCompetitors() {
    const competitors = await this.competitors.find().lean();
    return Promise.all(competitors.map(async (competitor) => {
      const [snapshot, videos, leads] = await Promise.all([
        this.snapshots.findOne({ username: competitor.username }).sort({ snapshotAt: -1 }).lean(),
        this.videos.find({ authorUsername: competitor.username }).lean(),
        this.comments.countDocuments({ isLead: true, awemeId: { $in: await this.videos.distinct("awemeId", { authorUsername: competitor.username }) } })
      ]);
      const totalViews = videos.reduce((sum, video) => sum + (video.playCount ?? 0), 0);
      const avgEngagementRate = videos.length ? videos.reduce((sum, video) => sum + (video.engagementRate ?? 0), 0) / videos.length : 0;
      return { ...competitor, snapshot, totalViews, avgEngagementRate, totalLeads: leads };
    }));
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/profiles")
  async dashboardProfiles(@Query("competitor") competitor = "all", @Query("search") search = "", @Query("sort") sort = "lastCrawled") {
    const filter: Record<string, any> = {};
    const normalizedSearch = String(search || "").trim();
    if (normalizedSearch) {
      filter.$or = [
        { username: { $regex: normalizedSearch, $options: "i" } },
        { nickname: { $regex: normalizedSearch, $options: "i" } }
      ];
    }
    const [profiles, competitors] = await Promise.all([
      this.profiles.find(filter).limit(500).lean(),
      this.competitors.find().lean()
    ]);
    const competitorByUsername = new Map(competitors.map((item) => [item.username, item]));
    const latestSnapshots = await Promise.all(
      profiles.map((profile) => this.snapshots.findOne({ username: profile.username }).sort({ snapshotAt: -1 }).lean())
    );
    const growthSummaries = await Promise.all(profiles.map((profile) => this.profileGrowthSummary(profile.username)));
    const rows = profiles.map((profile, index) => {
      const competitorDoc: any = competitorByUsername.get(profile.username);
      return { ...this.profilePayload(profile, latestSnapshots[index], competitorDoc), growth: growthSummaries[index] };
    }).filter((profile) => {
      if (competitor === "yes") return profile.isCompetitor;
      if (competitor === "no") return !profile.isCompetitor;
      return true;
    });
    return rows.sort((a, b) => this.compareProfiles(a, b, sort));
  }

  @UseGuards(JwtAuthGuard)
  @Post("dashboard/profiles/backfill-counters")
  async backfillProfileCounters() {
    const videos = await this.videos.find().select("awemeId authorUsername playCount engagementRate videoDownloadStatus crawledAt videoDownloadedAt").lean();
    const authorByAwemeId = new Map<string, string>();
    const counters = new Map<string, any>();
    const ensureCounter = (username: string) => {
      const normalized = normalizeTikTokUsername(username);
      if (!counters.has(normalized)) {
        counters.set(normalized, {
          videosCrawled: 0,
          commentsCrawled: 0,
          repliesCrawled: 0,
          leadComments: 0,
          videosDownloaded: 0,
          totalViews: 0,
          totalEngagementRate: 0,
          avgEngagementRate: 0,
          lastVideoCrawledAt: undefined,
          lastCommentCrawledAt: undefined,
          updatedAt: new Date()
        });
      }
      return counters.get(normalized);
    };
    for (const video of videos) {
      if (!video.authorUsername) continue;
      const username = normalizeTikTokUsername(video.authorUsername);
      authorByAwemeId.set(video.awemeId, username);
      const counter = ensureCounter(username);
      counter.videosCrawled += 1;
      counter.totalViews += Number(video.playCount ?? 0);
      counter.totalEngagementRate += Number(video.engagementRate ?? 0);
      counter.videosDownloaded += video.videoDownloadStatus === "DOWNLOADED" ? 1 : 0;
      const crawledAt = video.videoDownloadedAt ?? video.crawledAt;
      if (crawledAt && (!counter.lastVideoCrawledAt || new Date(crawledAt) > new Date(counter.lastVideoCrawledAt))) counter.lastVideoCrawledAt = crawledAt;
    }
    const comments = await this.comments.find().select("awemeId isReply isLead crawledAt").lean();
    for (const comment of comments) {
      const username = authorByAwemeId.get(comment.awemeId);
      if (!username) continue;
      const counter = ensureCounter(username);
      if (comment.isReply) counter.repliesCrawled += 1;
      else counter.commentsCrawled += 1;
      if (comment.isLead) counter.leadComments += 1;
      if (comment.crawledAt && (!counter.lastCommentCrawledAt || new Date(comment.crawledAt) > new Date(counter.lastCommentCrawledAt))) counter.lastCommentCrawledAt = comment.crawledAt;
    }
    const operations = Array.from(counters.entries()).map(([username, counter]) => {
      counter.avgEngagementRate = counter.videosCrawled ? counter.totalEngagementRate / counter.videosCrawled : 0;
      return {
        updateOne: {
          filter: { username },
          update: { $set: { username, crawledStats: counter } },
          upsert: true
        }
      };
    });
    if (operations.length) await this.profiles.bulkWrite(operations);
    return { profilesUpdated: operations.length };
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/profiles/:username/videos")
  async dashboardProfileVideos(@Param("username") username: string, @Query("pillar") pillar?: string, @Query("sort") sort = "playCount") {
    const normalized = normalizeTikTokUsername(username);
    return this.dashboardVideos(undefined, pillar, sort, normalized);
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/profiles/:username")
  async dashboardProfile(@Param("username") username: string) {
    const normalized = normalizeTikTokUsername(username);
    const [profile, latestSnapshot, competitor] = await Promise.all([
      this.profiles.findOne({ username: normalized }).lean(),
      this.snapshots.findOne({ username: normalized }).sort({ snapshotAt: -1 }).lean(),
      this.competitors.findOne({ username: normalized }).lean()
    ]);
    if (!profile) throw new NotFoundException("Profile not found");
    return this.profilePayload(profile, latestSnapshot, competitor);
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/profiles/:username/growth")
  async dashboardProfileGrowth(@Param("username") username: string, @Query("days") days = "30") {
    const normalized = normalizeTikTokUsername(username);
    const daysValue = this.clampDays(days);
    const since = this.startOfDay(new Date(Date.now() - (daysValue - 1) * 24 * 60 * 60 * 1000));
    const [profileSnapshots, videoSnapshots] = await Promise.all([
      this.snapshots.find({ username: normalized, snapshotAt: { $gte: since } }).sort({ snapshotAt: 1 }).lean(),
      this.videoSnapshots.aggregate([
        { $match: { username: normalized, snapshotAt: { $gte: since } } },
        {
          $group: {
            _id: "$snapshotDate",
            totalViews: { $sum: { $ifNull: ["$playCount", 0] } },
            totalLikes: { $sum: { $ifNull: ["$diggCount", 0] } },
            totalComments: { $sum: { $ifNull: ["$commentCount", 0] } },
            avgEngagementRate: { $avg: "$engagementRate" },
            videos: { $sum: 1 }
          }
        },
        { $sort: { _id: 1 } }
      ])
    ]);
    return {
      username: normalized,
      days: daysValue,
      profileSnapshots: profileSnapshots.map((item) => ({
        date: this.dateKey(new Date(item.snapshotAt)),
        snapshotAt: item.snapshotAt,
        followerCount: item.followerCount ?? 0,
        followingCount: item.followingCount ?? 0,
        heartCount: item.heartCount ?? 0,
        videoCount: item.videoCount ?? 0
      })),
      videoSnapshots: videoSnapshots.map((item: any) => ({
        date: item._id,
        totalViews: item.totalViews ?? 0,
        totalLikes: item.totalLikes ?? 0,
        totalComments: item.totalComments ?? 0,
        avgEngagementRate: item.avgEngagementRate ?? 0,
        videos: item.videos ?? 0
      }))
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/competitors/compare")
  async dashboardCompetitorCompare(@Query("usernames") usernames = "", @Query("days") days = "30") {
    const daysValue = this.clampDays(days);
    let selected = String(usernames)
      .split(",")
      .map((item) => normalizeTikTokUsername(item))
      .filter(Boolean)
      .slice(0, 3);
    if (!selected.length) {
      const activeCompetitors = await this.competitors.distinct("username", { active: true });
      const top = await this.videos.aggregate([
        { $match: { authorUsername: { $in: activeCompetitors } } },
        { $group: { _id: "$authorUsername", totalViews: { $sum: { $ifNull: ["$playCount", 0] } } } },
        { $sort: { totalViews: -1 } },
        { $limit: 3 }
      ]);
      selected = top.map((item: any) => normalizeTikTokUsername(item._id)).filter(Boolean);
      if (!selected.length) selected = activeCompetitors.slice(0, 3);
    }
    const rows = await Promise.all(selected.map(async (username) => {
      const growth = await this.dashboardProfileGrowth(username, String(daysValue));
      const [videos, leads] = await Promise.all([
        this.videos.find({ authorUsername: username }).select("playCount engagementRate awemeId").lean(),
        this.comments.countDocuments({ isLead: true, awemeId: { $in: await this.videos.distinct("awemeId", { authorUsername: username }) } })
      ]);
      return {
        username,
        totalViews: videos.reduce((sum, video) => sum + Number(video.playCount ?? 0), 0),
        avgEngagementRate: videos.length ? videos.reduce((sum, video) => sum + Number(video.engagementRate ?? 0), 0) / videos.length : 0,
        leads,
        growth
      };
    }));
    return { days: daysValue, competitors: rows };
  }

  @UseGuards(JwtAuthGuard)
  @Post("dashboard/profiles/:username/competitor")
  async setProfileCompetitor(@Param("username") username: string, @Body() body: { isCompetitor?: boolean; displayName?: string; note?: string }) {
    const normalized = normalizeTikTokUsername(username);
    const now = new Date();
    const active = body.isCompetitor === true;
    await this.competitors.findOneAndUpdate(
      { username: normalized },
      {
        $set: {
          username: normalized,
          active,
          ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
          ...(body.note !== undefined ? { note: body.note } : {}),
          updatedAt: now
        },
        $setOnInsert: { createdAt: now }
      },
      { upsert: true }
    );
    const [profile, latestSnapshot, competitor] = await Promise.all([
      this.profiles.findOne({ username: normalized }).lean(),
      this.snapshots.findOne({ username: normalized }).sort({ snapshotAt: -1 }).lean(),
      this.competitors.findOne({ username: normalized }).lean()
    ]);
    if (!profile) throw new NotFoundException("Profile not found");
    return this.profilePayload(profile, latestSnapshot, competitor);
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/videos")
  async dashboardVideos(@Query("service") service?: string, @Query("pillar") pillar?: string, @Query("sort") sort = "playCount", @Query("username") username?: string) {
    const analyses = await this.analyses.find({
      ...(service ? { services: service } : {}),
      ...(pillar ? { contentPillar: pillar } : {})
    }).lean();
    const allowedSorts = new Set(["playCount", "engagementRate", "commentCount", "createTime"]);
    const awemeIds = analyses.length || service || pillar ? analyses.map((analysis) => analysis.awemeId) : undefined;
    const videos = await this.videos.find({
      ...(awemeIds ? { awemeId: { $in: awemeIds } } : {}),
      ...(username ? { authorUsername: normalizeTikTokUsername(username) } : {})
    }).sort({ [allowedSorts.has(sort) ? sort : "playCount"]: -1 }).limit(100).lean();
    const analysisByAwemeId = new Map(analyses.map((analysis) => [analysis.awemeId, analysis]));
    const missingAnalyses = analyses.length || service || pillar
      ? []
      : await this.analyses.find({ awemeId: { $in: videos.map((video) => video.awemeId) } }).lean();
    for (const analysis of missingAnalyses) analysisByAwemeId.set(analysis.awemeId, analysis);
    return videos.map((video) => ({ ...video, analysis: analysisByAwemeId.get(video.awemeId) ?? null }));
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/videos/:awemeId")
  async dashboardVideoDetail(@Param("awemeId") awemeId: string) {
    const video: any = await this.videos.findOne({ awemeId }).lean();
    if (!video) throw new NotFoundException("Video not found");
    const [analysis, commentStats, commentsPage] = await Promise.all([
      this.analyses.findOne({ awemeId }).lean(),
      this.videoCommentStats(awemeId),
      this.videoCommentsPage(awemeId, undefined, 20, 3)
    ]);
    return {
      video: this.videoDetailPayload(video),
      analysis,
      commentStats,
      commentsPreview: commentsPage.comments,
      nextCursor: commentsPage.nextCursor,
      hasMoreComments: commentsPage.hasMore
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/videos/:awemeId/comments")
  async dashboardVideoComments(@Param("awemeId") awemeId: string, @Query("cursor") cursor?: string, @Query("limit") limit?: string) {
    const videoExists = await this.videos.exists({ awemeId });
    if (!videoExists) throw new NotFoundException("Video not found");
    return this.videoCommentsPage(awemeId, cursor, this.clampLimit(limit, 20, 50), 3);
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/videos/:awemeId/snapshots")
  async dashboardVideoSnapshots(@Param("awemeId") awemeId: string) {
    return this.videoSnapshots.find({ awemeId }).sort({ snapshotDate: 1 }).limit(30).lean();
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/profiles/:username/snapshots")
  async dashboardProfileSnapshots(@Param("username") username: string) {
    const normalized = normalizeTikTokUsername(username);
    const [profileSnapshots, videoSnapshots] = await Promise.all([
      this.snapshots.find({ username: normalized }).sort({ snapshotAt: -1 }).limit(30).lean(),
      this.videoSnapshots.find({ username: normalized }).sort({ snapshotAt: -1 }).limit(500).lean()
    ]);
    return { profileSnapshots, videoSnapshots };
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/comments/:rootCommentId/replies")
  async dashboardCommentReplies(@Param("rootCommentId") rootCommentId: string, @Query("cursor") cursor?: string, @Query("limit") limit?: string) {
    const limitValue = this.clampLimit(limit, 10, 30);
    const cursorId = this.parseCursor(cursor);
    const docs = await this.comments.find({
      isReply: true,
      rootCommentId,
      ...(cursorId ? { _id: { $gt: cursorId } } : {})
    }).sort({ _id: 1 }).limit(limitValue + 1).lean();
    const hasMore = docs.length > limitValue;
    const pageDocs = docs.slice(0, limitValue);
    return {
      replies: pageDocs.map((reply) => this.commentPayload(reply)),
      nextCursor: hasMore ? String(pageDocs.at(-1)?._id) : undefined,
      hasMore
    };
  }

  @Get("videos/:awemeId/file")
  async videoFile(@Param("awemeId") awemeId: string, @Req() req: any, @Query("token") token: string | undefined, @Res() res: any) {
    this.authorizeVideoFileRequest(req, token);
    const video: any = await this.videos.findOne({ awemeId }).lean();
    if (!video?.videoLocalPath || !existsSync(video.videoLocalPath)) {
      throw new NotFoundException("Downloaded video file not found");
    }
    const fileSize = statSync(video.videoLocalPath).size;
    const range = req.headers.range;
    const baseHeaders = {
      "Accept-Ranges": "bytes",
      "Content-Type": "video/mp4",
      "Content-Disposition": `inline; filename="${awemeId}.mp4"`
    };

    if (!range) {
      res.writeHead(200, {
        ...baseHeaders,
        "Content-Length": fileSize
      });
      return createReadStream(video.videoLocalPath).pipe(res);
    }

    const parsed = this.parseRange(range, fileSize);
    if (!parsed) {
      res.writeHead(416, {
        ...baseHeaders,
        "Content-Range": `bytes */${fileSize}`
      });
      return res.end();
    }
    const { start, end } = parsed;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      ...baseHeaders,
      "Content-Length": chunkSize,
      "Content-Range": `bytes ${start}-${end}/${fileSize}`
    });
    return createReadStream(video.videoLocalPath, { start, end }).pipe(res);
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/comments/summary")
  async commentsSummary() {
    const [totalComments, totalLeads, latestComments] = await Promise.all([
      this.comments.countDocuments(),
      this.comments.countDocuments({ isLead: true }),
      this.comments.find().sort({ crawledAt: -1, createTime: -1 }).limit(5).lean()
    ]);
    return {
      totalComments,
      totalLeads,
      leadRate: calcLeadRate(totalLeads, totalComments),
      latestComments
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/comments/leads/export.csv")
  async exportLeadComments(@Query() query: any, @Res() res: any) {
    const limit = this.clampLimit(query.limit, 1000, 1000);
    const filter = await this.leadCommentFilter(query);
    const cursor = this.comments.find(filter).sort({ leadScore: -1, createTime: -1, _id: -1 }).limit(limit).lean().cursor();
    const videoCache = new Map<string, any>();
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="btb-leads-${this.dateKey(new Date())}.csv"`
    });
    res.write("\ufeff");
    res.write(["userUniqueId", "userNickname", "comment", "intent", "sentiment", "leadScore", "awemeId", "authorUsername", "createTime"].map(this.csvCell).join(",") + "\n");
    let exported = 0;
    for await (const comment of cursor as any) {
      if (exported >= limit) break;
      let video = videoCache.get(comment.awemeId);
      if (!video) {
        video = await this.videos.findOne({ awemeId: comment.awemeId }).select("authorUsername").lean();
        videoCache.set(comment.awemeId, video ?? {});
      }
      res.write([
        comment.userUniqueId,
        comment.userNickname,
        comment.text,
        comment.intent,
        comment.sentiment,
        comment.leadScore ?? 0,
        comment.awemeId,
        video?.authorUsername,
        comment.createTime ? new Date(comment.createTime * 1000).toISOString() : ""
      ].map(this.csvCell).join(",") + "\n");
      exported += 1;
    }
    res.end();
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/comments/leads")
  async leadComments(@Query() query: any) {
    const limit = this.clampLimit(query.limit, 200, 500);
    const cursorId = this.parseCursor(query.cursor);
    const filter = await this.leadCommentFilter(query);
    const comments = await this.comments.find({
      ...filter,
      ...(cursorId ? { _id: { $lt: cursorId } } : {})
    }).sort({ leadScore: -1, createTime: -1, _id: -1 }).limit(limit + 1).lean();
    const page = comments.slice(0, limit);
    const videoByAwemeId = await this.videoAuthorsFor(page.map((comment) => comment.awemeId));
    const items = page.map((comment) => ({
      ...comment,
      _id: String(comment._id),
      authorUsername: videoByAwemeId.get(comment.awemeId)?.authorUsername,
      tiktokUrl: videoByAwemeId.get(comment.awemeId)?.authorUsername ? `https://www.tiktok.com/@${videoByAwemeId.get(comment.awemeId)?.authorUsername}/video/${comment.awemeId}` : undefined
    }));
    return {
      items,
      leads: items,
      nextCursor: comments.length > limit ? String(page.at(-1)?._id) : undefined,
      hasMore: comments.length > limit,
      limit
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/content/pillars")
  async contentPillars() {
    return this.contentBuckets("contentPillar");
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/content/services")
  async contentServices() {
    return this.contentBuckets("services");
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/content/hashtags")
  async contentHashtags() {
    const videos = await this.videos.find().select("awemeId hashtags playCount engagementRate").lean();
    const leadCounts = await this.leadCountsFor(videos.map((video) => video.awemeId));
    const buckets = new Map<string, any>();
    for (const video of videos) {
      const tags = Array.isArray(video.hashtags) ? video.hashtags : [];
      for (const rawTag of tags) {
        const tag = String(rawTag).toLowerCase();
        const bucket = buckets.get(tag) ?? { key: tag, label: `#${tag}`, videos: 0, views: 0, engagementSum: 0, leads: 0 };
        bucket.videos += 1;
        bucket.views += Number(video.playCount ?? 0);
        bucket.engagementSum += Number(video.engagementRate ?? 0);
        bucket.leads += leadCounts.get(video.awemeId) ?? 0;
        buckets.set(tag, bucket);
      }
    }
    return Array.from(buckets.values())
      .map((bucket) => ({ ...bucket, avgEngagementRate: this.ratio(bucket.engagementSum, bucket.videos), leadRate: this.ratio(bucket.leads, bucket.videos) }))
      .sort((a, b) => (b.views + b.leads * 5000) - (a.views + a.leads * 5000))
      .slice(0, 100);
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/content/golden-hours")
  async goldenHours() {
    const videos = await this.videos.find({ createTime: { $exists: true, $gt: 0 } }).select("awemeId createTime playCount engagementRate").lean();
    const leadCounts = await this.leadCountsFor(videos.map((video) => video.awemeId));
    const buckets = new Map<number, any>();
    for (const video of videos) {
      const hour = this.hourInTimezone(Number(video.createTime) * 1000, config.defaultTimezone);
      const bucket = buckets.get(hour) ?? { hour, videos: 0, views: 0, engagementSum: 0, leads: 0 };
      bucket.videos += 1;
      bucket.views += Number(video.playCount ?? 0);
      bucket.engagementSum += Number(video.engagementRate ?? 0);
      bucket.leads += leadCounts.get(video.awemeId) ?? 0;
      buckets.set(hour, bucket);
    }
    return Array.from({ length: 24 }, (_, hour) => {
      const bucket = buckets.get(hour) ?? { hour, videos: 0, views: 0, engagementSum: 0, leads: 0 };
      return {
        hour,
        label: `${String(hour).padStart(2, "0")}:00`,
        videos: bucket.videos,
        avgViews: this.ratio(bucket.views, bucket.videos),
        avgEngagementRate: this.ratio(bucket.engagementSum, bucket.videos),
        leadCount: bucket.leads,
        lowSample: bucket.videos < 5
      };
    }).sort((a, b) => b.avgEngagementRate - a.avgEngagementRate);
  }

  @UseGuards(JwtAuthGuard)
  @Get("dashboard/strategy")
  async strategyInsights() {
    const [competitors, totalComments, totalLeads, videos] = await Promise.all([
      this.competitors.find({ active: true }).lean(),
      this.comments.countDocuments(),
      this.comments.countDocuments({ isLead: true }),
      this.videos.find().sort({ playCount: -1 }).limit(1000).lean()
    ]);
    const awemeIds = videos.map((video) => video.awemeId).filter(Boolean);
    const [analyses, commentCounts, leadCounts, intentCounts, sentimentCounts] = await Promise.all([
      this.analyses.find({ awemeId: { $in: awemeIds } }).lean(),
      this.comments.aggregate([
        { $match: { awemeId: { $in: awemeIds } } },
        { $group: { _id: "$awemeId", count: { $sum: 1 } } }
      ]),
      this.comments.aggregate([
        { $match: { awemeId: { $in: awemeIds }, isLead: true } },
        { $group: { _id: "$awemeId", count: { $sum: 1 } } }
      ]),
      this.comments.aggregate([
        { $match: { isLead: true } },
        { $group: { _id: { $ifNull: ["$intent", "OTHER"] }, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 8 }
      ]),
      this.comments.aggregate([
        { $group: { _id: { $ifNull: ["$sentiment", "NEUTRAL"] }, count: { $sum: 1 } } }
      ])
    ]);

    const analysisByAwemeId = new Map(analyses.map((analysis) => [analysis.awemeId, analysis]));
    const commentsByAwemeId = new Map(commentCounts.map((item: any) => [item._id, Number(item.count ?? 0)]));
    const leadsByAwemeId = new Map(leadCounts.map((item: any) => [item._id, Number(item.count ?? 0)]));
    const competitorByUsername = new Map(competitors.map((competitor: any) => [competitor.username, competitor]));
    const competitorBuckets = new Map<string, StrategyBucket>();
    const pillarBuckets = new Map<string, StrategyBucket>();
    const serviceBuckets = new Map<string, StrategyBucket>();
    const riskVideos: any[] = [];

    for (const video of videos) {
      const analysis: any = analysisByAwemeId.get(video.awemeId);
      const comments = commentsByAwemeId.get(video.awemeId) ?? 0;
      const leads = leadsByAwemeId.get(video.awemeId) ?? 0;
      const views = Number(video.playCount ?? 0);
      const riskMentions = Array.isArray(analysis?.riskKeywords) ? analysis.riskKeywords.length : 0;
      const sample = this.shortText(video.desc ?? video.awemeId, 120);
      const common = { video, comments, leads, views, riskMentions, sample };

      const author = normalizeTikTokUsername(video.authorUsername ?? "unknown");
      this.addStrategyBucket(competitorBuckets, author, competitorByUsername.get(author)?.displayName || `@${author}`, common);

      const pillar = String(analysis?.contentPillar ?? "UNCLASSIFIED");
      this.addStrategyBucket(pillarBuckets, pillar, this.strategyPillarLabel(pillar), common);

      const services = Array.isArray(analysis?.services) && analysis.services.length ? analysis.services : ["UNCLASSIFIED"];
      for (const service of services) this.addStrategyBucket(serviceBuckets, String(service), this.strategyServiceLabel(String(service)), common);

      if (riskMentions > 0) {
        riskVideos.push({
          awemeId: video.awemeId,
          authorUsername: video.authorUsername,
          desc: sample,
          playCount: views,
          riskKeywords: analysis.riskKeywords ?? []
        });
      }
    }

    const totalViews = videos.reduce((sum, video) => sum + Number(video.playCount ?? 0), 0);
    const topCompetitors = this.strategyBucketRows(competitorBuckets, totalViews).slice(0, 8);
    const contentPillars = this.strategyBucketRows(pillarBuckets, totalViews).slice(0, 8);
    const serviceDemand = this.strategyBucketRows(serviceBuckets, totalViews).slice(0, 10);
    const topVideos = videos.slice(0, 8).map((video) => ({
      awemeId: video.awemeId,
      authorUsername: video.authorUsername,
      desc: this.shortText(video.desc ?? video.awemeId, 140),
      playCount: Number(video.playCount ?? 0),
      engagementRate: Number(video.engagementRate ?? 0),
      leads: leadsByAwemeId.get(video.awemeId) ?? 0,
      pillar: analysisByAwemeId.get(video.awemeId)?.contentPillar ?? "UNCLASSIFIED"
    }));
    const topLeadIntents = intentCounts.map((item: any) => ({
      intent: item._id,
      label: this.strategyIntentLabel(item._id),
      count: Number(item.count ?? 0),
      share: this.ratio(Number(item.count ?? 0), totalLeads)
    }));
    const sentimentMix = sentimentCounts.map((item: any) => ({
      sentiment: item._id,
      count: Number(item.count ?? 0),
      share: this.ratio(Number(item.count ?? 0), totalComments)
    }));
    const recommendations = this.strategyRecommendations({
      totalVideos: videos.length,
      totalComments,
      totalLeads,
      topCompetitors,
      contentPillars,
      serviceDemand,
      topLeadIntents,
      riskVideos
    });

    const strategyPayload = {
      generatedAt: new Date(),
      dataQuality: {
        competitors: competitors.length,
        videos: videos.length,
        analyzedVideos: analyses.length,
        comments: totalComments,
        leadComments: totalLeads,
        analysisCoverage: this.ratio(analyses.length, videos.length)
      },
      marketPosition: {
        totalViews,
        leader: topCompetitors[0] ?? null,
        shareOfVoice: topCompetitors
      },
      contentPillars,
      serviceDemand,
      audienceSignals: {
        leadRate: calcLeadRate(totalLeads, totalComments),
        topLeadIntents,
        sentimentMix
      },
      risks: riskVideos.slice(0, 8),
      opportunities: recommendations.opportunities,
      recommendedStrategy: recommendations.strategy,
      topVideos
    };
    return {
      ...strategyPayload,
      aiBrief: await this.generateAiStrategyBrief(strategyPayload)
    };
  }

  private authorizeVideoFileRequest(req: any, queryToken?: string) {
    const header = req.headers.authorization;
    const token = typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7) : queryToken;
    if (!token) throw new UnauthorizedException("Missing token");
    try {
      req.user = jwt.verify(token, config.jwtSecret);
    } catch {
      throw new UnauthorizedException("Invalid token");
    }
  }

  private async contentBuckets(kind: "contentPillar" | "services") {
    const [analyses, videos] = await Promise.all([
      this.analyses.find().lean(),
      this.videos.find().select("awemeId playCount engagementRate commentCount").lean()
    ]);
    const videoByAwemeId = new Map(videos.map((video) => [video.awemeId, video]));
    const leadCounts = await this.leadCountsFor(videos.map((video) => video.awemeId));
    const buckets = new Map<string, any>();
    for (const analysis of analyses) {
      const video: any = videoByAwemeId.get(analysis.awemeId);
      const keys = kind === "services"
        ? (Array.isArray(analysis.services) && analysis.services.length ? analysis.services : ["UNCLASSIFIED"])
        : [analysis.contentPillar ?? "UNCLASSIFIED"];
      for (const rawKey of keys) {
        const key = String(rawKey || "UNCLASSIFIED");
        const bucket = buckets.get(key) ?? { key, label: this.strategyServiceLabel(key), videos: 0, views: 0, engagementSum: 0, comments: 0, leads: 0 };
        bucket.label = kind === "contentPillar" ? this.strategyPillarLabel(key) : this.strategyServiceLabel(key);
        bucket.videos += 1;
        bucket.views += Number(video?.playCount ?? 0);
        bucket.engagementSum += Number(video?.engagementRate ?? 0);
        bucket.comments += Number(video?.commentCount ?? 0);
        bucket.leads += leadCounts.get(analysis.awemeId) ?? 0;
        buckets.set(key, bucket);
      }
    }
    return Array.from(buckets.values())
      .map((bucket) => ({ ...bucket, avgEngagementRate: this.ratio(bucket.engagementSum, bucket.videos), leadRate: calcLeadRate(bucket.leads, bucket.comments) }))
      .sort((a, b) => (b.views + b.leads * 5000) - (a.views + a.leads * 5000));
  }

  private async leadCountsFor(awemeIds: string[]) {
    const rows = await this.comments.aggregate([
      { $match: { awemeId: { $in: awemeIds }, isLead: true } },
      { $group: { _id: "$awemeId", count: { $sum: 1 } } }
    ]);
    return new Map(rows.map((item: any) => [item._id, Number(item.count ?? 0)]));
  }

  private async videoAuthorsFor(awemeIds: string[]) {
    const videos = await this.videos.find({ awemeId: { $in: Array.from(new Set(awemeIds.filter(Boolean))) } }).select("awemeId authorUsername").lean();
    return new Map(videos.map((video) => [video.awemeId, video]));
  }

  private async leadCommentFilter(query: any) {
    const filter: Record<string, any> = { isLead: true };
    if (query.intent) filter.intent = String(query.intent);
    if (query.sentiment) filter.sentiment = String(query.sentiment);
    if (query.from || query.to) {
      filter.createTime = {};
      if (query.from) filter.createTime.$gte = Math.floor(new Date(query.from).getTime() / 1000);
      if (query.to) filter.createTime.$lte = Math.floor(new Date(query.to).getTime() / 1000);
    }
    if (query.username) {
      const username = normalizeTikTokUsername(String(query.username));
      const awemeIds = await this.videos.distinct("awemeId", { authorUsername: username });
      filter.awemeId = { $in: awemeIds };
    }
    return filter;
  }

  private csvCell(value: unknown) {
    const text = value === undefined || value === null ? "" : String(value);
    return `"${text.replace(/"/g, '""')}"`;
  }

  private parseRange(range: string, fileSize: number): { start: number; end: number } | undefined {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) return undefined;
    const [, rawStart, rawEnd] = match;
    const defaultChunkSize = 1024 * 1024;
    let start = rawStart ? Number(rawStart) : 0;
    let end = rawEnd ? Number(rawEnd) : Math.min(start + defaultChunkSize - 1, fileSize - 1);
    if (!rawStart && rawEnd) {
      const suffixLength = Number(rawEnd);
      start = Math.max(fileSize - suffixLength, 0);
      end = fileSize - 1;
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= fileSize) return undefined;
    return { start, end: Math.min(end, fileSize - 1) };
  }

  private async videoCommentStats(awemeId: string) {
    const [totalComments, rootComments, replies, leadComments, positive, negative, neutral, authorRepliedCount] = await Promise.all([
      this.comments.countDocuments({ awemeId }),
      this.comments.countDocuments({ awemeId, isReply: false }),
      this.comments.countDocuments({ awemeId, isReply: true }),
      this.comments.countDocuments({ awemeId, isLead: true }),
      this.comments.countDocuments({ awemeId, sentiment: "POSITIVE" }),
      this.comments.countDocuments({ awemeId, sentiment: "NEGATIVE" }),
      this.comments.countDocuments({ awemeId, sentiment: "NEUTRAL" }),
      this.comments.countDocuments({ awemeId, authorReplied: true })
    ]);
    return { totalComments, rootComments, replies, leadComments, positive, negative, neutral, authorRepliedCount };
  }

  private profilePayload(profile: any, latestSnapshot: any, competitor: any) {
    const stats = profile.crawledStats ?? {};
    return {
      username: profile.username,
      secUid: profile.secUid,
      uid: profile.uid,
      nickname: profile.nickname,
      avatar: profile.avatar,
      signature: profile.signature,
      verified: profile.verified,
      crawledAt: profile.crawledAt,
      latestSnapshot,
      lastSnapshotAt: latestSnapshot?.snapshotAt,
      isCompetitor: competitor?.active === true,
      competitor: competitor
        ? { active: competitor.active === true, displayName: competitor.displayName, note: competitor.note, updatedAt: competitor.updatedAt }
        : undefined,
      crawledStats: {
        videosCrawled: Number(stats.videosCrawled ?? 0),
        commentsCrawled: Number(stats.commentsCrawled ?? 0),
        repliesCrawled: Number(stats.repliesCrawled ?? 0),
        leadComments: Number(stats.leadComments ?? 0),
        videosDownloaded: Number(stats.videosDownloaded ?? 0),
        totalViews: Number(stats.totalViews ?? 0),
        totalEngagementRate: Number(stats.totalEngagementRate ?? 0),
        avgEngagementRate: Number(stats.avgEngagementRate ?? 0),
        lastVideoCrawledAt: stats.lastVideoCrawledAt,
        lastCommentCrawledAt: stats.lastCommentCrawledAt,
        updatedAt: stats.updatedAt
      }
    };
  }

  private compareProfiles(a: any, b: any, sort: string) {
    const value = (profile: any) => {
      if (sort === "followers") return Number(profile.latestSnapshot?.followerCount ?? 0);
      if (sort === "videos") return Number(profile.crawledStats?.videosCrawled ?? 0);
      if (sort === "comments") return Number(profile.crawledStats?.commentsCrawled ?? 0);
      if (sort === "leads") return Number(profile.crawledStats?.leadComments ?? 0);
      if (sort === "engagement") return Number(profile.crawledStats?.avgEngagementRate ?? 0);
      return new Date(profile.crawledStats?.updatedAt ?? profile.crawledAt ?? 0).getTime();
    };
    return value(b) - value(a);
  }

  private async profileGrowthSummary(username: string) {
    const [latestRaw, sevenAgoRaw, thirtyAgoRaw] = await Promise.all([
      this.snapshots.findOne({ username }).sort({ snapshotAt: -1 }).lean(),
      this.snapshots.findOne({ username, snapshotAt: { $lte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } }).sort({ snapshotAt: -1 }).lean(),
      this.snapshots.findOne({ username, snapshotAt: { $lte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } }).sort({ snapshotAt: -1 }).lean()
    ]);
    const latest: any = latestRaw;
    const sevenAgo: any = sevenAgoRaw;
    const thirtyAgo: any = thirtyAgoRaw;
    return {
      followers7d: latest && sevenAgo ? Number(latest.followerCount ?? 0) - Number(sevenAgo.followerCount ?? 0) : undefined,
      followers30d: latest && thirtyAgo ? Number(latest.followerCount ?? 0) - Number(thirtyAgo.followerCount ?? 0) : undefined,
      hearts7d: latest && sevenAgo ? Number(latest.heartCount ?? 0) - Number(sevenAgo.heartCount ?? 0) : undefined,
      hearts30d: latest && thirtyAgo ? Number(latest.heartCount ?? 0) - Number(thirtyAgo.heartCount ?? 0) : undefined
    };
  }

  private async videoCommentsPage(awemeId: string, cursor: string | undefined, limit: number, repliesPerRoot: number) {
    const cursorId = this.parseCursor(cursor);
    const docs = await this.comments.find({
      awemeId,
      isReply: false,
      ...(cursorId ? { _id: { $lt: cursorId } } : {})
    }).sort({ _id: -1 }).limit(limit + 1).lean();
    const hasMore = docs.length > limit;
    const pageDocs = docs.slice(0, limit);
    const comments = await this.withReplyPreview(pageDocs, repliesPerRoot);
    return {
      comments,
      nextCursor: hasMore ? String(pageDocs.at(-1)?._id) : undefined,
      hasMore
    };
  }

  private async withReplyPreview(rootComments: any[], repliesPerRoot: number) {
    const rootIds = rootComments.map((comment) => comment.cid).filter(Boolean);
    if (!rootIds.length) return [];
    const replies = await this.comments.find({
      isReply: true,
      rootCommentId: { $in: rootIds }
    }).sort({ _id: 1 }).lean();
    const grouped = new Map<string, any[]>();
    const replyCounts = new Map<string, number>();
    for (const reply of replies) {
      const key = reply.rootCommentId;
      if (!key) continue;
      replyCounts.set(key, (replyCounts.get(key) ?? 0) + 1);
      if ((grouped.get(key)?.length ?? 0) >= repliesPerRoot) continue;
      grouped.set(key, [...(grouped.get(key) ?? []), this.commentPayload(reply)]);
    }
    return rootComments.map((comment) => {
      const totalReplies = replyCounts.get(comment.cid) ?? 0;
      const preview = grouped.get(comment.cid) ?? [];
      return {
        ...this.commentPayload(comment),
        replies: preview,
        replyStats: {
          total: totalReplies,
          hasMoreReplies: totalReplies > preview.length,
          nextCursor: totalReplies > preview.length ? String(preview.at(-1)?._id) : undefined
        }
      };
    });
  }

  private videoDetailPayload(video: any) {
    const hasLocalFile = Boolean(video.videoLocalPath && existsSync(video.videoLocalPath));
    return {
      awemeId: video.awemeId,
      authorUsername: video.authorUsername,
      desc: video.desc,
      hashtags: video.hashtags ?? [],
      createTime: video.createTime,
      playCount: video.playCount,
      diggCount: video.diggCount,
      commentCount: video.commentCount,
      shareCount: video.shareCount,
      collectCount: video.collectCount,
      engagementRate: video.engagementRate,
      coverUrl: video.coverUrl,
      duration: video.duration,
      videoDownloadStatus: video.videoDownloadStatus,
      videoBytes: video.videoBytes,
      videoDownloadedAt: video.videoDownloadedAt,
      hasLocalFile,
      tiktokUrl: video.authorUsername && video.awemeId ? `https://www.tiktok.com/@${video.authorUsername}/video/${video.awemeId}` : undefined
    };
  }

  private commentPayload(comment: any) {
    return {
      _id: String(comment._id),
      cid: comment.cid,
      awemeId: comment.awemeId,
      parentCommentId: comment.parentCommentId,
      rootCommentId: comment.rootCommentId,
      isReply: comment.isReply,
      text: comment.text,
      createTime: comment.createTime,
      diggCount: comment.diggCount,
      replyCommentTotal: comment.replyCommentTotal,
      userNickname: comment.userNickname,
      userUniqueId: comment.userUniqueId,
      intent: comment.intent,
      sentiment: comment.sentiment,
      isLead: comment.isLead,
      leadScore: comment.leadScore ?? 0,
      authorReplied: comment.authorReplied,
      responseTimeSeconds: comment.responseTimeSeconds,
      repliesCrawledAt: comment.repliesCrawledAt
    };
  }

  private parseCursor(cursor?: string) {
    if (!cursor) return undefined;
    if (!Types.ObjectId.isValid(cursor)) throw new BadRequestException("Invalid cursor");
    return new Types.ObjectId(cursor);
  }

  private clampLimit(value: string | undefined, defaultValue: number, maxValue: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return defaultValue;
    return Math.min(Math.floor(parsed), maxValue);
  }

  private clampDays(value: string | undefined, defaultValue = 30, maxValue = 180) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return defaultValue;
    return Math.min(Math.floor(parsed), maxValue);
  }

  private startOfDay(value: Date) {
    const key = this.dateKey(value);
    return new Date(`${key}T00:00:00.000Z`);
  }

  private dateKeys(days: number) {
    return Array.from({ length: days }, (_, index) => {
      const date = new Date(Date.now() - (days - index - 1) * 24 * 60 * 60 * 1000);
      return this.dateKey(date);
    });
  }

  private dateKey(value: Date) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: config.defaultTimezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(value);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "00";
    return `${part("year")}-${part("month")}-${part("day")}`;
  }

  private maxDate(values: unknown[]) {
    const timestamps = values
      .map((value) => value ? new Date(value as any).getTime() : 0)
      .filter((value) => Number.isFinite(value) && value > 0);
    return timestamps.length ? new Date(Math.max(...timestamps)) : undefined;
  }

  private hourInTimezone(timestampMs: number, timezone: string) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      hour12: false
    }).formatToParts(new Date(timestampMs));
    const hour = Number(parts.find((item) => item.type === "hour")?.value ?? 0);
    return hour === 24 ? 0 : hour;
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

  private addStrategyBucket(
    buckets: Map<string, StrategyBucket>,
    key: string,
    label: string,
    item: { video: any; views: number; comments: number; leads: number; riskMentions: number; sample: string }
  ) {
    const normalizedKey = key || "UNCLASSIFIED";
    const bucket = buckets.get(normalizedKey) ?? {
      key: normalizedKey,
      label,
      videos: 0,
      views: 0,
      engagementSum: 0,
      comments: 0,
      leads: 0,
      riskMentions: 0,
      samples: []
    };
    bucket.videos += 1;
    bucket.views += item.views;
    bucket.engagementSum += Number(item.video.engagementRate ?? 0);
    bucket.comments += item.comments;
    bucket.leads += item.leads;
    bucket.riskMentions += item.riskMentions;
    if (item.sample && bucket.samples.length < 3) bucket.samples.push(item.sample);
    buckets.set(normalizedKey, bucket);
  }

  private strategyBucketRows(buckets: Map<string, StrategyBucket>, totalViews: number) {
    return Array.from(buckets.values())
      .map((bucket) => ({
        key: bucket.key,
        label: bucket.label,
        videos: bucket.videos,
        views: bucket.views,
        shareOfViews: this.ratio(bucket.views, totalViews),
        avgEngagementRate: this.ratio(bucket.engagementSum, bucket.videos),
        comments: bucket.comments,
        leads: bucket.leads,
        leadRate: calcLeadRate(bucket.leads, bucket.comments),
        riskMentions: bucket.riskMentions,
        samples: bucket.samples
      }))
      .sort((a, b) => (b.views + b.leads * 5000) - (a.views + a.leads * 5000));
  }

  private strategyRecommendations(input: {
    totalVideos: number;
    totalComments: number;
    totalLeads: number;
    topCompetitors: any[];
    contentPillars: any[];
    serviceDemand: any[];
    topLeadIntents: any[];
    riskVideos: any[];
  }) {
    const opportunities: Array<{ title: string; rationale: string; action: string; confidence: "LOW" | "MEDIUM" | "HIGH" }> = [];
    const topPillar = input.contentPillars.find((item) => item.key !== "UNCLASSIFIED");
    const topService = input.serviceDemand.find((item) => item.key !== "UNCLASSIFIED");
    const topIntent = input.topLeadIntents[0];
    const leader = input.topCompetitors[0];
    const confidence = input.totalVideos >= 30 && input.totalComments >= 100 ? "HIGH" : input.totalVideos >= 10 ? "MEDIUM" : "LOW";

    if (topPillar) {
      opportunities.push({
        title: `Tăng tỷ trọng pillar ${topPillar.label}`,
        rationale: `${topPillar.label} đang tạo ${this.percent(topPillar.shareOfViews)} view trong dữ liệu đã crawl.`,
        action: "Lên 3-5 concept cùng format hook/CTA tương tự, rồi test biến thể theo từng dịch vụ.",
        confidence
      });
    }
    if (topService) {
      opportunities.push({
        title: `Đẩy mạnh nhu cầu quanh ${topService.label}`,
        rationale: `${topService.label} có ${topService.leads} lead comment và ${this.compactNumber(topService.views)} view.`,
        action: "Tách riêng cụm nội dung awareness, proof, offer cho dịch vụ này để kéo người xem từ tò mò sang inbox/booking.",
        confidence
      });
    }
    if (topIntent) {
      opportunities.push({
        title: `Tối ưu funnel cho intent ${topIntent.label}`,
        rationale: `${topIntent.label} chiếm ${this.percent(topIntent.share)} trong lead comments.`,
        action: "Chuẩn bị câu trả lời nhanh, caption FAQ, pin comment và CTA rõ để giảm ma sát chuyển đổi.",
        confidence
      });
    }
    if (leader && leader.shareOfViews > 0.45) {
      opportunities.push({
        title: `Giảm phụ thuộc vào một đối thủ dẫn dắt`,
        rationale: `${leader.label} đang chiếm ${this.percent(leader.shareOfViews)} share-of-views.`,
        action: "Crawl thêm 5-10 đối thủ cùng phân khúc và tìm khoảng trống content chưa bị họ chiếm.",
        confidence
      });
    }
    if (input.riskVideos.length) {
      opportunities.push({
        title: "Kiểm soát claim rủi ro trong nội dung chuyển đổi",
        rationale: `${input.riskVideos.length} video có keyword claim mạnh như cam kết, dứt điểm hoặc vĩnh viễn.`,
        action: "Chuyển claim tuyệt đối thành bằng chứng, điều kiện áp dụng, before/after có ngữ cảnh và disclaimer.",
        confidence
      });
    }
    if (!opportunities.length) {
      opportunities.push({
        title: "Cần thêm dữ liệu để kết luận chắc hơn",
        rationale: "Dataset hiện tại còn mỏng hoặc chưa có comment/analysis đủ rộng.",
        action: "Crawl thêm competitor, bật comment crawl và chạy analytics cho video mới trước khi chốt chiến lược.",
        confidence: "LOW"
      });
    }

    const positioning = topService
      ? `Tập trung định vị quanh ${topService.label}, dùng ${topPillar?.label ?? "pillar đang có traction"} làm format kéo attention và ${topIntent?.label ?? "lead intent nổi bật"} làm điểm chốt chuyển đổi.`
      : "Ưu tiên mở rộng dataset competitor và chuẩn hóa phân loại dịch vụ trước khi chọn định vị chính.";

    return {
      opportunities,
      strategy: {
        positioning,
        nextMoves: opportunities.slice(0, 4).map((item) => item.action),
        measurement: [
          "Theo dõi share-of-views theo competitor mỗi tuần.",
          "So sánh lead rate theo pillar/service thay vì chỉ nhìn view.",
          "Đánh dấu risk keyword trong caption trước khi đăng."
        ],
        confidence
      }
    };
  }

  private async generateAiStrategyBrief(strategyPayload: any) {
    if (!config.marketAiBaseUrl || !config.marketAiApiKey) {
      return { status: "DISABLED", model: config.marketAiModel };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45_000);
    try {
      const response = await fetch(`${config.marketAiBaseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.marketAiApiKey}`
        },
        body: JSON.stringify({
          model: config.marketAiModel,
          messages: [
            {
              role: "system",
              content: [
                "Bạn là market strategy analyst cho dashboard TikTok competitor intelligence.",
                "Chỉ dựa trên JSON data được cung cấp.",
                "Trả về JSON hợp lệ với schema: {summary:string, strategicAngle:string, actions:string[], risks:string[], confidence:string}.",
                "Viết tiếng Việt, súc tích, có thể hành động ngay."
              ].join(" ")
            },
            {
              role: "user",
              content: JSON.stringify({
                dataQuality: strategyPayload.dataQuality,
                marketPosition: strategyPayload.marketPosition,
                contentPillars: strategyPayload.contentPillars?.slice(0, 6),
                serviceDemand: strategyPayload.serviceDemand?.slice(0, 8),
                audienceSignals: strategyPayload.audienceSignals,
                opportunities: strategyPayload.opportunities,
                recommendedStrategy: strategyPayload.recommendedStrategy,
                risks: strategyPayload.risks?.slice(0, 5),
                topVideos: strategyPayload.topVideos?.slice(0, 5)
              })
            }
          ],
          temperature: 0.2,
          max_tokens: 900,
          stream: false
        })
      });
      const raw = await response.text();
      if (!response.ok) {
        return {
          status: "ERROR",
          model: config.marketAiModel,
          error: this.shortText(this.extractAiError(raw) || `HTTP ${response.status}`, 220)
        };
      }
      const content = this.extractAiContent(raw);
      const parsed = this.parseJsonObject(content);
      return {
        status: parsed ? "READY" : "TEXT_READY",
        model: config.marketAiModel,
        ...(parsed ?? { summary: content })
      };
    } catch (error: any) {
      return {
        status: "ERROR",
        model: config.marketAiModel,
        error: error?.name === "AbortError" ? "AI request timed out" : this.shortText(error?.message ?? String(error), 220)
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private extractAiContent(raw: string) {
    const direct = this.parseJsonObject(raw);
    const directContent = direct?.choices?.[0]?.message?.content;
    if (typeof directContent === "string") return directContent.trim();

    const chunks = raw.split(/\r?\n/).flatMap((line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) return [];
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") return [];
      const parsed = this.parseJsonObject(payload);
      const content = parsed?.choices?.[0]?.delta?.content ?? parsed?.choices?.[0]?.message?.content;
      return typeof content === "string" ? [content] : [];
    });
    return chunks.join("").trim() || raw.trim();
  }

  private extractAiError(raw: string) {
    const parsed = this.parseJsonObject(raw);
    const message = parsed?.error?.message;
    return typeof message === "string" ? message : raw;
  }

  private parseJsonObject(value: string) {
    const cleaned = value.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(cleaned.slice(start, end + 1));
        } catch {
          return undefined;
        }
      }
      return undefined;
    }
  }

  private strategyPillarLabel(pillar: string) {
    const labels: Record<string, string> = {
      EXPERTISE: "Chuyên môn",
      RESULT: "Kết quả/feedback",
      ENTERTAINMENT: "Giải trí/hậu trường",
      CONVERSION: "Chuyển đổi/offer",
      OTHER: "Khác",
      UNCLASSIFIED: "Chưa phân loại"
    };
    return labels[pillar] ?? pillar;
  }

  private strategyIntentLabel(intent: string) {
    const labels: Record<string, string> = {
      PRICE: "Hỏi giá",
      ADDRESS: "Hỏi địa chỉ",
      CONSULTING: "Tư vấn",
      BOOKING: "Đặt lịch",
      COMPLAINT: "Phàn nàn",
      PRAISE: "Khen/ngợi",
      SPAM: "Spam",
      OTHER: "Khác"
    };
    return labels[intent] ?? intent;
  }

  private strategyServiceLabel(service: string) {
    return service === "UNCLASSIFIED" ? "Chưa rõ dịch vụ" : service;
  }

  private ratio(numerator: number, denominator: number) {
    if (!denominator) return 0;
    return numerator / denominator;
  }

  private percent(value: number) {
    return `${(value * 100).toFixed(1)}%`;
  }

  private compactNumber(value: number) {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
    if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
    return String(Math.round(value));
  }

  private shortText(value: string, maxLength: number) {
    const cleaned = value.replace(/\s+/g, " ").trim();
    if (cleaned.length <= maxLength) return cleaned;
    return `${cleaned.slice(0, Math.max(0, maxLength - 1)).trim()}...`;
  }

  private legacyJobFromRun(run: any) {
    return {
      jobId: run.runId,
      runId: run.runId,
      username: run.username,
      status: run.status,
      input: run.input,
      stats: run.progress,
      error: run.error,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt
    };
  }

  private monitorConfigFromBody(username: string, body: any) {
    const bootstrapDepth = Object.values(MonitorBootstrapDepth).includes(body.bootstrapDepth) ? body.bootstrapDepth : MonitorBootstrapDepth.RECENT;
    return {
      username,
      cadenceMinutes: this.positiveNumber(body.cadenceMinutes, config.monitorDefaultCadenceMinutes),
      bootstrapDepth,
      bootstrapVideoLimit: this.positiveNumber(body.bootstrapVideoLimit, config.monitorDefaultBootstrapVideoLimit),
      refreshVideoLimit: this.positiveNumber(body.refreshVideoLimit, config.monitorDefaultRefreshVideoLimit),
      maxVideosSafetyLimit: this.positiveNumber(body.maxVideosSafetyLimit, config.monitorMaxVideosSafetyLimit),
      monitorCommentRefreshWindowDays: this.positiveNumber(body.monitorCommentRefreshWindowDays, config.monitorCommentRefreshWindowDays),
      monitorMaxSampleCommentsPerVideo: this.positiveNumber(body.monitorMaxSampleCommentsPerVideo, config.monitorMaxSampleCommentsPerVideo),
      commentRefreshThreshold: this.positiveNumber(body.commentRefreshThreshold, config.monitorCommentRefreshThreshold),
      commentRefreshCadenceMinutes: this.positiveNumber(body.commentRefreshCadenceMinutes, config.monitorCommentRefreshCadenceMinutes),
      profileId: body.profileId || username,
      proxyUrlMasked: body.proxyUrl ? String(body.proxyUrl).replace(/:\/\/.*@/, "://***:***@") : undefined,
      proxyUrl: body.proxyUrl,
      crawlCommentsForNewVideos: body.crawlCommentsForNewVideos !== false,
      downloadNewVideos: body.downloadNewVideos === true,
      analyzeNewVideos: body.analyzeNewVideos !== false
    };
  }

  private monitorPatchFromBody(body: any) {
    const patch: Record<string, unknown> = {};
    const numericFields = [
      "cadenceMinutes",
      "bootstrapVideoLimit",
      "refreshVideoLimit",
      "maxVideosSafetyLimit",
      "monitorCommentRefreshWindowDays",
      "monitorMaxSampleCommentsPerVideo",
      "commentRefreshThreshold",
      "commentRefreshCadenceMinutes"
    ];
    for (const field of numericFields) {
      if (body[field] !== undefined) patch[field] = this.positiveNumber(body[field], 1);
    }
    if (body.bootstrapDepth !== undefined && Object.values(MonitorBootstrapDepth).includes(body.bootstrapDepth)) patch.bootstrapDepth = body.bootstrapDepth;
    for (const field of ["crawlCommentsForNewVideos", "downloadNewVideos", "analyzeNewVideos", "enabled"]) {
      if (body[field] !== undefined) patch[field] = body[field] === true;
    }
    if (body.profileId !== undefined) patch.profileId = body.profileId;
    if (body.proxyUrl !== undefined) {
      patch.proxyUrl = body.proxyUrl || undefined;
      patch.proxyUrlMasked = body.proxyUrl ? String(body.proxyUrl).replace(/:\/\/.*@/, "://***:***@") : undefined;
    }
    return patch;
  }

  private async createMonitorRun(username: string, crawlMode: CrawlMode, monitor: any) {
    const runId = randomUUID();
    const now = new Date();
    const input = {
      username,
      crawlMode,
      runId,
      profileId: monitor.profileId || username,
      proxyUrl: monitor.proxyUrl,
      cadenceMinutes: this.positiveNumber(monitor.cadenceMinutes, config.monitorDefaultCadenceMinutes),
      bootstrapDepth: monitor.bootstrapDepth ?? MonitorBootstrapDepth.RECENT,
      bootstrapVideoLimit: this.positiveNumber(monitor.bootstrapVideoLimit, config.monitorDefaultBootstrapVideoLimit),
      refreshVideoLimit: this.positiveNumber(monitor.refreshVideoLimit, config.monitorDefaultRefreshVideoLimit),
      maxVideosSafetyLimit: this.positiveNumber(monitor.maxVideosSafetyLimit, config.monitorMaxVideosSafetyLimit),
      monitorCommentRefreshWindowDays: this.positiveNumber(monitor.monitorCommentRefreshWindowDays, config.monitorCommentRefreshWindowDays),
      monitorMaxSampleCommentsPerVideo: this.positiveNumber(monitor.monitorMaxSampleCommentsPerVideo, config.monitorMaxSampleCommentsPerVideo),
      commentRefreshThreshold: this.positiveNumber(monitor.commentRefreshThreshold, config.monitorCommentRefreshThreshold),
      commentRefreshCadenceMinutes: this.positiveNumber(monitor.commentRefreshCadenceMinutes, config.monitorCommentRefreshCadenceMinutes),
      crawlCommentsForNewVideos: monitor.crawlCommentsForNewVideos !== false,
      downloadNewVideos: monitor.downloadNewVideos === true,
      analyzeNewVideos: monitor.analyzeNewVideos !== false,
      persistSession: true
    };
    const taskId = await buildCrawlTaskId({ runId, type: CrawlTaskType.PROFILE_DISCOVERY, username });
    await this.crawlRuns.create({
      runId,
      username,
      status: CrawlRunStatus.PENDING,
      input,
      progress: this.emptyProgress({ profile: 1 }),
      createdAt: now,
      updatedAt: now,
      expireAt: this.daysFromNow(90)
    });
    await this.crawlTasks.create({
      taskId,
      runId,
      username,
      type: CrawlTaskType.PROFILE_DISCOVERY,
      status: CrawlTaskStatus.PENDING,
      input,
      attempt: 0,
      maxAttempts: 3,
      createdAt: now,
      updatedAt: now,
      expireAt: this.daysFromNow(30)
    });
    await this.markTaskQueuedAndPublish({ runId, taskId, type: CrawlTaskType.PROFILE_DISCOVERY, username, input, maxAttempts: 3 });
    return { runId, taskId, status: CrawlRunStatus.PENDING, input };
  }

  private async setMonitorStatus(username: string, status: MonitorStatus, enabled: boolean) {
    const monitor = await this.monitors.findOneAndUpdate(
      { username: normalizeTikTokUsername(username) },
      { $set: { status, enabled, updatedAt: new Date() } },
      { new: true }
    ).lean();
    if (!monitor) throw new NotFoundException("Monitor not found");
    return monitor;
  }

  private positiveNumber(value: unknown, fallback: number) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  private minutesFromNow(minutes: number) {
    return new Date(Date.now() + minutes * 60 * 1000);
  }

  private async markTaskQueuedAndPublish(message: any) {
    await this.crawlTasks.updateOne(
      { taskId: message.taskId, status: CrawlTaskStatus.PENDING },
      { $set: { queuedAt: new Date(), updatedAt: new Date() } }
    );
    await publishTaskMessage({
      ...message,
      attempt: message.attempt ?? 1,
      maxAttempts: message.maxAttempts ?? (message.type === CrawlTaskType.VIDEO_ANALYTICS || message.type === CrawlTaskType.COMMENT_ANALYTICS_BATCH ? 5 : 3)
    });
  }
}

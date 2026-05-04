import { Inject, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { Browser, Page } from "puppeteer-core";
import axios from "axios";
import * as fs from "fs";
import * as path from "path";
import { pipeline } from "stream/promises";
import {
  calcEngagementRate,
  calculateLeadScore,
  CrawlMode,
  CrawlJobStatus,
  detectLead,
  extractHashtags,
  mergeTikTokProfiles,
  MonitorBootstrapDepth,
  normalizeTikTokUsername,
  parseTikTokProfileFromUnknown,
  SessionStatus,
  TikTokComment,
  TikTokProfile,
  TikTokVideo
} from "@btb/shared";
import { BrowserService } from "./browser.service";
import { CaptchaService } from "./captcha.service";
import { TikTokParserService } from "./tiktok-parser.service";
import { SessionService } from "./session.service";
import { config } from "./config";

export type CrawlProfileInput = {
  username: string;
  crawlMode?: CrawlMode | string;
  bootstrapDepth?: MonitorBootstrapDepth | string;
  bootstrapVideoLimit?: number;
  refreshVideoLimit?: number;
  maxVideosSafetyLimit?: number;
  monitorCommentRefreshWindowDays?: number;
  monitorMaxSampleCommentsPerVideo?: number;
  commentRefreshThreshold?: number;
  commentRefreshCadenceMinutes?: number;
  persistSession?: boolean;
  runId?: string;
  limitVideos?: number;
  maxCommentsPerVideo?: number;
  crawlComments?: boolean;
  crawlReplies?: boolean;
  maxRepliesPerComment?: number;
  replyLeadOnly?: boolean;
  downloadVideos?: boolean;
  proxyUrl?: string;
  profileId?: string;
};

export type ProfileDiscoveryResult = {
  username: string;
  videos: TikTokVideo[];
  newAwemeIds: string[];
  monitorCommentSamples?: number;
};

export type VideoCommentsInput = CrawlProfileInput & {
  awemeId: string;
};

export type VideoDownloadInput = {
  username: string;
  awemeId: string;
  profileId?: string;
  proxyUrl?: string;
  persistSession?: boolean;
};

type DownloadResult = {
  downloaded: boolean;
  status?: string;
  error?: string;
  filePath?: string;
  bytes?: number;
};

type CollectedVideos = {
  videos: TikTokVideo[];
  profileCandidates: TikTokProfile[];
};

@Injectable()
export class TikTokCrawlerService {
  constructor(
    @Inject(BrowserService) private readonly browserService: BrowserService,
    @Inject(CaptchaService) private readonly captchaService: CaptchaService,
    @Inject(TikTokParserService) private readonly parser: TikTokParserService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @InjectModel("TikTokProfile") private readonly profiles: Model<any>,
    @InjectModel("TikTokProfileSnapshot") private readonly snapshots: Model<any>,
    @InjectModel("TikTokVideo") private readonly videos: Model<any>,
    @InjectModel("TikTokComment") private readonly comments: Model<any>,
    @InjectModel("TikTokCrawlJob") private readonly crawlJobs: Model<any>,
    @InjectModel("TikTokVideoSnapshot") private readonly videoSnapshots: Model<any>
  ) {}

  async crawlProfileDiscovery(input: CrawlProfileInput): Promise<ProfileDiscoveryResult> {
    const username = normalizeTikTokUsername(input.username);
    const profileId = input.profileId || username;
    const crawlMode = input.crawlMode ?? CrawlMode.QUICK;
    const limitVideos = this.discoveryLimitFor(input);
    const persistSession = input.persistSession ?? crawlMode !== CrawlMode.QUICK;
    let launched: Awaited<ReturnType<BrowserService["launchCrawlBrowser"]>> | undefined;
    await this.sessions.acquire(profileId, username, input.proxyUrl);
    try {
      launched = await this.browserService.launchCrawlBrowser({ profileId, proxyUrl: input.proxyUrl, persistSession });
      const page = launched.page;
      console.log(`[Crawler] Profile discovery start username=${username} mode=${crawlMode} limitVideos=${limitVideos} profileId=${profileId}`);
      await page.goto(`https://www.tiktok.com/@${username}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      if (!(await this.captchaService.waitForCaptchaSolved(page))) throw new Error("CAPTCHA_BLOCKED");
      await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
      await this.randomCooldown();
      const pageProfile = await this.extractProfile(page, username);
      const collected = crawlMode === CrawlMode.FULL_PROFILE || (crawlMode === CrawlMode.MONITOR_BOOTSTRAP && input.bootstrapDepth === MonitorBootstrapDepth.FULL)
        ? await this.collectVideosFull(page, username, input.maxVideosSafetyLimit ?? config.monitorMaxVideosSafetyLimit, pageProfile.videoCount)
        : crawlMode === CrawlMode.MONITOR_REFRESH
          ? await this.collectVideosMonitor(page, username, limitVideos)
          : await this.collectVideosQuick(page, username, limitVideos);
      const profile = this.mergeProfileSources([pageProfile, ...collected.profileCandidates], username);
      await this.upsertProfile(profile);
      const newAwemeIds: string[] = [];
      let monitorCommentSamples = 0;
      for (const video of collected.videos) {
        const existing = await this.videos.findOne({ awemeId: video.awemeId }).lean();
        const engagementRate = await this.upsertVideo(video, existing);
        if (!existing) newAwemeIds.push(video.awemeId);
        if (crawlMode === CrawlMode.MONITOR_BOOTSTRAP || crawlMode === CrawlMode.MONITOR_REFRESH || crawlMode === CrawlMode.FULL_PROFILE) {
          await this.recordDailyVideoSnapshot({ ...video, engagementRate } as any, input.runId, crawlMode);
        }
        if (crawlMode === CrawlMode.MONITOR_REFRESH && existing && this.shouldRefreshMonitorComments(video, existing, input)) {
          const result = await this.crawlVideoComments(
            page,
            username,
            video,
            input.monitorMaxSampleCommentsPerVideo ?? config.monitorMaxSampleCommentsPerVideo,
            false,
            0,
            false,
            async () => undefined
          );
          monitorCommentSamples += result.comments;
          await this.videos.updateOne(
            { awemeId: video.awemeId },
            { $set: { lastMonitorCommentRefreshAt: new Date(), lastMonitorCommentCount: video.commentCount ?? (existing as any).commentCount ?? 0 } }
          );
        }
      }
      console.log(`[Crawler] Profile discovery done username=${username} mode=${crawlMode} videos=${collected.videos.length} new=${newAwemeIds.length} monitorCommentSamples=${monitorCommentSamples}`);
      await this.sessions.release(profileId, SessionStatus.FREE);
      return { username, videos: collected.videos, newAwemeIds, monitorCommentSamples };
    } catch (error: any) {
      await this.sessions.release(profileId, error?.message === "CAPTCHA_BLOCKED" ? SessionStatus.BLOCKED : SessionStatus.FREE);
      throw error;
    } finally {
      await launched?.close().catch(() => undefined);
    }
  }

  async crawlVideoCommentsTask(input: VideoCommentsInput, enqueueAnalytics: (payload: any) => Promise<void>) {
    const username = normalizeTikTokUsername(input.username);
    let launched: Awaited<ReturnType<BrowserService["launchCrawlBrowser"]>> | undefined;
    const profileId = input.profileId || `${username}-comments-${input.awemeId}`;
    try {
      console.log(`[Crawler] Video comments start username=${username} awemeId=${input.awemeId} profileId=${profileId} maxComments=${input.maxCommentsPerVideo ?? 200} crawlReplies=${input.crawlReplies === true} replyLeadOnly=${input.replyLeadOnly !== false}`);
      const video: any = await this.videos.findOne({ awemeId: input.awemeId }).lean();
      if (!video) throw new Error(`Video not found: ${input.awemeId}`);
      const skipReason = await this.skipCommentTaskReason(input, video);
      if (skipReason) {
        console.log(`[Crawler] Video comments skipped username=${username} awemeId=${input.awemeId} reason=${skipReason}`);
        return { comments: 0, replies: 0, replyCrawlFailed: 0, skipped: true, reason: skipReason };
      }
      launched = await this.browserService.launchCrawlBrowser({ profileId, proxyUrl: input.proxyUrl, persistSession: input.persistSession });
      const result = await this.crawlVideoComments(
        launched.page,
        username,
        video,
        input.maxCommentsPerVideo ?? 200,
        input.crawlReplies === true,
        input.maxRepliesPerComment ?? 20,
        input.replyLeadOnly !== false,
        enqueueAnalytics
      );
      if (this.isMonitorMode(input.crawlMode)) {
        await this.videos.updateOne(
          { awemeId: input.awemeId },
          { $set: { lastMonitorCommentRefreshAt: new Date(), lastMonitorCommentCount: video.commentCount ?? 0 } }
        );
      }
      console.log(`[Crawler] Video comments done username=${username} awemeId=${input.awemeId} comments=${result.comments} replies=${result.replies} replyCrawlFailed=${result.replyCrawlFailed}`);
      return result;
    } finally {
      await launched?.close().catch(() => undefined);
    }
  }

  async downloadVideoTask(input: VideoDownloadInput) {
    const username = normalizeTikTokUsername(input.username);
    let launched: Awaited<ReturnType<BrowserService["launchCrawlBrowser"]>> | undefined;
    const profileId = input.profileId || `${username}-download-${input.awemeId}`;
    try {
      console.log(`[Crawler] Video download start username=${username} awemeId=${input.awemeId} profileId=${profileId}`);
      const video: any = await this.videos.findOne({ awemeId: input.awemeId }).lean();
      if (!video) throw new Error(`Video not found: ${input.awemeId}`);
      if (this.hasDownloadedLocalFile(video)) {
        console.log(`[Crawler] Video download skipped username=${username} awemeId=${input.awemeId} reason=already_downloaded filePath=${video.videoLocalPath}`);
        return { downloaded: false, skipped: true, status: "ALREADY_DOWNLOADED", filePath: video.videoLocalPath, bytes: video.videoBytes ?? 0 };
      }
      launched = await this.browserService.launchCrawlBrowser({ profileId, proxyUrl: input.proxyUrl, persistSession: input.persistSession });
      const freshVideo = await this.refreshVideoForDownload(launched.page, username, video);
      const result = await this.downloadVideoFile(freshVideo, username, launched.browser, launched.page);
      console.log(`[Crawler] Video download done username=${username} awemeId=${input.awemeId} downloaded=${result.downloaded} status=${result.status ?? "-"} error=${result.error ?? "-"}`);
      if (!result.downloaded) throw new Error(`VIDEO_DOWNLOAD_FAILED: ${result.status ?? "UNKNOWN"}: ${result.error ?? "Unknown download error"}`);
      return result;
    } finally {
      await launched?.close().catch(() => undefined);
    }
  }

  private async skipCommentTaskReason(input: VideoCommentsInput, video: any) {
    if (!this.isMonitorMode(input.crawlMode)) return undefined;
    const maxComments = input.monitorMaxSampleCommentsPerVideo ?? input.maxCommentsPerVideo ?? 200;
    const existingRootComments = await this.comments.countDocuments({ awemeId: input.awemeId, isReply: false });
    const currentCount = this.safeNumber(video.commentCount);
    const lastCount = this.safeNumber(video.lastMonitorCommentCount);
    const threshold = input.commentRefreshThreshold ?? config.monitorCommentRefreshThreshold;
    const lastRefreshAt = video.lastMonitorCommentRefreshAt ? new Date(video.lastMonitorCommentRefreshAt).getTime() : 0;
    const cadenceMs = (input.commentRefreshCadenceMinutes ?? config.monitorCommentRefreshCadenceMinutes) * 60 * 1000;
    const withinCadence = lastRefreshAt > 0 && Date.now() - lastRefreshAt < cadenceMs;
    const noMeaningfulGrowth = currentCount - lastCount < threshold;
    if (lastRefreshAt && withinCadence && noMeaningfulGrowth) return "monitor_comment_cadence";

    const sampleTarget = currentCount > 0 ? Math.min(currentCount, maxComments) : 0;
    const sampleAlreadyExists = existingRootComments > 0 && (sampleTarget === 0 || existingRootComments >= sampleTarget);
    if (sampleAlreadyExists && noMeaningfulGrowth) {
      await this.videos.updateOne(
        { awemeId: input.awemeId },
        { $set: { lastMonitorCommentRefreshAt: new Date(), lastMonitorCommentCount: currentCount } }
      );
      return "monitor_comment_sample_exists";
    }

    if (currentCount === 0 && lastRefreshAt && noMeaningfulGrowth) return "monitor_comment_no_growth";
    return undefined;
  }

  private isMonitorMode(mode?: string) {
    return mode === CrawlMode.MONITOR_BOOTSTRAP || mode === CrawlMode.MONITOR_REFRESH;
  }

  private hasDownloadedLocalFile(video: any) {
    return video?.videoDownloadStatus === "DOWNLOADED" && Boolean(video.videoLocalPath) && fs.existsSync(video.videoLocalPath);
  }

  async crawl(input: CrawlProfileInput, jobId: string, enqueueAnalytics: (payload: any) => Promise<void>) {
    const username = normalizeTikTokUsername(input.username);
    const profileId = input.profileId || username;
    const limitVideos = input.limitVideos ?? 50;
    const maxCommentsPerVideo = input.maxCommentsPerVideo ?? 200;
    const maxRepliesPerComment = input.maxRepliesPerComment ?? 20;
    const replyLeadOnly = input.replyLeadOnly !== false;
    let launched: Awaited<ReturnType<BrowserService["launchCrawlBrowser"]>> | undefined;
    const stats = { videos: 0, comments: 0, replies: 0, replyCrawlFailed: 0, videosDownloaded: 0, videoDownloadFailed: 0 };

    await this.crawlJobs.updateOne({ jobId }, { $set: { status: CrawlJobStatus.RUNNING, startedAt: new Date(), updatedAt: new Date() } });
    await this.sessions.acquire(profileId, username, input.proxyUrl);

    try {
      launched = await this.browserService.launchCrawlBrowser({ profileId, proxyUrl: input.proxyUrl, persistSession: input.persistSession });
      const page = launched.page;
      await page.goto(`https://www.tiktok.com/@${username}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      if (!(await this.captchaService.waitForCaptchaSolved(page))) {
        throw new Error("CAPTCHA_BLOCKED");
      }

      await this.randomCooldown();
      const pageProfile = await this.extractProfile(page, username);

      const collected = await this.collectVideos(page, username, limitVideos);
      const videos = collected.videos;
      const profile = this.mergeProfileSources([pageProfile, ...collected.profileCandidates], username);
      await this.upsertProfile(profile);
      stats.videos = videos.length;
      for (const video of videos) {
        await this.upsertVideo(video);
        if (input.downloadVideos !== false) {
          const downloaded = await this.downloadVideoFile(video, username, launched.browser, page);
          if (downloaded.downloaded) stats.videosDownloaded += 1;
          else stats.videoDownloadFailed += 1;
        }
        await enqueueAnalytics({ kind: "video", awemeId: video.awemeId });
      }

      if (input.crawlComments !== false) {
        let detailPage = page;
        for (let index = 0; index < videos.length; index += 1) {
          if (index > 0 && index % 8 === 0) {
            await detailPage.close().catch(() => undefined);
            detailPage = await launched.browser.newPage();
            await this.browserService.optimizePage(detailPage);
          }
          const result = await this.crawlVideoComments(
            detailPage,
            username,
            videos[index],
            maxCommentsPerVideo,
            input.crawlReplies === true,
            maxRepliesPerComment,
            replyLeadOnly,
            enqueueAnalytics
          );
          stats.comments += result.comments;
          stats.replies += result.replies;
          stats.replyCrawlFailed += result.replyCrawlFailed;
          await this.randomCooldown(1500, 3500);
        }
      }

      await this.crawlJobs.updateOne(
        { jobId },
        { $set: { status: CrawlJobStatus.COMPLETED, stats, finishedAt: new Date(), updatedAt: new Date() } }
      );
      await this.sessions.release(profileId, SessionStatus.FREE);
    } catch (error: any) {
      const captchaBlocked = error?.message === "CAPTCHA_BLOCKED";
      await this.crawlJobs.updateOne(
        { jobId },
        {
          $set: {
            status: captchaBlocked ? CrawlJobStatus.CAPTCHA_BLOCKED : CrawlJobStatus.FAILED,
            error: error?.message ?? String(error),
            stats,
            finishedAt: new Date(),
            updatedAt: new Date()
          }
        }
      );
      await this.sessions.release(profileId, captchaBlocked ? SessionStatus.BLOCKED : SessionStatus.FREE);
      throw error;
    } finally {
      await launched?.close().catch(() => undefined);
    }
  }

  private collectVideosQuick(page: Page, username: string, limit: number) {
    return this.collectVideos(page, username, limit, { maxScrolls: 12 });
  }

  private collectVideosMonitor(page: Page, username: string, limit: number) {
    return this.collectVideos(page, username, limit, { maxScrolls: 8 });
  }

  private collectVideosFull(page: Page, username: string, maxVideosSafetyLimit: number, targetVideoCount?: number) {
    return this.collectVideos(page, username, maxVideosSafetyLimit, {
      maxScrolls: Math.max(40, Math.ceil(maxVideosSafetyLimit / 12)),
      full: true,
      targetVideoCount
    });
  }

  private async collectVideos(
    page: Page,
    username: string,
    limit: number,
    options: { maxScrolls?: number; full?: boolean; targetVideoCount?: number } = {}
  ): Promise<CollectedVideos> {
    const metadataByAwemeId = new Map<string, TikTokVideo>();
    const networkOrderedIds: string[] = [];
    const networkSeen = new Set<string>();
    const domOrderedIds: string[] = [];
    const domSeen = new Set<string>();
    const profileCandidates: TikTokProfile[] = [];
    const rememberMetadata = (videos: TikTokVideo[], orderedIds?: string[], orderedSeen?: Set<string>) => {
      for (const video of videos) {
        const current = metadataByAwemeId.get(video.awemeId);
        metadataByAwemeId.set(video.awemeId, this.mergeVideoMetadata(current, video));
        if (orderedIds && orderedSeen && !orderedSeen.has(video.awemeId)) {
          orderedSeen.add(video.awemeId);
          orderedIds.push(video.awemeId);
        }
      }
    };
    const responseHandler = async (response: any) => {
      const url = response.url();
      if (!/\/api\/(post\/item_list|item\/detail)/.test(url)) return;
      const json = await response.json().catch(() => undefined);
      const profile = parseTikTokProfileFromUnknown(json, username);
      if (profile) profileCandidates.push(profile);
      const videos = this.extractVideosFromUnknown(json, username);
      if (videos.length) {
        console.log(`[Crawler] Video candidates source=network username=${username} accepted=${videos.length} ids=${videos.map((video) => video.awemeId).join(",")}`);
      }
      rememberMetadata(videos, networkOrderedIds, networkSeen);
    };
    page.on("response", responseHandler);
    let stableRounds = 0;
    try {
      for (let i = 0; i < (options.maxScrolls ?? 12) && metadataByAwemeId.size < limit; i += 1) {
        const beforeCount = metadataByAwemeId.size + domOrderedIds.length + networkOrderedIds.length;
        const domIds = await this.extractVideoIdsFromDom(page, username);
        const newDomIds = domIds.filter((id) => {
          if (domSeen.has(id)) return false;
          domSeen.add(id);
          domOrderedIds.push(id);
          return true;
        });
        if (newDomIds.length) {
          console.log(`[Crawler] Video anchors source=dom username=${username} accepted=${newDomIds.length} ids=${newDomIds.join(",")}`);
        }
        const videos = await this.extractVideosFromPageState(page, username);
        if (videos.length) {
          console.log(`[Crawler] Video candidates source=page-state username=${username} accepted=${videos.length} ids=${videos.map((video) => video.awemeId).join(",")}`);
        }
        rememberMetadata(videos);
        await page.evaluate(() => window.scrollBy(0, window.innerHeight * 1.5)).catch(() => undefined);
        if (options.full && config.fullCrawlDomPruneEnabled) await this.pruneVideoDom(page);
        await this.captchaService.waitForCaptchaSolved(page);
        await this.randomCooldown();
        const afterCount = metadataByAwemeId.size + domOrderedIds.length + networkOrderedIds.length;
        stableRounds = afterCount <= beforeCount ? stableRounds + 1 : 0;
        if (options.full && options.targetVideoCount && metadataByAwemeId.size >= options.targetVideoCount) break;
        if (options.full && stableRounds >= 5) break;
      }
    } finally {
      page.off("response", responseHandler);
    }
    const orderedIds = networkOrderedIds.length
      ? networkOrderedIds
      : domOrderedIds.length
        ? domOrderedIds
        : Array.from(metadataByAwemeId.keys());
    const videos = orderedIds.slice(0, limit).map((awemeId) => metadataByAwemeId.get(awemeId) ?? this.minimalVideoFromDomId(awemeId, username));
    console.log(`[Crawler] Video collection summary username=${username} requested=${limit} source=${networkOrderedIds.length ? "network" : domOrderedIds.length ? "dom" : "metadata"} accepted=${videos.length} ids=${videos.map((video) => video.awemeId).join(",") || "-"}`);
    return { videos, profileCandidates };
  }

  private discoveryLimitFor(input: CrawlProfileInput) {
    if (input.crawlMode === CrawlMode.MONITOR_REFRESH) return input.refreshVideoLimit ?? config.monitorDefaultRefreshVideoLimit;
    if (input.crawlMode === CrawlMode.MONITOR_BOOTSTRAP) {
      if (input.bootstrapDepth === MonitorBootstrapDepth.FULL) return input.maxVideosSafetyLimit ?? config.monitorMaxVideosSafetyLimit;
      return input.bootstrapVideoLimit ?? config.monitorDefaultBootstrapVideoLimit;
    }
    if (input.crawlMode === CrawlMode.FULL_PROFILE) return input.maxVideosSafetyLimit ?? config.monitorMaxVideosSafetyLimit;
    return input.limitVideos ?? 50;
  }

  private async pruneVideoDom(page: Page) {
    await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/video/"]'));
      for (const anchor of anchors.slice(0, Math.max(0, anchors.length - 80))) {
        const card = anchor.closest("div") as HTMLElement | null;
        if (card) card.style.display = "none";
      }
    }).catch(() => undefined);
  }

  private shouldRefreshMonitorComments(video: TikTokVideo, existing: any, input: CrawlProfileInput) {
    if (!video.createTime) return false;
    const ageSeconds = Math.floor(Date.now() / 1000) - video.createTime;
    const windowDays = input.monitorCommentRefreshWindowDays ?? config.monitorCommentRefreshWindowDays;
    if (ageSeconds > windowDays * 24 * 60 * 60) return false;
    const lastRefreshAt = existing.lastMonitorCommentRefreshAt ? new Date(existing.lastMonitorCommentRefreshAt).getTime() : 0;
    const cadenceMs = (input.commentRefreshCadenceMinutes ?? config.monitorCommentRefreshCadenceMinutes) * 60 * 1000;
    if (lastRefreshAt && Date.now() - lastRefreshAt < cadenceMs) return false;
    const previousCount = this.safeNumber(existing.lastMonitorCommentCount ?? existing.commentCount);
    const currentCount = this.safeNumber(video.commentCount ?? existing.commentCount);
    return currentCount - previousCount >= (input.commentRefreshThreshold ?? config.monitorCommentRefreshThreshold);
  }

  private async crawlVideoComments(
    page: Page,
    username: string,
    video: TikTokVideo,
    maxComments: number,
    crawlReplies: boolean,
    maxRepliesPerComment: number,
    replyLeadOnly: boolean,
    enqueueAnalytics: (payload: any) => Promise<void>
  ) {
    const comments = new Map<string, any>();
    let commentResponses = 0;
    const handler = async (response: any) => {
      try {
        const url = response.url();
        if (!/\/api\/comment\/list(\/|\?)/.test(url)) return;
        commentResponses += 1;
        const json = await response.json().catch(() => undefined);
        const parsed = this.parser.parseCommentList(json, video.awemeId);
        console.log(
          `[Crawler] Comment response username=${username} awemeId=${video.awemeId} response=${commentResponses} parsed=${parsed.comments.length} total=${parsed.total ?? "-"} cursor=${parsed.cursor ?? "-"} hasMore=${parsed.hasMore}`
        );
        for (const comment of parsed.comments) comments.set(comment.cid, comment);
      } catch (error: any) {
        console.warn(`[Crawler] Comment response parse skipped username=${username} awemeId=${video.awemeId} error=${error?.message ?? String(error)}`);
      }
    };
    page.on("response", handler);
    try {
      await page.goto(`https://www.tiktok.com/@${username}/video/${video.awemeId}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      if (!(await this.captchaService.waitForCaptchaSolved(page))) throw new Error("CAPTCHA_BLOCKED");
      const panelOpened = await this.openOrFocusCommentPanel(page);
      console.log(`[Crawler] Comment panel focus username=${username} awemeId=${video.awemeId} clicked=${panelOpened}`);
      await this.randomCooldown(1200, 2200);
      for (let i = 0; i < 20 && comments.size < maxComments; i += 1) {
        await this.scrollCommentContainers(page);
        await page.mouse.wheel({ deltaY: 900 }).catch(() => undefined);
        await this.randomCooldown(900, 1800);
      }

      if (comments.size === 0) {
        const fallbackComments = await this.fetchCommentsInPage(page, username, video.awemeId, maxComments);
        for (const comment of fallbackComments) comments.set(comment.cid, comment);
      }
    } finally {
      page.off("response", handler);
    }

    const selected = Array.from(comments.values()).slice(0, maxComments);
    console.log(`[Crawler] Comment crawl captured username=${username} awemeId=${video.awemeId} responses=${commentResponses} selected=${selected.length}`);
    let replies = 0;
    let replyCrawlFailed = 0;
    for (const comment of selected) {
      const isLead = detectLead(comment.text);
      const leadScore = calculateLeadScore(comment.text);
      const writeResult: any = await this.comments.updateOne(
        { cid: comment.cid },
        { $set: { ...this.commentStorageFields(comment), isLead, leadScore, isReply: false, crawledAt: new Date(), isAnalyzed: false } },
        { upsert: true }
      );
      if (writeResult?.upsertedCount > 0) await this.incrementCommentProfileCounters(username, false, isLead);
      await enqueueAnalytics({ kind: "comment", cid: comment.cid });
      if (crawlReplies && comment.replyCommentTotal > 0 && (!replyLeadOnly || isLead)) {
        try {
          const replyCount = await this.crawlCommentReplies(page, username, video, comment, maxRepliesPerComment, enqueueAnalytics);
          replies += replyCount;
        } catch {
          replyCrawlFailed += 1;
        }
      }
    }
    return { comments: selected.length, replies, replyCrawlFailed };
  }

  private async openOrFocusCommentPanel(page: Page): Promise<boolean> {
    return page.evaluate(() => {
      const isVisible = (element: Element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      };

      const selectors = [
        '[data-e2e="comment-icon"]',
        '[data-e2e="comment-count"]',
        '[aria-label*="comment" i]',
        '[aria-label*="bình luận" i]',
        'button[aria-label*="comment" i]',
        'button[aria-label*="bình luận" i]'
      ];

      for (const selector of selectors) {
        const element = Array.from(document.querySelectorAll(selector)).find(isVisible) as HTMLElement | undefined;
        if (element) {
          element.click();
          return true;
        }
      }

      const buttons = Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"], div, span')).filter(isVisible);
      const candidate = buttons.find((element) => {
        const aria = (element.getAttribute("aria-label") || "").toLowerCase();
        const text = (element.textContent || "").toLowerCase();
        return aria.includes("comment") || aria.includes("bình luận") || text.includes("comment") || text.includes("bình luận");
      });
      if (candidate) {
        candidate.click();
        return true;
      }
      return false;
    }).catch(() => false);
  }

  private async scrollCommentContainers(page: Page) {
    await page.evaluate(() => {
      const isVisible = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return style.display !== "none" && style.visibility !== "hidden" && rect.width > 120 && rect.height > 120 && rect.bottom > 0 && rect.top < window.innerHeight;
      };

      const score = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        const text = (element.textContent || "").toLowerCase();
        let value = element.scrollHeight - element.clientHeight;
        if (rect.left > window.innerWidth * 0.4) value += 1000;
        if (text.includes("comment") || text.includes("bình luận") || text.includes("reply") || text.includes("trả lời")) value += 800;
        if ((element.getAttribute("data-e2e") || "").toLowerCase().includes("comment")) value += 1200;
        return value;
      };

      const containers = Array.from(document.querySelectorAll<HTMLElement>("div, section, aside"))
        .filter((element) => isVisible(element) && element.scrollHeight > element.clientHeight + 80)
        .sort((a, b) => score(b) - score(a));

      for (const element of containers.slice(0, 4)) {
        element.scrollTop += Math.max(320, element.clientHeight * 0.85);
      }
      window.scrollBy(0, Math.max(300, window.innerHeight * 0.45));
    }).catch(() => undefined);
  }

  private async fetchCommentsInPage(page: Page, username: string, awemeId: string, maxComments: number): Promise<TikTokComment[]> {
    const payload = await page.evaluate(async ({ awemeId: id, count }) => {
      const params = new URLSearchParams({
        aid: "1988",
        app_name: "tiktok_web",
        aweme_id: id,
        count: String(Math.min(Math.max(count, 1), 50)),
        cursor: "0"
      });
      const response = await fetch(`/api/comment/list/?${params.toString()}`, {
        credentials: "include",
        headers: {
          Accept: "application/json, text/plain, */*"
        }
      });
      if (!response.ok) {
        return { status_code: response.status, status_msg: await response.text().catch(() => response.statusText) };
      }
      return response.json();
    }, { awemeId, count: maxComments }).catch((error: any) => ({ status_code: -1, status_msg: error?.message ?? String(error) }));

    const parsed = this.parser.parseCommentList(payload as any, awemeId);
    console.log(
      `[Crawler] Comment browser fetch fallback username=${username} awemeId=${awemeId} parsed=${parsed.comments.length} status=${(payload as any)?.status_code ?? "-"} message=${(payload as any)?.status_msg ?? "-"}`
    );
    return parsed.comments;
  }

  private async crawlCommentReplies(
    page: Page,
    username: string,
    video: TikTokVideo,
    rootComment: TikTokComment,
    maxReplies: number,
    enqueueAnalytics: (payload: any) => Promise<void>
  ) {
    const replies = new Map<string, TikTokComment>();
    const handler = async (response: any) => {
      try {
        const url = response.url();
        if (!/\/api\/comment\/list\/reply|comment\/reply|reply\/list/.test(url)) return;
        const json = await response.json().catch(() => undefined);
        const parsed = this.parser.parseCommentReplies(json, video.awemeId, rootComment.cid);
        for (const reply of parsed.comments) replies.set(reply.cid, reply);
      } catch (error: any) {
        console.warn(`[Crawler] Reply response parse skipped username=${username} awemeId=${video.awemeId} cid=${rootComment.cid} error=${error?.message ?? String(error)}`);
      }
    };
    page.on("response", handler);
    try {
      await this.triggerReplyLoad(page, rootComment.cid);
      for (let i = 0; i < 6 && replies.size < maxReplies; i += 1) {
        await page.evaluate(() => window.scrollBy(0, Math.max(300, window.innerHeight / 2))).catch(() => undefined);
        await this.randomCooldown(600, 1400);
      }
    } finally {
      page.off("response", handler);
    }

    const selected = Array.from(replies.values()).slice(0, maxReplies);
    let firstAuthorReplyAt: number | undefined;
    for (const reply of selected) {
      const writeResult: any = await this.comments.updateOne(
        { cid: reply.cid },
        { $set: { ...this.commentStorageFields(reply), isReply: true, isAnalyzed: false, crawledAt: new Date() } },
        { upsert: true }
      );
      if (writeResult?.upsertedCount > 0) await this.incrementCommentProfileCounters(username, true, false);
      await enqueueAnalytics({ kind: "comment", cid: reply.cid });
      if (this.isAuthorReply(reply, username, video) && reply.createTime) {
        firstAuthorReplyAt = firstAuthorReplyAt === undefined ? reply.createTime : Math.min(firstAuthorReplyAt, reply.createTime);
      }
    }

    await this.comments.updateOne(
      { cid: rootComment.cid },
      {
        $set: {
          repliesCrawledAt: new Date(),
          ...(firstAuthorReplyAt
            ? {
                authorReplied: true,
                firstAuthorReplyAt,
                responseTimeSeconds: rootComment.createTime ? Math.max(0, firstAuthorReplyAt - rootComment.createTime) : undefined
              }
            : { authorReplied: false })
        }
      }
    );
    return selected.length;
  }

  private async triggerReplyLoad(page: Page, rootCommentId: string) {
    await page.evaluate((cid) => {
      const elements = Array.from(document.querySelectorAll("button, div, span"));
      const cidElement = document.querySelector(`[data-e2e*="${cid}"], [id*="${cid}"]`);
      const near = cidElement ? elements.filter((element) => cidElement.contains(element) || element.contains(cidElement)) : [];
      const candidates = [...near, ...elements].filter((element) => {
        const text = (element.textContent || "").toLowerCase();
        return text.includes("reply") || text.includes("replies") || text.includes("view") || text.includes("phản hồi") || text.includes("trả lời");
      });
      (candidates[0] as HTMLElement | undefined)?.click();
    }, rootCommentId).catch(() => undefined);
  }

  private isAuthorReply(reply: TikTokComment, username: string, video: TikTokVideo) {
    const normalizedReplyUser = normalizeTikTokUsername(reply.userUniqueId ?? "");
    return Boolean(
      (normalizedReplyUser && normalizedReplyUser === username) ||
      (reply.userSecUid && video.authorSecUid && reply.userSecUid === video.authorSecUid)
    );
  }

  private async extractProfile(page: Page, username: string): Promise<TikTokProfile> {
    const payloads = await page.evaluate(() => {
      const scripts = Array.from(document.querySelectorAll("script")).map((script) => script.textContent || "");
      return scripts.filter((text) => text.includes("followerCount") || text.includes("follower_count") || text.includes("uniqueId")).slice(0, 12);
    }).catch(() => "");
    const candidates = (Array.isArray(payloads) ? payloads : [payloads])
      .map((text) => this.tryJsonFromScript(String(text)))
      .map((payload) => parseTikTokProfileFromUnknown(payload, username))
      .filter(Boolean) as TikTokProfile[];
    return this.mergeProfileSources(candidates, username);
  }

  private mergeProfileSources(candidates: Array<TikTokProfile | undefined>, username: string): TikTokProfile {
    const [merged] = mergeTikTokProfiles([{ username }, ...candidates]) as TikTokProfile[];
    return { ...merged, username: normalizeTikTokUsername(merged?.username || username) };
  }

  private async upsertProfile(profile: TikTokProfile) {
    const staticFields = {
      username: profile.username,
      secUid: profile.secUid,
      uid: profile.uid,
      nickname: profile.nickname,
      avatar: profile.avatar,
      signature: profile.signature,
      verified: profile.verified,
      crawledAt: new Date()
    };
    await this.profiles.updateOne(
      { username: profile.username },
      {
        $set: this.definedOnly(staticFields),
        $setOnInsert: { crawledStats: this.emptyCrawledStats() }
      },
      { upsert: true }
    );
    const hasMetrics = [profile.followerCount, profile.followingCount, profile.heartCount, profile.videoCount].some((value) => value !== undefined);
    if (hasMetrics) {
      await this.snapshots.create({
        username: profile.username,
        secUid: profile.secUid,
        followerCount: profile.followerCount,
        followingCount: profile.followingCount,
        heartCount: profile.heartCount,
        videoCount: profile.videoCount,
        snapshotAt: new Date()
      }).catch(() => undefined);
    }
  }

  private async upsertVideo(video: TikTokVideo, existing?: any) {
    existing = existing ?? await this.videos.findOne({ awemeId: video.awemeId }).lean();
    const engagementRate = this.safeNumber(calcEngagementRate(video));
    await this.videos.updateOne(
      { awemeId: video.awemeId },
      {
        $set: {
          ...this.definedOnly({
            awemeId: video.awemeId,
            authorUsername: video.authorUsername,
            authorSecUid: video.authorSecUid,
            desc: video.desc,
            createTime: video.createTime,
            playCount: video.playCount,
            diggCount: video.diggCount,
            commentCount: video.commentCount,
            shareCount: video.shareCount,
            collectCount: video.collectCount,
            duration: video.duration,
            coverUrl: video.coverUrl,
            playAddr: video.playAddr
          }),
          hashtags: video.hashtags ?? extractHashtags(video.desc),
          engagementRate,
          isAnalyzed: false,
          crawledAt: new Date()
        }
      },
      { upsert: true }
    );
    await this.updateVideoProfileCounters(video, existing, engagementRate);
    return engagementRate;
  }

  private async extractVideosFromPageState(page: Page, username: string): Promise<TikTokVideo[]> {
    const payloads = await page.evaluate(() => {
      return Array.from(document.querySelectorAll("script"))
        .map((script) => script.textContent || "")
        .filter((text) => text.includes("aweme") || text.includes("itemStruct") || text.includes("ItemModule"))
        .slice(0, 8);
    }).catch(() => []);
    return payloads.flatMap((payload) => this.extractVideosFromUnknown(this.tryJsonFromScript(payload), username));
  }

  private async extractVideoIdsFromDom(page: Page, username: string): Promise<string[]> {
    const normalized = normalizeTikTokUsername(username);
    const ids = await page.evaluate((profileUsername) => {
      const items: Array<{ id: string; top: number; left: number }> = [];
      for (const anchor of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/video/"]'))) {
        const rawHref = anchor.href || anchor.getAttribute("href") || "";
        let href = rawHref;
        try {
          href = new URL(rawHref, window.location.origin).href;
        } catch {
          // Keep the raw href; the regex below can still handle relative links.
        }
        const match = href.match(/\/@([^/?#]+)\/video\/([0-9]{18,})/);
        if (!match) continue;
        const author = decodeURIComponent(match[1]).replace(/^@/, "").toLowerCase();
        const id = match[2];
        if (author !== profileUsername) continue;

        const rect = anchor.getBoundingClientRect();
        const style = window.getComputedStyle(anchor);
        const visible =
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width >= 80 &&
          rect.height >= 120 &&
          rect.bottom > 120 &&
          rect.top < window.innerHeight + 220 &&
          rect.right > 280;
        if (!visible) continue;
        items.push({ id, top: rect.top, left: rect.left });
      }
      items.sort((a, b) => (Math.round(a.top / 20) - Math.round(b.top / 20)) || a.left - b.left);
      const seen = new Set<string>();
      const output: string[] = [];
      for (const item of items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        output.push(item.id);
      }
      return output;
    }, normalized).catch(() => []);
    return Array.isArray(ids) ? ids : [];
  }

  private minimalVideoFromDomId(awemeId: string, username: string): TikTokVideo {
    return {
      awemeId,
      authorUsername: username,
      hashtags: []
    };
  }

  private mergeVideoMetadata(existing: TikTokVideo | undefined, incoming: TikTokVideo): TikTokVideo {
    if (!existing) return incoming;
    return {
      ...existing,
      ...this.definedOnly({
        authorUsername: incoming.authorUsername,
        authorSecUid: incoming.authorSecUid,
        desc: incoming.desc,
        createTime: incoming.createTime,
        playCount: incoming.playCount,
        diggCount: incoming.diggCount,
        commentCount: incoming.commentCount,
        shareCount: incoming.shareCount,
        collectCount: incoming.collectCount,
        duration: incoming.duration,
        coverUrl: incoming.coverUrl,
        playAddr: incoming.playAddr,
        hashtags: incoming.hashtags?.length ? incoming.hashtags : undefined,
        raw: incoming.raw
      })
    };
  }

  private tryJsonFromScript(text: string): unknown {
    const trimmed = text.trim();
    if (!trimmed) return undefined;
    const jsonStart = trimmed.indexOf("{");
    const jsonEnd = trimmed.lastIndexOf("}");
    if (jsonStart < 0 || jsonEnd < 0) return undefined;
    try {
      return JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
    } catch {
      return undefined;
    }
  }

  private extractVideosFromUnknown(value: unknown, username: string): TikTokVideo[] {
    const results: TikTokVideo[] = [];
    const visit = (node: any) => {
      if (!node || typeof node !== "object") return;
      const id = this.extractAwemeIdFromNode(node);
      const desc = node.desc ?? node.description;
      const stats = node.stats ?? node.statistics ?? node.statsV2 ?? {};
      if (this.isValidAwemeId(id) && this.hasTikTokVideoEvidence(node, stats) && !this.isKnownNonVideoMetadata(node)) {
        const parsedAuthorUsername = normalizeTikTokUsername(node.author?.uniqueId ?? node.author?.unique_id ?? username);
        if (!parsedAuthorUsername || parsedAuthorUsername === username) {
          results.push({
            awemeId: id,
            authorUsername: parsedAuthorUsername || username,
            authorSecUid: node.author?.secUid ?? node.author?.sec_uid,
            desc,
            createTime: Number(node.createTime ?? node.create_time) || undefined,
            playCount: Number(stats.playCount ?? stats.play_count ?? stats.play) || undefined,
            diggCount: Number(stats.diggCount ?? stats.digg_count ?? stats.likeCount) || undefined,
            commentCount: Number(stats.commentCount ?? stats.comment_count) || undefined,
            shareCount: Number(stats.shareCount ?? stats.share_count) || undefined,
            collectCount: Number(stats.collectCount ?? stats.collect_count) || undefined,
            duration: Number(node.video?.duration ?? node.duration) || undefined,
            coverUrl: this.extractFirstUrl(node.video?.cover ?? node.video?.originCover),
            playAddr: this.extractFirstUrl(node.video?.playAddr ?? node.video?.play_addr ?? node.video?.downloadAddr ?? node.video?.download_addr),
            hashtags: extractHashtags(desc),
            raw: this.sanitizeVideoRuntimeRaw(node)
          });
        }
      }
      if (Array.isArray(node)) node.forEach(visit);
      else Object.values(node).slice(0, 200).forEach(visit);
    };
    visit(value);
    return Array.from(new Map(results.map((video) => [video.awemeId, video])).values());
  }

  private extractAwemeIdFromNode(node: any): unknown {
    if (!node || typeof node !== "object") return undefined;
    if (this.isValidAwemeId(node.aweme_id)) return node.aweme_id;
    if (this.isValidAwemeId(node.awemeId)) return node.awemeId;

    // TikTok ItemModule/itemStruct sometimes uses `id`, but many unrelated
    // objects also have an `id` (CapCut app metadata, effects, SEO cards).
    // Only trust `id` when the surrounding object looks like a real item.
    if (this.isValidAwemeId(node.id) && this.isStrictTikTokItemNode(node)) return node.id;
    return undefined;
  }

  private isValidAwemeId(value: unknown): value is string {
    return typeof value === "string" && /^[0-9]{18,}$/.test(value);
  }

  private isStrictTikTokItemNode(node: any) {
    const video = node?.video;
    const stats = node?.stats ?? node?.statistics ?? node?.statsV2 ?? {};
    const hasVideoObject = Boolean(video && typeof video === "object");
    const hasVideoPayload = Boolean(
      this.extractFirstUrl(video?.playAddr ?? video?.play_addr ?? video?.downloadAddr ?? video?.download_addr) ||
      this.extractFirstUrl(video?.cover ?? video?.originCover) ||
      video?.duration
    );
    const hasStats = [
      stats?.playCount,
      stats?.play_count,
      stats?.diggCount,
      stats?.digg_count,
      stats?.commentCount,
      stats?.comment_count,
      stats?.shareCount,
      stats?.share_count
    ].some((value) => value !== undefined && value !== null);
    const hasAuthor = Boolean(node?.author?.uniqueId || node?.author?.unique_id || node?.author?.secUid || node?.author?.sec_uid);
    return hasVideoObject && hasVideoPayload && (hasStats || hasAuthor || node?.createTime || node?.create_time || node?.desc);
  }

  private hasTikTokVideoEvidence(node: any, stats: any) {
    const video = node?.video;
    const hasVideoObject = Boolean(video && typeof video === "object");
    const hasVideoPayload = Boolean(
      this.extractFirstUrl(video?.playAddr ?? video?.play_addr ?? video?.downloadAddr ?? video?.download_addr) ||
      this.extractFirstUrl(video?.cover ?? video?.originCover) ||
      video?.duration
    );
    const hasStats = [
      stats?.playCount,
      stats?.play_count,
      stats?.diggCount,
      stats?.digg_count,
      stats?.commentCount,
      stats?.comment_count,
      stats?.shareCount,
      stats?.share_count
    ].some((value) => value !== undefined && value !== null);
    const hasAuthor = Boolean(node?.author?.uniqueId || node?.author?.unique_id || node?.author?.secUid || node?.author?.sec_uid);
    const hasText = typeof (node?.desc ?? node?.description) === "string";
    return (hasVideoObject && hasVideoPayload) || (hasStats && (hasAuthor || hasText));
  }

  private isKnownNonVideoMetadata(node: any) {
    const desc = String(node?.desc ?? node?.description ?? "").toLowerCase();
    const title = String(node?.title ?? node?.name ?? "").toLowerCase();
    const urlText = JSON.stringify({
      url: node?.url,
      link: node?.link,
      schema: node?.schema,
      appUrl: node?.appUrl
    }).toLowerCase();
    return (
      desc.includes("capcut is a new, easy-to-use video editing tool") ||
      desc.includes("capcut is a new, easy-to-use video editing tool designed for mobile platforms") ||
      urlText.includes("capcut.onelink.me") ||
      title === "capcut" ||
      title.includes("capcut -")
    );
  }

  private randomCooldown(min = 1000, max = 3000) {
    const ms = min + Math.floor(Math.random() * (max - min));
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async refreshVideoForDownload(page: Page, username: string, video: TikTokVideo): Promise<TikTokVideo> {
    const found = new Map<string, TikTokVideo>();
    const handler = async (response: any) => {
      const url = response.url();
      if (!/\/api\/(item\/detail|post\/item_list|recommend)/.test(url)) return;
      const json = await response.json().catch(() => undefined);
      for (const candidate of this.extractVideosFromUnknown(json, username)) {
        if (candidate.awemeId === video.awemeId) found.set(candidate.awemeId, candidate);
      }
    };
    page.on("response", handler);
    try {
      console.log(`[Crawler] Refresh video download metadata username=${username} awemeId=${video.awemeId}`);
      await page.goto(`https://www.tiktok.com/@${username}/video/${video.awemeId}`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await this.captchaService.waitForCaptchaSolved(page);
      await this.randomCooldown(1500, 3000);
      for (const candidate of await this.extractVideosFromPageState(page, username)) {
        if (candidate.awemeId === video.awemeId) found.set(candidate.awemeId, candidate);
      }
    } catch (error: any) {
      console.warn(`[Crawler] Refresh video download metadata failed username=${username} awemeId=${video.awemeId} error=${error?.message ?? String(error)}`);
    } finally {
      page.off("response", handler);
    }

    const fresh = found.get(video.awemeId);
    if (!fresh) {
      console.log(`[Crawler] Refresh video download metadata no fresh payload username=${username} awemeId=${video.awemeId}`);
      return video;
    }
    await this.upsertVideo({ ...video, ...fresh, raw: fresh.raw ?? video.raw });
    const freshUrl = this.extractVideoDownloadUrl(fresh);
    console.log(`[Crawler] Refresh video download metadata done username=${username} awemeId=${video.awemeId} freshUrl=${freshUrl ? "yes" : "no"}`);
    return { ...video, ...fresh, raw: fresh.raw ?? video.raw };
  }

  private async downloadVideoFile(video: TikTokVideo, username: string, browser: Browser, page: Page): Promise<DownloadResult> {
    const downloadUrl = this.extractVideoDownloadUrl(video);
    if (!downloadUrl) {
      await this.markVideoDownload(video.awemeId, "NO_URL", { videoDownloadError: "No playable video URL found in TikTok response" });
      return { downloaded: false, status: "NO_URL", error: "No playable video URL found in TikTok response" };
    }

    const authorDir = path.join(config.videoDownloadDir, this.safePathSegment(username));
    const filePath = path.join(authorDir, `${this.safePathSegment(video.awemeId)}.mp4`);
    const tempPath = `${filePath}.tmp`;
    fs.mkdirSync(authorDir, { recursive: true });

    if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
      const stat = fs.statSync(filePath);
      await this.markVideoDownload(video.awemeId, "DOWNLOADED", {
        videoLocalPath: filePath,
        videoBytes: stat.size,
        videoDownloadedAt: new Date(),
        downloadUrl
      });
      return { downloaded: true, status: "DOWNLOADED", filePath, bytes: stat.size };
    }

    await this.markVideoDownload(video.awemeId, "PENDING", { downloadUrl, videoDownloadError: undefined });
    try {
      await this.downloadViaHttp(downloadUrl, tempPath, username, video.awemeId, page);
      fs.renameSync(tempPath, filePath);
      const stat = fs.statSync(filePath);
      await this.markVideoDownload(video.awemeId, "DOWNLOADED", {
        videoLocalPath: filePath,
        videoBytes: stat.size,
        videoDownloadedAt: new Date(),
        videoDownloadError: undefined,
        downloadUrl
      });
      return { downloaded: true, status: "DOWNLOADED", filePath, bytes: stat.size };
    } catch (error: any) {
      console.warn(`[Crawler] HTTP video download failed username=${username} awemeId=${video.awemeId} error=${error?.message ?? String(error)}`);
      fs.rmSync(tempPath, { force: true });
      try {
        await this.downloadViaBrowser(browser, downloadUrl, tempPath, username, video.awemeId);
        fs.renameSync(tempPath, filePath);
        const stat = fs.statSync(filePath);
        await this.markVideoDownload(video.awemeId, "DOWNLOADED", {
          videoLocalPath: filePath,
          videoBytes: stat.size,
          videoDownloadedAt: new Date(),
          videoDownloadError: undefined,
          downloadUrl
        });
        return { downloaded: true, status: "DOWNLOADED", filePath, bytes: stat.size };
      } catch (browserError: any) {
        const message = browserError?.message ?? error?.message ?? String(browserError ?? error);
        console.warn(`[Crawler] Browser video download failed username=${username} awemeId=${video.awemeId} error=${message}`);
        fs.rmSync(tempPath, { force: true });
        await this.markVideoDownload(video.awemeId, "FAILED", {
          videoDownloadError: message,
          downloadUrl
        });
        return { downloaded: false, status: "FAILED", error: message };
      }
    }
  }

  private async downloadViaHttp(downloadUrl: string, tempPath: string, username: string, awemeId: string, page: Page) {
    const cookies = await page.cookies("https://www.tiktok.com").catch(() => []);
    const cookieHeader = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
    const userAgent = await page.browser().userAgent().catch(() => "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36");
    const response = await axios.get(downloadUrl, {
      responseType: "stream",
      timeout: 180_000,
      maxRedirects: 5,
      headers: {
        "User-Agent": userAgent,
        Referer: `https://www.tiktok.com/@${username}/video/${awemeId}`,
        Origin: "https://www.tiktok.com",
        Range: "bytes=0-",
        Accept: "video/mp4,video/*,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Dest": "video",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Site": "cross-site",
        ...(cookieHeader ? { Cookie: cookieHeader } : {})
      }
    });
    await pipeline(response.data, fs.createWriteStream(tempPath));
  }

  private async downloadViaBrowser(browser: Browser, downloadUrl: string, tempPath: string, username: string, awemeId: string) {
    const downloadPage = await browser.newPage();
    try {
      await downloadPage.setExtraHTTPHeaders({
        Referer: `https://www.tiktok.com/@${username}/video/${awemeId}`
      });
      const response = await downloadPage.goto(downloadUrl, { waitUntil: "networkidle0", timeout: 180_000 });
      if (!response || !response.ok()) {
        throw new Error(`Browser download failed with status ${response?.status() ?? "NO_RESPONSE"}`);
      }
      const buffer = await (response as any).buffer();
      fs.writeFileSync(tempPath, buffer);
    } finally {
      await downloadPage.close().catch(() => undefined);
    }
  }

  private async markVideoDownload(awemeId: string, status: string, extra: Record<string, unknown>) {
    const existing: any = await this.videos.findOne({ awemeId }).select("authorUsername videoDownloadStatus").lean();
    const setPayload = Object.fromEntries(Object.entries({
      videoDownloadStatus: status,
      ...extra
    }).filter(([, value]) => value !== undefined));
    await this.videos.updateOne(
      { awemeId },
      {
        $set: setPayload,
        ...(extra.videoDownloadError === undefined ? { $unset: { videoDownloadError: "" } } : {})
      }
    );
    if (status === "DOWNLOADED" && existing?.videoDownloadStatus !== "DOWNLOADED" && existing?.authorUsername) {
      await this.incrementProfileStats(existing.authorUsername, { "crawledStats.videosDownloaded": 1 });
    }
  }

  private extractVideoDownloadUrl(video: TikTokVideo): string | undefined {
    const raw = video.raw as any;
    return this.extractFirstUrl([
      video.playAddr,
      raw?.video?.playAddr,
      raw?.video?.play_addr,
      raw?.video?.downloadAddr,
      raw?.video?.download_addr,
      raw?.video?.bitrateInfo,
      raw?.video?.bit_rate,
      raw?.video
    ]);
  }

  private extractFirstUrl(value: unknown): string | undefined {
    if (!value) return undefined;
    if (typeof value === "string") return value.startsWith("http") ? value : undefined;
    if (Array.isArray(value)) {
      for (const item of value) {
        const url = this.extractFirstUrl(item);
        if (url) return url;
      }
      return undefined;
    }
    if (typeof value === "object") {
      const record = value as Record<string, unknown>;
      for (const key of ["urlList", "url_list", "downloadAddr", "download_addr", "playAddr", "play_addr", "mainUrl", "backupUrl", "url"]) {
        const url = this.extractFirstUrl(record[key]);
        if (url) return url;
      }
      for (const item of Object.values(record).slice(0, 80)) {
        const url = this.extractFirstUrl(item);
        if (url) return url;
      }
    }
    return undefined;
  }

  private safePathSegment(value: string) {
    return value.replace(/[^a-zA-Z0-9._-]/g, "_");
  }

  private emptyCrawledStats() {
    return {
      videosCrawled: 0,
      commentsCrawled: 0,
      repliesCrawled: 0,
      leadComments: 0,
      videosDownloaded: 0,
      totalViews: 0,
      totalEngagementRate: 0,
      avgEngagementRate: 0
    };
  }

  private async updateVideoProfileCounters(video: TikTokVideo, existing: any, engagementRate: number) {
    const username = normalizeTikTokUsername(video.authorUsername ?? existing?.authorUsername ?? "");
    if (!username) return;
    const newViews = this.safeNumber(video.playCount);
    const oldViews = existing ? this.safeNumber(existing.playCount) : 0;
    const oldEngagementRate = existing ? this.safeNumber(existing.engagementRate) : 0;
    const inc: Record<string, number> = existing
      ? {
          "crawledStats.totalViews": newViews - oldViews,
          "crawledStats.totalEngagementRate": engagementRate - oldEngagementRate
        }
      : {
          "crawledStats.videosCrawled": 1,
          "crawledStats.totalViews": newViews,
          "crawledStats.totalEngagementRate": engagementRate
        };
    await this.incrementProfileStats(username, inc, { "crawledStats.lastVideoCrawledAt": new Date() });
    await this.recomputeProfileAvgEngagement(username);
  }

  private async incrementCommentProfileCounters(username: string, isReply: boolean, isLead: boolean) {
    const inc: Record<string, number> = isReply
      ? { "crawledStats.repliesCrawled": 1 }
      : {
          "crawledStats.commentsCrawled": 1,
          ...(isLead ? { "crawledStats.leadComments": 1 } : {})
        };
    await this.incrementProfileStats(username, inc, { "crawledStats.lastCommentCrawledAt": new Date() });
  }

  private async incrementProfileStats(username: string, inc: Record<string, number>, set: Record<string, unknown> = {}) {
    const normalized = normalizeTikTokUsername(username);
    if (!normalized) return;
    await this.profiles.updateOne(
      { username: normalized },
      {
        $inc: inc,
        $set: { ...set, "crawledStats.updatedAt": new Date() },
        $setOnInsert: { username: normalized }
      },
      { upsert: true }
    );
  }

  private async recomputeProfileAvgEngagement(username: string) {
    const profile: any = await this.profiles.findOne({ username }).select("crawledStats.videosCrawled crawledStats.totalEngagementRate").lean();
    const videosCrawled = this.safeNumber(profile?.crawledStats?.videosCrawled);
    const totalEngagementRate = this.safeNumber(profile?.crawledStats?.totalEngagementRate);
    await this.profiles.updateOne(
      { username },
      { $set: { "crawledStats.avgEngagementRate": videosCrawled > 0 ? totalEngagementRate / videosCrawled : 0, "crawledStats.updatedAt": new Date() } }
    );
  }

  private safeNumber(value: unknown) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  private async recordDailyVideoSnapshot(video: TikTokVideo & { engagementRate?: number }, sourceRunId?: string, sourceMode?: string, now = new Date()) {
    if (!video.awemeId || !video.authorUsername) return { written: false };
    const snapshotDate = this.zonedDateKey(now, config.defaultTimezone);
    const currentMetrics = this.videoSnapshotMetrics(video);
    const latest: any = await this.videoSnapshots.findOne({ awemeId: video.awemeId }).sort({ snapshotDate: -1, snapshotAt: -1 }).lean();
    if (latest && this.sameSnapshotMetrics(latest, currentMetrics)) return { written: false };

    const today: any = latest?.snapshotDate === snapshotDate
      ? latest
      : await this.videoSnapshots.findOne({ awemeId: video.awemeId, snapshotDate }).lean();
    const baseline: any = await this.videoSnapshots.findOne({ awemeId: video.awemeId, snapshotDate: { $lt: snapshotDate } }).sort({ snapshotDate: -1 }).lean();
    const deltas = this.videoSnapshotDeltas(currentMetrics, baseline);
    const payload = {
      awemeId: video.awemeId,
      username: normalizeTikTokUsername(video.authorUsername),
      snapshotDate,
      snapshotAt: now,
      expireAt: new Date(now.getTime() + config.videoSnapshotRetentionDays * 24 * 60 * 60 * 1000),
      sourceRunId,
      sourceMode,
      ...currentMetrics,
      ...deltas,
      isSignificantChange: Object.values(deltas).some((value) => Number(value) > 0)
    };
    if (today) {
      await this.videoSnapshots.updateOne({ _id: today._id }, { $set: payload });
      return { written: true, updated: true };
    }
    await this.videoSnapshots.updateOne(
      { awemeId: video.awemeId, snapshotDate },
      { $set: payload },
      { upsert: true }
    );
    return { written: true, updated: false };
  }

  private zonedDateKey(date: Date, timezone: string) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
    return `${value("year")}-${value("month")}-${value("day")}`;
  }

  private videoSnapshotMetrics(video: TikTokVideo & { engagementRate?: number }) {
    return {
      playCount: this.safeNumber(video.playCount),
      diggCount: this.safeNumber(video.diggCount),
      commentCount: this.safeNumber(video.commentCount),
      shareCount: this.safeNumber(video.shareCount),
      collectCount: this.safeNumber(video.collectCount),
      engagementRate: this.safeNumber(video.engagementRate ?? calcEngagementRate(video))
    };
  }

  private sameSnapshotMetrics(snapshot: any, metrics: ReturnType<TikTokCrawlerService["videoSnapshotMetrics"]>) {
    return ["playCount", "diggCount", "commentCount", "shareCount", "collectCount", "engagementRate"]
      .every((key) => this.safeNumber(snapshot?.[key]) === this.safeNumber((metrics as any)[key]));
  }

  private videoSnapshotDeltas(metrics: ReturnType<TikTokCrawlerService["videoSnapshotMetrics"]>, baseline: any) {
    if (!baseline) {
      return { deltaPlayCount: 0, deltaDiggCount: 0, deltaCommentCount: 0, deltaShareCount: 0, deltaCollectCount: 0 };
    }
    return {
      deltaPlayCount: Math.max(0, metrics.playCount - this.safeNumber(baseline.playCount)),
      deltaDiggCount: Math.max(0, metrics.diggCount - this.safeNumber(baseline.diggCount)),
      deltaCommentCount: Math.max(0, metrics.commentCount - this.safeNumber(baseline.commentCount)),
      deltaShareCount: Math.max(0, metrics.shareCount - this.safeNumber(baseline.shareCount)),
      deltaCollectCount: Math.max(0, metrics.collectCount - this.safeNumber(baseline.collectCount))
    };
  }

  private commentStorageFields(comment: TikTokComment) {
    return this.definedOnly({
      cid: comment.cid,
      awemeId: comment.awemeId,
      parentCommentId: comment.parentCommentId,
      rootCommentId: comment.rootCommentId,
      isReply: comment.isReply,
      text: comment.text,
      createTime: comment.createTime,
      diggCount: comment.diggCount,
      replyCommentTotal: comment.replyCommentTotal,
      threadId: comment.threadId,
      userUid: comment.userUid,
      userSecUid: comment.userSecUid,
      userUniqueId: comment.userUniqueId,
      userNickname: comment.userNickname
    });
  }

  private definedOnly<T extends Record<string, unknown>>(record: T): Partial<T> {
    return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined && value !== null && value !== "")) as Partial<T>;
  }

  private sanitizeVideoRuntimeRaw(node: any) {
    return {
      author: node?.author
        ? {
            uniqueId: node.author.uniqueId ?? node.author.unique_id,
            secUid: node.author.secUid ?? node.author.sec_uid,
            uid: node.author.uid ?? node.author.id
          }
        : undefined,
      video: node?.video
        ? {
            playAddr: node.video.playAddr ?? node.video.play_addr,
            downloadAddr: node.video.downloadAddr ?? node.video.download_addr,
            bitrateInfo: node.video.bitrateInfo ?? node.video.bit_rate
          }
        : undefined
    };
  }
}

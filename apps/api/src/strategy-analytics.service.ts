import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { createHash } from "node:crypto";
import { calcLeadRate, normalizeTikTokUsername } from "@btb/shared";
import { config } from "./config";

const STRATEGY_ALGORITHM_VERSION = "v2";
const STRATEGY_AI_PROMPT_VERSION = "v1";
const SCOPE_TYPE = "GLOBAL";
const SCOPE_KEY = "active_competitors";
const MAX_SNAPSHOT_BYTES = 1_000_000;
const LOCK_TTL_MS = 2 * 60 * 1000;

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

type StrategyScope = {
  scopeType: string;
  scopeKey: string;
  days: number;
  timezone: string;
  competitors: any[];
  competitorUsernames: string[];
};

type StrategyOptions = {
  days?: string;
  timezone?: string;
  refresh?: string | boolean;
};

@Injectable()
export class StrategyAnalyticsService {
  constructor(
    @InjectModel("Competitor") private readonly competitors: Model<any>,
    @InjectModel("TikTokVideo") private readonly videos: Model<any>,
    @InjectModel("TikTokComment") private readonly comments: Model<any>,
    @InjectModel("TikTokVideoAnalysis") private readonly analyses: Model<any>,
    @InjectModel("TikTokStrategySnapshot") private readonly snapshots: Model<any>,
    @InjectModel("TikTokStrategyAnalysis") private readonly strategyAnalyses: Model<any>
  ) {}

  async getStrategy(options: StrategyOptions = {}) {
    const scope = await this.resolveScope(options);
    const fingerprint = await this.computeFingerprint(scope);
    const existing: any = await this.snapshots.findOne(this.snapshotKey(scope)).lean();
    const refresh = options.refresh === true || options.refresh === "true";

    if (!refresh && existing?.status === "READY" && existing.inputFingerprint === fingerprint && existing.payload) {
      return this.strategyResponse(existing.payload, {
        status: "READY",
        isStale: false,
        aiBrief: await this.cachedAiBrief(scope, fingerprint)
      });
    }

    const lock = await this.claimSnapshotLock(scope);
    if (!lock) {
      const current: any = await this.snapshots.findOne(this.snapshotKey(scope)).lean();
      if (current?.payload) {
        return this.strategyResponse(current.payload, {
          status: current.status === "FAILED" ? "FAILED" : "READY",
          isStale: true,
          isBuilding: current.status === "BUILDING",
          aiBrief: await this.cachedAiBrief(scope, current.inputFingerprint ?? fingerprint)
        });
      }
      return {
        status: "BUILDING",
        isStale: false,
        isBuilding: true,
        scope: this.responseScope(scope),
        dataCoverage: this.emptyCoverage(scope)
      };
    }

    try {
      const payload = this.trimPayload(await this.buildStrategyPayload(scope));
      await this.snapshots.findOneAndUpdate(
        this.snapshotKey(scope),
        {
          $set: {
            status: "READY",
            payload,
            dataCoverage: payload.dataCoverage,
            inputFingerprint: fingerprint,
            algorithmVersion: STRATEGY_ALGORITHM_VERSION,
            generatedAt: payload.generatedAt,
            updatedAt: new Date()
          },
          $unset: { error: "" }
        },
        { upsert: true, new: true }
      );
      return this.strategyResponse(payload, {
        status: "READY",
        isStale: false,
        aiBrief: await this.cachedAiBrief(scope, fingerprint)
      });
    } catch (error: any) {
      const message = this.shortText(error?.message ?? String(error), 300);
      await this.snapshots.findOneAndUpdate(
        this.snapshotKey(scope),
        {
          $set: {
            status: "FAILED",
            error: message,
            inputFingerprint: fingerprint,
            algorithmVersion: STRATEGY_ALGORITHM_VERSION,
            updatedAt: new Date()
          }
        },
        { upsert: true }
      );
      const current: any = await this.snapshots.findOne(this.snapshotKey(scope)).lean();
      if (current?.payload) {
        return this.strategyResponse(current.payload, {
          status: "FAILED",
          isStale: true,
          error: message,
          aiBrief: await this.cachedAiBrief(scope, current.inputFingerprint ?? fingerprint)
        });
      }
      return {
        status: "FAILED",
        isStale: false,
        error: message,
        scope: this.responseScope(scope),
        dataCoverage: this.emptyCoverage(scope)
      };
    }
  }

  async runAi(options: StrategyOptions = {}) {
    const scope = await this.resolveScope(options);
    const fingerprint = await this.computeFingerprint(scope);
    const existing: any = await this.strategyAnalyses.findOne(this.snapshotKey(scope)).lean();
    if (existing?.inputFingerprint === fingerprint && existing.status === "COMPLETED") {
      return { status: "CACHED", aiBrief: this.aiBriefPayload(existing) };
    }
    if (existing?.inputFingerprint === fingerprint && ["PENDING", "RUNNING"].includes(existing.status)) {
      return { status: existing.status, alreadyRunning: true, aiBrief: this.aiBriefPayload(existing) };
    }
    if (!config.marketAiBaseUrl || !config.marketAiApiKey) {
      return { status: "DISABLED", model: config.marketAiModel };
    }

    const snapshot = await this.getStrategy(options);
    if (snapshot.status === "BUILDING" && !snapshot.topVideos) return snapshot;

    const now = new Date();
    await this.strategyAnalyses.findOneAndUpdate(
      this.snapshotKey(scope),
      {
        $set: {
          status: "RUNNING",
          inputFingerprint: fingerprint,
          promptVersion: STRATEGY_AI_PROMPT_VERSION,
          model: config.marketAiModel,
          startedAt: now,
          queuedAt: now,
          updatedAt: now
        },
        $setOnInsert: { createdAt: now }
      },
      { upsert: true }
    );

    const aiBrief = await this.generateAiStrategyBrief(snapshot);
    if (aiBrief.status === "ERROR") {
      await this.strategyAnalyses.findOneAndUpdate(
        this.snapshotKey(scope),
        {
          $set: {
            status: "FAILED",
            error: aiBrief.error,
            inputFingerprint: fingerprint,
            promptVersion: STRATEGY_AI_PROMPT_VERSION,
            model: config.marketAiModel,
            finishedAt: new Date(),
            updatedAt: new Date()
          }
        },
        { upsert: true }
      );
      return { status: "FAILED", aiBrief };
    }

    await this.strategyAnalyses.findOneAndUpdate(
      this.snapshotKey(scope),
      {
        $set: {
          status: "COMPLETED",
          inputFingerprint: fingerprint,
          promptVersion: STRATEGY_AI_PROMPT_VERSION,
          model: config.marketAiModel,
          summary: aiBrief.summary,
          strategicAngle: aiBrief.strategicAngle,
          actions: Array.isArray(aiBrief.actions) ? aiBrief.actions.slice(0, 8) : [],
          risks: Array.isArray(aiBrief.risks) ? aiBrief.risks.slice(0, 8) : [],
          confidence: aiBrief.confidence,
          generatedAt: new Date(),
          finishedAt: new Date(),
          updatedAt: new Date()
        },
        $unset: { error: "" }
      },
      { upsert: true }
    );
    return { status: "COMPLETED", aiBrief };
  }

  private async resolveScope(options: StrategyOptions): Promise<StrategyScope> {
    const days = this.clampDays(options.days, 90, 365);
    const timezone = this.normalizeTimezone(options.timezone);
    const competitors = await this.competitors.find({ active: true }).select("username displayName").lean();
    const competitorUsernames = Array.from(new Set(
      competitors.map((competitor: any) => normalizeTikTokUsername(competitor.username ?? "")).filter(Boolean)
    )).sort();
    return { scopeType: SCOPE_TYPE, scopeKey: SCOPE_KEY, days, timezone, competitors, competitorUsernames };
  }

  private async computeFingerprint(scope: StrategyScope) {
    const filter = this.videoFilter(scope);
    const awemeIds = scope.competitorUsernames.length ? await this.videos.distinct("awemeId", filter) : [];
    const [latestVideo, latestComment, latestAnalysis, videosCount, commentsCount, leadsCount, analyzedVideosCount] = await Promise.all([
      this.videos.findOne(filter).sort({ crawledAt: -1, createTime: -1 }).select("crawledAt createTime").lean() as Promise<any>,
      this.comments.findOne({ awemeId: { $in: awemeIds } }).sort({ crawledAt: -1, createTime: -1 }).select("crawledAt createTime").lean() as Promise<any>,
      this.analyses.findOne({ awemeId: { $in: awemeIds } }).sort({ processedAt: -1 }).select("processedAt").lean() as Promise<any>,
      this.videos.countDocuments(filter),
      this.comments.countDocuments({ awemeId: { $in: awemeIds } }),
      this.comments.countDocuments({ awemeId: { $in: awemeIds }, isLead: true }),
      this.analyses.countDocuments({ awemeId: { $in: awemeIds } })
    ]);
    return createHash("sha256").update(JSON.stringify({
      scopeType: scope.scopeType,
      scopeKey: scope.scopeKey,
      days: scope.days,
      timezone: scope.timezone,
      competitors: scope.competitorUsernames,
      latestVideoAt: latestVideo?.crawledAt?.toISOString?.() ?? latestVideo?.createTime ?? "",
      latestCommentAt: latestComment?.crawledAt?.toISOString?.() ?? latestComment?.createTime ?? "",
      latestAnalysisAt: latestAnalysis?.processedAt?.toISOString?.() ?? "",
      videosCount,
      commentsCount,
      leadsCount,
      analyzedVideosCount,
      algorithmVersion: STRATEGY_ALGORITHM_VERSION
    })).digest("hex").slice(0, 16);
  }

  private async claimSnapshotLock(scope: StrategyScope) {
    const staleBefore = new Date(Date.now() - LOCK_TTL_MS);
    try {
      return await this.snapshots.findOneAndUpdate(
        {
          ...this.snapshotKey(scope),
          $or: [
            { status: { $ne: "BUILDING" } },
            { status: "BUILDING", buildStartedAt: { $lt: staleBefore } }
          ]
        },
        {
          $set: {
            status: "BUILDING",
            buildStartedAt: new Date(),
            algorithmVersion: STRATEGY_ALGORITHM_VERSION,
            updatedAt: new Date()
          },
          $setOnInsert: { createdAt: new Date() }
        },
        { upsert: true, new: true }
      );
    } catch (error: any) {
      if (error?.code === 11000) return undefined;
      throw error;
    }
  }

  private async buildStrategyPayload(scope: StrategyScope) {
    const filter = this.videoFilter(scope);
    const scopedAwemeIds = scope.competitorUsernames.length ? await this.videos.distinct("awemeId", filter) : [];
    const minViewsForEngagement = 100;
    const [topViews, recent, topEngagement, topComments, topLeadRows] = await Promise.all([
      this.videos.find(filter).sort({ playCount: -1 }).limit(500).lean(),
      this.videos.find(filter).sort({ createTime: -1, crawledAt: -1 }).limit(500).lean(),
      this.videos.find({ ...filter, playCount: { $gte: minViewsForEngagement } }).sort({ engagementRate: -1, playCount: -1 }).limit(500).lean(),
      this.videos.find(filter).sort({ commentCount: -1, playCount: -1 }).limit(500).lean(),
      this.comments.aggregate([
        { $match: { awemeId: { $in: scopedAwemeIds }, isLead: true } },
        { $group: { _id: "$awemeId", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 300 }
      ])
    ]);
    const topLeadAwemeIds = topLeadRows.map((item: any) => item._id).filter(Boolean);
    const topLeadVideos = topLeadAwemeIds.length ? await this.videos.find({ awemeId: { $in: topLeadAwemeIds } }).lean() : [];
    const videos = this.dedupeVideos([...topViews, ...recent, ...topEngagement, ...topComments, ...topLeadVideos]);
    const awemeIds = videos.map((video) => video.awemeId).filter(Boolean);

    const [analyses, commentCounts, leadCounts, intentCounts, sentimentCounts, scopedVideoCount] = await Promise.all([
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
        { $match: { awemeId: { $in: awemeIds }, isLead: true } },
        { $group: { _id: { $ifNull: ["$intent", "OTHER"] }, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 8 }
      ]),
      this.comments.aggregate([
        { $match: { awemeId: { $in: awemeIds } } },
        { $group: { _id: { $ifNull: ["$sentiment", "NEUTRAL"] }, count: { $sum: 1 } } }
      ]),
      this.videos.countDocuments(filter)
    ]);

    const analysisByAwemeId = new Map(analyses.map((analysis: any) => [analysis.awemeId, analysis]));
    const commentsByAwemeId = new Map(commentCounts.map((item: any) => [item._id, Number(item.count ?? 0)]));
    const leadsByAwemeId = new Map(leadCounts.map((item: any) => [item._id, Number(item.count ?? 0)]));
    const competitorByUsername = new Map(scope.competitors.map((competitor: any) => [normalizeTikTokUsername(competitor.username ?? ""), competitor]));
    const competitorBuckets = new Map<string, StrategyBucket>();
    const pillarBuckets = new Map<string, StrategyBucket>();
    const serviceBuckets = new Map<string, StrategyBucket>();
    const hashtagBuckets = new Map<string, any>();
    const goldenHourBuckets = new Map<number, any>();
    const riskVideos: any[] = [];

    for (const video of videos) {
      const analysis: any = analysisByAwemeId.get(video.awemeId);
      const comments = commentsByAwemeId.get(video.awemeId) ?? 0;
      const leads = leadsByAwemeId.get(video.awemeId) ?? 0;
      const views = Number(video.playCount ?? 0);
      const riskMentions = Array.isArray(analysis?.riskKeywords) ? analysis.riskKeywords.length : 0;
      const sample = this.shortText(video.desc ?? video.awemeId, 200);
      const common = { video, comments, leads, views, riskMentions, sample };
      const author = normalizeTikTokUsername(video.authorUsername ?? "unknown");

      this.addBucket(competitorBuckets, author, competitorByUsername.get(author)?.displayName || `@${author}`, common);
      const pillar = String(analysis?.contentPillar ?? "UNCLASSIFIED");
      this.addBucket(pillarBuckets, pillar, this.pillarLabel(pillar), common);
      const services = Array.isArray(analysis?.services) && analysis.services.length ? analysis.services : ["UNCLASSIFIED"];
      for (const service of services) this.addBucket(serviceBuckets, String(service), this.serviceLabel(String(service)), common);

      for (const rawTag of Array.isArray(video.hashtags) ? video.hashtags : []) {
        const tag = String(rawTag).toLowerCase();
        const bucket = hashtagBuckets.get(tag) ?? { key: tag, label: `#${tag}`, videos: 0, views: 0, engagementSum: 0, comments: 0, leads: 0, attribution: "multi_touch" };
        bucket.videos += 1;
        bucket.views += views;
        bucket.engagementSum += Number(video.engagementRate ?? 0);
        bucket.comments += comments;
        bucket.leads += leads;
        hashtagBuckets.set(tag, bucket);
      }

      if (video.createTime) {
        const hour = this.hourInTimezone(Number(video.createTime) * 1000, scope.timezone);
        const bucket = goldenHourBuckets.get(hour) ?? { hour, videos: 0, views: 0, engagementSum: 0, leads: 0, comments: 0 };
        bucket.videos += 1;
        bucket.views += views;
        bucket.engagementSum += Number(video.engagementRate ?? 0);
        bucket.comments += comments;
        bucket.leads += leads;
        goldenHourBuckets.set(hour, bucket);
      }

      if (riskMentions > 0) {
        riskVideos.push({
          awemeId: video.awemeId,
          authorUsername: video.authorUsername,
          desc: sample,
          playCount: views,
          riskKeywords: (analysis.riskKeywords ?? []).slice(0, 10)
        });
      }
    }

    const totalViews = videos.reduce((sum, video) => sum + Number(video.playCount ?? 0), 0);
    const totalComments = Array.from(commentsByAwemeId.values()).reduce((sum, count) => sum + count, 0);
    const totalLeads = Array.from(leadsByAwemeId.values()).reduce((sum, count) => sum + count, 0);
    const topCompetitors = this.bucketRows(competitorBuckets, totalViews).slice(0, 20);
    const contentPillars = this.bucketRows(pillarBuckets, totalViews).slice(0, 12);
    const serviceDemand = this.bucketRows(serviceBuckets, totalViews).map((row) => ({ ...row, attribution: "multi_touch" })).slice(0, 20);
    const topLeadIntents = intentCounts.map((item: any) => ({
      intent: item._id,
      label: this.intentLabel(item._id),
      count: Number(item.count ?? 0),
      share: this.ratio(Number(item.count ?? 0), totalLeads)
    }));
    const sentimentMix = sentimentCounts.map((item: any) => ({
      sentiment: item._id,
      count: Number(item.count ?? 0),
      share: this.ratio(Number(item.count ?? 0), totalComments)
    }));
    const recommendations = this.recommendations({
      totalVideos: videos.length,
      totalComments,
      totalLeads,
      topCompetitors,
      contentPillars,
      serviceDemand,
      topLeadIntents,
      riskVideos
    });

    const warnings: string[] = [];
    if (videos.length < 10) warnings.push("LOW_VIDEO_SAMPLE");
    if (totalComments < 100) warnings.push("LOW_COMMENT_SAMPLE");
    if (this.ratio(analyses.length, videos.length) < 0.8) warnings.push("LOW_ANALYSIS_COVERAGE");
    if (Array.from(goldenHourBuckets.values()).every((bucket: any) => bucket.videos < 5)) warnings.push("LOW_GOLDEN_HOUR_SAMPLE");

    return {
      generatedAt: new Date(),
      scope: this.responseScope(scope),
      dataCoverage: {
        competitors: scope.competitorUsernames.length,
        videos: scopedVideoCount,
        sampledVideos: videos.length,
        analyzedVideos: analyses.length,
        comments: totalComments,
        leadComments: totalLeads,
        analysisCoverage: this.ratio(analyses.length, videos.length),
        warnings
      },
      marketPosition: {
        totalViews,
        leader: topCompetitors[0] ?? null,
        shareOfVoice: topCompetitors
      },
      contentPillars,
      serviceDemand,
      hashtags: Array.from(hashtagBuckets.values())
        .map((bucket) => ({
          ...bucket,
          avgEngagementRate: this.ratio(bucket.engagementSum, bucket.videos),
          leadRate: calcLeadRate(bucket.leads, bucket.comments),
          leadsPerVideo: this.ratio(bucket.leads, bucket.videos)
        }))
        .sort((a, b) => (b.views + b.leads * 5000) - (a.views + a.leads * 5000))
        .slice(0, 50),
      goldenHours: this.goldenHourRows(goldenHourBuckets),
      audienceSignals: {
        leadRate: calcLeadRate(totalLeads, totalComments),
        topLeadIntents,
        sentimentMix
      },
      risks: riskVideos.sort((a, b) => b.playCount - a.playCount).slice(0, 20),
      opportunities: recommendations.opportunities,
      recommendedStrategy: recommendations.strategy,
      topVideos: [...videos]
        .sort((a, b) => Number(b.playCount ?? 0) - Number(a.playCount ?? 0))
        .slice(0, 20)
        .map((video) => ({
          awemeId: video.awemeId,
          authorUsername: video.authorUsername,
          desc: this.shortText(video.desc ?? video.awemeId, 200),
          playCount: Number(video.playCount ?? 0),
          engagementRate: Number(video.engagementRate ?? 0),
          leads: leadsByAwemeId.get(video.awemeId) ?? 0,
          pillar: analysisByAwemeId.get(video.awemeId)?.contentPillar ?? "UNCLASSIFIED"
        }))
    };
  }

  private videoFilter(scope: StrategyScope) {
    const sinceTimestamp = Math.floor((Date.now() - scope.days * 24 * 60 * 60 * 1000) / 1000);
    return {
      authorUsername: { $in: scope.competitorUsernames },
      $or: [{ createTime: { $gte: sinceTimestamp } }, { createTime: { $exists: false } }]
    };
  }

  private snapshotKey(scope: StrategyScope) {
    return { scopeType: scope.scopeType, scopeKey: scope.scopeKey, days: scope.days, timezone: scope.timezone };
  }

  private responseScope(scope: StrategyScope) {
    return {
      type: scope.scopeType,
      key: scope.scopeKey,
      days: scope.days,
      timezone: scope.timezone,
      competitors: scope.competitorUsernames
    };
  }

  private strategyResponse(payload: any, meta: { status: string; isStale: boolean; isBuilding?: boolean; error?: string; aiBrief?: any }) {
    return {
      status: meta.status,
      isStale: meta.isStale,
      ...(meta.isBuilding !== undefined ? { isBuilding: meta.isBuilding } : {}),
      ...(meta.error ? { error: meta.error } : {}),
      ...payload,
      aiBrief: meta.aiBrief
    };
  }

  private async cachedAiBrief(scope: StrategyScope, fingerprint: string) {
    const analysis: any = await this.strategyAnalyses.findOne(this.snapshotKey(scope)).lean();
    if (!analysis) return { status: "NOT_READY", model: config.marketAiModel };
    const brief = this.aiBriefPayload(analysis);
    if (analysis.inputFingerprint !== fingerprint && analysis.status === "COMPLETED") return { ...brief, status: "STALE" };
    return brief;
  }

  private aiBriefPayload(analysis: any) {
    return {
      status: analysis.status,
      model: analysis.model ?? config.marketAiModel,
      summary: analysis.summary,
      strategicAngle: analysis.strategicAngle,
      actions: analysis.actions ?? [],
      risks: analysis.risks ?? [],
      confidence: analysis.confidence,
      error: analysis.error,
      generatedAt: analysis.generatedAt,
      inputFingerprint: analysis.inputFingerprint
    };
  }

  private emptyCoverage(scope: StrategyScope) {
    return {
      competitors: scope.competitorUsernames.length,
      videos: 0,
      sampledVideos: 0,
      analyzedVideos: 0,
      comments: 0,
      leadComments: 0,
      analysisCoverage: 0,
      warnings: ["BUILDING"]
    };
  }

  private dedupeVideos(videos: any[]) {
    const byAwemeId = new Map<string, any>();
    for (const video of videos) {
      if (video?.awemeId && !byAwemeId.has(video.awemeId)) byAwemeId.set(video.awemeId, video);
    }
    return Array.from(byAwemeId.values());
  }

  private addBucket(buckets: Map<string, StrategyBucket>, key: string, label: string, item: any) {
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

  private bucketRows(buckets: Map<string, StrategyBucket>, totalViews: number) {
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
        leadsPerVideo: this.ratio(bucket.leads, bucket.videos),
        riskMentions: bucket.riskMentions,
        samples: bucket.samples
      }))
      .sort((a, b) => (b.views + b.leads * 5000) - (a.views + a.leads * 5000));
  }

  private goldenHourRows(buckets: Map<number, any>) {
    return Array.from({ length: 24 }, (_, hour) => {
      const bucket = buckets.get(hour) ?? { hour, videos: 0, views: 0, engagementSum: 0, comments: 0, leads: 0 };
      const avgViews = this.ratio(bucket.views, bucket.videos);
      const avgEngagementRate = this.ratio(bucket.engagementSum, bucket.videos);
      const leadsPerVideo = this.ratio(bucket.leads, bucket.videos);
      const reliable = bucket.videos >= 5;
      const score = avgEngagementRate * 100_000 + avgViews + leadsPerVideo * 5000;
      return {
        hour,
        label: `${String(hour).padStart(2, "0")}:00`,
        videos: bucket.videos,
        avgViews,
        avgEngagementRate,
        comments: bucket.comments,
        leads: bucket.leads,
        leadRate: calcLeadRate(bucket.leads, bucket.comments),
        leadsPerVideo,
        reliable,
        lowSample: !reliable,
        score
      };
    }).sort((a, b) => Number(b.reliable) - Number(a.reliable) || b.score - a.score);
  }

  private recommendations(input: any) {
    const opportunities: Array<{ title: string; rationale: string; action: string; confidence: "LOW" | "MEDIUM" | "HIGH" }> = [];
    const topPillar = input.contentPillars.find((item: any) => item.key !== "UNCLASSIFIED");
    const topService = input.serviceDemand.find((item: any) => item.key !== "UNCLASSIFIED");
    const topIntent = input.topLeadIntents[0];
    const leader = input.topCompetitors[0];
    const confidence = input.totalVideos >= 30 && input.totalComments >= 100 ? "HIGH" : input.totalVideos >= 10 ? "MEDIUM" : "LOW";

    if (topPillar) opportunities.push({
      title: `Tăng tỷ trọng pillar ${topPillar.label}`,
      rationale: `${topPillar.label} đang tạo ${this.percent(topPillar.shareOfViews)} view trong dữ liệu đã crawl.`,
      action: "Lên 3-5 concept cùng format hook/CTA tương tự, rồi test biến thể theo từng dịch vụ.",
      confidence
    });
    if (topService) opportunities.push({
      title: `Đẩy mạnh nhu cầu quanh ${topService.label}`,
      rationale: `${topService.label} có ${topService.leads} lead comment và ${this.compactNumber(topService.views)} view.`,
      action: "Tách riêng cụm nội dung awareness, proof, offer cho dịch vụ này để kéo người xem từ tò mò sang inbox/booking.",
      confidence
    });
    if (topIntent) opportunities.push({
      title: `Tối ưu funnel cho intent ${topIntent.label}`,
      rationale: `${topIntent.label} chiếm ${this.percent(topIntent.share)} trong lead comments.`,
      action: "Chuẩn bị câu trả lời nhanh, caption FAQ, pin comment và CTA rõ để giảm ma sát chuyển đổi.",
      confidence
    });
    if (leader && leader.shareOfViews > 0.45) opportunities.push({
      title: "Giảm phụ thuộc vào một đối thủ dẫn dắt",
      rationale: `${leader.label} đang chiếm ${this.percent(leader.shareOfViews)} share-of-views.`,
      action: "Crawl thêm 5-10 đối thủ cùng phân khúc và tìm khoảng trống content chưa bị họ chiếm.",
      confidence
    });
    if (input.riskVideos.length) opportunities.push({
      title: "Kiểm soát claim rủi ro trong nội dung chuyển đổi",
      rationale: `${input.riskVideos.length} video có keyword claim mạnh như cam kết, dứt điểm hoặc vĩnh viễn.`,
      action: "Chuyển claim tuyệt đối thành bằng chứng, điều kiện áp dụng, before/after có ngữ cảnh và disclaimer.",
      confidence
    });
    if (!opportunities.length) opportunities.push({
      title: "Cần thêm dữ liệu để kết luận chắc hơn",
      rationale: "Dataset hiện tại còn mỏng hoặc chưa có comment/analysis đủ rộng.",
      action: "Crawl thêm competitor, bật comment crawl và chạy analytics cho video mới trước khi chốt chiến lược.",
      confidence: "LOW"
    });

    return {
      opportunities,
      strategy: {
        positioning: topService
          ? `Tập trung định vị quanh ${topService.label}, dùng ${topPillar?.label ?? "pillar đang có traction"} làm format kéo attention và ${topIntent?.label ?? "lead intent nổi bật"} làm điểm chốt chuyển đổi.`
          : "Ưu tiên mở rộng dataset competitor và chuẩn hóa phân loại dịch vụ trước khi chọn định vị chính.",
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
                dataCoverage: strategyPayload.dataCoverage,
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
        return { status: "ERROR", model: config.marketAiModel, error: this.shortText(this.extractAiError(raw) || `HTTP ${response.status}`, 220) };
      }
      const content = this.extractAiContent(raw);
      const parsed = this.parseJsonObject(content);
      return {
        status: parsed ? "COMPLETED" : "TEXT_READY",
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

  private trimPayload(payload: any) {
    let trimmed = payload;
    if (Buffer.byteLength(JSON.stringify(trimmed), "utf8") <= MAX_SNAPSHOT_BYTES) return trimmed;
    trimmed = {
      ...trimmed,
      hashtags: trimmed.hashtags?.slice(0, 25) ?? [],
      risks: trimmed.risks?.slice(0, 10) ?? [],
      topVideos: trimmed.topVideos?.slice(0, 10) ?? [],
      contentPillars: (trimmed.contentPillars ?? []).map((row: any) => ({ ...row, samples: [] })),
      serviceDemand: (trimmed.serviceDemand ?? []).map((row: any) => ({ ...row, samples: [] })),
      marketPosition: {
        ...trimmed.marketPosition,
        shareOfVoice: (trimmed.marketPosition?.shareOfVoice ?? []).map((row: any) => ({ ...row, samples: [] }))
      }
    };
    return trimmed;
  }

  private normalizeTimezone(timezone?: string) {
    const value = timezone || config.defaultTimezone;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
      return value;
    } catch {
      return config.defaultTimezone;
    }
  }

  private clampDays(value: string | undefined, defaultValue: number, maxValue: number) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return defaultValue;
    return Math.min(Math.floor(parsed), maxValue);
  }

  private hourInTimezone(timestampMs: number, timezone: string) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", hour12: false }).formatToParts(new Date(timestampMs));
    const hour = Number(parts.find((item) => item.type === "hour")?.value ?? 0);
    return hour === 24 ? 0 : hour;
  }

  private ratio(numerator: number, denominator: number) {
    return denominator ? numerator / denominator : 0;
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
    return `${cleaned.slice(0, Math.max(0, maxLength - 3)).trim()}...`;
  }

  private pillarLabel(pillar: string) {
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

  private intentLabel(intent: string) {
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

  private serviceLabel(service: string) {
    return service === "UNCLASSIFIED" ? "Chưa rõ dịch vụ" : service;
  }

  private extractAiContent(raw: string) {
    const direct = this.parseJsonObject(raw);
    const directContent = direct?.choices?.[0]?.message?.content;
    if (typeof directContent === "string") return directContent.trim();
    return raw.trim();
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
}

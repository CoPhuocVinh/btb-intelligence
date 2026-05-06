import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { createHash } from "node:crypto";
import {
  calcEngagementRate,
  calcLeadRate,
  ChannelAnalyticsStatus,
  CHANNEL_ANALYTICS_PROMPT_VERSION
} from "@btb/shared";
import { config } from "./config";

const CHANNEL_ANALYTICS_SYSTEM_PROMPT = [
  "Bạn là TikTok competitor intelligence analyst chuyên phân tích kênh thẩm mỹ/spa Việt Nam.",
  "Chỉ dựa trên JSON data được cung cấp, KHÔNG bịa thêm số liệu.",
  "Nếu data ít, hãy ghi nhận LOW confidence thay vì đoán.",
  "",
  "Trả về JSON hợp lệ duy nhất với schema sau:",
  '{',
  '  "summary": "string — tóm tắt chiến lược 2-3 câu",',
  '  "positioning": "string — kênh đang định vị thế nào",',
  '  "audienceQuality": "string — chất lượng tệp khách",',
  '  "audienceQualityScore": "number 0-100",',
  '  "trendPotential": "string — có lên xu hướng không",',
  '  "trendPotentialScore": "number 0-100",',
  '  "leadQuality": "string — lead có chất lượng không",',
  '  "leadQualityScore": "number 0-100",',
  '  "contentClarity": "string — nội dung có rõ ngành/dịch vụ không",',
  '  "contentClarityScore": "number 0-100",',
  '  "competitiveThreatLevel": "LOW|MEDIUM|HIGH",',
  '  "contentStrengths": ["string"],',
  '  "contentWeaknesses": ["string"],',
  '  "serviceOpportunities": ["string"],',
  '  "leadQualityInsights": ["string"],',
  '  "thingsToCopy": ["string — nên học gì từ competitor này"],',
  '  "thingsToAvoid": ["string — nên tránh gì"],',
  '  "nextActions": ["string — opportunity cho mình"],',
  '  "recommendedStrategy": "string — chiến lược đề xuất",',
  '  "confidence": "LOW|MEDIUM|HIGH"',
  '}',
  "",
  "Viết tiếng Việt, súc tích, có thể hành động ngay."
].join("\n");

type BriefVideo = {
  awemeId: string;
  desc: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  er: number;
  pillar?: string;
  services?: string[];
  hashtags?: string[];
};

type ChannelBrief = {
  profile: {
    username: string;
    nickname?: string;
    followerCount: number;
    heartCount: number;
    videoCount: number;
    totalViews: number;
    avgEngagementRate: number;
    signature?: string;
  };
  topVideosByViews: BriefVideo[];
  topVideosByEngagement: BriefVideo[];
  recentVideos: BriefVideo[];
  hashtagTop: Array<{ tag: string; count: number; views: number }>;
  serviceDetected: Array<{ service: string; count: number; views: number }>;
  contentPillarDistribution: Array<{ pillar: string; count: number; share: number }>;
  commentSummary: {
    totalComments: number;
    totalLeads: number;
    leadRate: number;
    sentimentRatio: { positive: number; negative: number; neutral: number };
    topIntents: Array<{ intent: string; count: number }>;
    sampleLeadComments: string[];
    sampleGeneralComments: string[];
  };
  growthSnapshot?: {
    followers7d?: number;
    followers30d?: number;
    hearts7d?: number;
    hearts30d?: number;
  };
  channelTotals: {
    videos: number;
    comments: number;
    leads: number;
    analyzedVideos: number;
    latestVideoAt?: string;
    latestCommentAt?: string;
    latestAnalysisAt?: string;
  };
};

type AiCallResult =
  | { ok: true; data: Record<string, any> }
  | { ok: false; error: string; retryable: boolean };

type ChannelAnalyticsRunResult =
  | { status: "COMPLETED" }
  | { status: "SKIPPED"; reason: string };

@Injectable()
export class ChannelAnalyticsService {
  constructor(
    @InjectModel("TikTokProfile") private readonly profiles: Model<any>,
    @InjectModel("TikTokProfileSnapshot") private readonly snapshots: Model<any>,
    @InjectModel("TikTokVideo") private readonly videos: Model<any>,
    @InjectModel("TikTokComment") private readonly comments: Model<any>,
    @InjectModel("TikTokVideoAnalysis") private readonly analyses: Model<any>,
    @InjectModel("TikTokChannelAnalysis") private readonly channelAnalyses: Model<any>
  ) {}

  async runChannelAnalytics(username: string, force = false, request?: { runId?: string; taskId?: string; attempt?: number }): Promise<ChannelAnalyticsRunResult> {
    const fingerprint = await this.computeFingerprint(username);
    const requestRunId = request?.runId;
    const existing: any = await this.channelAnalyses.findOne({ username }).lean();

    if (requestRunId && existing?.requestRunId && existing.requestRunId !== requestRunId) {
      console.warn(`[ChannelAnalytics] Skipped username=${username} reason=stale_request currentRunId=${existing.requestRunId} taskRunId=${requestRunId}`);
      return { status: "SKIPPED", reason: "stale_request" };
    }

    if (!force) {
      if (existing?.inputFingerprint === fingerprint && existing?.status === ChannelAnalyticsStatus.COMPLETED) {
        console.log(`[ChannelAnalytics] Skipped username=${username} reason=fingerprint_unchanged`);
        return { status: "SKIPPED", reason: "fingerprint_unchanged" };
      }
    }

    const runningDoc = await this.channelAnalyses.findOneAndUpdate(
      requestRunId ? { username, requestRunId } : { username },
      {
        $set: {
          status: ChannelAnalyticsStatus.RUNNING,
          startedAt: new Date(),
          attempt: request?.attempt ?? existing?.attempt,
          requestRunId: requestRunId ?? existing?.requestRunId,
          requestTaskId: request?.taskId ?? existing?.requestTaskId,
          inputFingerprint: fingerprint,
          promptVersion: CHANNEL_ANALYTICS_PROMPT_VERSION,
          updatedAt: new Date()
        }
      },
      { new: true, upsert: !requestRunId }
    );
    if (!runningDoc) {
      console.warn(`[ChannelAnalytics] Skipped username=${username} reason=request_not_current runId=${requestRunId ?? "-"}`);
      return { status: "SKIPPED", reason: "request_not_current" };
    }

    const brief = await this.buildChannelBrief(username);
    const dataCoverage = {
      videos: brief.channelTotals.videos,
      sampledVideos: new Set([
        ...brief.topVideosByViews,
        ...brief.topVideosByEngagement,
        ...brief.recentVideos
      ].map((video) => video.awemeId)).size,
      comments: brief.channelTotals.comments,
      leads: brief.channelTotals.leads,
      analyzedVideos: brief.channelTotals.analyzedVideos,
      hashtags: brief.hashtagTop.length,
      services: brief.serviceDetected.length,
      latestVideoAt: brief.channelTotals.latestVideoAt,
      latestCommentAt: brief.channelTotals.latestCommentAt,
      latestAnalysisAt: brief.channelTotals.latestAnalysisAt
    };

    const aiResult = await this.callAi(brief);
    const lastErrorKind = aiResult.ok ? undefined : aiResult.retryable ? "channel_analytics_retryable" : "channel_analytics_permanent";

    if (!aiResult.ok) {
      await this.channelAnalyses.findOneAndUpdate(
        requestRunId ? { username, requestRunId } : { username },
        {
          $set: {
            status: ChannelAnalyticsStatus.FAILED,
            error: aiResult.error,
            lastErrorKind,
            inputFingerprint: fingerprint,
            promptVersion: CHANNEL_ANALYTICS_PROMPT_VERSION,
            dataCoverage,
            finishedAt: new Date(),
            updatedAt: new Date()
          }
        },
        { upsert: !requestRunId }
      );
      console.error(`[ChannelAnalytics] Failed username=${username} retryable=${aiResult.retryable} reason=${aiResult.error}`);
      if (aiResult.retryable) throw new Error(`channel_analytics_retryable: ${aiResult.error}`);
      throw new Error(`channel_analytics_permanent: ${aiResult.error}`);
    }
    const output = aiResult.data;

    const completedDoc = await this.channelAnalyses.findOneAndUpdate(
      requestRunId ? { username, requestRunId } : { username },
      {
        $set: {
          status: ChannelAnalyticsStatus.COMPLETED,
          summary: output.summary,
          positioning: output.positioning,
          audienceQuality: output.audienceQuality,
          audienceQualityScore: this.clampScore(output.audienceQualityScore),
          trendPotential: output.trendPotential,
          trendPotentialScore: this.clampScore(output.trendPotentialScore),
          leadQuality: output.leadQuality,
          leadQualityScore: this.clampScore(output.leadQualityScore),
          contentClarity: output.contentClarity,
          contentClarityScore: this.clampScore(output.contentClarityScore),
          competitiveThreatLevel: this.clampThreatLevel(output.competitiveThreatLevel),
          contentStrengths: this.clampArray(output.contentStrengths, 8),
          contentWeaknesses: this.clampArray(output.contentWeaknesses, 8),
          serviceOpportunities: this.clampArray(output.serviceOpportunities, 8),
          leadQualityInsights: this.clampArray(output.leadQualityInsights, 8),
          thingsToCopy: this.clampArray(output.thingsToCopy, 8),
          thingsToAvoid: this.clampArray(output.thingsToAvoid, 8),
          nextActions: this.clampArray(output.nextActions, 8),
          recommendedStrategy: typeof output.recommendedStrategy === "string" ? output.recommendedStrategy.slice(0, 1000) : undefined,
          confidence: this.clampConfidence(output.confidence),
          dataCoverage,
          inputFingerprint: fingerprint,
          promptVersion: CHANNEL_ANALYTICS_PROMPT_VERSION,
          model: config.marketAiModel,
          finishedAt: new Date(),
          generatedAt: new Date(),
          updatedAt: new Date()
        },
        $unset: { error: "", lastErrorKind: "" }
      },
      { new: true, upsert: !requestRunId }
    );
    if (!completedDoc) {
      console.warn(`[ChannelAnalytics] Skipped username=${username} reason=request_changed_after_ai runId=${requestRunId ?? "-"}`);
      return { status: "SKIPPED", reason: "request_changed_after_ai" };
    }
    console.log(`[ChannelAnalytics] Completed username=${username} fingerprint=${fingerprint} model=${config.marketAiModel}`);
    return { status: "COMPLETED" };
  }

  async computeFingerprint(username: string): Promise<string> {
    const awemeIds = await this.videos.distinct("awemeId", { authorUsername: username });
    const [profileDoc, latestSnapshot, latestVideo, latestComment, latestAnalysis, videosCount, commentsCount, leadsCount, analyzedVideosCount] = await Promise.all([
      this.profiles.findOne({ username }).select("crawledStats").lean() as Promise<any>,
      this.snapshots.findOne({ username }).sort({ snapshotAt: -1 }).select("snapshotAt").lean() as Promise<any>,
      this.videos.findOne({ authorUsername: username }).sort({ crawledAt: -1, createTime: -1 }).select("crawledAt createTime").lean() as Promise<any>,
      this.comments.findOne({ awemeId: { $in: awemeIds } }).sort({ crawledAt: -1, createTime: -1 }).select("crawledAt createTime").lean() as Promise<any>,
      this.analyses.findOne({ awemeId: { $in: awemeIds } }).sort({ processedAt: -1 }).select("processedAt").lean() as Promise<any>,
      this.videos.countDocuments({ authorUsername: username }),
      this.comments.countDocuments({ awemeId: { $in: awemeIds } }),
      this.comments.countDocuments({ isLead: true, awemeId: { $in: awemeIds } }),
      this.analyses.countDocuments({ awemeId: { $in: awemeIds } })
    ]);
    const stats: any = profileDoc?.crawledStats ?? {};
    const snapshot: any = latestSnapshot;
    const fp = {
      latestSnapshotAt: snapshot?.snapshotAt?.toISOString?.() ?? "",
      latestVideoCrawledAt: stats.lastVideoCrawledAt?.toISOString?.() ?? "",
      latestVideoAt: latestVideo?.crawledAt?.toISOString?.() ?? latestVideo?.createTime ?? "",
      latestCommentCrawledAt: stats.lastCommentCrawledAt?.toISOString?.() ?? "",
      latestCommentAt: latestComment?.crawledAt?.toISOString?.() ?? latestComment?.createTime ?? "",
      latestAnalysisAt: latestAnalysis?.processedAt?.toISOString?.() ?? "",
      videosCount,
      commentsCount,
      leadsCount,
      analyzedVideosCount,
      promptVersion: CHANNEL_ANALYTICS_PROMPT_VERSION
    };
    return createHash("sha256").update(JSON.stringify(fp)).digest("hex").slice(0, 16);
  }

  private async buildChannelBrief(username: string): Promise<ChannelBrief> {
    const minViewsForEngagement = 100;
    const [profile, latestSnapshot, channelAwemeIds, topVideosRaw, recentVideosRaw, topEngagementRaw, topCommentRaw, growthSnapshot] = await Promise.all([
      this.profiles.findOne({ username }).lean() as Promise<any>,
      this.snapshots.findOne({ username }).sort({ snapshotAt: -1 }).lean() as Promise<any>,
      this.videos.distinct("awemeId", { authorUsername: username }),
      this.videos.find({ authorUsername: username }).sort({ playCount: -1 }).limit(200).lean(),
      this.videos.find({ authorUsername: username }).sort({ createTime: -1, crawledAt: -1 }).limit(100).lean(),
      this.videos.find({ authorUsername: username, playCount: { $gte: minViewsForEngagement } }).sort({ engagementRate: -1, playCount: -1 }).limit(100).lean(),
      this.videos.find({ authorUsername: username }).sort({ commentCount: -1, playCount: -1 }).limit(100).lean(),
      this.computeGrowthSnapshot(username)
    ]);

    const stats = profile?.crawledStats ?? {};
    const videoByAwemeId = new Map<string, any>();
    for (const video of [...topVideosRaw, ...recentVideosRaw, ...topEngagementRaw, ...topCommentRaw] as any[]) {
      if (video?.awemeId) videoByAwemeId.set(video.awemeId, video);
    }
    const allVideos = Array.from(videoByAwemeId.values());
    const awemeIds = allVideos.map((video: any) => video.awemeId);
    const [
      analyses,
      channelCommentAgg,
      sentimentAgg,
      intentAgg,
      leadSamples,
      generalSamples,
      latestVideo,
      latestComment,
      latestAnalysis,
      analyzedVideosCount
    ] = await Promise.all([
      this.analyses.find({ awemeId: { $in: awemeIds } }).lean(),
      this.comments.aggregate([
        { $match: { awemeId: { $in: channelAwemeIds } } },
        { $group: { _id: null, total: { $sum: 1 }, leads: { $sum: { $cond: ["$isLead", 1, 0] } } } }
      ]),
      this.comments.aggregate([
        { $match: { awemeId: { $in: channelAwemeIds } } },
        { $group: { _id: { $ifNull: ["$sentiment", "NEUTRAL"] }, count: { $sum: 1 } } }
      ]),
      this.comments.aggregate([
        { $match: { awemeId: { $in: channelAwemeIds }, isLead: true } },
        { $group: { _id: { $ifNull: ["$intent", "OTHER"] }, count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 8 }
      ]),
      this.comments.find({ awemeId: { $in: awemeIds }, isLead: true })
        .sort({ leadScore: -1 }).limit(50).select("text").lean(),
      this.comments.find({ awemeId: { $in: awemeIds }, isLead: { $ne: true }, isReply: false })
        .sort({ diggCount: -1 }).limit(50).select("text").lean(),
      this.videos.findOne({ authorUsername: username }).sort({ crawledAt: -1, createTime: -1 }).select("crawledAt createTime").lean(),
      this.comments.findOne({ awemeId: { $in: channelAwemeIds } }).sort({ crawledAt: -1, createTime: -1 }).select("crawledAt createTime").lean(),
      this.analyses.findOne({ awemeId: { $in: channelAwemeIds } }).sort({ processedAt: -1 }).select("processedAt").lean(),
      this.analyses.countDocuments({ awemeId: { $in: channelAwemeIds } })
    ]);

    const analysisByAwemeId = new Map(analyses.map((analysis: any) => [analysis.awemeId, analysis]));
    const toBriefVideo = (video: any): BriefVideo => {
      const analysis: any = analysisByAwemeId.get(video.awemeId);
      return {
        awemeId: video.awemeId,
        desc: (video.desc ?? "").slice(0, 200),
        views: Number(video.playCount ?? 0),
        likes: Number(video.diggCount ?? 0),
        comments: Number(video.commentCount ?? 0),
        shares: Number(video.shareCount ?? 0),
        er: Number(video.engagementRate ?? calcEngagementRate(video)),
        pillar: analysis?.contentPillar,
        services: Array.isArray(analysis?.services) ? analysis.services : undefined,
        hashtags: Array.isArray(video.hashtags) && video.hashtags.length ? video.hashtags.slice(0, 10) : undefined
      };
    };

    // Top videos by views (already sorted)
    const topVideosByViews = topVideosRaw.slice(0, 20).map(toBriefVideo);

    // Top videos by engagement use an explicit low-but-real view threshold to avoid tiny denominators.
    const engagementSource = topEngagementRaw.length ? topEngagementRaw : [...allVideos].sort((a: any, b: any) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0));
    const topVideosByEngagement = engagementSource.slice(0, 20).map(toBriefVideo);

    // Recent videos are fetched independently so low-view new content is not hidden by top-view sampling.
    const recentVideos = recentVideosRaw.slice(0, 30).map(toBriefVideo);

    // Hashtag distribution
    const hashtagBuckets = new Map<string, { count: number; views: number }>();
    for (const video of allVideos) {
      const tags = Array.isArray((video as any).hashtags) ? (video as any).hashtags : [];
      for (const tag of tags) {
        const lower = String(tag).toLowerCase();
        const bucket = hashtagBuckets.get(lower) ?? { count: 0, views: 0 };
        bucket.count += 1;
        bucket.views += Number((video as any).playCount ?? 0);
        hashtagBuckets.set(lower, bucket);
      }
    }
    const hashtagTop = Array.from(hashtagBuckets.entries())
      .map(([tag, bucket]) => ({ tag, ...bucket }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 20);

    // Service distribution
    const serviceBuckets = new Map<string, { count: number; views: number }>();
    for (const analysis of analyses) {
      const services = Array.isArray((analysis as any).services) ? (analysis as any).services : [];
      for (const service of services) {
        const bucket = serviceBuckets.get(service) ?? { count: 0, views: 0 };
        bucket.count += 1;
        const video: any = videoByAwemeId.get((analysis as any).awemeId);
        bucket.views += Number(video?.playCount ?? 0);
        serviceBuckets.set(service, bucket);
      }
    }
    const serviceDetected = Array.from(serviceBuckets.entries())
      .map(([service, bucket]) => ({ service, ...bucket }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 15);

    // Pillar distribution
    const pillarBuckets = new Map<string, number>();
    for (const analysis of analyses) {
      const pillar = (analysis as any).contentPillar ?? "OTHER";
      pillarBuckets.set(pillar, (pillarBuckets.get(pillar) ?? 0) + 1);
    }
    const totalAnalyzed = analyses.length || 1;
    const contentPillarDistribution = Array.from(pillarBuckets.entries())
      .map(([pillar, count]) => ({ pillar, count, share: count / totalAnalyzed }))
      .sort((a, b) => b.count - a.count);

    // Comment summary
    const commentRow: any = channelCommentAgg[0] ?? { total: 0, leads: 0 };
    const latestVideoDoc: any = latestVideo;
    const latestCommentDoc: any = latestComment;
    const latestAnalysisDoc: any = latestAnalysis;
    const sentimentMap: Record<string, number> = {};
    for (const item of sentimentAgg) sentimentMap[(item as any)._id] = Number((item as any).count ?? 0);
    const topIntents = intentAgg.map((item: any) => ({ intent: item._id, count: Number(item.count ?? 0) }));

    return {
      profile: {
        username,
        nickname: profile?.nickname,
        followerCount: Number(latestSnapshot?.followerCount ?? 0),
        heartCount: Number(latestSnapshot?.heartCount ?? 0),
        videoCount: Number(latestSnapshot?.videoCount ?? allVideos.length),
        totalViews: Number(stats.totalViews ?? 0),
        avgEngagementRate: Number(stats.avgEngagementRate ?? 0),
        signature: profile?.signature?.slice(0, 200)
      },
      topVideosByViews,
      topVideosByEngagement,
      recentVideos,
      hashtagTop,
      serviceDetected,
      contentPillarDistribution,
      commentSummary: {
        totalComments: commentRow.total,
        totalLeads: commentRow.leads,
        leadRate: calcLeadRate(commentRow.leads, commentRow.total),
        sentimentRatio: {
          positive: sentimentMap.POSITIVE ?? 0,
          negative: sentimentMap.NEGATIVE ?? 0,
          neutral: sentimentMap.NEUTRAL ?? 0
        },
        topIntents,
        sampleLeadComments: leadSamples.map((comment: any) => (comment.text ?? "").slice(0, 200)),
        sampleGeneralComments: generalSamples.map((comment: any) => (comment.text ?? "").slice(0, 200))
      },
      growthSnapshot,
      channelTotals: {
        videos: channelAwemeIds.length,
        comments: Number(commentRow.total ?? 0),
        leads: Number(commentRow.leads ?? 0),
        analyzedVideos: Number(analyzedVideosCount ?? 0),
        latestVideoAt: latestVideoDoc?.crawledAt?.toISOString?.() ?? (latestVideoDoc?.createTime ? String(latestVideoDoc.createTime) : undefined),
        latestCommentAt: latestCommentDoc?.crawledAt?.toISOString?.() ?? (latestCommentDoc?.createTime ? String(latestCommentDoc.createTime) : undefined),
        latestAnalysisAt: latestAnalysisDoc?.processedAt?.toISOString?.()
      }
    };
  }

  private async computeGrowthSnapshot(username: string) {
    const [latestRaw, sevenAgoRaw, thirtyAgoRaw] = await Promise.all([
      this.snapshots.findOne({ username }).sort({ snapshotAt: -1 }).lean(),
      this.snapshots.findOne({ username, snapshotAt: { $lte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } }).sort({ snapshotAt: -1 }).lean(),
      this.snapshots.findOne({ username, snapshotAt: { $lte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } }).sort({ snapshotAt: -1 }).lean()
    ]);
    const latest: any = latestRaw;
    const sevenAgo: any = sevenAgoRaw;
    const thirtyAgo: any = thirtyAgoRaw;
    if (!latest) return undefined;
    return {
      followers7d: sevenAgo ? Number(latest.followerCount ?? 0) - Number(sevenAgo.followerCount ?? 0) : undefined,
      followers30d: thirtyAgo ? Number(latest.followerCount ?? 0) - Number(thirtyAgo.followerCount ?? 0) : undefined,
      hearts7d: sevenAgo ? Number(latest.heartCount ?? 0) - Number(sevenAgo.heartCount ?? 0) : undefined,
      hearts30d: thirtyAgo ? Number(latest.heartCount ?? 0) - Number(thirtyAgo.heartCount ?? 0) : undefined
    };
  }

  private async callAi(brief: ChannelBrief): Promise<AiCallResult> {
    if (!config.marketAiBaseUrl || !config.marketAiApiKey) {
      console.warn("[ChannelAnalytics] AI not configured, skipping");
      return { ok: false, retryable: false, error: "AI service is not configured" };
    }

    // Truncate brief to stay within token budget
    const briefJson = this.truncateBrief(brief);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);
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
            { role: "system", content: CHANNEL_ANALYTICS_SYSTEM_PROMPT },
            { role: "user", content: briefJson }
          ],
          temperature: 0.2,
          max_tokens: 1500,
          stream: false
        })
      });
      if (!response.ok) {
        const errorText = await response.text().catch(() => "");
        console.error(`[ChannelAnalytics] AI HTTP ${response.status}: ${errorText.slice(0, 300)}`);
        return {
          ok: false,
          retryable: response.status === 408 || response.status === 429 || response.status >= 500,
          error: `AI HTTP ${response.status}: ${errorText.slice(0, 300) || response.statusText}`
        };
      }
      const payload = await response.json().catch(() => undefined);
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== "string") return { ok: false, retryable: true, error: "AI returned no message content" };
      const parsed = this.parseJson(content);
      if (!parsed) return { ok: false, retryable: true, error: "AI returned invalid JSON" };
      return { ok: true, data: parsed };
    } catch (error: any) {
      const message = error?.name === "AbortError" ? "AI request timeout" : error?.message ?? String(error);
      console.error(`[ChannelAnalytics] AI error: ${message}`);
      return { ok: false, retryable: true, error: message };
    } finally {
      clearTimeout(timeout);
    }
  }

  private truncateBrief(brief: ChannelBrief): string {
    // Target: ≤12K chars (~4000 tokens)
    const maxChars = 12000;
    let json = JSON.stringify(brief);
    if (json.length <= maxChars) return json;

    // Progressively trim
    brief.commentSummary.sampleGeneralComments = brief.commentSummary.sampleGeneralComments.slice(0, 20);
    brief.commentSummary.sampleLeadComments = brief.commentSummary.sampleLeadComments.slice(0, 20);
    json = JSON.stringify(brief);
    if (json.length <= maxChars) return json;

    brief.recentVideos = brief.recentVideos.slice(0, 15);
    brief.topVideosByEngagement = brief.topVideosByEngagement.slice(0, 10);
    brief.topVideosByViews = brief.topVideosByViews.slice(0, 10);
    brief.commentSummary.sampleLeadComments = brief.commentSummary.sampleLeadComments.slice(0, 10);
    brief.commentSummary.sampleGeneralComments = brief.commentSummary.sampleGeneralComments.slice(0, 10);
    json = JSON.stringify(brief);
    if (json.length <= maxChars) return json;

    // Last resort: strip samples entirely
    brief.commentSummary.sampleLeadComments = brief.commentSummary.sampleLeadComments.slice(0, 5);
    brief.commentSummary.sampleGeneralComments = [];
    brief.recentVideos = brief.recentVideos.slice(0, 10);
    return JSON.stringify(brief);
  }

  private parseJson(value: string): Record<string, any> | undefined {
    const cleaned = value.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      if (start < 0 || end <= start) return undefined;
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return undefined;
      }
    }
  }

  private clampScore(value: unknown): number {
    if (typeof value === "string") {
      const match = value.match(/\d+/);
      if (match) return Math.max(0, Math.min(100, Math.round(Number(match[0]))));
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.min(100, Math.round(parsed)));
  }

  private clampArray(value: unknown, max: number): string[] {
    if (!Array.isArray(value)) return [];
    return value
      .filter((item) => typeof item === "string" && item.trim())
      .map((item) => String(item).slice(0, 500))
      .slice(0, max);
  }

  private clampConfidence(value: unknown): string {
    const upper = String(value ?? "").toUpperCase();
    return ["LOW", "MEDIUM", "HIGH"].includes(upper) ? upper : "LOW";
  }

  private clampThreatLevel(value: unknown): string {
    const upper = String(value ?? "").toUpperCase();
    return ["LOW", "MEDIUM", "HIGH"].includes(upper) ? upper : "MEDIUM";
  }
}

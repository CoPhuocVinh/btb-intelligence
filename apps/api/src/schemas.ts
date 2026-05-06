import { Schema } from "mongoose";

export const UserSchema = new Schema({
  username: { type: String, required: true, unique: true, index: true },
  passwordHash: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

export const CompetitorSchema = new Schema({
  username: { type: String, required: true, unique: true, index: true },
  displayName: String,
  note: String,
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

export const TikTokProfileSchema = new Schema({
  username: { type: String, required: true, unique: true, index: true },
  secUid: String,
  uid: String,
  nickname: String,
  avatar: String,
  signature: String,
  verified: Boolean,
  crawledStats: {
    videosCrawled: { type: Number, default: 0 },
    commentsCrawled: { type: Number, default: 0 },
    repliesCrawled: { type: Number, default: 0 },
    leadComments: { type: Number, default: 0 },
    videosDownloaded: { type: Number, default: 0 },
    totalViews: { type: Number, default: 0 },
    totalEngagementRate: { type: Number, default: 0 },
    avgEngagementRate: { type: Number, default: 0 },
    lastVideoCrawledAt: Date,
    lastCommentCrawledAt: Date,
    updatedAt: Date
  },
  raw: Schema.Types.Mixed,
  crawledAt: Date
});

export const TikTokProfileSnapshotSchema = new Schema({
  username: { type: String, required: true, index: true },
  secUid: String,
  followerCount: Number,
  followingCount: Number,
  heartCount: Number,
  videoCount: Number,
  snapshotAt: { type: Date, default: Date.now, index: true }
});
TikTokProfileSnapshotSchema.index({ username: 1, snapshotAt: 1 });

export const TikTokVideoSchema = new Schema({
  awemeId: { type: String, required: true, unique: true, index: true },
  authorUsername: { type: String, index: true },
  authorSecUid: String,
  desc: String,
  createTime: Number,
  playCount: Number,
  diggCount: Number,
  commentCount: Number,
  shareCount: Number,
  collectCount: Number,
  duration: Number,
  coverUrl: String,
  playAddr: String,
  videoLocalPath: String,
  videoDownloadStatus: { type: String, index: true },
  videoDownloadError: String,
  videoDownloadedAt: Date,
  videoBytes: Number,
  downloadUrl: String,
  lastMonitorCommentRefreshAt: Date,
  lastMonitorCommentCount: Number,
  hashtags: [String],
  engagementRate: Number,
  isAnalyzed: { type: Boolean, default: false, index: true },
  analyzedAt: Date,
  raw: Schema.Types.Mixed,
  crawledAt: Date
});

export const TikTokCommentSchema = new Schema({
  cid: { type: String, required: true, unique: true, index: true },
  awemeId: { type: String, required: true, index: true },
  parentCommentId: String,
  rootCommentId: { type: String, index: true },
  isReply: { type: Boolean, default: false, index: true },
  text: String,
  createTime: Number,
  diggCount: Number,
  replyCommentTotal: Number,
  threadId: String,
  userUid: String,
  userSecUid: String,
  userUniqueId: String,
  userNickname: String,
  sentiment: String,
  intent: String,
  isLead: { type: Boolean, default: false, index: true },
  leadScore: { type: Number, default: 0, index: true },
  authorReplied: { type: Boolean, default: false, index: true },
  firstAuthorReplyAt: Number,
  responseTimeSeconds: Number,
  repliesCrawledAt: Date,
  isAnalyzed: { type: Boolean, default: false, index: true },
  analyzedAt: Date,
  raw: Schema.Types.Mixed,
  crawledAt: Date
});
TikTokCommentSchema.index({ awemeId: 1, isReply: 1, _id: -1 });
TikTokCommentSchema.index({ rootCommentId: 1, isReply: 1, _id: 1 });

export const TikTokVideoAnalysisSchema = new Schema({
  awemeId: { type: String, required: true, unique: true, index: true },
  contentPillar: String,
  services: [String],
  promotionDetected: Boolean,
  riskKeywords: [String],
  hookText: String,
  ctaType: String,
  scriptKeywords: [String],
  scriptSummary: String,
  insightSource: String,
  classificationSource: String,
  transcriptStatus: String,
  aiSummary: String,
  confidence: Number,
  processedAt: Date
});

export const TikTokCrawlJobSchema = new Schema({
  jobId: { type: String, required: true, unique: true, index: true },
  username: { type: String, required: true, index: true },
  status: { type: String, required: true, index: true },
  input: Schema.Types.Mixed,
  stats: Schema.Types.Mixed,
  attempts: { type: Number, default: 0 },
  maxAttempts: Number,
  retryReason: String,
  failedAt: Date,
  error: String,
  startedAt: Date,
  finishedAt: Date,
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now }
});

const progressBucketSchema = {
  total: { type: Number, default: 0 },
  completed: { type: Number, default: 0 },
  failed: { type: Number, default: 0 },
  skipped: { type: Number, default: 0 }
};

export const TikTokCrawlRunSchema = new Schema({
  runId: { type: String, required: true, unique: true, index: true },
  username: { type: String, required: true, index: true },
  status: { type: String, required: true, index: true },
  input: Schema.Types.Mixed,
  progress: {
    profile: progressBucketSchema,
    videos: progressBucketSchema,
    comments: progressBucketSchema,
    downloads: progressBucketSchema,
    analytics: progressBucketSchema
  },
  error: String,
  startedAt: Date,
  finishedAt: Date,
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
  expireAt: Date
});
TikTokCrawlRunSchema.index({ username: 1, createdAt: -1 });
TikTokCrawlRunSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const TikTokCrawlTaskSchema = new Schema({
  taskId: { type: String, required: true, unique: true, index: true },
  runId: { type: String, required: true, index: true },
  username: { type: String, required: true, index: true },
  type: { type: String, required: true, index: true },
  status: { type: String, required: true, index: true },
  awemeId: { type: String, index: true },
  cid: { type: String, index: true },
  input: Schema.Types.Mixed,
  stats: Schema.Types.Mixed,
  attempt: { type: Number, default: 0 },
  maxAttempts: Number,
  error: String,
  retryReason: String,
  videoDoneCounted: Boolean,
  queuedAt: Date,
  startedAt: Date,
  finishedAt: Date,
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now },
  expireAt: Date
});
TikTokCrawlTaskSchema.index({ runId: 1, type: 1, status: 1 });
TikTokCrawlTaskSchema.index({ runId: 1, awemeId: 1 });
TikTokCrawlTaskSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const TikTokMonitorSchema = new Schema({
  username: { type: String, required: true, unique: true, index: true },
  enabled: { type: Boolean, default: true, index: true },
  status: { type: String, required: true, index: true },
  cadenceMinutes: Number,
  bootstrapDepth: String,
  bootstrapVideoLimit: Number,
  refreshVideoLimit: Number,
  maxVideosSafetyLimit: Number,
  monitorCommentRefreshWindowDays: Number,
  monitorMaxSampleCommentsPerVideo: Number,
  commentRefreshThreshold: Number,
  commentRefreshCadenceMinutes: Number,
  profileId: String,
  proxyUrl: String,
  proxyUrlMasked: String,
  crawlCommentsForNewVideos: Boolean,
  downloadNewVideos: Boolean,
  analyzeNewVideos: Boolean,
  baselineRunId: String,
  baselineAt: Date,
  lastRunId: String,
  lastRunAt: Date,
  nextRunAt: Date,
  lastStatus: String,
  lastError: String,
  consecutiveFailures: { type: Number, default: 0 },
  lockedAt: Date,
  lockedBy: String,
  createdAt: { type: Date, default: Date.now, index: true },
  updatedAt: { type: Date, default: Date.now }
});
TikTokMonitorSchema.index({ enabled: 1, status: 1, nextRunAt: 1 });
TikTokMonitorSchema.index({ lockedAt: 1 });

export const TikTokVideoSnapshotSchema = new Schema({
  awemeId: { type: String, required: true, index: true },
  username: { type: String, required: true, index: true },
  snapshotDate: { type: String, required: true, index: true },
  snapshotAt: { type: Date, default: Date.now, index: true },
  expireAt: Date,
  sourceRunId: String,
  sourceMode: String,
  playCount: Number,
  diggCount: Number,
  commentCount: Number,
  shareCount: Number,
  collectCount: Number,
  engagementRate: Number,
  deltaPlayCount: Number,
  deltaDiggCount: Number,
  deltaCommentCount: Number,
  deltaShareCount: Number,
  deltaCollectCount: Number,
  isSignificantChange: { type: Boolean, default: true }
});
TikTokVideoSnapshotSchema.index({ awemeId: 1, snapshotDate: 1 }, { unique: true });
TikTokVideoSnapshotSchema.index({ awemeId: 1, snapshotAt: -1 });
TikTokVideoSnapshotSchema.index({ username: 1, snapshotAt: -1 });
TikTokVideoSnapshotSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const TikTokSessionSchema = new Schema({
  profileId: { type: String, required: true, unique: true, index: true },
  username: String,
  userDataDir: String,
  status: { type: String, required: true, index: true },
  lastUsedAt: Date,
  proxyUrlMasked: String,
  updatedAt: { type: Date, default: Date.now }
});

export const TikTokChannelAnalysisSchema = new Schema({
  username: { type: String, required: true, unique: true, index: true },
  status: { type: String, required: true, index: true },

  // AI output — structured JSON fields
  summary: String,
  positioning: String,
  audienceQuality: String,
  audienceQualityScore: Number,
  trendPotential: String,
  trendPotentialScore: Number,
  leadQuality: String,
  leadQualityScore: Number,
  contentClarity: String,
  contentClarityScore: Number,
  competitiveThreatLevel: String,
  contentStrengths: [String],
  contentWeaknesses: [String],
  serviceOpportunities: [String],
  leadQualityInsights: [String],
  thingsToCopy: [String],
  thingsToAvoid: [String],
  nextActions: [String],
  recommendedStrategy: String,

  // Metadata
  confidence: String,
  dataCoverage: Schema.Types.Mixed,
  inputFingerprint: String,
  promptVersion: String,
  model: String,
  error: String,
  requestRunId: String,
  requestTaskId: String,
  queuedAt: Date,
  startedAt: Date,
  finishedAt: Date,
  attempt: Number,
  lastErrorKind: String,
  generatedAt: Date,
  staleReason: String,
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

export const TikTokStrategySnapshotSchema = new Schema({
  scopeType: { type: String, required: true, index: true },
  scopeKey: { type: String, required: true, index: true },
  days: { type: Number, required: true, index: true },
  timezone: { type: String, required: true, index: true },
  inputFingerprint: { type: String, index: true },
  algorithmVersion: String,
  status: { type: String, required: true, index: true },
  payload: Schema.Types.Mixed,
  dataCoverage: Schema.Types.Mixed,
  error: String,
  buildStartedAt: Date,
  generatedAt: Date,
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});
TikTokStrategySnapshotSchema.index({ scopeType: 1, scopeKey: 1, days: 1, timezone: 1 }, { unique: true });
TikTokStrategySnapshotSchema.index({ status: 1, updatedAt: -1 });

export const TikTokStrategyAnalysisSchema = new Schema({
  scopeType: { type: String, required: true, index: true },
  scopeKey: { type: String, required: true, index: true },
  days: { type: Number, required: true, index: true },
  timezone: { type: String, required: true, index: true },
  status: { type: String, required: true, index: true },
  inputFingerprint: { type: String, index: true },
  promptVersion: String,
  model: String,
  summary: String,
  strategicAngle: String,
  actions: [String],
  risks: [String],
  confidence: String,
  error: String,
  queuedAt: Date,
  startedAt: Date,
  finishedAt: Date,
  generatedAt: Date,
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});
TikTokStrategyAnalysisSchema.index({ scopeType: 1, scopeKey: 1, days: 1, timezone: 1 }, { unique: true });
TikTokStrategyAnalysisSchema.index({ status: 1, updatedAt: -1 });

export enum ContentPillar {
  EXPERTISE = "EXPERTISE",
  RESULT = "RESULT",
  ENTERTAINMENT = "ENTERTAINMENT",
  CONVERSION = "CONVERSION",
  OTHER = "OTHER"
}

export enum CommentIntent {
  PRICE = "PRICE",
  ADDRESS = "ADDRESS",
  CONSULTING = "CONSULTING",
  BOOKING = "BOOKING",
  COMPLAINT = "COMPLAINT",
  PRAISE = "PRAISE",
  SPAM = "SPAM",
  OTHER = "OTHER"
}

export enum Sentiment {
  POSITIVE = "POSITIVE",
  NEGATIVE = "NEGATIVE",
  NEUTRAL = "NEUTRAL"
}

export enum CtaType {
  INBOX = "INBOX",
  BOOKING = "BOOKING",
  COMMENT = "COMMENT",
  CALL = "CALL",
  VISIT = "VISIT",
  NONE = "NONE"
}

export enum ClassificationSource {
  RULE = "RULE",
  AI = "AI"
}

export enum CrawlJobStatus {
  PENDING = "PENDING",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
  CAPTCHA_BLOCKED = "CAPTCHA_BLOCKED"
}

export enum CrawlRunStatus {
  PENDING = "PENDING",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  PARTIAL_FAILED = "PARTIAL_FAILED",
  FAILED = "FAILED"
}

export enum CrawlTaskStatus {
  PENDING = "PENDING",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED",
  SKIPPED = "SKIPPED"
}

export enum CrawlTaskType {
  PROFILE_DISCOVERY = "PROFILE_DISCOVERY",
  VIDEO_COMMENTS = "VIDEO_COMMENTS",
  VIDEO_DOWNLOAD = "VIDEO_DOWNLOAD",
  VIDEO_ANALYTICS = "VIDEO_ANALYTICS",
  COMMENT_ANALYTICS_BATCH = "COMMENT_ANALYTICS_BATCH",
  CHANNEL_ANALYTICS = "CHANNEL_ANALYTICS"
}

export enum CrawlMode {
  QUICK = "QUICK",
  FULL_PROFILE = "FULL_PROFILE",
  MONITOR_BOOTSTRAP = "MONITOR_BOOTSTRAP",
  MONITOR_REFRESH = "MONITOR_REFRESH"
}

export enum MonitorBootstrapDepth {
  RECENT = "RECENT",
  CUSTOM = "CUSTOM",
  FULL = "FULL"
}

export enum MonitorStatus {
  PENDING_BOOTSTRAP = "PENDING_BOOTSTRAP",
  BOOTSTRAPPING = "BOOTSTRAPPING",
  ACTIVE = "ACTIVE",
  PAUSED = "PAUSED",
  PAUSED_BY_SYSTEM = "PAUSED_BY_SYSTEM",
  ERROR = "ERROR"
}

export enum SessionStatus {
  FREE = "FREE",
  BUSY = "BUSY",
  STALE = "STALE",
  BLOCKED = "BLOCKED"
}

export enum ChannelAnalyticsStatus {
  PENDING = "PENDING",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  FAILED = "FAILED"
}

export const CHANNEL_ANALYTICS_PROMPT_VERSION = "v1";

export type TikTokProfile = {
  username: string;
  secUid?: string;
  uid?: string;
  nickname?: string;
  avatar?: string;
  signature?: string;
  verified?: boolean;
  followerCount?: number;
  followingCount?: number;
  heartCount?: number;
  videoCount?: number;
  raw?: unknown;
};

export type TikTokVideo = {
  awemeId: string;
  authorUsername: string;
  authorSecUid?: string;
  desc?: string;
  createTime?: number;
  playCount?: number;
  diggCount?: number;
  commentCount?: number;
  shareCount?: number;
  collectCount?: number;
  duration?: number;
  coverUrl?: string;
  playAddr?: string;
  videoLocalPath?: string;
  videoDownloadStatus?: "PENDING" | "DOWNLOADED" | "FAILED" | "NO_URL" | "SKIPPED";
  videoDownloadError?: string;
  videoDownloadedAt?: Date;
  videoBytes?: number;
  hashtags?: string[];
  raw?: unknown;
};

export type TikTokComment = {
  cid: string;
  awemeId: string;
  parentCommentId?: string | null;
  rootCommentId?: string | null;
  isReply?: boolean;
  text: string;
  createTime?: number;
  diggCount?: number;
  replyCommentTotal?: number;
  threadId?: string;
  userUid?: string;
  userSecUid?: string;
  userUniqueId?: string;
  userNickname?: string;
  authorReplied?: boolean;
  firstAuthorReplyAt?: number;
  responseTimeSeconds?: number;
  repliesCrawledAt?: Date;
  raw?: unknown;
};

export type TikTokCommentListResponse = {
  comments?: unknown[];
  cursor?: number | string;
  has_more?: boolean | number;
  total?: number;
  status_code?: number;
  status_msg?: string;
};

export type ParsedCommentList = {
  comments: TikTokComment[];
  cursor?: number | string;
  hasMore: boolean;
  total?: number;
};

export type ScriptInsight = {
  hookText?: string;
  ctaType: CtaType;
  scriptKeywords: string[];
  scriptSummary?: string;
  insightSource: "CAPTION";
  transcriptStatus: "NOT_CONFIGURED";
};

export type CrawlQueueEnvelope = {
  runId: string;
  taskId: string;
  type: CrawlTaskType;
  username: string;
  awemeId?: string;
  cid?: string;
  input?: Record<string, unknown>;
  attempt?: number;
  maxAttempts?: number;
  lastError?: string;
  retryReason?: string;
};

export const SERVICE_KEYWORDS = [
  "trị nám",
  "tri nam",
  "cắt mí",
  "cat mi",
  "nâng mũi",
  "nang mui",
  "tiêm filler",
  "filler",
  "botox",
  "căng chỉ",
  "cang chi",
  "trẻ hóa",
  "tre hoa",
  "giảm béo",
  "giam beo",
  "hút mỡ",
  "hut mo",
  "phun xăm",
  "phun moi",
  "phun may",
  "laser",
  "tắm trắng"
];

const SERVICE_KEYWORD_GROUPS: Array<{ label: string; aliases: string[] }> = [
  { label: "trị nám", aliases: ["trị nám", "tri nam"] },
  { label: "cắt mí", aliases: ["cắt mí", "cat mi"] },
  { label: "nâng mũi", aliases: ["nâng mũi", "nang mui"] },
  { label: "tiêm filler", aliases: ["tiêm filler", "filler"] },
  { label: "botox", aliases: ["botox"] },
  { label: "căng chỉ", aliases: ["căng chỉ", "cang chi"] },
  { label: "trẻ hóa", aliases: ["trẻ hóa", "tre hoa"] },
  { label: "giảm béo", aliases: ["giảm béo", "giam beo"] },
  { label: "hút mỡ", aliases: ["hút mỡ", "hut mo"] },
  { label: "phun xăm", aliases: ["phun xăm", "phun moi", "phun may"] },
  { label: "laser", aliases: ["laser"] },
  { label: "tắm trắng", aliases: ["tắm trắng", "tam trang"] }
];

export const LEAD_KEYWORDS = [
  "giá",
  "bao nhiêu",
  "inbox",
  "ib",
  "tư vấn",
  "địa chỉ",
  "ở đâu",
  "chi nhánh",
  "mình muốn làm",
  "có đau không",
  "liệu trình"
];

export const PROMOTION_KEYWORDS = ["khuyến mãi", "ưu đãi", "sale", "giảm giá", "combo", "chỉ từ"];
export const RISK_KEYWORDS = ["cam kết 100%", "trị dứt điểm", "khỏi hoàn toàn", "đảm bảo khỏi", "vĩnh viễn"];

export function calcEngagementRate(video: Pick<TikTokVideo, "playCount" | "diggCount" | "commentCount" | "shareCount">): number {
  if (!video.playCount) return 0;
  return ((video.diggCount ?? 0) + (video.commentCount ?? 0) + (video.shareCount ?? 0)) / video.playCount;
}

export function calcLeadRate(leadComments: number, totalComments: number): number {
  return totalComments > 0 ? leadComments / totalComments : 0;
}

export function calcCommentRate(commentCount: number, playCount: number): number {
  return playCount > 0 ? commentCount / playCount : 0;
}

export function normalizeTikTokUsername(username: string): string {
  return username.trim().replace(/^@+/, "").replace(/\/+$/, "");
}

export async function buildCrawlTaskId(input: {
  runId: string;
  type: CrawlTaskType | string;
  awemeId?: string;
  cid?: string;
  username?: string;
  stableKey?: string;
}): Promise<string> {
  const entityKey = [
    input.awemeId,
    input.cid,
    input.username,
    input.stableKey,
    "none"
  ].map((value) => String(value ?? "").trim()).find(Boolean) ?? "none";
  const key = [input.runId, input.type, entityKey].map((value) => String(value).trim()).join(":");
  if (typeof globalThis.crypto?.subtle !== "undefined") {
    const bytes = new TextEncoder().encode(key);
    const digest = await globalThis.crypto.subtle.digest("SHA-1", bytes);
    return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return fallbackHash(key);
}

function fallbackHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return `fallback-${(hash >>> 0).toString(16)}`;
}

export function extractHashtags(text = ""): string[] {
  return Array.from(new Set(Array.from(text.matchAll(/#([\p{L}\p{N}_]+)/gu)).map((match) => match[1].toLowerCase())));
}

export function extractServices(text = ""): string[] {
  const normalized = normalizeSearchText(text);
  return SERVICE_KEYWORD_GROUPS
    .filter((group) => group.aliases.some((keyword) => normalized.includes(normalizeSearchText(keyword))))
    .map((group) => group.label);
}

export function detectPromotion(text = ""): boolean {
  const normalized = text.toLowerCase();
  return PROMOTION_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

export function detectRiskKeywords(text = ""): string[] {
  const normalized = text.toLowerCase();
  return RISK_KEYWORDS.filter((keyword) => normalized.includes(keyword));
}

export function detectLead(text = ""): boolean {
  const normalized = normalizeSearchText(text);
  return LEAD_KEYWORDS.some((keyword) => normalized.includes(normalizeSearchText(keyword)));
}

export function detectCtaType(text = ""): CtaType {
  const normalized = text.toLowerCase();
  if (["inbox", " ib", "ib ", "nhắn tin", "dm"].some((keyword) => normalized.includes(keyword))) return CtaType.INBOX;
  if (["đặt lịch", "book", "lịch hẹn", "đăng ký"].some((keyword) => normalized.includes(keyword))) return CtaType.BOOKING;
  if (["comment", "bình luận", "cmt"].some((keyword) => normalized.includes(keyword))) return CtaType.COMMENT;
  if (["gọi", "hotline", "call", "sđt", "sdt"].some((keyword) => normalized.includes(keyword))) return CtaType.CALL;
  if (["địa chỉ", "chi nhánh", "ghé", "đến spa", "đến viện"].some((keyword) => normalized.includes(keyword))) return CtaType.VISIT;
  return CtaType.NONE;
}

export function classifyCommentIntent(text = ""): CommentIntent {
  const normalized = normalizeSearchText(text);
  if (/(gia|bao nhieu|nhieu tien|chi phi|price)/u.test(normalized)) return CommentIntent.PRICE;
  if (/(dia chi|o dau|chi nhanh|cho nao|map)/u.test(normalized)) return CommentIntent.ADDRESS;
  if (/(tu van|inbox| ib | ib$|^ib |lieu trinh|co dau khong|bac si tu van)/u.test(normalized)) return CommentIntent.CONSULTING;
  if (/(dat lich|book|lich hen|minh muon lam|dang ky|giu slot)/u.test(normalized)) return CommentIntent.BOOKING;
  if (/(te|dau|hong|lua|khong hieu qua|bi loi|bien chung|sung|nhiem trung|bao hanh)/u.test(normalized)) return CommentIntent.COMPLAINT;
  if (/(dep|ung|tot|xinh|hai long|ok qua|tu nhien|me qua|xin gia via)/u.test(normalized)) return CommentIntent.PRAISE;
  if (/(follow|spam|http|zalo\.me|kiem tien|nhan qua|link bio)/u.test(normalized)) return CommentIntent.SPAM;
  return CommentIntent.OTHER;
}

export function classifySentiment(text = ""): Sentiment {
  const normalized = normalizeSearchText(text);
  if (/(dep|ung|tot|xinh|hai long|ok|thich|tuyet|tu nhien|co tam|nhe nhang|dang tien)/u.test(normalized)) return Sentiment.POSITIVE;
  if (/(te|dau|hong|lua|khong hieu qua|xau|buc|che|so|bien chung|sung|le ch|tham hoa|that vong)/u.test(normalized)) return Sentiment.NEGATIVE;
  return Sentiment.NEUTRAL;
}

export function classifyContentPillar(text = ""): ContentPillar {
  const normalized = normalizeSearchText(text);
  if (/(bac si|chuyen gia|giai dap|kien thuc|tu van|su that)/u.test(normalized)) return ContentPillar.EXPERTISE;
  if (/(before|after|truoc sau|feedback|review|ket qua|khach hang)/u.test(normalized)) return ContentPillar.RESULT;
  if (/(trend|hau truong|nhay|vui|team|nhan vien)/u.test(normalized)) return ContentPillar.ENTERTAINMENT;
  if (/(gia|khuyen mai|uu dai|sale|livestream|inbox|combo|chi tu)/u.test(normalized)) return ContentPillar.CONVERSION;
  return ContentPillar.OTHER;
}

export function calculateLeadScore(text = ""): number {
  const normalized = normalizeSearchText(text);
  const intent = classifyCommentIntent(text);
  let score = detectLead(text) ? 35 : 0;
  if (intent === CommentIntent.PRICE) score += 25;
  if (intent === CommentIntent.ADDRESS) score += 22;
  if (intent === CommentIntent.CONSULTING) score += 20;
  if (intent === CommentIntent.BOOKING) score += 30;
  if (/(minh muon lam|dat lich|book|dang ky|tu van cho minh|inbox|ib)/u.test(normalized)) score += 18;
  if (/(hom nay|ngay mai|cuoi tuan|gap|sdt|so dien thoai|hotline)/u.test(normalized)) score += 12;
  if (intent === CommentIntent.COMPLAINT) score -= 15;
  if (intent === CommentIntent.SPAM) score -= 40;
  return clampScore(score);
}

export function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 0)));
}

export function normalizeSearchText(text = ""): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, ""));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function parseTikTokCommentList(payload: TikTokCommentListResponse | undefined | null, fallbackAwemeId?: string): ParsedCommentList {
  const comments = Array.isArray(payload?.comments) ? payload.comments : [];
  return {
    comments: comments.flatMap((raw) => {
      const item = objectValue(raw);
      const user = objectValue(item.user);
      const cid = stringValue(item.cid);
      const awemeId = stringValue(item.aweme_id) ?? fallbackAwemeId;
      const text = stringValue(item.text) ?? "";
      if (!cid || !awemeId) return [];
      return [{
        cid,
        awemeId,
        parentCommentId: stringValue(item.reply_id) ?? null,
        rootCommentId: stringValue(item.reply_id) ?? null,
        isReply: Boolean(item.reply_id),
        text,
        createTime: numberValue(item.create_time),
        diggCount: numberValue(item.digg_count),
        replyCommentTotal: numberValue(item.reply_comment_total),
        threadId: stringValue(item.thread_id),
        userUid: stringValue(user.uid),
        userSecUid: stringValue(user.sec_uid),
        userUniqueId: stringValue(user.unique_id),
        userNickname: stringValue(user.nickname),
        raw
      }];
    }),
    cursor: payload?.cursor,
    hasMore: payload?.has_more === true || payload?.has_more === 1,
    total: payload?.total
  };
}

export function parseTikTokCommentReplies(payload: TikTokCommentListResponse, awemeId: string, rootCommentId: string): ParsedCommentList {
  const parsed = parseTikTokCommentList(payload, awemeId);
  return {
    ...parsed,
    comments: parsed.comments.map((comment) => ({
      ...comment,
      awemeId,
      parentCommentId: rootCommentId,
      rootCommentId,
      isReply: true
    }))
  };
}

export function parseTikTokProfileFromUnknown(value: unknown, fallbackUsername?: string): TikTokProfile | undefined {
  const candidates: TikTokProfile[] = [];
  const visit = (node: unknown, depth: number) => {
    if (!node || depth > 8) return;
    if (Array.isArray(node)) {
      for (const item of node.slice(0, 80)) visit(item, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const user = objectValue(record.user);
    const author = objectValue(record.author);
    const stats = objectValue(record.stats);
    const statsV2 = objectValue(record.statsV2);
    const authorStats = objectValue(record.authorStats);
    const candidateSources = [record, user, author];

    for (const source of candidateSources) {
      const username = stringValue(source.uniqueId) ?? stringValue(source.unique_id) ?? stringValue(source.uniqueID) ?? fallbackUsername;
      const secUid = stringValue(source.secUid) ?? stringValue(source.sec_uid);
      const uid = stringValue(source.id) ?? stringValue(source.uid);
      const nickname = stringValue(source.nickname) ?? stringValue(source.nickName);
      const signature = stringValue(source.signature) ?? stringValue(source.bio);
      const avatar = firstString([
        source.avatarLarger,
        source.avatarMedium,
        source.avatarThumb,
        source.avatar_larger,
        source.avatar_medium,
        source.avatar_thumb
      ]);
      const followerCount = firstNumber([source.followerCount, source.follower_count, stats.followerCount, stats.follower_count, statsV2.followerCount, authorStats.followerCount]);
      const followingCount = firstNumber([source.followingCount, source.following_count, stats.followingCount, stats.following_count, statsV2.followingCount, authorStats.followingCount]);
      const heartCount = firstNumber([source.heartCount, source.heart_count, source.heart, stats.heartCount, stats.heart_count, statsV2.heartCount, authorStats.heartCount]);
      const videoCount = firstNumber([source.videoCount, source.video_count, stats.videoCount, stats.video_count, statsV2.videoCount, authorStats.videoCount]);
      const hasIdentity = Boolean(username || secUid || uid || nickname);
      const hasMetrics = [followerCount, followingCount, heartCount, videoCount].some((item) => item !== undefined);
      if (hasIdentity && (hasMetrics || source === user || source === author)) {
        candidates.push({
          username: username ? normalizeTikTokUsername(username) : fallbackUsername ?? "",
          secUid,
          uid,
          nickname,
          avatar,
          signature,
          verified: typeof source.verified === "boolean" ? source.verified : undefined,
          followerCount,
          followingCount,
          heartCount,
          videoCount
        });
      }
    }

    for (const item of Object.values(record).slice(0, 180)) visit(item, depth + 1);
  };
  visit(value, 0);
  return mergeTikTokProfiles(candidates).find((profile) => profile.username || fallbackUsername);
}

export function mergeTikTokProfiles(profiles: Array<TikTokProfile | undefined>): TikTokProfile[] {
  const merged = new Map<string, TikTokProfile>();
  for (const profile of profiles) {
    if (!profile) continue;
    const key = profile.username || profile.secUid || profile.uid;
    if (!key) continue;
    const current = merged.get(key) ?? { username: profile.username };
    merged.set(key, {
      ...current,
      ...definedOnly(profile),
      followerCount: profile.followerCount ?? current.followerCount,
      followingCount: profile.followingCount ?? current.followingCount,
      heartCount: profile.heartCount ?? current.heartCount,
      videoCount: profile.videoCount ?? current.videoCount
    });
  }
  return Array.from(merged.values());
}

export function buildScriptInsight(text = "", hashtags: string[] = []): ScriptInsight {
  const normalizedText = `${text} ${hashtags.map((tag) => `#${tag}`).join(" ")}`.trim();
  const hookText = firstCaptionLine(text);
  const ctaType = detectCtaType(normalizedText);
  const scriptKeywords = Array.from(new Set([
    ...extractServices(normalizedText),
    ...PROMOTION_KEYWORDS.filter((keyword) => normalizedText.toLowerCase().includes(keyword)),
    ...detectRiskKeywords(normalizedText),
    ...LEAD_KEYWORDS.filter((keyword) => normalizedText.toLowerCase().includes(keyword))
  ]));
  const scriptSummary = buildScriptSummary(scriptKeywords, ctaType);
  return {
    hookText,
    ctaType,
    scriptKeywords,
    scriptSummary,
    insightSource: "CAPTION",
    transcriptStatus: "NOT_CONFIGURED"
  };
}

function firstString(values: unknown[]): string | undefined {
  for (const value of values) {
    const direct = stringValue(value);
    if (direct) return direct;
    const record = objectValue(value);
    const url = stringValue(record.url) ?? (Array.isArray(record.urlList) ? stringValue(record.urlList[0]) : undefined);
    if (url) return url;
  }
  return undefined;
}

function firstNumber(values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = numberValue(value);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function definedOnly<T extends Record<string, unknown>>(record: T): Partial<T> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined && value !== "")) as Partial<T>;
}

function firstCaptionLine(text = ""): string | undefined {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  const sentenceEnd = cleaned.search(/[.!?。！？\n]/u);
  const raw = sentenceEnd > 0 ? cleaned.slice(0, sentenceEnd) : cleaned;
  return raw.slice(0, 160);
}

function buildScriptSummary(keywords: string[], ctaType: CtaType): string | undefined {
  if (!keywords.length && ctaType === CtaType.NONE) return undefined;
  const focus = keywords.length ? `Caption tập trung vào ${keywords.slice(0, 3).join(", ")}` : "Caption chưa có keyword dịch vụ nổi bật";
  return ctaType === CtaType.NONE ? focus : `${focus} và CTA ${ctaType.toLowerCase()}`;
}

"use client";

import { ContentPillar } from "@btb/shared";
import { useEffect, useMemo, useState } from "react";
import { DashboardShell } from "../dashboard-shell";
import { API_URL, apiFetch, getToken } from "../../lib/api";
import {
  AlertTriangle,
  Bookmark,
  Calendar,
  Download,
  ExternalLink,
  Eye,
  FileVideo,
  Hash,
  Heart,
  Loader2,
  MessageCircle,
  MessageSquareReply,
  Play,
  Share2,
  ShieldAlert,
  Sparkles,
  Tags,
  TrendingUp,
  X
} from "lucide-react";

type VideoDetail = {
  video: any;
  analysis: any | null;
  commentStats: any;
  commentsPreview: VideoComment[];
  nextCursor?: string;
  hasMoreComments: boolean;
};

type VideoComment = {
  _id: string;
  cid: string;
  text: string;
  userNickname?: string;
  userUniqueId?: string;
  createTime?: number;
  diggCount?: number;
  intent?: string;
  sentiment?: string;
  isLead?: boolean;
  authorReplied?: boolean;
  responseTimeSeconds?: number;
  repliesCrawledAt?: string;
  replies?: VideoComment[];
  replyStats?: {
    total: number;
    hasMoreReplies: boolean;
    nextCursor?: string;
  };
};

export default function VideosPage() {
  const [items, setItems] = useState<any[]>([]);
  const [pillar, setPillar] = useState("");
  const [service, setService] = useState("");
  const [services, setServices] = useState<any[]>([]);
  const [sort, setSort] = useState("playCount");
  const [loading, setLoading] = useState(true);
  const [selectedAwemeId, setSelectedAwemeId] = useState<string | null>(null);
  const [detail, setDetail] = useState<VideoDetail | null>(null);
  const [comments, setComments] = useState<VideoComment[]>([]);
  const [commentsNextCursor, setCommentsNextCursor] = useState<string | undefined>();
  const [commentsHasMore, setCommentsHasMore] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [commentsLoadingMore, setCommentsLoadingMore] = useState(false);
  const [replyLoadingByRootId, setReplyLoadingByRootId] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ sort });
    if (pillar) params.set("pillar", pillar);
    if (service) params.set("service", service);
    apiFetch<any[]>(`/dashboard/videos?${params}`)
      .then(data => {
        setItems(data);
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setLoading(false);
      });
  }, [pillar, service, sort]);

  useEffect(() => {
    apiFetch<any[]>("/dashboard/content/services").then(setServices).catch(console.error);
  }, []);

  useEffect(() => {
    if (!selectedAwemeId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeModal();
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [selectedAwemeId]);

  const token = getToken();
  const videoSrc = useMemo(() => {
    if (!detail?.video?.hasLocalFile || !token) return undefined;
    return `${API_URL}/videos/${detail.video.awemeId}/file?token=${encodeURIComponent(token)}`;
  }, [detail?.video?.awemeId, detail?.video?.hasLocalFile, token]);

  async function openVideo(awemeId: string) {
    setSelectedAwemeId(awemeId);
    setDetail(null);
    setComments([]);
    setCommentsNextCursor(undefined);
    setCommentsHasMore(false);
    setDetailError(null);
    setReplyLoadingByRootId({});
    setDetailLoading(true);
    try {
      const data = await apiFetch<VideoDetail>(`/dashboard/videos/${awemeId}`);
      setDetail(data);
      setComments(data.commentsPreview ?? []);
      setCommentsNextCursor(data.nextCursor);
      setCommentsHasMore(data.hasMoreComments);
    } catch (error: any) {
      setDetailError(error?.message ?? String(error));
    } finally {
      setDetailLoading(false);
    }
  }

  function closeModal() {
    setSelectedAwemeId(null);
    setDetail(null);
    setComments([]);
    setCommentsNextCursor(undefined);
    setCommentsHasMore(false);
    setDetailError(null);
    setReplyLoadingByRootId({});
  }

  async function loadMoreComments() {
    if (!selectedAwemeId || !commentsHasMore || commentsLoadingMore) return;
    setCommentsLoadingMore(true);
    try {
      const params = new URLSearchParams({ limit: "20" });
      if (commentsNextCursor) params.set("cursor", commentsNextCursor);
      const data = await apiFetch<{ comments: VideoComment[]; nextCursor?: string; hasMore: boolean }>(
        `/dashboard/videos/${selectedAwemeId}/comments?${params}`
      );
      setComments(current => [...current, ...data.comments]);
      setCommentsNextCursor(data.nextCursor);
      setCommentsHasMore(data.hasMore);
    } finally {
      setCommentsLoadingMore(false);
    }
  }

  async function loadMoreReplies(root: VideoComment) {
    const cursor = root.replyStats?.nextCursor;
    if (!root.replyStats?.hasMoreReplies || replyLoadingByRootId[root.cid]) return;
    setReplyLoadingByRootId(current => ({ ...current, [root.cid]: true }));
    try {
      const params = new URLSearchParams({ limit: "10" });
      if (cursor) params.set("cursor", cursor);
      const data = await apiFetch<{ replies: VideoComment[]; nextCursor?: string; hasMore: boolean }>(
        `/dashboard/comments/${root.cid}/replies?${params}`
      );
      setComments(current => current.map(comment => {
        if (comment.cid !== root.cid) return comment;
        return {
          ...comment,
          replies: [...(comment.replies ?? []), ...data.replies],
          replyStats: {
            total: comment.replyStats?.total ?? data.replies.length,
            hasMoreReplies: data.hasMore,
            nextCursor: data.nextCursor
          }
        };
      }));
    } finally {
      setReplyLoadingByRootId(current => ({ ...current, [root.cid]: false }));
    }
  }

  async function downloadVideo(awemeId: string) {
    const token = getToken();
    const response = await fetch(`${API_URL}/videos/${awemeId}/file`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!response.ok) throw new Error(await response.text());
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${awemeId}.mp4`;
    anchor.click();
    window.URL.revokeObjectURL(url);
  }

  const formatNum = (num?: number) => {
    if (!num) return "0";
    if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
    if (num >= 1000) return (num / 1000).toFixed(1) + "K";
    return num.toString();
  };

  const formatBytes = (bytes?: number) => {
    if (!bytes) return "-";
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.round(bytes / 1024)} KB`;
  };

  const formatDate = (seconds?: number) => {
    if (!seconds) return "-";
    return new Date(seconds * 1000).toLocaleString();
  };

  const formatDuration = (value?: number) => {
    if (!value) return "Video";
    const seconds = value > 1000 ? Math.floor(value / 1000) : Math.floor(value);
    return `${seconds}s`;
  };

  const percent = (value?: number) => `${(Number(value || 0) * 100).toFixed(1)}%`;

  return (
    <DashboardShell title="Video Library">
      <div className="card" style={{ marginBottom: 32, padding: "16px 24px", display: "flex", gap: 20, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Tags size={18} className="muted" />
          <select className="input" value={pillar} onChange={(e) => setPillar(e.target.value)} style={{ width: 200 }}>
            <option value="">All Content Pillars</option>
            {Object.values(ContentPillar).map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>

        <div style={{ width: 1, height: 24, background: "var(--panel-border)" }}></div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Hash size={18} className="muted" />
          <select className="input" value={service} onChange={(e) => setService(e.target.value)} style={{ width: 200 }}>
            <option value="">All Services</option>
            {services.filter((item) => item.key !== "UNCLASSIFIED").map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </div>

        <div style={{ width: 1, height: 24, background: "var(--panel-border)" }}></div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <TrendingUp size={18} className="muted" />
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value)} style={{ width: 200 }}>
            <option value="playCount">Highest Views</option>
            <option value="engagementRate">Top Engagement Rate</option>
            <option value="commentCount">Most Comments</option>
            <option value="createTime">Newest First</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: "center", padding: "60px 0", color: "var(--muted)" }}>
          <div className="loading-spinner" style={{ width: 40, height: 40, border: "3px solid var(--panel-border)", borderTopColor: "var(--accent)", borderRadius: "50%", animation: "spin 1s linear infinite", margin: "0 auto 16px" }}></div>
          <p>Loading video library...</p>
        </div>
      ) : items.length === 0 ? (
        <div className="card" style={{ textAlign: "center", padding: "60px 20px" }}>
          <FileVideo size={48} className="muted" style={{ margin: "0 auto 16px", opacity: 0.5 }} />
          <h3 style={{ fontSize: 20, margin: "0 0 8px" }}>No videos found</h3>
          <p className="muted" style={{ margin: 0 }}>Try adjusting your filters or crawl more data.</p>
        </div>
      ) : (
        <div className="grid video-grid">
          {items.map((video) => (
            <button key={video.awemeId} className="card video-card-button" onClick={() => openVideo(video.awemeId)}>
              <div style={{ position: "relative", height: 200, background: "#111", borderBottom: "1px solid var(--panel-border)" }}>
                {video.coverUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={video.coverUrl} alt="Video cover" style={{ width: "100%", height: "100%", objectFit: "cover", opacity: 0.8 }} />
                ) : (
                  <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Play size={40} opacity={0.2} />
                  </div>
                )}
                <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to top, rgba(0,0,0,0.8) 0%, transparent 50%)" }}></div>
                <div style={{ position: "absolute", bottom: 12, right: 12, background: "rgba(0,0,0,0.7)", backdropFilter: "blur(4px)", padding: "4px 8px", borderRadius: 6, fontSize: 12, fontWeight: 600, fontFamily: "var(--font-mono)" }}>
                  {formatDuration(video.duration)}
                </div>
                <div className="play-btn-hover" style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: 48, height: 48, background: "rgba(255,255,255,0.2)", backdropFilter: "blur(8px)", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", border: "1px solid rgba(255,255,255,0.4)", transition: "all 0.2s" }}>
                  <Play fill="white" size={20} style={{ marginLeft: 4 }} />
                </div>
              </div>

              <div style={{ padding: 20, flex: 1, display: "flex", flexDirection: "column", textAlign: "left" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
                  <div style={{ fontWeight: 600, color: "var(--accent)" }}>@{video.authorUsername}</div>
                  {video.analysis?.contentPillar && <span className="badge accent">{video.analysis.contentPillar}</span>}
                </div>

                <p style={{ margin: "0 0 16px", fontSize: 14, color: "var(--ink)", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", lineHeight: 1.5 }}>
                  {video.desc || "No description provided."}
                </p>

                <div style={{ display: "flex", gap: 16, marginBottom: 20, paddingBottom: 16, borderBottom: "1px solid var(--panel-border)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--muted)", fontSize: 13 }}>
                    <Eye size={16} /> <span className="mono">{formatNum(video.playCount)}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--muted)", fontSize: 13 }}>
                    <MessageCircle size={16} /> <span className="mono">{formatNum(video.commentCount)}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--success)", fontSize: 13, fontWeight: 600, marginLeft: "auto" }}>
                    <TrendingUp size={16} /> <span className="mono">{percent(video.engagementRate)}</span>
                  </div>
                </div>

                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10, marginBottom: 20 }}>
                  {video.analysis?.hookText ? (
                    <div style={{ fontSize: 13, background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8, border: "1px solid rgba(255,255,255,0.05)" }}>
                      <span style={{ color: "var(--muted)", marginRight: 8, fontWeight: 500 }}>Hook:</span>
                      {video.analysis.hookText}
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, color: "var(--muted)", fontStyle: "italic" }}>No analysis available</div>
                  )}

                  {video.analysis?.ctaType && (
                    <div style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center" }}>
                      <span className="badge warning">CTA</span>
                      <span style={{ color: "var(--ink)" }}>{video.analysis.ctaType}</span>
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", gap: 12 }}>
                  {video.videoDownloadStatus === "DOWNLOADED" ? (
                    <span className="button cta" style={{ flex: 1 }} onClick={(event) => { event.stopPropagation(); downloadVideo(video.awemeId).catch(console.error); }}>
                      <Download size={16} /> Download MP4
                    </span>
                  ) : (
                    <span className="button secondary" style={{ flex: 1, cursor: "default" }}>
                      {video.videoDownloadStatus === "PENDING" ? "Downloading..." : "Not Available"}
                    </span>
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {selectedAwemeId && (
        <div className="video-modal-backdrop" onClick={(event) => { if (event.currentTarget === event.target) closeModal(); }}>
          <div className="video-modal">
            <button className="video-modal-close" onClick={closeModal} aria-label="Close video detail">
              <X size={20} />
            </button>

            {detailLoading ? (
              <div className="video-modal-loading">
                <Loader2 size={28} className="spin-icon" />
                <span>Loading video intelligence...</span>
              </div>
            ) : detailError ? (
              <div className="video-modal-loading">
                <AlertTriangle size={28} color="var(--danger)" />
                <span>{detailError}</span>
              </div>
            ) : detail ? (
              <div className="video-modal-grid">
                <aside className="video-modal-media">
                  <div className="video-player-shell">
                    {videoSrc ? (
                      <video src={videoSrc} controls playsInline autoPlay style={{ width: "100%", maxHeight: "72vh", borderRadius: 14, background: "#000" }} />
                    ) : detail.video.coverUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={detail.video.coverUrl} alt="Video cover" style={{ width: "100%", borderRadius: 14, objectFit: "cover" }} />
                    ) : (
                      <div className="video-fallback"><FileVideo size={48} /></div>
                    )}
                  </div>
                  {!detail.video.hasLocalFile && <p className="muted" style={{ margin: "12px 0 0" }}>Video file is not downloaded yet.</p>}
                  <div style={{ display: "flex", gap: 12, marginTop: 16, flexWrap: "wrap" }}>
                    {detail.video.tiktokUrl && (
                      <button className="button secondary" onClick={() => window.open(detail.video.tiktokUrl, "_blank", "noopener,noreferrer")}>
                        <ExternalLink size={16} /> Open TikTok
                      </button>
                    )}
                    {detail.video.videoDownloadStatus === "DOWNLOADED" && (
                      <button className="button cta" onClick={() => downloadVideo(detail.video.awemeId).catch(console.error)}>
                        <Download size={16} /> Download MP4
                      </button>
                    )}
                  </div>
                </aside>

                <main className="video-modal-content">
                  <section>
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
                      <div>
                        <div style={{ color: "var(--accent)", fontWeight: 700, fontSize: 18 }}>@{detail.video.authorUsername}</div>
                        <div className="mono muted" style={{ fontSize: 12, marginTop: 6 }}>{detail.video.awemeId}</div>
                      </div>
                      {detail.analysis?.contentPillar && <span className="badge accent">{detail.analysis.contentPillar}</span>}
                    </div>
                    <p style={{ lineHeight: 1.6, margin: "16px 0 0" }}>{detail.video.desc || "No description provided."}</p>
                    {(detail.video.hashtags ?? []).length > 0 && (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                        {detail.video.hashtags.map((tag: string) => <span className="badge neutral" key={tag}>#{tag}</span>)}
                      </div>
                    )}
                  </section>

                  <section className="detail-section">
                    <h3>Metrics</h3>
                    <div className="detail-metric-grid">
                      <Metric icon={<Eye size={16} />} label="Views" value={formatNum(detail.video.playCount)} />
                      <Metric icon={<Heart size={16} />} label="Likes" value={formatNum(detail.video.diggCount)} />
                      <Metric icon={<MessageCircle size={16} />} label="Comments" value={formatNum(detail.video.commentCount)} />
                      <Metric icon={<Share2 size={16} />} label="Shares" value={formatNum(detail.video.shareCount)} />
                      <Metric icon={<Bookmark size={16} />} label="Saves" value={formatNum(detail.video.collectCount)} />
                      <Metric icon={<TrendingUp size={16} />} label="ER" value={percent(detail.video.engagementRate)} />
                      <Metric icon={<Calendar size={16} />} label="Created" value={formatDate(detail.video.createTime)} />
                      <Metric icon={<FileVideo size={16} />} label="File" value={formatBytes(detail.video.videoBytes)} />
                    </div>
                  </section>

                  <section className="detail-section">
                    <h3>Analysis</h3>
                    {detail.analysis ? (
                      <div className="analysis-stack">
                        {detail.analysis.hookText && <InfoBlock label="Hook" value={detail.analysis.hookText} />}
                        {detail.analysis.scriptSummary && <InfoBlock label="Summary" value={detail.analysis.scriptSummary} />}
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          {detail.analysis.ctaType && <span className="badge warning">CTA {detail.analysis.ctaType}</span>}
                          {detail.analysis.promotionDetected && <span className="badge success">Promotion</span>}
                          {(detail.analysis.services ?? []).map((service: string) => <span className="badge accent" key={service}>{service}</span>)}
                        </div>
                        {(detail.analysis.scriptKeywords ?? []).length > 0 && (
                          <ChipRow icon={<Hash size={14} />} values={detail.analysis.scriptKeywords} />
                        )}
                        {(detail.analysis.riskKeywords ?? []).length > 0 && (
                          <ChipRow icon={<ShieldAlert size={14} color="var(--danger)" />} values={detail.analysis.riskKeywords} danger />
                        )}
                      </div>
                    ) : (
                      <p className="muted">No analysis available for this video yet.</p>
                    )}
                  </section>

                  <section className="detail-section">
                    <h3>Comments</h3>
                    <div className="detail-metric-grid compact">
                      <Metric icon={<MessageCircle size={16} />} label="Crawled" value={formatNum(detail.commentStats?.totalComments)} />
                      <Metric icon={<Sparkles size={16} />} label="Leads" value={formatNum(detail.commentStats?.leadComments)} />
                      <Metric icon={<MessageSquareReply size={16} />} label="Replies" value={formatNum(detail.commentStats?.replies)} />
                    </div>

                    {comments.length === 0 ? (
                      <div className="empty-comments">No comments crawled for this video yet.</div>
                    ) : (
                      <div className="comment-list">
                        {comments.map((comment) => (
                          <CommentItem key={comment.cid} comment={comment} onLoadMoreReplies={loadMoreReplies} loadingReplies={Boolean(replyLoadingByRootId[comment.cid])} />
                        ))}
                      </div>
                    )}

                    {commentsHasMore && (
                      <button className="button secondary" style={{ width: "100%", marginTop: 16 }} onClick={loadMoreComments} disabled={commentsLoadingMore}>
                        {commentsLoadingMore ? "Loading comments..." : "Load more comments"}
                      </button>
                    )}
                  </section>
                </main>
              </div>
            ) : null}
          </div>
        </div>
      )}

      <style dangerouslySetInnerHTML={{__html: `
        @keyframes spin { 100% { transform: rotate(360deg); } }
        .spin-icon { animation: spin 1s linear infinite; }
        .play-btn-hover:hover {
          transform: translate(-50%, -50%) scale(1.1) !important;
          background: rgba(99, 102, 241, 0.5) !important;
          border-color: rgba(99, 102, 241, 0.8) !important;
        }
        .video-card-button {
          border: 1px solid var(--panel-border);
          color: var(--ink);
          cursor: pointer;
          display: flex;
          flex-direction: column;
          overflow: hidden;
          padding: 0;
          text-align: left;
          width: 100%;
        }
        .video-card-button:hover { transform: translateY(-2px); }
        .video-modal-backdrop {
          align-items: center;
          background: rgba(0, 0, 0, 0.72);
          backdrop-filter: blur(14px);
          display: flex;
          inset: 0;
          justify-content: center;
          padding: 28px;
          position: fixed;
          z-index: 60;
        }
        .video-modal {
          background: rgba(12, 12, 22, 0.96);
          border: 1px solid var(--panel-border);
          border-radius: 20px;
          box-shadow: var(--shadow-lg);
          max-height: calc(100vh - 56px);
          max-width: 1280px;
          overflow: hidden;
          position: relative;
          width: 100%;
        }
        .video-modal-close {
          align-items: center;
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid var(--panel-border);
          border-radius: 999px;
          color: var(--ink);
          cursor: pointer;
          display: flex;
          height: 36px;
          justify-content: center;
          position: absolute;
          right: 18px;
          top: 18px;
          width: 36px;
          z-index: 2;
        }
        .video-modal-loading {
          align-items: center;
          color: var(--muted);
          display: flex;
          gap: 12px;
          justify-content: center;
          min-height: 420px;
        }
        .video-modal-grid {
          display: grid;
          grid-template-columns: minmax(320px, 0.9fr) minmax(420px, 1.1fr);
          max-height: calc(100vh - 56px);
          overflow: auto;
        }
        .video-modal-media {
          align-self: start;
          padding: 28px;
          position: sticky;
          top: 0;
        }
        .video-player-shell {
          background: #050505;
          border: 1px solid var(--panel-border);
          border-radius: 16px;
          padding: 10px;
        }
        .video-fallback {
          align-items: center;
          aspect-ratio: 9 / 16;
          color: var(--muted);
          display: flex;
          justify-content: center;
        }
        .video-modal-content {
          display: grid;
          gap: 24px;
          overflow: auto;
          padding: 28px 28px 40px;
        }
        .detail-section {
          border-top: 1px solid var(--panel-border);
          padding-top: 20px;
        }
        .detail-section h3 {
          font-size: 16px;
          margin: 0 0 14px;
        }
        .detail-metric-grid {
          display: grid;
          gap: 10px;
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .detail-metric-grid.compact {
          grid-template-columns: repeat(3, minmax(0, 1fr));
          margin-bottom: 16px;
        }
        .detail-metric {
          background: rgba(255,255,255,0.04);
          border: 1px solid var(--panel-border);
          border-radius: 12px;
          padding: 12px;
        }
        .detail-metric-label {
          align-items: center;
          color: var(--muted);
          display: flex;
          font-size: 12px;
          gap: 6px;
          margin-bottom: 6px;
        }
        .detail-metric-value {
          font-family: 'JetBrains Mono', monospace;
          font-size: 14px;
        }
        .analysis-stack {
          display: grid;
          gap: 12px;
        }
        .info-block {
          background: rgba(255,255,255,0.03);
          border: 1px solid var(--panel-border);
          border-radius: 12px;
          line-height: 1.55;
          padding: 12px;
        }
        .comment-list {
          display: grid;
          gap: 12px;
        }
        .comment-item {
          background: rgba(255,255,255,0.03);
          border: 1px solid var(--panel-border);
          border-radius: 12px;
          padding: 14px;
        }
        .comment-meta {
          align-items: center;
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-bottom: 8px;
        }
        .reply-list {
          border-left: 1px solid var(--panel-border);
          display: grid;
          gap: 10px;
          margin-left: 12px;
          margin-top: 12px;
          padding-left: 14px;
        }
        .empty-comments {
          border: 1px dashed var(--panel-border);
          border-radius: 12px;
          color: var(--muted);
          padding: 18px;
          text-align: center;
        }
        @media (max-width: 980px) {
          .video-modal-backdrop { padding: 0; }
          .video-modal { border-radius: 0; max-height: 100vh; min-height: 100vh; }
          .video-modal-grid { grid-template-columns: 1fr; max-height: 100vh; }
          .video-modal-media { position: static; }
          .detail-metric-grid, .detail-metric-grid.compact { grid-template-columns: 1fr; }
        }
      `}} />
    </DashboardShell>
  );
}

function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="detail-metric">
      <div className="detail-metric-label">{icon}{label}</div>
      <div className="detail-metric-value">{value}</div>
    </div>
  );
}

function InfoBlock({ label, value }: { label: string; value: string }) {
  return (
    <div className="info-block">
      <span className="muted" style={{ marginRight: 8, fontWeight: 600 }}>{label}:</span>
      {value}
    </div>
  );
}

function ChipRow({ icon, values, danger }: { icon: React.ReactNode; values: string[]; danger?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      {icon}
      {values.map((value) => (
        <span className={danger ? "badge warning" : "badge neutral"} key={value}>{value}</span>
      ))}
    </div>
  );
}

function CommentItem({ comment, onLoadMoreReplies, loadingReplies }: {
  comment: VideoComment;
  onLoadMoreReplies: (comment: VideoComment) => void;
  loadingReplies: boolean;
}) {
  return (
    <article className="comment-item">
      <div className="comment-meta">
        <strong>{comment.userNickname || comment.userUniqueId || "Unknown"}</strong>
        {comment.isLead && <span className="badge success">LEAD</span>}
        <span className="badge accent">{comment.intent || "OTHER"}</span>
        <span className="badge neutral">{comment.sentiment || "NEUTRAL"}</span>
        {comment.repliesCrawledAt && (comment.authorReplied ? <span className="badge warning">AUTHOR REPLIED</span> : <span className="badge neutral">NO AUTHOR REPLY</span>)}
      </div>
      <p style={{ margin: 0, lineHeight: 1.55 }}>{comment.text}</p>
      <div className="muted" style={{ display: "flex", gap: 12, fontSize: 12, marginTop: 8 }}>
        <span>{comment.diggCount ?? 0} likes</span>
        <span>{comment.responseTimeSeconds ? `Response ${Math.round(comment.responseTimeSeconds / 60)}m` : comment.repliesCrawledAt ? "No author reply" : "Response not crawled"}</span>
      </div>

      {(comment.replies ?? []).length > 0 && (
        <div className="reply-list">
          {(comment.replies ?? []).map((reply) => (
            <div key={reply.cid}>
              <div className="comment-meta" style={{ marginBottom: 4 }}>
                <strong>{reply.userNickname || reply.userUniqueId || "Unknown"}</strong>
                <span className="badge neutral">REPLY</span>
              </div>
              <p style={{ margin: 0, lineHeight: 1.5 }}>{reply.text}</p>
            </div>
          ))}
        </div>
      )}

      {comment.replyStats?.hasMoreReplies && (
        <button className="button secondary" style={{ marginTop: 12 }} onClick={() => onLoadMoreReplies(comment)} disabled={loadingReplies}>
          {loadingReplies ? "Loading replies..." : `View more replies (${Math.max(0, (comment.replyStats.total ?? 0) - (comment.replies?.length ?? 0))})`}
        </button>
      )}
    </article>
  );
}

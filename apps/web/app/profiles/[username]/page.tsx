"use client";

import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, BrainCircuit, CheckCircle2, Clock3, Download, ExternalLink, Eye, Hash, Loader2, MessageCircle, Play, RefreshCw, ShieldCheck, Signal, Target, TrendingUp, Video, X } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { DashboardShell } from "../../dashboard-shell";
import { API_URL, apiFetch, getToken } from "../../../lib/api";
import { useToast } from "../../toast-provider";

type ProfileDetail = {
  username: string;
  nickname?: string;
  avatar?: string;
  signature?: string;
  verified?: boolean;
  latestSnapshot?: any;
  isCompetitor: boolean;
  crawledStats: any;
};

type VideoDetail = {
  video: any;
  analysis: any | null;
  commentStats: any;
  commentsPreview: any[];
};

type MonitorDetail = {
  username: string;
  enabled?: boolean;
  status?: string;
  lastRunId?: string;
  nextRunAt?: string;
  baselineAt?: string;
};

type ProfileIntelligence = {
  username: string;
  days: number;
  timezone: string;
  benchmark: {
    activeCompetitors: number;
    comparedUsernames: string[];
    videos: number;
  };
  dataCoverage: {
    videos: number;
    analyzedVideos: number;
    comments: number;
    leads: number;
    latestVideoAt?: string;
    analysisCoverage: number;
    warnings: string[];
  };
  contentPillars: Array<ProfileInsightRow & { benchmarkAvgER?: number }>;
  serviceDemand: Array<ProfileInsightRow & { benchmarkRank?: number | null; benchmarkAvgER?: number; benchmarkLeadRate?: number; benchmarkSignal?: string }>;
  hashtags: Array<{ key: string; label: string; videos: number; views: number; avgEngagementRate: number; leads: number; leadRate: number }>;
  goldenHours: Array<{ hour: number; label: string; videos: number; avgViews: number; avgEngagementRate: number; leads: number; lowSample: boolean }>;
  audienceSignals: {
    leadIntentMix: Array<{ intent: string; label: string; count: number; share: number }>;
    sentimentMix: Array<{ sentiment: string; count: number; share: number }>;
    leadScoreBuckets: Array<{ bucket: string; count: number; share: number }>;
    responseTime: { avgSeconds: number; minSeconds: number; maxSeconds: number; count: number } | null;
  };
};

type ProfileInsightRow = {
  key: string;
  label: string;
  videos: number;
  views: number;
  shareOfViews: number;
  avgEngagementRate: number;
  comments: number;
  leads: number;
  leadRate: number;
};

export default function ProfileDetailPage() {
  const params = useParams<{ username: string }>();
  const username = decodeURIComponent(params.username);
  const [profile, setProfile] = useState<ProfileDetail | null>(null);
  const [videos, setVideos] = useState<any[]>([]);
  const [sort, setSort] = useState("playCount");
  const [loading, setLoading] = useState(true);
  const [selectedAwemeId, setSelectedAwemeId] = useState<string | null>(null);
  const [detail, setDetail] = useState<VideoDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [monitor, setMonitor] = useState<MonitorDetail | null>(null);
  const [growth, setGrowth] = useState<any | null>(null);
  const [channelAnalytics, setChannelAnalytics] = useState<any | null>(null);
  const [profileIntelligence, setProfileIntelligence] = useState<ProfileIntelligence | null>(null);
  const [channelPending, setChannelPending] = useState(false);
  const channelPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const actionInFlightRef = useRef(false);
  const toast = useToast();

  const token = getToken();
  const videoSrc = useMemo(() => {
    if (!detail?.video?.hasLocalFile || !token) return undefined;
    return `${API_URL}/videos/${detail.video.awemeId}/file?token=${encodeURIComponent(token)}`;
  }, [detail?.video?.awemeId, detail?.video?.hasLocalFile, token]);
  const monitorStatus = monitor?.status;
  const monitorIsLocked = monitorStatus === "BOOTSTRAPPING" || monitorStatus === "ACTIVE";
  const monitorButtonLabel = pendingAction === "monitor"
    ? "Enabling..."
    : monitorStatus === "BOOTSTRAPPING"
      ? "Bootstrapping"
      : monitorStatus === "ACTIVE"
        ? "Monitor Active"
        : monitorStatus === "PAUSED" || monitorStatus === "PAUSED_BY_SYSTEM" || monitorStatus === "ERROR"
          ? "Resume Monitor"
          : "Enable Monitor";

  const load = () => {
    setLoading(true);
    Promise.all([
      apiFetch<ProfileDetail>(`/dashboard/profiles/${username}`),
      apiFetch<any[]>(`/dashboard/profiles/${username}/videos?sort=${sort}`),
      apiFetch<any>(`/dashboard/profiles/${username}/growth?days=30`),
      apiFetch<ProfileIntelligence>(`/dashboard/profiles/${username}/intelligence?days=90`).catch(() => null),
      apiFetch<MonitorDetail>(`/monitors/${username}`).catch(() => null),
      apiFetch<any>(`/dashboard/profiles/${username}/channel-analytics`).catch(() => null)
    ])
      .then(([profileData, videoData, growthData, intelligenceData, monitorData, channelData]) => {
        setProfile(profileData);
        setVideos(videoData);
        setGrowth(growthData);
        setProfileIntelligence(intelligenceData);
        setMonitor(monitorData);
        setChannelAnalytics(channelData);
      })
      .catch((error) => toast.error("Could not load profile", { description: error?.message ?? "Please try again." }))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [username, sort]);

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

  async function toggleCompetitor() {
    if (!profile) return;
    await runProfileAction("competitor", async () => {
      const updated = await apiFetch<ProfileDetail>(`/dashboard/profiles/${profile.username}/competitor`, {
        method: "POST",
        body: JSON.stringify({ isCompetitor: !profile.isCompetitor, displayName: profile.nickname })
      });
      setProfile(updated);
      toast.success(updated.isCompetitor ? "Marked as competitor" : "Removed from competitors", {
        description: `@${profile.username} has been updated.`
      });
    });
  }

  async function crawlQuick() {
    if (!profile) return;
    await runProfileAction("quick", async () => {
      const run: any = await apiFetch("/crawl/tiktok/profile", {
        method: "POST",
	        body: JSON.stringify({ username: profile.username, crawlMode: "QUICK", limitVideos: 20, crawlComments: true, crawlReplies: true, replyLeadOnly: true, downloadVideos: true })
      });
      toast.success("Quick crawl started", {
        description: "Collecting the latest 20 videos now.",
        actionLabel: "View run",
        actionHref: `/jobs/${run.runId ?? run.jobId}`
      });
    });
  }

  async function crawlFull() {
    if (!profile) return;
    await runProfileAction("full", async () => {
      const run: any = await apiFetch("/crawl/tiktok/profile", {
        method: "POST",
	        body: JSON.stringify({ username: profile.username, crawlMode: "FULL_PROFILE", maxVideosSafetyLimit: 1000, crawlComments: true, crawlReplies: true, replyLeadOnly: true, downloadVideos: true })
      });
      toast.success("Full profile crawl started", {
        description: "Discovery is running with the safety limit enabled.",
        actionLabel: "View run",
        actionHref: `/jobs/${run.runId ?? run.jobId}`
      });
    });
  }

  async function enableMonitor() {
    if (!profile) return;
    if (monitor?.status === "BOOTSTRAPPING" || monitor?.status === "ACTIVE") {
      toast.info(monitor.status === "BOOTSTRAPPING" ? "Monitor is already bootstrapping" : "Monitor is already active", {
        description: `@${profile.username} is already being tracked.`,
        actionLabel: "Open monitors",
        actionHref: "/monitors"
      });
      return;
    }
    await runProfileAction("monitor", async () => {
      const result: any = await apiFetch("/monitors", {
        method: "POST",
        body: JSON.stringify({ username: profile.username, bootstrapDepth: "RECENT", bootstrapVideoLimit: 20, cadenceMinutes: 60 })
      });
      setMonitor(result.monitor ?? null);
      const alreadyEnabled = result?.alreadyEnabled === true || !result?.run?.runId;
      toast.success(alreadyEnabled ? "Monitor already enabled" : "Monitor bootstrap started", {
        description: alreadyEnabled ? `@${profile.username} is already being tracked.` : "The first baseline run is crawling the 20 latest videos.",
        actionLabel: result?.run?.runId ? "View run" : "Open monitors",
        actionHref: result?.run?.runId ? `/jobs/${result.run.runId}` : "/monitors"
      });
    });
  }

  async function refreshMetricsNow() {
    if (!profile) return;
    await runProfileAction("refresh", async () => {
      const run: any = await apiFetch(`/monitors/${profile.username}/run-now`, { method: "POST" });
      setMonitor((current) => current ? { ...current, lastRunId: run.runId, status: current.status ?? "ACTIVE" } : current);
      toast.success("Monitor refresh started", {
        description: "Metrics refresh has been queued.",
        actionLabel: "View run",
        actionHref: `/jobs/${run.runId}`
      });
    });
  }

  async function runProfileAction(action: string, work: () => Promise<void>) {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setPendingAction(action);
    try {
      await work();
    } catch (error: any) {
      toast.error("Action failed", { description: error?.message ?? "Please try again." });
    } finally {
      setPendingAction(null);
      actionInFlightRef.current = false;
    }
  }

  async function openVideo(awemeId: string) {
    setSelectedAwemeId(awemeId);
    setDetail(null);
    setDetailLoading(true);
    try {
      setDetail(await apiFetch<VideoDetail>(`/dashboard/videos/${awemeId}`));
    } finally {
      setDetailLoading(false);
    }
  }

  function closeModal() {
    setSelectedAwemeId(null);
    setDetail(null);
    setDetailLoading(false);
  }

  async function downloadVideo(awemeId: string) {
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
    toast.success("Download started", { description: `${awemeId}.mp4 is being saved by the browser.` });
  }

  function stopChannelPoll() {
    if (channelPollRef.current) { clearInterval(channelPollRef.current); channelPollRef.current = null; }
  }

  async function generateChannelAnalytics(force = false) {
    if (!profile) return;
    setChannelPending(true);
    stopChannelPoll();
    try {
      const result: any = await apiFetch(`/dashboard/profiles/${username}/channel-analytics/run`, {
        method: "POST",
        body: JSON.stringify({ force })
      });
      if (result.status === "CACHED" && result.analysis) {
        setChannelAnalytics(result.analysis);
        setChannelPending(false);
        toast.success("Analytics already up to date", { description: "No new data to analyze." });
        return;
      }
      toast.success("Channel analytics queued", { description: "AI is analyzing the channel. Results will appear shortly." });
      // Poll every 5s up to 90s
      let polls = 0;
      channelPollRef.current = setInterval(async () => {
        polls += 1;
        if (polls > 18) {
          try {
            setChannelAnalytics(await apiFetch<any>(`/dashboard/profiles/${username}/channel-analytics`));
          } catch { /* ignore final poll error */ }
          stopChannelPoll();
          setChannelPending(false);
          return;
        }
        try {
          const fresh = await apiFetch<any>(`/dashboard/profiles/${username}/channel-analytics`);
          if (fresh?.status === "COMPLETED" || fresh?.status === "FAILED") {
            setChannelAnalytics(fresh);
            stopChannelPoll();
            setChannelPending(false);
            if (fresh.status === "COMPLETED") toast.success("Channel analytics ready");
            else toast.error("Channel analytics failed", { description: fresh.error });
          }
        } catch { /* ignore poll errors */ }
      }, 5000);
    } catch (error: any) {
      setChannelPending(false);
      toast.error("Failed to start analytics", { description: error?.message ?? "Please try again." });
    }
  }

  // Cleanup poll on unmount
  useEffect(() => () => stopChannelPoll(), []);

  return (
    <DashboardShell title="Profile Detail">
      {loading || !profile ? (
        <section className="card" style={{ color: "var(--muted)", padding: 48, textAlign: "center" }}>Loading profile...</section>
      ) : (
        <>
          <section className="card profile-hero">
            <div className="profile-identity">
              {profile.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={profile.avatar} alt={`${profile.username} avatar`} className="profile-hero-avatar" />
              ) : (
                <div className="profile-hero-avatar profile-hero-fallback">{profile.username.slice(0, 1).toUpperCase()}</div>
              )}
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <h2 style={{ margin: 0, fontSize: 28 }}>{profile.nickname || profile.username}</h2>
                  {profile.verified && <CheckCircle2 size={20} color="var(--accent)" />}
                  {profile.isCompetitor && <span className="badge warning">COMPETITOR</span>}
                </div>
                <div className="mono muted" style={{ marginTop: 6 }}>@{profile.username}</div>
                <p style={{ lineHeight: 1.55, margin: "14px 0 0", maxWidth: 780 }}>{profile.signature || "No profile signature crawled yet."}</p>
              </div>
            </div>
            <div className="profile-actions">
              <button className="button secondary" onClick={() => window.open(`https://www.tiktok.com/@${profile.username}`, "_blank", "noopener,noreferrer")}>
                <ExternalLink size={16} /> Open TikTok
              </button>
              <button className="button secondary" onClick={toggleCompetitor} disabled={pendingAction !== null}>
                <ShieldCheck size={16} /> {profile.isCompetitor ? "Unmark Competitor" : "Mark Competitor"}
              </button>
              <button className="button secondary" onClick={crawlQuick} disabled={pendingAction !== null}>
                <RefreshCw size={16} /> Quick 20
              </button>
              <button className="button secondary" onClick={crawlFull} disabled={pendingAction !== null}>
                <RefreshCw size={16} /> Full Crawl
              </button>
              <button className="button secondary" onClick={refreshMetricsNow} disabled={pendingAction !== null}>
                <TrendingUp size={16} /> Refresh Metrics
              </button>
              <button className="button cta" onClick={enableMonitor} disabled={pendingAction !== null || monitorIsLocked}>
                {pendingAction === "monitor" || monitorStatus === "BOOTSTRAPPING" ? (
                  <Loader2 className="spin-icon" size={16} />
                ) : monitorStatus === "ACTIVE" ? (
                  <CheckCircle2 size={16} />
                ) : (
                  <RefreshCw size={16} />
                )} {monitorButtonLabel}
              </button>
            </div>
          </section>

          <div className="grid cols-4" style={{ margin: "24px 0" }}>
            <Stat label="Followers" value={formatNum(profile.latestSnapshot?.followerCount)} />
            <Stat label="Hearts" value={formatNum(profile.latestSnapshot?.heartCount)} />
            <Stat label="Videos Crawled" value={formatNum(profile.crawledStats?.videosCrawled)} />
            <Stat label="Comments" value={formatNum(profile.crawledStats?.commentsCrawled)} />
            <Stat label="Leads" value={formatNum(profile.crawledStats?.leadComments)} />
            <Stat label="Downloads" value={formatNum(profile.crawledStats?.videosDownloaded)} />
            <Stat label="Total Views" value={formatNum(profile.crawledStats?.totalViews)} />
            <Stat label="Avg ER" value={percent(profile.crawledStats?.avgEngagementRate)} />
          </div>

          {profile.isCompetitor && (
            <ChannelAnalyticsBlock
              data={channelAnalytics}
              pending={channelPending}
              onGenerate={() => generateChannelAnalytics(false)}
              onForceRefresh={() => generateChannelAnalytics(true)}
            />
          )}

          <ProfileIntelligenceBlock data={profileIntelligence} username={profile.username} />

          <section className="card" style={{ marginBottom: 24 }}>
            <h2 style={{ margin: "0 0 18px" }}>Growth Tracking</h2>
            <div className="grid cols-2">
              <GrowthChart
                title="Followers / Hearts"
                data={growth?.profileSnapshots ?? []}
                areas={[{ key: "followerCount", color: "#10B981" }, { key: "heartCount", color: "#6366F1" }]}
              />
              <GrowthChart
                title="Video Views / Comments"
                data={growth?.videoSnapshots ?? []}
                areas={[{ key: "totalViews", color: "#F43F5E" }, { key: "totalComments", color: "#FBBF24" }]}
              />
            </div>
          </section>

          <section className="card" style={{ marginBottom: 24, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
            <div>
              <h2 style={{ margin: 0 }}>Videos</h2>
              <p className="muted" style={{ margin: "4px 0 0" }}>Crawled videos for @{profile.username}</p>
            </div>
            <select className="input" value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="playCount">Highest Views</option>
              <option value="engagementRate">Top Engagement Rate</option>
              <option value="commentCount">Most Comments</option>
              <option value="createTime">Newest First</option>
            </select>
          </section>

          {videos.length === 0 ? (
            <section className="card" style={{ padding: 48, textAlign: "center" }}>
              <Video size={44} className="muted" style={{ marginBottom: 14 }} />
              <h3 style={{ margin: "0 0 8px" }}>No videos crawled yet</h3>
              <p className="muted" style={{ margin: 0 }}>Start a crawl run to collect videos for this profile.</p>
            </section>
          ) : (
            <div className="grid video-grid">
              {videos.map((video) => (
                <button key={video.awemeId} className="card profile-video-card" onClick={() => openVideo(video.awemeId)}>
                  <div className="profile-video-cover">
                    {video.coverUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={video.coverUrl} alt="Video cover" />
                    ) : <Play size={36} opacity={0.35} />}
                    <div className="profile-play"><Play fill="white" size={20} /></div>
                  </div>
                  <div style={{ padding: 18, textAlign: "left" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
                      <span className="mono muted">{video.awemeId}</span>
                      {video.analysis?.contentPillar && <span className="badge accent">{video.analysis.contentPillar}</span>}
                    </div>
                    <p style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", lineHeight: 1.45, margin: "0 0 14px" }}>
                      {video.desc || "No description provided."}
                    </p>
                    <div style={{ display: "flex", gap: 14, color: "var(--muted)", fontSize: 13 }}>
                      <span><Eye size={14} /> {formatNum(video.playCount)}</span>
                      <span><MessageCircle size={14} /> {formatNum(video.commentCount)}</span>
                      <span style={{ color: "var(--success)", marginLeft: "auto" }}><TrendingUp size={14} /> {percent(video.engagementRate)}</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {selectedAwemeId && (
        <div className="profile-modal-backdrop" onClick={(event) => { if (event.currentTarget === event.target) closeModal(); }}>
          <div className="profile-modal">
            <button className="profile-modal-close" onClick={closeModal} aria-label="Close video detail"><X size={20} /></button>
            {detailLoading ? (
              <div className="profile-modal-loading"><Loader2 className="spin-icon" size={28} /> Loading video...</div>
            ) : detail ? (
              <div className="profile-modal-grid">
                <aside className="profile-modal-player">
                  {videoSrc ? (
                    <video src={videoSrc} controls playsInline autoPlay style={{ width: "100%", maxHeight: "72vh", borderRadius: 14, background: "#000" }} />
                  ) : detail.video.coverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={detail.video.coverUrl} alt="Video cover" style={{ width: "100%", borderRadius: 14 }} />
                  ) : null}
                  <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
                    {detail.video.tiktokUrl && <button className="button secondary" onClick={() => window.open(detail.video.tiktokUrl, "_blank", "noopener,noreferrer")}><ExternalLink size={16} /> Open TikTok</button>}
                    {detail.video.videoDownloadStatus === "DOWNLOADED" && <button className="button cta" onClick={() => downloadVideo(detail.video.awemeId).catch((error) => toast.error("Download failed", { description: error?.message ?? "Please try again." }))}><Download size={16} /> Download MP4</button>}
                  </div>
                </aside>
                <main className="profile-modal-info">
                  <h2 style={{ margin: 0 }}>@{detail.video.authorUsername}</h2>
                  <p style={{ lineHeight: 1.6 }}>{detail.video.desc || "No description provided."}</p>
                  <div className="profile-modal-stats">
                    <Stat label="Views" value={formatNum(detail.video.playCount)} />
                    <Stat label="Likes" value={formatNum(detail.video.diggCount)} />
                    <Stat label="Comments" value={formatNum(detail.commentStats?.totalComments)} />
                    <Stat label="Leads" value={formatNum(detail.commentStats?.leadComments)} />
                  </div>
                  <section className="profile-detail-section">
                    <h3>Analysis</h3>
                    {detail.analysis ? (
                      <div style={{ display: "grid", gap: 10 }}>
                        {detail.analysis.hookText && <Info label="Hook" value={detail.analysis.hookText} />}
                        {detail.analysis.scriptSummary && <Info label="Summary" value={detail.analysis.scriptSummary} />}
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          {detail.analysis.ctaType && <span className="badge warning">CTA {detail.analysis.ctaType}</span>}
                          {(detail.analysis.services ?? []).map((service: string) => <span className="badge accent" key={service}>{service}</span>)}
                        </div>
                      </div>
                    ) : <p className="muted">No analysis available.</p>}
                  </section>
                  <section className="profile-detail-section">
                    <h3>Comments</h3>
                    {(detail.commentsPreview ?? []).length === 0 ? <p className="muted">No comments crawled for this video.</p> : (
                      <div style={{ display: "grid", gap: 10 }}>
                        {detail.commentsPreview.slice(0, 8).map((comment: any) => (
                          <article key={comment.cid} className="profile-comment">
                            <strong>{comment.userNickname || comment.userUniqueId || "Unknown"}</strong>
                            {comment.isLead && <span className="badge success" style={{ marginLeft: 8 }}>LEAD</span>}
                            <p style={{ margin: "8px 0 0", lineHeight: 1.5 }}>{comment.text}</p>
                          </article>
                        ))}
                      </div>
                    )}
                  </section>
                </main>
              </div>
            ) : null}
          </div>
        </div>
      )}

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes spin { 100% { transform: rotate(360deg); } }
        .spin-icon { animation: spin 1s linear infinite; }
        .profile-hero {
          display: flex;
          gap: 24px;
          justify-content: space-between;
          align-items: flex-start;
        }
        .profile-identity { display: flex; gap: 20px; min-width: 0; }
        .profile-hero-avatar {
          border: 1px solid var(--panel-border);
          border-radius: 999px;
          height: 96px;
          object-fit: cover;
          width: 96px;
          flex: 0 0 auto;
        }
        .profile-hero-fallback {
          align-items: center;
          background: rgba(99, 102, 241, 0.16);
          color: var(--accent);
          display: flex;
          font-size: 32px;
          font-weight: 700;
          justify-content: center;
        }
        .profile-actions { display: flex; gap: 10px; flex-wrap: wrap; justify-content: flex-end; }
        .profile-video-card {
          border: 1px solid var(--panel-border);
          color: var(--ink);
          cursor: pointer;
          overflow: hidden;
          padding: 0;
          text-align: left;
          width: 100%;
        }
        .profile-video-cover {
          align-items: center;
          background: #09090f;
          display: flex;
          height: 200px;
          justify-content: center;
          overflow: hidden;
          position: relative;
        }
        .profile-video-cover img { height: 100%; object-fit: cover; opacity: .8; width: 100%; }
        .profile-play {
          align-items: center;
          background: rgba(255,255,255,.18);
          border: 1px solid rgba(255,255,255,.35);
          border-radius: 999px;
          display: flex;
          height: 52px;
          justify-content: center;
          left: 50%;
          position: absolute;
          top: 50%;
          transform: translate(-50%, -50%);
          width: 52px;
        }
        .profile-video-card span { align-items: center; display: inline-flex; gap: 5px; }
        .profile-modal-backdrop {
          align-items: center;
          background: rgba(0,0,0,.72);
          backdrop-filter: blur(14px);
          display: flex;
          inset: 0;
          justify-content: center;
          padding: 28px;
          position: fixed;
          z-index: 60;
        }
        .profile-modal {
          background: rgba(12,12,22,.96);
          border: 1px solid var(--panel-border);
          border-radius: 20px;
          max-height: calc(100vh - 56px);
          max-width: 1180px;
          overflow: hidden;
          position: relative;
          width: 100%;
        }
        .profile-modal-close {
          align-items: center;
          background: rgba(255,255,255,.08);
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
        .profile-modal-loading {
          align-items: center;
          color: var(--muted);
          display: flex;
          gap: 12px;
          justify-content: center;
          min-height: 420px;
        }
        .profile-modal-grid {
          display: grid;
          grid-template-columns: minmax(320px, .9fr) minmax(420px, 1.1fr);
          max-height: calc(100vh - 56px);
          overflow: auto;
        }
        .profile-modal-player { align-self: start; padding: 28px; position: sticky; top: 0; }
        .profile-modal-info { display: grid; gap: 20px; padding: 28px 28px 42px; }
        .profile-modal-stats { display: grid; gap: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .profile-detail-section { border-top: 1px solid var(--panel-border); padding-top: 18px; }
        .profile-comment { background: rgba(255,255,255,.035); border: 1px solid var(--panel-border); border-radius: 12px; padding: 12px; }
        @media (max-width: 980px) {
          .profile-hero, .profile-identity { flex-direction: column; }
          .profile-actions { justify-content: flex-start; }
          .profile-modal-grid { grid-template-columns: 1fr; }
          .profile-modal-player { position: static; }
        }
      ` }} />
    </DashboardShell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <section className="card">
      <div className="metric">{label}</div>
      <div className="value">{value}</div>
    </section>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ background: "rgba(255,255,255,.035)", border: "1px solid var(--panel-border)", borderRadius: 12, lineHeight: 1.55, padding: 12 }}>
      <span className="muted" style={{ fontWeight: 600, marginRight: 8 }}>{label}:</span>
      {value}
    </div>
  );
}

function GrowthChart({ title, data, areas }: { title: string; data: any[]; areas: Array<{ key: string; color: string }> }) {
  return (
    <div style={{ minHeight: 280 }}>
      <div className="metric" style={{ marginBottom: 12 }}>{title}</div>
      {data.length ? (
        <ResponsiveContainer width="100%" height={240}>
          <AreaChart data={data} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
            <XAxis dataKey="date" stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} />
            <YAxis stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={formatNum} />
            <Tooltip contentStyle={{ backgroundColor: "rgba(15, 23, 42, 0.94)", border: "1px solid var(--panel-border)", borderRadius: 8, color: "var(--ink)" }} />
            {areas.map((area) => (
              <Area key={area.key} type="monotone" dataKey={area.key} stroke={area.color} fill={area.color} fillOpacity={0.16} strokeWidth={2} />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      ) : (
        <div className="muted" style={{ border: "1px dashed var(--panel-border)", borderRadius: 12, padding: 24, textAlign: "center" }}>Not enough snapshot data yet.</div>
      )}
    </div>
  );
}

function ProfileIntelligenceBlock({ data, username }: { data: ProfileIntelligence | null; username: string }) {
  if (!data) {
    return (
      <section className="card" style={{ marginBottom: 24, padding: 32, textAlign: "center" }}>
        <Signal size={36} className="muted" style={{ marginBottom: 10 }} />
        <h2 style={{ fontSize: 20, margin: "0 0 6px" }}>Profile Intelligence</h2>
        <p className="muted" style={{ margin: 0 }}>Run crawl to collect profile intelligence.</p>
      </section>
    );
  }

  const warnings = data.dataCoverage?.warnings ?? [];
  const hasVideos = data.dataCoverage.videos > 0;
  const topPillars = data.contentPillars.slice(0, 6);
  const topGoldenHours = data.goldenHours.filter((item) => item.videos > 0).slice(0, 12);

  return (
    <div style={{ marginBottom: 24 }}>
      <section className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
              <Signal size={22} color="var(--accent)" />
              <h2 style={{ fontSize: 20, margin: 0 }}>Profile Intelligence</h2>
              <span className="badge accent">@{username}</span>
              <span className="badge success">Benchmarked against active competitors</span>
            </div>
            <p className="muted" style={{ margin: 0 }}>
              Last {data.days} days · {data.timezone} · {data.benchmark.activeCompetitors} active competitors · {formatNum(data.benchmark.videos)} benchmark videos
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
            <span className="badge neutral">{formatNum(data.dataCoverage.videos)} videos</span>
            <span className="badge neutral">{formatNum(data.dataCoverage.comments)} comments</span>
            <span className="badge neutral">{formatNum(data.dataCoverage.leads)} leads</span>
            {warnings.map((warning) => (
              <span className="badge warning" key={warning}>{warningLabel(warning)}</span>
            ))}
          </div>
        </div>
      </section>

      {!hasVideos ? (
        <section className="card" style={{ padding: 40, textAlign: "center" }}>
          <Video size={40} className="muted" style={{ marginBottom: 12 }} />
          <h3 style={{ margin: "0 0 8px" }}>No videos for intelligence yet</h3>
          <p className="muted" style={{ margin: 0 }}>Run crawl to collect profile intelligence.</p>
        </section>
      ) : (
        <>
          <section className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
              <Target size={20} color="var(--accent)" />
              <h3 style={{ fontSize: 18, margin: 0 }}>Content Pillars</h3>
              {data.dataCoverage.analysisCoverage < 0.8 && <span className="badge warning">LOW COVERAGE</span>}
            </div>
            {topPillars.length ? (
              <div className="grid cols-2">
                <div style={{ height: 260 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topPillars} margin={{ left: -20, right: 12, top: 8, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                      <XAxis dataKey="label" stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={formatNum} />
                      <Tooltip contentStyle={tooltipStyle} formatter={(value) => formatNum(Number(value ?? 0))} />
                      <Bar dataKey="views" fill="#10B981" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="table-scroll">
                  <table className="table">
                    <thead><tr><th>Pillar</th><th>Views</th><th>Avg ER</th><th>Market ER</th><th>Leads</th></tr></thead>
                    <tbody>{data.contentPillars.slice(0, 8).map((item) => (
                      <tr key={item.key}>
                        <td>{item.label}</td>
                        <td className="mono">{formatNum(item.views)}</td>
                        <td>{percent(item.avgEngagementRate)}</td>
                        <td>{percent(item.benchmarkAvgER)}</td>
                        <td>{item.leads}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="muted" style={{ margin: 0 }}>No video analysis yet. Run analytics to classify content pillars.</p>
            )}
          </section>

          <section className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
              <TrendingUp size={20} color="var(--accent)" />
              <h3 style={{ fontSize: 18, margin: 0 }}>Service Demand</h3>
            </div>
            {data.serviceDemand.length ? (
              <div className="table-scroll">
                <table className="table">
                  <thead><tr><th>Service</th><th>Views</th><th>Avg ER</th><th>Market ER</th><th>Lead Rate</th><th>Market Rank</th><th>Signal</th></tr></thead>
                  <tbody>{data.serviceDemand.slice(0, 12).map((item) => (
                    <tr key={item.key}>
                      <td>{item.label}</td>
                      <td className="mono">{formatNum(item.views)}</td>
                      <td>{percent(item.avgEngagementRate)}</td>
                      <td>{percent(item.benchmarkAvgER)}</td>
                      <td>{percent(item.leadRate)}</td>
                      <td>{item.benchmarkRank ? `#${item.benchmarkRank}` : "N/A"}</td>
                      <td><span className={`badge ${item.benchmarkSignal === "ABOVE_MARKET" ? "success" : item.benchmarkSignal === "BELOW_MARKET" ? "warning" : "neutral"}`}>{signalLabel(item.benchmarkSignal)}</span></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : (
              <p className="muted" style={{ margin: 0 }}>No service demand detected yet.</p>
            )}
          </section>

          <section className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
              <MessageCircle size={20} color="var(--accent)" />
              <h3 style={{ fontSize: 18, margin: 0 }}>Audience Signals</h3>
              {data.dataCoverage.comments < 30 && <span className="badge warning">LOW COMMENT SAMPLE</span>}
            </div>
            {data.dataCoverage.comments > 0 ? (
              <div className="grid cols-3">
                <AudiencePanel title="Lead Intent" rows={data.audienceSignals.leadIntentMix.map((item) => ({ label: item.label, value: item.count, share: item.share }))} empty="No lead comments yet." />
                <AudiencePanel title="Sentiment Mix" rows={data.audienceSignals.sentimentMix.map((item) => ({ label: item.sentiment, value: item.count, share: item.share }))} empty="No sentiment signals yet." />
                <AudiencePanel title="Lead Score" rows={scoreRows(data.audienceSignals.leadScoreBuckets)} empty="No scored leads yet." />
              </div>
            ) : (
              <p className="muted" style={{ margin: 0 }}>No comments crawled yet.</p>
            )}
            <div style={{ marginTop: 18, color: "var(--muted)", fontSize: 13 }}>
              {data.audienceSignals.responseTime
                ? `Author reply data: ${formatDuration(data.audienceSignals.responseTime.avgSeconds)} avg across ${data.audienceSignals.responseTime.count} replied leads.`
                : "Author response-time data is not available yet."}
            </div>
          </section>

          <section className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
              <Hash size={20} color="var(--accent)" />
              <h3 style={{ fontSize: 18, margin: 0 }}>Hashtag Analytics</h3>
            </div>
            {data.hashtags.length ? (
              <div className="table-scroll">
                <table className="table">
                  <thead><tr><th>Hashtag</th><th>Videos</th><th>Views</th><th>Avg ER</th><th>Leads</th><th>Lead Rate</th></tr></thead>
                  <tbody>{data.hashtags.slice(0, 14).map((item) => (
                    <tr key={item.key}>
                      <td>{item.label}</td>
                      <td>{item.videos}</td>
                      <td className="mono">{formatNum(item.views)}</td>
                      <td>{percent(item.avgEngagementRate)}</td>
                      <td>{item.leads}</td>
                      <td>{percent(item.leadRate)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : (
              <p className="muted" style={{ margin: 0 }}>No hashtags detected in crawled videos.</p>
            )}
          </section>

          <section className="card">
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 18 }}>
              <Clock3 size={20} color="var(--accent)" />
              <h3 style={{ fontSize: 18, margin: 0 }}>Golden Hour</h3>
              {warnings.includes("LOW_GOLDEN_HOUR_SAMPLE") && <span className="badge warning">LOW SAMPLE</span>}
            </div>
            {topGoldenHours.length ? (
              <div className="table-scroll">
                <table className="table">
                  <thead><tr><th>Hour</th><th>Videos</th><th>Avg Views</th><th>Avg ER</th><th>Leads</th><th>Signal</th></tr></thead>
                  <tbody>{topGoldenHours.map((item) => (
                    <tr key={item.hour}>
                      <td>{item.label}</td>
                      <td>{item.videos}</td>
                      <td className="mono">{formatNum(item.avgViews)}</td>
                      <td>{percent(item.avgEngagementRate)}</td>
                      <td>{item.leads}</td>
                      <td><span className={`badge ${item.lowSample ? "warning" : "success"}`}>{item.lowSample ? "LOW SAMPLE" : "RELIABLE"}</span></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : (
              <p className="muted" style={{ margin: 0 }}>No publish-time data available yet.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function AudiencePanel({ title, rows, empty }: { title: string; rows: Array<{ label: string; value: number; share: number }>; empty: string }) {
  return (
    <div>
      <div className="metric" style={{ marginBottom: 12 }}>{title}</div>
      {rows.length ? (
        <div style={{ display: "grid", gap: 10 }}>
          {rows.map((item) => <ProfileMeter key={item.label} label={item.label} value={item.value} share={item.share} />)}
        </div>
      ) : (
        <div className="muted" style={{ border: "1px dashed var(--panel-border)", borderRadius: 12, padding: 16, textAlign: "center" }}>{empty}</div>
      )}
    </div>
  );
}

function ProfileMeter({ label, value, share }: { label: string; value: number; share: number }) {
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 6 }}>
        <span>{label}</span>
        <span className="mono muted">{value} / {percent(share)}</span>
      </div>
      <div className="progress-line"><i style={{ width: `${Math.min(100, share * 100)}%` }} /></div>
    </div>
  );
}

function scoreRows(rows: ProfileIntelligence["audienceSignals"]["leadScoreBuckets"]) {
  const labelByBucket: Record<string, string> = { HOT: "Hot 70-100", WARM: "Warm 40-69", COLD: "Cold 0-39" };
  return ["HOT", "WARM", "COLD"].map((bucket) => {
    const row = rows.find((item) => item.bucket === bucket);
    return { label: labelByBucket[bucket], value: row?.count ?? 0, share: row?.share ?? 0 };
  }).filter((item) => item.value > 0);
}

function warningLabel(value: string) {
  const labels: Record<string, string> = {
    LOW_VIDEO_SAMPLE: "LOW VIDEO SAMPLE",
    LOW_COMMENT_SAMPLE: "LOW COMMENT SAMPLE",
    LOW_ANALYSIS_COVERAGE: "LOW ANALYSIS COVERAGE",
    LOW_GOLDEN_HOUR_SAMPLE: "LOW GOLDEN HOUR SAMPLE"
  };
  return labels[value] ?? value;
}

function signalLabel(value?: string) {
  if (value === "ABOVE_MARKET") return "ABOVE MARKET";
  if (value === "BELOW_MARKET") return "BELOW MARKET";
  return "NO MARKET DATA";
}

function formatDuration(seconds?: number) {
  const value = Number(seconds ?? 0);
  if (!Number.isFinite(value) || value <= 0) return "0s";
  if (value < 60) return `${Math.round(value)}s`;
  if (value < 3600) return `${Math.round(value / 60)}m`;
  return `${(value / 3600).toFixed(1)}h`;
}

function formatNum(value?: number) {
  const number = Number(value ?? 0);
  if (number >= 1000000) return `${(number / 1000000).toFixed(1)}M`;
  if (number >= 1000) return `${(number / 1000).toFixed(1)}K`;
  return String(number);
}

function percent(value?: number) {
  return `${(Number(value ?? 0) * 100).toFixed(1)}%`;
}

const tooltipStyle = {
  backgroundColor: "rgba(15, 23, 42, 0.94)",
  border: "1px solid var(--panel-border)",
  borderRadius: 8,
  color: "var(--ink)"
};

function ChannelAnalyticsBlock({
  data,
  pending,
  onGenerate,
  onForceRefresh
}: {
  data: any | null;
  pending: boolean;
  onGenerate: () => void;
  onForceRefresh: () => void;
}) {
  const status = data?.status;
  const isReady = status === "COMPLETED";
  const isFailed = status === "FAILED";
  const isRunning = status === "RUNNING" || status === "PENDING" || pending;
  const runningLabel = status === "PENDING" && !pending ? "Queued" : status === "RUNNING" || pending ? "Analyzing..." : "Queued";
  const isStale = data?.isStale === true;
  const hasData = isReady && data?.summary;

  const timeAgo = (date?: string) => {
    if (!date) return "";
    const ms = Date.now() - new Date(date).getTime();
    if (ms < 60_000) return "just now";
    if (ms < 3600_000) return `${Math.floor(ms / 60_000)}m ago`;
    if (ms < 86400_000) return `${Math.floor(ms / 3600_000)}h ago`;
    return `${Math.floor(ms / 86400_000)}d ago`;
  };

  return (
    <section className="card" style={{ marginBottom: 24 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: hasData ? 20 : 0, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <BrainCircuit size={22} color="var(--accent)" />
          <h2 style={{ fontSize: 20, margin: 0 }}>Channel Analytics</h2>
          {isStale && <span className="badge warning" style={{ fontSize: 11 }}>STALE</span>}
          {hasData && data?.confidence && (
            <span className={`badge ${data.confidence === "HIGH" ? "success" : data.confidence === "MEDIUM" ? "accent" : "warning"}`}>
              {data.confidence}
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {hasData && (
            <span className="muted" style={{ fontSize: 12 }}>
              {data.model} · {timeAgo(data.generatedAt)}
            </span>
          )}
          {isRunning ? (
            <button className="button secondary" disabled>
              <Loader2 size={16} className="spin-icon" /> {runningLabel}
            </button>
          ) : hasData ? (
            <button className="button secondary" onClick={isStale ? onGenerate : onForceRefresh}>
              <RefreshCw size={16} /> {isStale ? "Update Analytics" : "Force Refresh"}
            </button>
          ) : (
            <button className="button cta" onClick={onGenerate}>
              <BrainCircuit size={16} /> Generate Analytics
            </button>
          )}
        </div>
      </div>

      {isRunning && !hasData && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, padding: 48, color: "var(--muted)" }}>
          <Loader2 size={22} className="spin-icon" />
          <span>{status === "PENDING" && !pending ? "Channel analytics is queued." : "AI is analyzing channel data. This may take up to 60 seconds..."}</span>
        </div>
      )}

      {isFailed && !hasData && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "16px 0", color: "var(--warning)" }}>
          <AlertTriangle size={18} />
          <span>Analytics failed: {data?.error ?? "Unknown error"}. Try generating again.</span>
        </div>
      )}

      {!hasData && !isRunning && !isFailed && (
        <div style={{ textAlign: "center", padding: "32px 0", color: "var(--muted)" }}>
          <BrainCircuit size={40} style={{ marginBottom: 12, opacity: 0.4 }} />
          <p style={{ margin: "0 0 6px" }}>No channel analytics yet</p>
          <p style={{ margin: 0, fontSize: 13 }}>Generate AI-powered insights about this competitor&apos;s content strategy, audience quality, and opportunities.</p>
        </div>
      )}

      {hasData && (
        <>
          <div className="grid cols-4" style={{ marginBottom: 20 }}>
            <ScoreBar label="Audience Quality" score={data.audienceQualityScore} hint={data.audienceQuality} />
            <ScoreBar label="Trend Potential" score={data.trendPotentialScore} hint={data.trendPotential} />
            <ScoreBar label="Lead Quality" score={data.leadQualityScore} hint={data.leadQuality} />
            <ScoreBar label="Content Clarity" score={data.contentClarityScore} hint={data.contentClarity} />
          </div>

          <div style={{ background: "rgba(255,255,255,.035)", border: "1px solid var(--panel-border)", borderRadius: 12, padding: 16, marginBottom: 20, lineHeight: 1.6 }}>
            <div className="metric" style={{ marginBottom: 8 }}>Positioning</div>
            <p style={{ margin: 0 }}>{data.positioning}</p>
          </div>

          <div style={{ background: "rgba(255,255,255,.035)", border: "1px solid var(--panel-border)", borderRadius: 12, padding: 16, marginBottom: 20, lineHeight: 1.6 }}>
            <div className="metric" style={{ marginBottom: 8 }}>Summary</div>
            <p style={{ margin: 0 }}>{data.summary}</p>
          </div>

          {data.competitiveThreatLevel && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, marginBottom: 20 }}>
              <span className="muted" style={{ fontSize: 13 }}>Competitive Threat:</span>
              <span className={`badge ${data.competitiveThreatLevel === "HIGH" ? "warning" : data.competitiveThreatLevel === "MEDIUM" ? "accent" : "success"}`}>
                {data.competitiveThreatLevel}
              </span>
            </div>
          )}

          <div className="grid cols-2" style={{ marginBottom: 20 }}>
            <InsightList title="Content Strengths" items={data.contentStrengths} icon="success" />
            <InsightList title="Content Weaknesses" items={data.contentWeaknesses} icon="warning" />
          </div>

          <div className="grid cols-2" style={{ marginBottom: 20 }}>
            <InsightList title="Things To Copy" items={data.thingsToCopy} icon="accent" />
            <InsightList title="Things To Avoid" items={data.thingsToAvoid} icon="danger" />
          </div>

          {(data.serviceOpportunities?.length > 0 || data.leadQualityInsights?.length > 0) && (
            <div className="grid cols-2" style={{ marginBottom: 20 }}>
              <InsightList title="Service Opportunities" items={data.serviceOpportunities} icon="accent" />
              <InsightList title="Lead Quality Insights" items={data.leadQualityInsights} icon="success" />
            </div>
          )}

          {data.recommendedStrategy && (
            <div style={{ background: "rgba(99,102,241,.08)", border: "1px solid rgba(99,102,241,.25)", borderRadius: 12, padding: 16, marginBottom: 20, lineHeight: 1.6 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <Target size={18} color="var(--accent)" />
                <div className="metric">Recommended Strategy</div>
              </div>
              <p style={{ margin: 0 }}>{data.recommendedStrategy}</p>
            </div>
          )}

          {data.nextActions?.length > 0 && (
            <div>
              <div className="metric" style={{ marginBottom: 12 }}>Next Actions</div>
              <div style={{ display: "grid", gap: 10 }}>
                {data.nextActions.map((action: string, index: number) => (
                  <div key={index} style={{ display: "flex", alignItems: "flex-start", gap: 10, lineHeight: 1.5 }}>
                    <Target size={16} color="var(--success)" style={{ flexShrink: 0, marginTop: 3 }} />
                    <span>{action}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ScoreBar({ label, score, hint }: { label: string; score?: number; hint?: string }) {
  const value = Number(score ?? 0);
  const color = value >= 70 ? "#10B981" : value >= 40 ? "#FBBF24" : "#F43F5E";
  return (
    <div style={{ background: "rgba(255,255,255,.035)", border: "1px solid var(--panel-border)", borderRadius: 12, padding: 14 }}>
      <div className="metric" style={{ marginBottom: 8, fontSize: 12 }}>{label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 8 }}>
        <span style={{ fontSize: 28, fontWeight: 700, color }}>{value}</span>
        <span className="muted" style={{ fontSize: 13 }}>/100</span>
      </div>
      <div style={{ height: 6, background: "rgba(255,255,255,.08)", borderRadius: 3, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${Math.min(100, value)}%`, background: color, borderRadius: 3, transition: "width 0.6s ease" }} />
      </div>
      {hint && <div className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.4 }}>{hint}</div>}
    </div>
  );
}

function InsightList({ title, items, icon }: { title: string; items?: string[]; icon: string }) {
  const colors: Record<string, string> = {
    success: "var(--success)",
    warning: "var(--warning)",
    accent: "var(--accent)",
    danger: "#F43F5E"
  };
  const bulletColor = colors[icon] ?? "var(--muted)";
  if (!items?.length) return null;
  return (
    <div style={{ background: "rgba(255,255,255,.035)", border: "1px solid var(--panel-border)", borderRadius: 12, padding: 16 }}>
      <div className="metric" style={{ marginBottom: 12 }}>{title}</div>
      <div style={{ display: "grid", gap: 8 }}>
        {items.map((item, index) => (
          <div key={index} style={{ display: "flex", alignItems: "flex-start", gap: 8, lineHeight: 1.5, fontSize: 14 }}>
            <span style={{ color: bulletColor, fontSize: 18, lineHeight: 1, flexShrink: 0 }}>•</span>
            <span>{item}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

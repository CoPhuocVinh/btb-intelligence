"use client";

import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Download, ExternalLink, Eye, Heart, Loader2, MessageCircle, Play, RefreshCw, ShieldCheck, TrendingUp, Video, X } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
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
      apiFetch<MonitorDetail>(`/monitors/${username}`).catch(() => null)
    ])
      .then(([profileData, videoData, growthData, monitorData]) => {
        setProfile(profileData);
        setVideos(videoData);
        setGrowth(growthData);
        setMonitor(monitorData);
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

function formatNum(value?: number) {
  const number = Number(value ?? 0);
  if (number >= 1000000) return `${(number / 1000000).toFixed(1)}M`;
  if (number >= 1000) return `${(number / 1000).toFixed(1)}K`;
  return String(number);
}

function percent(value?: number) {
  return `${(Number(value ?? 0) * 100).toFixed(1)}%`;
}

"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowLeft, BarChart3, CheckCircle2, ExternalLink, Loader2, Play, Radar, RefreshCw, UserRound } from "lucide-react";
import { DashboardShell } from "../../dashboard-shell";
import { apiFetch } from "../../../lib/api";
import { useToast } from "../../toast-provider";

type ProfileDetail = {
  username: string;
  nickname?: string;
  avatar?: string;
  signature?: string;
  latestSnapshot?: any;
  isCompetitor?: boolean;
  crawledStats?: any;
};

type MonitorDetail = {
  username: string;
  status?: string;
};

export default function CompetitorDetailPage() {
  const params = useParams<{ username: string }>();
  const username = cleanUsername(decodeURIComponent(params.username));
  const [profile, setProfile] = useState<ProfileDetail | null>(null);
  const [videos, setVideos] = useState<any[]>([]);
  const [growth, setGrowth] = useState<any | null>(null);
  const [compareData, setCompareData] = useState<any | null>(null);
  const [monitor, setMonitor] = useState<MonitorDetail | null>(null);
  const [sort, setSort] = useState("playCount");
  const [loading, setLoading] = useState(true);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const toast = useToast();

  const competitor = compareData?.competitors?.[0] ?? {};
  const totalViews = profile?.crawledStats?.totalViews ?? competitor.totalViews ?? videos.reduce((sum, video) => sum + Number(video.playCount ?? 0), 0);
  const avgEngagementRate = profile?.crawledStats?.avgEngagementRate ?? competitor.avgEngagementRate ?? average(videos.map((video) => Number(video.engagementRate ?? 0)));
  const leadCount = profile?.crawledStats?.leadComments ?? competitor.leads ?? 0;
  const monitorIsRunning = monitor?.status === "BOOTSTRAPPING" || monitor?.status === "ACTIVE";
  const chartRows = useMemo(() => mergeGrowth(growth), [growth]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      apiFetch<ProfileDetail>(`/dashboard/profiles/${username}`).catch(() => null),
      apiFetch<any[]>(`/dashboard/profiles/${username}/videos?sort=${sort}`).catch(() => []),
      apiFetch<any>(`/dashboard/profiles/${username}/growth?days=30`).catch(() => null),
      apiFetch<any>(`/dashboard/competitors/compare?usernames=${username}&days=30`).catch(() => null),
      apiFetch<MonitorDetail>(`/monitors/${username}`).catch(() => null)
    ])
      .then(([profileData, videoData, growthData, compareResult, monitorData]) => {
        setProfile(profileData);
        setVideos(videoData);
        setGrowth(growthData);
        setCompareData(compareResult);
        setMonitor(monitorData);
      })
      .catch((error) => toast.error("Could not load competitor", { description: error?.message ?? "Please try again." }))
      .finally(() => setLoading(false));
  }, [username, sort]);

  async function runAction(action: string, work: () => Promise<void>) {
    if (pendingAction) return;
    setPendingAction(action);
    try {
      await work();
    } catch (error: any) {
      toast.error("Action failed", { description: error?.message ?? "Please try again." });
    } finally {
      setPendingAction(null);
    }
  }

  async function quickCrawl() {
    await runAction("quick", async () => {
      await apiFetch("/competitors", { method: "POST", body: JSON.stringify({ username }) });
      const run: any = await apiFetch("/crawl/tiktok/profile", {
        method: "POST",
        body: JSON.stringify({
          username,
          crawlMode: "QUICK",
          limitVideos: 20,
          crawlComments: true,
          crawlReplies: true,
          replyLeadOnly: true,
          downloadVideos: true
        })
      });
      toast.success("Quick crawl started", {
        description: `@${username} stays marked as competitor.`,
        actionLabel: "View run",
        actionHref: `/jobs/${run.runId ?? run.jobId}`
      });
    });
  }

  async function fullCrawl() {
    await runAction("full", async () => {
      await apiFetch("/competitors", { method: "POST", body: JSON.stringify({ username }) });
      const run: any = await apiFetch("/crawl/tiktok/profile", {
        method: "POST",
        body: JSON.stringify({
          username,
          crawlMode: "FULL_PROFILE",
          maxVideosSafetyLimit: 1000,
          crawlComments: true,
          crawlReplies: true,
          replyLeadOnly: true,
          downloadVideos: true
        })
      });
      toast.success("Full crawl started", {
        description: "Full profile discovery is queued with lazy replies enabled.",
        actionLabel: "View run",
        actionHref: `/jobs/${run.runId ?? run.jobId}`
      });
    });
  }

  async function enableMonitor() {
    if (monitorIsRunning) {
      toast.info("Monitor already running", { description: `@${username} is already tracked by scheduler.` });
      return;
    }
    await runAction("monitor", async () => {
      const result: any = await apiFetch("/monitors", {
        method: "POST",
        body: JSON.stringify({
          username,
          bootstrapDepth: "RECENT",
          bootstrapVideoLimit: 20,
          cadenceMinutes: 60,
          crawlCommentsForNewVideos: true,
          crawlRepliesForNewVideos: true,
          replyLeadOnly: true,
          downloadNewVideos: true,
          analyzeNewVideos: true
        })
      });
      setMonitor(result.monitor ?? { username, status: "BOOTSTRAPPING" });
      toast.success(result?.run?.runId ? "Monitor bootstrap started" : "Monitor enabled", {
        description: "The competitor will be refreshed on schedule.",
        actionLabel: result?.run?.runId ? "View run" : "Open monitors",
        actionHref: result?.run?.runId ? `/jobs/${result.run.runId}` : "/monitors"
      });
    });
  }

  return (
    <DashboardShell title={`@${username}`}>
      <section className="competitor-toolbar">
        <Link className="button secondary" href="/competitors"><ArrowLeft size={16} /> Competitors</Link>
        <Link className="button secondary" href={`/profiles/${encodeURIComponent(username)}`}><UserRound size={16} /> Open Profile</Link>
        <Link className="button secondary" href={`/competitors?compare=${encodeURIComponent(username)}`}><BarChart3 size={16} /> Compare</Link>
        <button className="button secondary" onClick={() => window.open(`https://www.tiktok.com/@${username}`, "_blank", "noopener,noreferrer")}><ExternalLink size={16} /> TikTok</button>
        <button className="button secondary" onClick={quickCrawl} disabled={pendingAction !== null}>
          {pendingAction === "quick" ? <Loader2 className="spin-icon" size={16} /> : <RefreshCw size={16} />} Quick Crawl
        </button>
        <button className="button secondary" onClick={fullCrawl} disabled={pendingAction !== null}>
          {pendingAction === "full" ? <Loader2 className="spin-icon" size={16} /> : <Play size={16} />} Full Crawl
        </button>
        <button className="button cta" onClick={enableMonitor} disabled={pendingAction !== null || monitorIsRunning}>
          {pendingAction === "monitor" ? <Loader2 className="spin-icon" size={16} /> : monitorIsRunning ? <CheckCircle2 size={16} /> : <Radar size={16} />}
          {monitorIsRunning ? "Monitor Active" : "Enable Monitor"}
        </button>
      </section>

      {loading ? (
        <section className="card" style={{ color: "var(--muted)", padding: 48, textAlign: "center" }}>Loading competitor...</section>
      ) : (
        <>
          <section className="card competitor-hero">
            <div className="competitor-identity">
              {profile?.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={profile.avatar} alt={`${username} avatar`} className="competitor-avatar" />
              ) : (
                <div className="competitor-avatar competitor-avatar-fallback">{username.slice(0, 1).toUpperCase()}</div>
              )}
              <div>
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <h2 style={{ margin: 0, fontSize: 28 }}>{profile?.nickname || `@${username}`}</h2>
                  <span className="badge success">COMPETITOR</span>
                  {monitorIsRunning && <span className="badge accent">{monitor?.status}</span>}
                </div>
                <div className="mono muted" style={{ marginTop: 6 }}>@{username}</div>
                <p style={{ lineHeight: 1.55, margin: "14px 0 0", maxWidth: 900 }}>
                  {profile?.signature || "No profile bio crawled yet. Run a quick crawl to collect profile metadata and latest videos."}
                </p>
              </div>
            </div>
          </section>

          <div className="grid cols-4" style={{ margin: "24px 0" }}>
            <Stat label="Followers" value={formatNum(profile?.latestSnapshot?.followerCount)} />
            <Stat label="Total Views" value={formatNum(totalViews)} />
            <Stat label="Avg ER" value={percent(avgEngagementRate)} />
            <Stat label="Leads" value={formatNum(leadCount)} />
            <Stat label="Videos" value={formatNum(profile?.crawledStats?.videosCrawled ?? videos.length)} />
            <Stat label="Comments" value={formatNum(profile?.crawledStats?.commentsCrawled)} />
            <Stat label="Downloads" value={formatNum(profile?.crawledStats?.videosDownloaded)} />
            <Stat label="Last Snapshot" value={profile?.latestSnapshot?.snapshotAt ? new Date(profile.latestSnapshot.snapshotAt).toLocaleDateString() : "N/A"} />
          </div>

          <section className="card" style={{ marginBottom: 24 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 18 }}>
              <div>
                <h2 style={{ margin: 0 }}>Growth Tracking</h2>
                <p className="muted" style={{ margin: "4px 0 0" }}>Follower and video metric snapshots for the last 30 days.</p>
              </div>
              {chartRows.length < 2 && <span className="badge warning">LOW SNAPSHOT SAMPLE</span>}
            </div>
            <div style={{ height: 300 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartRows} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="followers" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="5%" stopColor="#10B981" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="views" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="5%" stopColor="#6366F1" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#6366F1" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="date" stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={formatNum} />
                  <Tooltip contentStyle={{ backgroundColor: "rgba(15, 23, 42, 0.94)", border: "1px solid var(--panel-border)", borderRadius: 8, color: "var(--ink)" }} />
                  <Area type="monotone" dataKey="followers" stroke="#10B981" fill="url(#followers)" strokeWidth={2} />
                  <Area type="monotone" dataKey="views" stroke="#6366F1" fill="url(#views)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="card">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 18 }}>
              <div>
                <h2 style={{ margin: 0 }}>Video Performance</h2>
                <p className="muted" style={{ margin: "4px 0 0" }}>Only videos crawled for @{username} are listed here.</p>
              </div>
              <select className="input" value={sort} onChange={(event) => setSort(event.target.value)} style={{ width: 220 }}>
                <option value="playCount">Highest Views</option>
                <option value="engagementRate">Top ER</option>
                <option value="commentCount">Most Comments</option>
                <option value="createTime">Newest First</option>
              </select>
            </div>
            <div className="table-scroll">
              <table className="table table-wide competitor-video-table">
                <thead>
                  <tr>
                    <th>Caption</th>
                    <th>Pillar</th>
                    <th>Views</th>
                    <th>ER</th>
                    <th>Comments</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {videos.map((video) => (
                    <tr key={video.awemeId}>
                      <td>
                        <div className="competitor-caption">{video.desc || video.awemeId}</div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                          {(video.analysis?.services ?? []).slice(0, 4).map((service: string) => <span className="badge accent" key={service}>{service}</span>)}
                          {(video.hashtags ?? []).slice(0, 3).map((tag: string) => <span className="badge neutral" key={tag}>#{tag}</span>)}
                        </div>
                      </td>
                      <td>{video.analysis?.contentPillar ? <span className="badge accent">{video.analysis.contentPillar}</span> : <span className="muted">N/A</span>}</td>
                      <td className="mono">{formatNum(video.playCount)}</td>
                      <td>{percent(video.engagementRate)}</td>
                      <td className="mono">{formatNum(video.commentCount)}</td>
                      <td>
                        <button className="button secondary compact-button" onClick={() => window.open(video.tiktokUrl || `https://www.tiktok.com/@${username}/video/${video.awemeId}`, "_blank", "noopener,noreferrer")}>
                          <ExternalLink size={12} /> Open
                        </button>
                      </td>
                    </tr>
                  ))}
                  {videos.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ textAlign: "center", padding: 36, color: "var(--muted)" }}>
                        No videos crawled for this competitor yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes spin { 100% { transform: rotate(360deg); } }
        .spin-icon { animation: spin 1s linear infinite; }
        .competitor-toolbar {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
          margin-bottom: 24px;
        }
        .competitor-hero { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; }
        .competitor-identity { display: flex; gap: 18px; min-width: 0; }
        .competitor-avatar {
          border: 1px solid var(--panel-border);
          border-radius: 999px;
          height: 82px;
          object-fit: cover;
          width: 82px;
          flex: 0 0 auto;
        }
        .competitor-avatar-fallback {
          align-items: center;
          background: rgba(99, 102, 241, 0.16);
          color: var(--accent);
          display: flex;
          font-size: 28px;
          font-weight: 800;
          justify-content: center;
        }
        .competitor-caption {
          line-height: 1.45;
          max-width: 820px;
          white-space: normal;
        }
        .competitor-video-table td { vertical-align: top; }
        .compact-button { min-height: 0; padding: 6px 10px; font-size: 12px; }
        @media (max-width: 860px) {
          .competitor-identity { flex-direction: column; }
          .competitor-toolbar .button { width: 100%; justify-content: center; }
        }
      ` }} />
    </DashboardShell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card" style={{ padding: 18 }}>
      <div className="metric">{label}</div>
      <strong style={{ fontSize: 24 }}>{value}</strong>
    </div>
  );
}

function mergeGrowth(growth: any) {
  const rows = new Map<string, any>();
  for (const point of growth?.profileSnapshots ?? []) {
    rows.set(point.date, { ...(rows.get(point.date) ?? { date: point.date }), followers: point.followerCount ?? 0 });
  }
  for (const point of growth?.videoSnapshots ?? []) {
    rows.set(point.date, { ...(rows.get(point.date) ?? { date: point.date }), views: point.totalViews ?? 0 });
  }
  return Array.from(rows.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function average(values: number[]) {
  const valid = values.filter((value) => Number.isFinite(value));
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : 0;
}

function cleanUsername(value: string) {
  return value.trim().replace(/^@+/, "");
}

function formatNum(value?: number) {
  const number = Number(value ?? 0);
  if (number >= 1000000) return `${(number / 1000000).toFixed(1)}M`;
  if (number >= 1000) return `${(number / 1000).toFixed(1)}K`;
  return String(Math.round(number));
}

function percent(value?: number) {
  return `${(Number(value ?? 0) * 100).toFixed(1)}%`;
}

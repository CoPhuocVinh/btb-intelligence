"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { Line, LineChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronDown, ChevronUp, ExternalLink, Loader2, Play, Plus, Radar, RefreshCw, Settings2, ShieldCheck } from "lucide-react";
import { DashboardShell } from "../dashboard-shell";
import { apiFetch } from "../../lib/api";
import { useToast } from "../toast-provider";

export default function CompetitorsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [trackUsername, setTrackUsername] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [compareUsernames, setCompareUsernames] = useState("");
  const [compareData, setCompareData] = useState<any>();
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [crawlConfig, setCrawlConfig] = useState({
    limitVideos: 50,
    fullCrawlSafetyLimit: 1000,
    crawlComments: true,
    maxCommentsPerVideo: 200,
    crawlReplies: true,
    maxRepliesPerComment: 20,
    replyLeadOnly: true,
    downloadVideos: true,
    cadenceMinutes: 60,
    bootstrapVideoLimit: 20,
    refreshVideoLimit: 20,
    proxyUrl: ""
  });
  const toast = useToast();

  const competitorNames = useMemo(() => items.map((item) => item.username).join(","), [items]);

  const load = () => apiFetch<any[]>("/competitors").then(setItems).catch((error) => {
    toast.error("Could not load competitors", { description: error?.message ?? "Please try again." });
  });

  useEffect(() => {
    const initialCompare = cleanUsernameList(new URLSearchParams(window.location.search).get("compare") ?? "");
    load();
    if (initialCompare) setCompareUsernames(initialCompare);
    runCompare(initialCompare).catch((error) => {
      toast.error("Could not load comparison", { description: error?.message ?? "Please try again." });
    });
  }, []);

  async function runCompare(value = compareUsernames) {
    const params = new URLSearchParams({ days: "30" });
    if (value.trim()) params.set("usernames", value);
    setCompareData(await apiFetch(`/dashboard/competitors/compare?${params}`));
  }

  const normalizedTrackUsername = cleanUsername(trackUsername);

  async function trackOnly() {
    if (!normalizedTrackUsername) return;
    await runTrackWorkflow("save", async () => {
      await ensureCompetitor(normalizedTrackUsername);
      toast.success("Competitor tracked", { description: `@${normalizedTrackUsername} is now listed as a competitor.` });
    });
  }

  async function trackAndCrawl(event: FormEvent) {
    event.preventDefault();
    await quickCrawl();
  }

  async function quickCrawl() {
    if (!normalizedTrackUsername) return;
    await runTrackWorkflow("quick", async () => {
      await ensureCompetitor(normalizedTrackUsername);
      const run: any = await apiFetch("/crawl/tiktok/profile", {
        method: "POST",
        body: JSON.stringify({
          username: normalizedTrackUsername,
          crawlMode: "QUICK",
          limitVideos: crawlConfig.limitVideos,
          maxCommentsPerVideo: crawlConfig.maxCommentsPerVideo,
          crawlComments: crawlConfig.crawlComments,
          crawlReplies: crawlConfig.crawlReplies,
          maxRepliesPerComment: crawlConfig.maxRepliesPerComment,
          replyLeadOnly: crawlConfig.replyLeadOnly,
          downloadVideos: crawlConfig.downloadVideos,
          proxyUrl: crawlConfig.proxyUrl
        })
      });
      toast.success("Quick crawl started", {
        description: `@${normalizedTrackUsername} has been queued as a competitor.`,
        actionLabel: "View run",
        actionHref: `/jobs/${run.runId ?? run.jobId}`
      });
    });
  }

  async function fullCrawl() {
    if (!normalizedTrackUsername) return;
    await runTrackWorkflow("full", async () => {
      await ensureCompetitor(normalizedTrackUsername);
      const run: any = await apiFetch("/crawl/tiktok/profile", {
        method: "POST",
        body: JSON.stringify({
          username: normalizedTrackUsername,
          crawlMode: "FULL_PROFILE",
          maxVideosSafetyLimit: crawlConfig.fullCrawlSafetyLimit,
          maxCommentsPerVideo: crawlConfig.maxCommentsPerVideo,
          crawlComments: crawlConfig.crawlComments,
          crawlReplies: crawlConfig.crawlReplies,
          maxRepliesPerComment: crawlConfig.maxRepliesPerComment,
          replyLeadOnly: crawlConfig.replyLeadOnly,
          downloadVideos: crawlConfig.downloadVideos,
          proxyUrl: crawlConfig.proxyUrl
        })
      });
      toast.success("Full crawl started", {
        description: `Full profile discovery is queued for @${normalizedTrackUsername}.`,
        actionLabel: "View run",
        actionHref: `/jobs/${run.runId ?? run.jobId}`
      });
    });
  }

  async function enableMonitor(bootstrapDepth: "RECENT" | "FULL" = "RECENT") {
    if (!normalizedTrackUsername) return;
    await runTrackWorkflow(bootstrapDepth === "FULL" ? "monitorFull" : "monitor", async () => {
      await ensureCompetitor(normalizedTrackUsername);
      const result: any = await apiFetch("/monitors", {
        method: "POST",
        body: JSON.stringify({
          username: normalizedTrackUsername,
          bootstrapDepth,
          bootstrapVideoLimit: crawlConfig.bootstrapVideoLimit,
          refreshVideoLimit: crawlConfig.refreshVideoLimit,
          maxVideosSafetyLimit: crawlConfig.fullCrawlSafetyLimit,
          cadenceMinutes: crawlConfig.cadenceMinutes,
          crawlCommentsForNewVideos: crawlConfig.crawlComments,
          crawlRepliesForNewVideos: crawlConfig.crawlReplies,
          replyLeadOnly: crawlConfig.replyLeadOnly,
          downloadNewVideos: crawlConfig.downloadVideos,
          analyzeNewVideos: true,
          proxyUrl: crawlConfig.proxyUrl
        })
      });
      toast.success(result?.alreadyEnabled ? "Monitor already active" : bootstrapDepth === "FULL" ? "Full monitor bootstrap started" : "Monitor enabled", {
        description: `@${normalizedTrackUsername} will stay in the competitor list.`,
        actionLabel: result?.run?.runId ? "View run" : "Open monitors",
        actionHref: result?.run?.runId ? `/jobs/${result.run.runId}` : "/monitors"
      });
    });
  }

  async function ensureCompetitor(username: string) {
    await apiFetch("/competitors", { method: "POST", body: JSON.stringify({ username }) });
  }

  async function runTrackWorkflow(action: string, work: () => Promise<void>) {
    setBusyAction(action);
    try {
      await work();
      setTrackUsername("");
      await load();
      await runCompare(compareUsernames);
    } catch (error: any) {
      toast.error("Could not start workflow", { description: error?.message ?? "Please try again." });
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <DashboardShell title="Competitors">
      <section className="card" style={{ marginBottom: 32 }}>
        <form onSubmit={trackAndCrawl}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 18, flexWrap: "wrap", marginBottom: 18 }}>
            <div>
              <h2 style={{ fontSize: 20, margin: "0 0 6px" }}>Track Competitor</h2>
              <p className="muted" style={{ margin: 0 }}>Add a TikTok profile as competitor, then optionally crawl it in the same action.</p>
            </div>
            <span className="badge success"><ShieldCheck size={14} /> Auto marks as competitor</span>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(260px, 1fr) auto", gap: 12, alignItems: "center" }}>
            <input
              className="input"
              value={trackUsername}
              onChange={(event) => setTrackUsername(event.target.value)}
              placeholder="@username"
              required
            />
            <button className="button secondary" type="button" onClick={trackOnly} disabled={busyAction !== null || !normalizedTrackUsername}>
              {busyAction === "save" ? <Loader2 className="toast-spin" size={18} /> : <Plus size={18} />} Save Only
            </button>
          </div>

          <div className="competitor-action-grid">
            <button className="button cta" type="submit" disabled={busyAction !== null || !normalizedTrackUsername}>
              {busyAction === "quick" ? <Loader2 className="toast-spin" size={18} /> : <RefreshCw size={18} />} Quick Crawl
            </button>
            <button className="button secondary" type="button" onClick={fullCrawl} disabled={busyAction !== null || !normalizedTrackUsername}>
              {busyAction === "full" ? <Loader2 className="toast-spin" size={18} /> : <Play size={18} />} Full Crawl
            </button>
            <button className="button secondary" type="button" onClick={() => enableMonitor("RECENT").catch(console.error)} disabled={busyAction !== null || !normalizedTrackUsername}>
              {busyAction === "monitor" ? <Loader2 className="toast-spin" size={18} /> : <Radar size={18} />} Enable Monitor
            </button>
            <button className="button secondary" type="button" onClick={() => enableMonitor("FULL").catch(console.error)} disabled={busyAction !== null || !normalizedTrackUsername}>
              {busyAction === "monitorFull" ? <Loader2 className="toast-spin" size={18} /> : <Radar size={18} />} Full Monitor Bootstrap
            </button>
          </div>

          <button
            type="button"
            className="button secondary"
            onClick={() => setShowAdvanced(!showAdvanced)}
            style={{ width: "100%", justifyContent: "space-between", marginTop: 16 }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Settings2 size={16} /> Crawl Configuration
            </span>
            {showAdvanced ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>

          {showAdvanced && (
            <div className="grid cols-2" style={{ gap: 16, background: "var(--bg)", padding: 16, borderRadius: 8, border: "1px solid var(--line)", marginTop: 16 }}>
              <div className="form-group">
                <label className="form-label">Limit Videos</label>
                <input type="number" className="input" value={crawlConfig.limitVideos} onChange={event => setCrawlConfig({ ...crawlConfig, limitVideos: Number(event.target.value) })} min="1" />
              </div>
              <div className="form-group">
                <label className="form-label">Full Crawl Safety Limit</label>
                <input type="number" className="input" value={crawlConfig.fullCrawlSafetyLimit} onChange={event => setCrawlConfig({ ...crawlConfig, fullCrawlSafetyLimit: Number(event.target.value) })} min="1" />
              </div>
              <div className="form-group" style={{ justifyContent: "center", paddingTop: 20 }}>
                <label className="checkbox-label">
                  <input type="checkbox" checked={crawlConfig.downloadVideos} onChange={event => setCrawlConfig({ ...crawlConfig, downloadVideos: event.target.checked })} />
                  Download Video Files (MP4)
                </label>
              </div>
              <div className="form-group">
                <label className="form-label">Monitor Cadence (Minutes)</label>
                <input type="number" className="input" value={crawlConfig.cadenceMinutes} onChange={event => setCrawlConfig({ ...crawlConfig, cadenceMinutes: Number(event.target.value) })} min="5" />
              </div>
              <div className="form-group">
                <label className="form-label">Monitor Bootstrap Videos</label>
                <input type="number" className="input" value={crawlConfig.bootstrapVideoLimit} onChange={event => setCrawlConfig({ ...crawlConfig, bootstrapVideoLimit: Number(event.target.value) })} min="1" />
              </div>
              <div className="form-group">
                <label className="form-label">Monitor Refresh Videos</label>
                <input type="number" className="input" value={crawlConfig.refreshVideoLimit} onChange={event => setCrawlConfig({ ...crawlConfig, refreshVideoLimit: Number(event.target.value) })} min="1" />
              </div>
              <div className="form-group" style={{ gridColumn: "1 / -1", borderTop: "1px solid var(--line)", paddingTop: 16 }}>
                <label className="checkbox-label">
                  <input type="checkbox" checked={crawlConfig.crawlComments} onChange={event => setCrawlConfig({ ...crawlConfig, crawlComments: event.target.checked })} />
                  <strong style={{ color: "var(--ink)" }}>Crawl Comments</strong>
                </label>
              </div>
              {crawlConfig.crawlComments && (
                <>
                  <div className="form-group">
                    <label className="form-label">Max Comments / Video</label>
                    <input type="number" className="input" value={crawlConfig.maxCommentsPerVideo} onChange={event => setCrawlConfig({ ...crawlConfig, maxCommentsPerVideo: Number(event.target.value) })} min="1" />
                  </div>
                  <div className="form-group" style={{ paddingTop: 20 }}>
                    <label className="checkbox-label">
                      <input type="checkbox" checked={crawlConfig.crawlReplies} onChange={event => setCrawlConfig({ ...crawlConfig, crawlReplies: event.target.checked })} />
                      Crawl Replies
                    </label>
                  </div>
                  {crawlConfig.crawlReplies && (
                    <>
                      <div className="form-group">
                        <label className="form-label">Max Replies / Comment</label>
                        <input type="number" className="input" value={crawlConfig.maxRepliesPerComment} onChange={event => setCrawlConfig({ ...crawlConfig, maxRepliesPerComment: Number(event.target.value) })} min="1" />
                      </div>
                      <div className="form-group" style={{ paddingTop: 20 }}>
                        <label className="checkbox-label">
                          <input type="checkbox" checked={crawlConfig.replyLeadOnly} onChange={event => setCrawlConfig({ ...crawlConfig, replyLeadOnly: event.target.checked })} />
                          Only crawl replies for Leads
                        </label>
                      </div>
                    </>
                  )}
                </>
              )}
              <div className="form-group" style={{ gridColumn: "1 / -1", borderTop: "1px solid var(--line)", paddingTop: 16 }}>
                <label className="form-label">Proxy URL (Optional)</label>
                <input type="text" className="input" value={crawlConfig.proxyUrl} onChange={event => setCrawlConfig({ ...crawlConfig, proxyUrl: event.target.value })} placeholder="http://user:pass@host:port" />
              </div>
            </div>
          )}
        </form>
      </section>

      <section className="card" style={{ marginBottom: 32 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 18 }}>
          <div>
            <h2 style={{ fontSize: 18, margin: "0 0 4px" }}>Competitor Comparison</h2>
            <p className="muted" style={{ margin: 0 }}>Only active competitors are used by default.</p>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <input className="input" value={compareUsernames} onChange={(event) => setCompareUsernames(event.target.value)} placeholder={competitorNames || "spa_a,spa_b,spa_c"} style={{ width: 280 }} />
            <button className="button secondary" onClick={() => runCompare().catch(console.error)}>Compare</button>
          </div>
        </div>
        <div className="grid cols-2">
          <div style={{ height: 280 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={mergeCompareGrowth(compareData?.competitors ?? [])} margin={{ top: 8, right: 12, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="date" stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={formatNum} />
                <Tooltip contentStyle={{ backgroundColor: "rgba(15, 23, 42, 0.94)", border: "1px solid var(--panel-border)", borderRadius: 8, color: "var(--ink)" }} />
                {(compareData?.competitors ?? []).map((item: any, index: number) => (
                  <Line key={item.username} type="monotone" dataKey={item.username} stroke={["#10B981", "#6366F1", "#F43F5E"][index % 3]} strokeWidth={2} dot={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="table-scroll">
            <table className="table">
              <thead><tr><th>Competitor</th><th>Views</th><th>Avg ER</th><th>Leads</th><th></th></tr></thead>
              <tbody>{(compareData?.competitors ?? []).map((item: any) => (
                <tr key={item.username}>
                  <td>@{item.username}</td>
                  <td className="mono">{formatNum(item.totalViews)}</td>
                  <td>{percent(item.avgEngagementRate)}</td>
                  <td>{item.leads}</td>
                  <td><Link className="button secondary compact-button" href={`/competitors/${item.username}`}>Open</Link></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="card">
        <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Tracked Competitors</h2>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Username</th>
                <th>Display Name</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.username}>
                  <td style={{ fontWeight: 600 }}>@{item.username}</td>
                  <td>{item.displayName || <span className="muted">N/A</span>}</td>
                  <td><span className="badge success">Competitor</span></td>
                  <td>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <Link href={`/competitors/${item.username}`} className="button secondary compact-button">Open</Link>
                      <Link href={`/profiles/${item.username}`} className="button secondary compact-button">Profile</Link>
                      <button className="button secondary compact-button" onClick={() => window.open(`https://www.tiktok.com/@${item.username}`, "_blank", "noopener,noreferrer")}>
                        <ExternalLink size={12} /> TikTok
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={4} style={{ textAlign: "center", padding: 32, color: "var(--muted)" }}>
                    No competitors tracked yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <style dangerouslySetInnerHTML={{ __html: `
        .compact-button { min-height: 0; padding: 6px 10px; font-size: 12px; }
        .competitor-action-grid {
          display: grid;
          gap: 12px;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          margin-top: 12px;
        }
        .competitor-action-grid .button { justify-content: center; }
        @media (max-width: 860px) {
          form > div[style*="grid-template-columns"] { grid-template-columns: 1fr !important; }
          .competitor-action-grid { grid-template-columns: 1fr; }
        }
      ` }} />
    </DashboardShell>
  );
}

function mergeCompareGrowth(competitors: any[]) {
  const rows = new Map<string, any>();
  for (const competitor of competitors) {
    for (const point of competitor.growth?.profileSnapshots ?? []) {
      const row = rows.get(point.date) ?? { date: point.date };
      row[competitor.username] = point.followerCount ?? 0;
      rows.set(point.date, row);
    }
  }
  return Array.from(rows.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function cleanUsername(value: string) {
  return value.trim().replace(/^@+/, "");
}

function cleanUsernameList(value: string) {
  return value
    .split(",")
    .map(cleanUsername)
    .filter(Boolean)
    .slice(0, 3)
    .join(",");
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

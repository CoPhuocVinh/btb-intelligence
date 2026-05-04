"use client";

import { FormEvent, useEffect, useState } from "react";
import { Pause, Play, RefreshCw, Radar } from "lucide-react";
import { DashboardShell } from "../dashboard-shell";
import { apiFetch } from "../../lib/api";

type Monitor = {
  username: string;
  enabled: boolean;
  status: string;
  cadenceMinutes?: number;
  bootstrapDepth?: string;
  bootstrapVideoLimit?: number;
  refreshVideoLimit?: number;
  crawlCommentsForNewVideos?: boolean;
  downloadNewVideos?: boolean;
  analyzeNewVideos?: boolean;
  proxyUrlMasked?: string;
  nextRunAt?: string;
  lastRunAt?: string;
  lastStatus?: string;
  lastError?: string;
  consecutiveFailures?: number;
};

export default function MonitorsPage() {
  const [items, setItems] = useState<Monitor[]>([]);
  const [username, setUsername] = useState("");
  const [bootstrapDepth, setBootstrapDepth] = useState("RECENT");
  const [bootstrapVideoLimit, setBootstrapVideoLimit] = useState(20);
  const [cadenceMinutes, setCadenceMinutes] = useState(60);
  const [refreshVideoLimit, setRefreshVideoLimit] = useState(20);
  const [crawlCommentsForNewVideos, setCrawlCommentsForNewVideos] = useState(true);
  const [downloadNewVideos, setDownloadNewVideos] = useState(false);
  const [analyzeNewVideos, setAnalyzeNewVideos] = useState(true);
  const [proxyUrl, setProxyUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => apiFetch<Monitor[]>("/monitors").then(setItems).catch(console.error);
  useEffect(() => { load(); }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!username.trim()) return;
    setBusy("create");
    try {
      await apiFetch("/monitors", {
        method: "POST",
        body: JSON.stringify({
          username,
          bootstrapDepth,
          bootstrapVideoLimit,
          cadenceMinutes,
          refreshVideoLimit,
          crawlCommentsForNewVideos,
          downloadNewVideos,
          analyzeNewVideos,
          proxyUrl
        })
      });
      setUsername("");
      load();
    } finally {
      setBusy(null);
    }
  }

  async function action(path: string, key: string) {
    setBusy(key);
    try {
      await apiFetch(path, { method: "POST" });
      load();
    } finally {
      setBusy(null);
    }
  }

  async function patch(username: string, body: Record<string, unknown>, key: string) {
    setBusy(key);
    try {
      await apiFetch(`/monitors/${username}`, { method: "PATCH", body: JSON.stringify(body) });
      load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <DashboardShell title="Monitors">
      <section className="card" style={{ marginBottom: 24 }}>
        <form onSubmit={create} className="monitor-form">
          <div className="form-group">
            <label className="form-label">Username</label>
            <input className="input" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="@username" />
          </div>
          <div className="form-group">
            <label className="form-label">Bootstrap</label>
            <select className="input" value={bootstrapDepth} onChange={(event) => setBootstrapDepth(event.target.value)}>
              <option value="RECENT">Recent videos</option>
              <option value="CUSTOM">Custom limit</option>
              <option value="FULL">Full profile</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Video Limit</label>
            <input className="input" type="number" min={1} value={bootstrapVideoLimit} onChange={(event) => setBootstrapVideoLimit(Number(event.target.value))} />
          </div>
          <div className="form-group">
            <label className="form-label">Cadence Minutes</label>
            <input className="input" type="number" min={15} value={cadenceMinutes} onChange={(event) => setCadenceMinutes(Number(event.target.value))} />
          </div>
          <div className="form-group">
            <label className="form-label">Refresh Limit</label>
            <input className="input" type="number" min={1} value={refreshVideoLimit} onChange={(event) => setRefreshVideoLimit(Number(event.target.value))} />
          </div>
          <div className="form-group">
            <label className="form-label">Proxy</label>
            <input className="input" value={proxyUrl} onChange={(event) => setProxyUrl(event.target.value)} placeholder="http://user:pass@host:port" />
          </div>
          <label className="checkbox-label"><input type="checkbox" checked={crawlCommentsForNewVideos} onChange={(event) => setCrawlCommentsForNewVideos(event.target.checked)} /> Comments</label>
          <label className="checkbox-label"><input type="checkbox" checked={downloadNewVideos} onChange={(event) => setDownloadNewVideos(event.target.checked)} /> Downloads</label>
          <label className="checkbox-label"><input type="checkbox" checked={analyzeNewVideos} onChange={(event) => setAnalyzeNewVideos(event.target.checked)} /> Analytics</label>
          <button className="button cta" type="submit" disabled={busy === "create"}><Radar size={16} /> Enable Monitor</button>
        </form>
      </section>

      <section className="card">
        <div className="table-scroll">
          <table className="table">
            <thead><tr><th>Profile</th><th>Status</th><th>Cadence</th><th>Bootstrap</th><th>Settings</th><th>Last / Next</th><th>Failures</th><th>Actions</th></tr></thead>
            <tbody>{items.map((item) => (
              <tr key={item.username}>
                <td className="mono">@{item.username}</td>
                <td><span className={`badge ${item.status === "ACTIVE" ? "success" : item.status?.includes("PAUSED") || item.status === "ERROR" ? "warning" : "accent"}`}>{item.status}</span></td>
                <td>{item.cadenceMinutes ?? 60}m</td>
                <td>{item.bootstrapDepth ?? "RECENT"} / {item.bootstrapVideoLimit ?? 20}</td>
                <td>
                  <div className="muted">Refresh {item.refreshVideoLimit ?? 20} videos</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                    <span className={`badge ${item.crawlCommentsForNewVideos !== false ? "success" : "neutral"}`}>Comments</span>
                    <span className={`badge ${item.downloadNewVideos ? "success" : "neutral"}`}>Downloads</span>
                    <span className={`badge ${item.analyzeNewVideos !== false ? "success" : "neutral"}`}>Analytics</span>
                  </div>
                  {item.proxyUrlMasked && <div className="muted" style={{ marginTop: 6 }}>{item.proxyUrlMasked}</div>}
                </td>
                <td>
                  <div className="muted">{formatDate(item.lastRunAt) || "No run yet"}</div>
                  <div>{formatDate(item.nextRunAt) || "-"}</div>
                </td>
                <td>{item.consecutiveFailures ?? 0}{item.lastError ? <div className="muted">{short(item.lastError)}</div> : null}</td>
                <td>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="button secondary" onClick={() => action(`/monitors/${item.username}/run-now`, `${item.username}-run`)} disabled={busy?.startsWith(item.username)}>
                      <RefreshCw size={14} /> Run
                    </button>
                    {item.enabled ? (
                      <button className="button secondary" onClick={() => action(`/monitors/${item.username}/pause`, `${item.username}-pause`)} disabled={busy?.startsWith(item.username)}>
                        <Pause size={14} /> Pause
                      </button>
                    ) : (
                      <button className="button secondary" onClick={() => action(`/monitors/${item.username}/resume`, `${item.username}-resume`)} disabled={busy?.startsWith(item.username)}>
                        <Play size={14} /> Resume
                      </button>
                    )}
                    <button className="button secondary" onClick={() => patch(item.username, { crawlCommentsForNewVideos: item.crawlCommentsForNewVideos === false }, `${item.username}-comments`)} disabled={busy?.startsWith(item.username)}>
                      Comments
                    </button>
                    <button className="button secondary" onClick={() => patch(item.username, { downloadNewVideos: !item.downloadNewVideos }, `${item.username}-downloads`)} disabled={busy?.startsWith(item.username)}>
                      Downloads
                    </button>
                    <button className="button secondary" onClick={() => patch(item.username, { analyzeNewVideos: item.analyzeNewVideos === false }, `${item.username}-analytics`)} disabled={busy?.startsWith(item.username)}>
                      Analytics
                    </button>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      <style dangerouslySetInnerHTML={{ __html: `
        .monitor-form {
          align-items: end;
          display: grid;
          gap: 16px;
	          grid-template-columns: minmax(220px, 1fr) repeat(5, minmax(140px, 180px)) repeat(3, auto) auto;
        }
        @media (max-width: 980px) {
          .monitor-form { grid-template-columns: 1fr; }
        }
      ` }} />
    </DashboardShell>
  );
}

function formatDate(value?: string) {
  if (!value) return "";
  return new Date(value).toLocaleString();
}

function short(value: string) {
  return value.length > 80 ? `${value.slice(0, 77)}...` : value;
}

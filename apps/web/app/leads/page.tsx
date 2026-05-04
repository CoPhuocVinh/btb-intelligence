"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "../dashboard-shell";
import { API_URL, apiFetch, getToken } from "../../lib/api";
import { Download, ExternalLink, MessageSquareText, MessageSquareHeart, Percent, Clock3 } from "lucide-react";

type CommentSummary = {
  totalComments: number;
  totalLeads: number;
  leadRate: number;
  latestComments: any[];
};

export default function LeadsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [summary, setSummary] = useState<CommentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [intent, setIntent] = useState("");
  const [sentiment, setSentiment] = useState("");
  const [username, setUsername] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    load();
  }, [intent, sentiment, username, from, to]);

  function queryString() {
    const params = new URLSearchParams({ limit: "200" });
    if (intent) params.set("intent", intent);
    if (sentiment) params.set("sentiment", sentiment);
    if (username.trim()) params.set("username", username.trim());
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return params.toString();
  }

  function load() {
    setLoading(true);
    Promise.all([
      apiFetch<any>(`/dashboard/comments/leads?${queryString()}`),
      apiFetch<CommentSummary>("/dashboard/comments/summary")
    ])
      .then(([leadResponse, commentSummary]) => {
        setItems(leadResponse.items ?? leadResponse.leads ?? leadResponse);
        setSummary(commentSummary);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }

  async function exportCsv() {
    const token = getToken();
    const response = await fetch(`${API_URL}/dashboard/comments/leads/export.csv?${queryString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
    if (!response.ok) throw new Error(await response.text());
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "btb-leads.csv";
    anchor.click();
    window.URL.revokeObjectURL(url);
  }

  const metrics = [
    { label: "Comments Crawled", value: summary?.totalComments ?? 0, icon: MessageSquareText },
    { label: "Lead Comments", value: summary?.totalLeads ?? 0, icon: MessageSquareHeart },
    { label: "Lead Rate", value: `${((summary?.leadRate ?? 0) * 100).toFixed(1)}%`, icon: Percent }
  ];

  return (
    <DashboardShell title="Lead Comments">
      <div className="grid cols-3" style={{ marginBottom: 24 }}>
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <section className="card" key={metric.label}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
                <div>
                  <div className="metric">{metric.label}</div>
                  <div className="value">{metric.value}</div>
                </div>
                <Icon size={28} color="var(--accent)" />
              </div>
            </section>
          );
        })}
      </div>

      <section className="card">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 18, alignItems: "center" }}>
          <input className="input" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="@username" style={{ width: 180 }} />
          <select className="input" value={intent} onChange={(event) => setIntent(event.target.value)} style={{ width: 160 }}>
            <option value="">All intents</option>
            {["PRICE", "ADDRESS", "CONSULTING", "BOOKING", "COMPLAINT", "PRAISE", "SPAM", "OTHER"].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select className="input" value={sentiment} onChange={(event) => setSentiment(event.target.value)} style={{ width: 160 }}>
            <option value="">All sentiment</option>
            {["POSITIVE", "NEGATIVE", "NEUTRAL"].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <input className="input" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          <input className="input" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          <button className="button cta" style={{ marginLeft: "auto" }} onClick={() => exportCsv().catch(console.error)}>
            <Download size={16} /> Export CSV
          </button>
        </div>
        {loading ? (
          <div className="muted" style={{ padding: 24 }}>Loading lead comments...</div>
        ) : items.length > 0 ? (
          <div className="table-scroll">
            <table className="table">
              <thead><tr><th>Comment</th><th>User</th><th>Source</th><th>Score</th><th>Intent</th><th>Sentiment</th><th>Author Reply</th><th>Response</th></tr></thead>
              <tbody>{items.map((item) => <tr key={item.cid}>
                <td>{item.text}</td>
                <td>{item.userNickname || item.userUniqueId}</td>
                <td>
                  <div>@{item.authorUsername || "-"}</div>
                  {item.tiktokUrl && <button className="button secondary" style={{ marginTop: 6, padding: "4px 8px", minHeight: 0 }} onClick={() => window.open(item.tiktokUrl, "_blank", "noopener,noreferrer")}><ExternalLink size={12} /> Open</button>}
                </td>
                <td className="mono">{item.leadScore ?? 0}</td>
                <td><span className="badge accent">{item.intent || "OTHER"}</span></td>
                <td><span className="badge neutral">{item.sentiment || "NEUTRAL"}</span></td>
                <td>{item.repliesCrawledAt ? (item.authorReplied ? "Yes" : "No author reply") : "Not crawled"}</td>
                <td>{item.responseTimeSeconds ? `${Math.round(item.responseTimeSeconds / 60)}m` : item.repliesCrawledAt ? "No author reply" : "Not crawled"}</td>
              </tr>)}</tbody>
            </table>
          </div>
        ) : (
          <div style={{ padding: 32 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <Clock3 size={20} color="var(--accent)" />
              <h3 style={{ margin: 0, fontSize: 18 }}>No lead comments yet</h3>
            </div>
            <p className="muted" style={{ margin: "0 0 20px", maxWidth: 720, lineHeight: 1.6 }}>
              {summary?.totalComments
                ? `Crawler has saved ${summary.totalComments} comments, but none match the lead keywords yet. Try a beauty-service account or a video with price, booking, address, or consultation questions.`
                : "No comments have been saved yet. Run a crawl with comments enabled, then check the Crawl Jobs detail for the VIDEO_COMMENTS task stats."}
            </p>
            {(summary?.latestComments?.length ?? 0) > 0 && (
              <div>
                <div className="metric" style={{ marginBottom: 12 }}>Latest Crawled Comments</div>
                <div className="table-scroll">
                  <table className="table">
                    <tbody>{summary?.latestComments.map((item) => (
                      <tr key={item.cid}>
                        <td>{item.text}</td>
                        <td>{item.userNickname || item.userUniqueId || "-"}</td>
                        <td><span className="badge neutral">{item.intent || "OTHER"}</span></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </DashboardShell>
  );
}

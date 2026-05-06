"use client";

import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, BrainCircuit, CheckCircle2, LineChart, Loader2, Target, TrendingUp, Users } from "lucide-react";
import { DashboardShell } from "../dashboard-shell";
import { apiFetch } from "../../lib/api";

type StrategyData = {
  status: "READY" | "BUILDING" | "FAILED";
  generatedAt: string;
  isStale: boolean;
  isBuilding?: boolean;
  dataCoverage: {
    competitors: number;
    videos: number;
    sampledVideos: number;
    analyzedVideos: number;
    comments: number;
    leadComments: number;
    analysisCoverage: number;
    warnings: string[];
  };
  dataQuality?: StrategyData["dataCoverage"];
  marketPosition: {
    totalViews: number;
    leader: StrategyRow | null;
    shareOfVoice: StrategyRow[];
  };
  contentPillars: StrategyRow[];
  serviceDemand: StrategyRow[];
  audienceSignals: {
    leadRate: number;
    topLeadIntents: Array<{ intent: string; label: string; count: number; share: number }>;
    sentimentMix: Array<{ sentiment: string; count: number; share: number }>;
  };
  risks: Array<{ awemeId: string; authorUsername?: string; desc: string; playCount: number; riskKeywords: string[] }>;
  opportunities: Array<{ title: string; rationale: string; action: string; confidence: "LOW" | "MEDIUM" | "HIGH" }>;
  recommendedStrategy: {
    positioning: string;
    nextMoves: string[];
    measurement: string[];
    confidence: "LOW" | "MEDIUM" | "HIGH";
  };
  aiBrief?: {
    status: "DISABLED" | "ERROR" | "READY" | "TEXT_READY" | "NOT_READY" | "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "STALE";
    model: string;
    summary?: string;
    strategicAngle?: string;
    actions?: string[];
    risks?: string[];
    confidence?: string;
    error?: string;
  };
  topVideos: Array<{ awemeId: string; authorUsername?: string; desc: string; playCount: number; engagementRate: number; leads: number; pillar: string }>;
  hashtags: any[];
  goldenHours: any[];
};

type StrategyRow = {
  key: string;
  label: string;
  videos: number;
  views: number;
  shareOfViews: number;
  avgEngagementRate: number;
  comments: number;
  leads: number;
  leadRate: number;
  riskMentions: number;
};

export default function StrategyPage() {
  const [data, setData] = useState<StrategyData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Ho_Chi_Minh";
    const load = () => {
      apiFetch<StrategyData>(`/dashboard/strategy?days=90&timezone=${encodeURIComponent(timezone)}`)
      .then((strategy) => {
        if (cancelled) return;
        setData(strategy);
        setError(null);
        if (strategy.status === "BUILDING" && !strategy.recommendedStrategy) {
          retryTimer = setTimeout(load, 2500);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message ?? String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    };
    load();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  const dataQuality = data?.dataCoverage ?? data?.dataQuality;
  const qualityCards = data ? [
    { label: "Competitors", value: dataQuality?.competitors ?? 0, icon: Users },
    { label: "Videos", value: dataQuality?.videos ?? 0, icon: LineChart },
    { label: "Lead Comments", value: dataQuality?.leadComments ?? 0, icon: Target },
    { label: "Coverage", value: percent(dataQuality?.analysisCoverage ?? 0), icon: CheckCircle2 }
  ] : [];

  return (
    <DashboardShell title="Strategy Insights">
      {loading && (
        <section className="card" style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Loader2 size={20} className="spin-icon" />
          <span className="muted">Analyzing market signals from crawled TikTok data...</span>
        </section>
      )}

      {!loading && error && (
        <section className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 12, color: "var(--danger)" }}>
            <AlertTriangle size={20} />
            <strong>Could not load strategy insights</strong>
          </div>
          <p className="muted" style={{ marginBottom: 0 }}>{error}</p>
        </section>
      )}

      {!loading && data && data.status === "BUILDING" && !data.recommendedStrategy && (
        <section className="card" style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Loader2 size={20} className="spin-icon" />
          <span className="muted">Building strategy snapshot...</span>
        </section>
      )}

      {!loading && data && data.recommendedStrategy && (
        <>
          <div className="grid cols-4" style={{ marginBottom: 24 }}>
            {qualityCards.map((card) => {
              const Icon = card.icon;
              return (
                <section className="card" key={card.label}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
                    <div>
                      <div className="metric">{card.label}</div>
                      <div className="value">{typeof card.value === "number" ? compact(card.value) : card.value}</div>
                    </div>
                    <Icon size={28} color="var(--accent)" />
                  </div>
                </section>
              );
            })}
          </div>

          {(data.isStale || data.isBuilding || (dataQuality?.warnings?.length ?? 0) > 0) && (
            <section className="card" style={{ marginBottom: 24, borderColor: "rgba(251,191,36,0.35)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--warning)" }}>
                {data.isBuilding ? <Loader2 size={18} className="spin-icon" /> : <AlertTriangle size={18} />}
                <strong>{data.isBuilding ? "Strategy snapshot is refreshing" : data.isStale ? "Strategy snapshot is stale" : "Data quality warnings"}</strong>
              </div>
              <p className="muted" style={{ margin: "8px 0 0" }}>
                {data.isBuilding ? "Showing the last available snapshot while the latest one is being rebuilt." : `Generated ${data.generatedAt ? new Date(data.generatedAt).toLocaleString() : "recently"}.`}
                {(dataQuality?.warnings?.length ?? 0) > 0 ? ` Warnings: ${dataQuality?.warnings.join(", ")}.` : ""}
              </p>
            </section>
          )}

          <section className="card" style={{ marginBottom: 24 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
              <BrainCircuit size={22} color="var(--accent)" />
              <h2 style={{ fontSize: 20, margin: 0 }}>Recommended Strategy</h2>
              <span className={`badge ${confidenceClass(data.recommendedStrategy.confidence)}`}>
                {data.recommendedStrategy.confidence}
              </span>
            </div>
            <p style={{ margin: "0 0 20px", fontSize: 18, lineHeight: 1.55 }}>{data.recommendedStrategy.positioning}</p>
            <div className="grid cols-2">
              <div>
                <div className="metric" style={{ marginBottom: 12 }}>Next Moves</div>
                <div style={{ display: "grid", gap: 10 }}>
                  {data.recommendedStrategy.nextMoves.map((item) => (
                    <div key={item} style={listItemStyle}>
                      <Target size={16} color="var(--success)" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <div className="metric" style={{ marginBottom: 12 }}>Measurement</div>
                <div style={{ display: "grid", gap: 10 }}>
                  {data.recommendedStrategy.measurement.map((item) => (
                    <div key={item} style={listItemStyle}>
                      <TrendingUp size={16} color="var(--accent)" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {(dataQuality?.analysisCoverage ?? 0) < 0.8 && (
            <section className="card" style={{ marginBottom: 24, borderColor: "rgba(251,191,36,0.35)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--warning)" }}>
                <AlertTriangle size={18} />
                <strong>Analysis coverage is low</strong>
              </div>
              <p className="muted" style={{ margin: "8px 0 0" }}>
                Only {percent(dataQuality?.analysisCoverage ?? 0)} of videos have analysis. Run analytics or crawl more complete data before final decisions.
              </p>
            </section>
          )}

          {data.aiBrief && !["DISABLED", "NOT_READY"].includes(data.aiBrief.status) && (
            <section className="card" style={{ marginBottom: 24 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <BrainCircuit size={20} color="var(--accent)" />
                  <h2 style={{ fontSize: 18, margin: 0 }}>AI Strategy Brief</h2>
                </div>
                <span className={`badge ${["ERROR", "FAILED", "STALE"].includes(data.aiBrief.status) ? "warning" : "success"}`}>
                  {data.aiBrief.model}
                </span>
              </div>
              {["ERROR", "FAILED"].includes(data.aiBrief.status) ? (
                <div style={panelStyle}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--warning)", marginBottom: 8 }}>
                    <AlertTriangle size={18} />
                    <strong>AI brief unavailable</strong>
                  </div>
                  <div className="muted">{data.aiBrief.error}</div>
                </div>
              ) : (
                <div className="grid cols-2">
                  <div>
                    <div className="metric" style={{ marginBottom: 10 }}>Summary</div>
                    <p style={{ margin: "0 0 16px", lineHeight: 1.6 }}>{data.aiBrief.summary}</p>
                    {data.aiBrief.strategicAngle && (
                      <>
                        <div className="metric" style={{ marginBottom: 10 }}>Strategic Angle</div>
                        <p style={{ margin: 0, lineHeight: 1.6 }}>{data.aiBrief.strategicAngle}</p>
                      </>
                    )}
                  </div>
                  <div>
                    <div className="metric" style={{ marginBottom: 10 }}>AI Actions</div>
                    <div style={{ display: "grid", gap: 10 }}>
                      {(data.aiBrief.actions ?? []).map((item) => (
                        <div key={item} style={listItemStyle}>
                          <Target size={16} color="var(--success)" />
                          <span>{item}</span>
                        </div>
                      ))}
                    </div>
                    {(data.aiBrief.risks?.length ?? 0) > 0 && (
                      <>
                        <div className="metric" style={{ margin: "18px 0 10px" }}>AI Risks</div>
                        <div style={{ display: "grid", gap: 10 }}>
                          {data.aiBrief.risks?.map((item) => (
                            <div key={item} style={listItemStyle}>
                              <AlertTriangle size={16} color="var(--warning)" />
                              <span>{item}</span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          <div className="grid cols-2" style={{ marginBottom: 24 }}>
            <section className="card">
              <h2 style={{ fontSize: 18, margin: "0 0 20px" }}>Content Pillars</h2>
              <div style={{ height: 300 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.contentPillars.slice(0, 6)} margin={{ left: -20, right: 12, top: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="label" stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} />
                    <YAxis stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={compact} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(value) => compact(Number(value ?? 0))} />
                    <Bar dataKey="views" fill="#10B981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="card">
              <h2 style={{ fontSize: 18, margin: "0 0 20px" }}>Market Share Of Voice</h2>
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr><th>Competitor</th><th>Views</th><th>Share</th><th>Leads</th></tr>
                  </thead>
                  <tbody>
                    {data.marketPosition.shareOfVoice.map((item) => (
                      <tr key={item.key}>
                        <td>{item.label}</td>
                        <td className="mono">{compact(item.views)}</td>
                        <td>{percent(item.shareOfViews)}</td>
                        <td>{item.leads}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <div className="grid cols-2" style={{ marginBottom: 24 }}>
            <section className="card">
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Opportunities</h2>
              <div style={{ display: "grid", gap: 14 }}>
                {data.opportunities.map((item) => (
                  <div key={item.title} style={panelStyle}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
                      <strong>{item.title}</strong>
                      <span className={`badge ${confidenceClass(item.confidence)}`}>{item.confidence}</span>
                    </div>
                    <div className="muted" style={{ lineHeight: 1.5, marginBottom: 10 }}>{item.rationale}</div>
                    <div>{item.action}</div>
                  </div>
                ))}
              </div>
            </section>

            <section className="card">
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Audience Signals</h2>
              <div className="metric" style={{ marginBottom: 12 }}>Lead Intent</div>
              <div style={{ display: "grid", gap: 10, marginBottom: 24 }}>
                {data.audienceSignals.topLeadIntents.map((item) => (
                  <Meter key={item.intent} label={item.label} value={item.count} share={item.share} />
                ))}
              </div>
              <div className="metric" style={{ marginBottom: 12 }}>Sentiment Mix</div>
              <div style={{ display: "grid", gap: 10 }}>
                {data.audienceSignals.sentimentMix.map((item) => (
                  <Meter key={item.sentiment} label={item.sentiment} value={item.count} share={item.share} />
                ))}
              </div>
            </section>
          </div>

          <div className="grid cols-2" style={{ marginBottom: 24 }}>
            <section className="card">
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Service Demand</h2>
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr><th>Service</th><th>Views</th><th>Lead Rate</th><th>Videos</th></tr>
                  </thead>
                  <tbody>
                    {data.serviceDemand.map((item) => (
                      <tr key={item.key}>
                        <td>{item.label}</td>
                        <td className="mono">{compact(item.views)}</td>
                        <td>{percent(item.leadRate)}</td>
                        <td>{item.videos}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card">
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Risk Watch</h2>
              {data.risks.length ? (
                <div style={{ display: "grid", gap: 12 }}>
                  {data.risks.map((item) => (
                    <div key={item.awemeId} style={panelStyle}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 8 }}>
                        <strong>@{item.authorUsername ?? "unknown"}</strong>
                        <span className="badge warning">{compact(item.playCount)} views</span>
                      </div>
                      <div className="muted" style={{ lineHeight: 1.5, marginBottom: 8 }}>{item.desc}</div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {item.riskKeywords.map((keyword) => <span className="badge warning" key={keyword}>{keyword}</span>)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="muted">No risk keywords detected in analyzed videos.</div>
              )}
            </section>
          </div>

          <div className="grid cols-2">
            <section className="card">
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Hashtag Analytics</h2>
              <div className="table-scroll">
                <table className="table">
                  <thead><tr><th>Hashtag</th><th>Views</th><th>Avg ER</th><th>Leads</th></tr></thead>
                  <tbody>{data.hashtags.slice(0, 12).map((item) => (
                    <tr key={item.key}>
                      <td>{item.label}</td>
                      <td className="mono">{compact(item.views)}</td>
                      <td>{percent(item.avgEngagementRate)}</td>
                      <td>{item.leads}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </section>

            <section className="card">
              <h2 style={{ fontSize: 18, margin: "0 0 16px" }}>Golden Hour</h2>
              <div className="table-scroll">
                <table className="table">
                  <thead><tr><th>Hour</th><th>Videos</th><th>Avg Views</th><th>Avg ER</th><th>Signal</th></tr></thead>
                  <tbody>{data.goldenHours.slice(0, 12).map((item) => (
                    <tr key={item.hour}>
                      <td>{item.label}</td>
                      <td>{item.videos}</td>
                      <td className="mono">{compact(item.avgViews)}</td>
                      <td>{percent(item.avgEngagementRate)}</td>
                      <td><span className={`badge ${item.lowSample ? "warning" : "success"}`}>{item.lowSample ? "LOW SAMPLE" : "RELIABLE"}</span></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
      <style dangerouslySetInnerHTML={{ __html: ".spin-icon { animation: spin 1s linear infinite; }" }} />
    </DashboardShell>
  );
}

function Meter({ label, value, share }: { label: string; value: number; share: number }) {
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

function compact(value: number) {
  if (!Number.isFinite(value)) return "0";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

function percent(value: number) {
  if (!Number.isFinite(value)) return "0.0%";
  return `${(value * 100).toFixed(1)}%`;
}

function confidenceClass(value: string) {
  if (value === "HIGH") return "success";
  if (value === "MEDIUM") return "accent";
  return "warning";
}

const panelStyle: CSSProperties = {
  background: "rgba(255,255,255,0.03)",
  border: "1px solid var(--panel-border)",
  borderRadius: 12,
  padding: 16
};

const listItemStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: 10,
  lineHeight: 1.5
};

const tooltipStyle: CSSProperties = {
  backgroundColor: "rgba(15, 23, 42, 0.94)",
  border: "1px solid var(--panel-border)",
  borderRadius: 8,
  color: "var(--ink)"
};

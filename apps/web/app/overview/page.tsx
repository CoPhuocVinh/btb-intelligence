"use client";

import { useEffect, useState } from "react";
import { DashboardShell } from "../dashboard-shell";
import { apiFetch } from "../../lib/api";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { Users, Video, MessageCircle, HeartPulse, Sparkles } from "lucide-react";

export default function OverviewPage() {
  const [data, setData] = useState<any>();
  const [trend, setTrend] = useState<any>();
  const [loading, setLoading] = useState(true);

  useEffect(() => { 
    Promise.all([
      apiFetch("/dashboard/overview"),
      apiFetch("/dashboard/overview/trends?days=30")
    ])
      .then(([overview, trends]) => {
        setData(overview);
        setTrend(trends);
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setLoading(false);
      }); 
  }, []);

  const metrics = [
    { label: "Tracked Competitors", value: data?.totalCompetitors ?? 0, icon: Users, color: "#6366F1", delay: "" },
    { label: "Videos Analyzed", value: data?.totalVideos ?? 0, icon: Video, color: "#A855F7", delay: "delay-100" },
    { label: "Comments Crawled", value: data?.totalComments ?? 0, icon: MessageCircle, color: "#EC4899", delay: "delay-200" },
    { label: "Potential Leads", value: data?.totalLeads ?? 0, icon: HeartPulse, color: "#F43F5E", delay: "delay-300" }
  ];

  if (loading) {
    return (
      <DashboardShell title="Overview">
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}>
          <div className="loading-spinner" style={{ width: 40, height: 40, border: "3px solid var(--panel-border)", borderTopColor: "var(--accent)", borderRadius: "50%", animation: "spin 1s linear infinite" }}></div>
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell title="Overview">
      {/* Metrics Row */}
      <div className="grid cols-4" style={{ marginBottom: 24 }}>
        {metrics.map((m) => (
          <section className={`card animate-in ${m.delay}`} key={m.label} style={{ display: 'flex', flexDirection: 'column', gap: 12, borderTop: `3px solid ${m.color}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div className="metric">{m.label}</div>
              <div style={{ background: `${m.color}20`, padding: 8, borderRadius: 8, color: m.color }}>
                <m.icon size={20} />
              </div>
            </div>
            <div className="value mono" style={{ margin: 0, fontSize: 36 }}>{m.value.toLocaleString()}</div>
          </section>
        ))}
      </div>

      <div className="grid overview-content-grid">
        {/* Main Chart */}
        <section className="card animate-in delay-200" style={{ padding: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
            <h2 style={{ fontSize: 18, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={18} color="var(--accent)" /> 
              Activity Trend
            </h2>
            <div className="badge accent">{trend?.lastUpdatedAt ? `Updated ${new Date(trend.lastUpdatedAt).toLocaleString()}` : "No data yet"}</div>
          </div>
          <div style={{ height: 300, width: '100%' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend?.points ?? []} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorVideos" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366F1" stopOpacity={0.3}/>
                    <stop offset="95%" stopColor="#6366F1" stopOpacity={0}/>
                  </linearGradient>
                  <linearGradient id="colorLeads" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F43F5E" stopOpacity={0.3}/>
                    <stop offset="95%" stopColor="#F43F5E" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis dataKey="date" stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis stroke="var(--muted)" fontSize={12} tickLine={false} axisLine={false} />
                <Tooltip 
                  contentStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.9)', border: '1px solid var(--panel-border)', borderRadius: 8, backdropFilter: 'blur(8px)' }}
                  itemStyle={{ color: 'var(--ink)' }}
                />
                <Area type="monotone" dataKey="videos" stroke="#6366F1" strokeWidth={3} fillOpacity={1} fill="url(#colorVideos)" />
                <Area type="monotone" dataKey="leads" stroke="#F43F5E" strokeWidth={3} fillOpacity={1} fill="url(#colorLeads)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Top Viral Videos */}
        <section className="card animate-in delay-300" style={{ display: 'flex', flexDirection: 'column' }}>
          <h2 style={{ fontSize: 18, margin: "0 0 20px" }}>Top Viral Videos</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, overflowY: 'auto' }}>
            {(data?.topViralVideos ?? []).slice(0, 5).map((video: any, i: number) => (
              <div key={video.awemeId} style={{ display: 'flex', gap: 12, padding: 12, background: 'rgba(255,255,255,0.02)', borderRadius: 8, border: '1px solid var(--panel-border)', transition: 'all 0.2s' }} className="hover-glow">
                <div style={{ width: 24, height: 24, borderRadius: '50%', background: i === 0 ? 'var(--warning)' : 'var(--panel-bg)', color: i === 0 ? '#000' : 'var(--muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 'bold' }}>
                  {i + 1}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>
                    {video.desc || video.awemeId}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--accent)', marginTop: 4, fontFamily: 'var(--font-mono)' }}>
                    {video.playCount?.toLocaleString() ?? 0} views
                  </div>
                </div>
              </div>
            ))}
            {(!data?.topViralVideos || data.topViralVideos.length === 0) && (
              <div style={{ textAlign: 'center', color: 'var(--muted)', padding: '20px 0' }}>No viral videos yet.</div>
            )}
          </div>
        </section>
      </div>

      {/* Latest Jobs Table */}
      <section className="card animate-in delay-300" style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 18, margin: "0 0 20px" }}>Latest Crawl Jobs</h2>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Username</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {(data?.latestJobs ?? []).map((job: any) => (
                <tr key={job.jobId}>
                  <td style={{ fontWeight: 500, color: 'var(--accent)' }}>@{job.username}</td>
                  <td>
                    <span className={`badge ${job.status === 'COMPLETED' ? 'success' : job.status === 'FAILED' ? 'danger' : 'warning'}`}>
                      {job.status}
                    </span>
                  </td>
                  <td className="mono">{job.attempts} / {job.maxAttempts ?? 3}</td>
                  <td className="muted">{new Date(job.createdAt).toLocaleString()}</td>
                </tr>
              ))}
              {(!data?.latestJobs || data.latestJobs.length === 0) && (
                <tr>
                  <td colSpan={4} style={{ textAlign: 'center', padding: '20px', color: 'var(--muted)' }}>No jobs found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      
      <style dangerouslySetInnerHTML={{__html: `
        @keyframes spin { 100% { transform: rotate(360deg); } }
      `}} />
    </DashboardShell>
  );
}

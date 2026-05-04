"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DashboardShell } from "../dashboard-shell";
import { apiFetch } from "../../lib/api";

const groups = ["profile", "videos", "comments", "downloads", "analytics"];

function pct(bucket: any) {
  const total = bucket?.total ?? 0;
  if (!total) return 0;
  return Math.round((((bucket.completed ?? 0) + (bucket.failed ?? 0) + (bucket.skipped ?? 0)) / total) * 100);
}

function failedCount(progress: any) {
  return groups.reduce((sum, group) => sum + (progress?.[group]?.failed ?? 0), 0);
}

export default function JobsPage() {
  const [runs, setRuns] = useState<any[]>([]);
  useEffect(() => { apiFetch<any[]>("/crawl/runs").then(setRuns).catch(console.error); }, []);
  return (
    <DashboardShell title="Crawl Runs">
      <section className="card">
        <div className="table-scroll">
          <table className="table">
            <thead><tr><th>Run</th><th>Username</th><th>Status</th><th>Progress</th><th>Failed</th><th></th></tr></thead>
            <tbody>{runs.map((run) => <tr key={run.runId}>
              <td className="mono">{run.runId.slice(0, 8)}</td>
              <td>@{run.username}</td>
              <td><span className={`badge ${run.status === "COMPLETED" ? "success" : run.status?.includes("FAILED") ? "warning" : "accent"}`}>{run.status}</span></td>
              <td>
                <div className="mini-progress-grid">
                  {groups.map((group) => <div key={group} className="mini-progress">
                    <span>{group}</span>
                    <div><i style={{ width: `${pct(run.progress?.[group])}%` }} /></div>
                  </div>)}
                </div>
              </td>
              <td>{failedCount(run.progress)}</td>
              <td><Link className="button secondary" href={`/jobs/${run.runId}`}>Open</Link></td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>
    </DashboardShell>
  );
}

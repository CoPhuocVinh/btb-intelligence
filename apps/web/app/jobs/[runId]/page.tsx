"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DashboardShell } from "../../dashboard-shell";
import { apiFetch } from "../../../lib/api";

const groups = ["profile", "videos", "comments", "downloads", "analytics"];

function finalCount(bucket: any) {
  return (bucket?.completed ?? 0) + (bucket?.failed ?? 0) + (bucket?.skipped ?? 0);
}

function pct(bucket: any) {
  const total = bucket?.total ?? 0;
  if (!total) return 0;
  return Math.round((finalCount(bucket) / total) * 100);
}

function shortTaskId(taskId = "") {
  const normalized = taskId.replace(/^fallback-/, "");
  return normalized.slice(0, 10) || taskId.slice(0, 10);
}

export default function RunDetailPage() {
  const params = useParams<{ runId: string }>();
  const [run, setRun] = useState<any>();
  const [tasks, setTasks] = useState<any[]>([]);

  const load = () => {
    apiFetch<any>(`/crawl/runs/${params.runId}`).then((data) => setRun(data.run)).catch(console.error);
    apiFetch<any[]>(`/crawl/runs/${params.runId}/tasks`).then(setTasks).catch(console.error);
  };

  useEffect(() => { load(); }, [params.runId]);

  async function retry(taskId: string) {
    await apiFetch(`/crawl/tasks/${taskId}/retry`, { method: "POST" });
    load();
  }

  const summary = {
    videosFound: tasks.find((task) => task.type === "PROFILE_DISCOVERY")?.stats?.videos ?? 0,
    commentsCrawled: tasks.filter((task) => task.type === "VIDEO_COMMENTS").reduce((sum, task) => sum + Number(task.stats?.comments ?? 0), 0),
    leadsFound: tasks.filter((task) => task.type === "COMMENT_ANALYTICS_BATCH").reduce((sum, task) => sum + Number(task.stats?.commentsAnalyzed ?? 0), 0),
    failedTasks: tasks.filter((task) => task.status === "FAILED").length
  };

  return (
    <DashboardShell title="Crawl Run Detail">
      {run && <section className="card" style={{ marginBottom: 24 }}>
        <div className="grid cols-3">
          <div><div className="metric">Run</div><div className="mono break-anywhere">{run.runId}</div></div>
          <div><div className="metric">Username</div><div>@{run.username}</div></div>
          <div><div className="metric">Status</div><span className="badge accent">{run.status}</span></div>
        </div>
        <div className="run-progress-grid">
          {groups.map((group) => <div key={group} className="run-progress-card">
            <div className="metric">{group}</div>
            <div className="value">{pct(run.progress?.[group])}%</div>
            <div className="progress-line"><i style={{ width: `${pct(run.progress?.[group])}%` }} /></div>
            <div className="muted">{finalCount(run.progress?.[group])}/{run.progress?.[group]?.total ?? 0}</div>
          </div>)}
        </div>
        <div className="grid cols-4" style={{ marginTop: 18 }}>
          <Mini label="Videos Found" value={summary.videosFound} />
          <Mini label="Comments Crawled" value={summary.commentsCrawled} />
          <Mini label="Comments Analyzed" value={summary.leadsFound} />
          <Mini label="Failed Tasks" value={summary.failedTasks} />
        </div>
      </section>}

      <section className="card">
        <div className="table-scroll">
          <table className="table table-wide">
            <thead><tr><th>Task</th><th>Type</th><th>Aweme</th><th>Status</th><th>Attempts</th><th>Stats</th><th>Error</th><th></th></tr></thead>
            <tbody>{tasks.map((task) => <tr key={task.taskId}>
              <td className="mono" title={task.taskId}>{shortTaskId(task.taskId)}</td>
              <td>{task.type}</td>
              <td className="mono">{task.awemeId}</td>
              <td><span className={`badge ${task.status === "COMPLETED" ? "success" : task.status === "FAILED" ? "warning" : "neutral"}`}>{task.status}</span></td>
              <td>{task.attempt ?? 0}/{task.maxAttempts ?? ""}</td>
              <td className="mono">{task.stats ? JSON.stringify(task.stats) : ""}</td>
              <td>{task.error}</td>
              <td>{task.status === "FAILED" && <button className="button secondary" onClick={() => retry(task.taskId)}>Retry</button>}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>
    </DashboardShell>
  );
}

function Mini({ label, value }: { label: string; value: number }) {
  return <div><div className="metric">{label}</div><div className="value">{value}</div></div>;
}

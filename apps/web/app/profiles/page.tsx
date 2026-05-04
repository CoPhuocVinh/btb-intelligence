"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, MessageCircle, Search, ShieldCheck, Users, Video } from "lucide-react";
import { DashboardShell } from "../dashboard-shell";
import { apiFetch } from "../../lib/api";

type ProfileRow = {
  username: string;
  nickname?: string;
  avatar?: string;
  signature?: string;
  verified?: boolean;
  crawledAt?: string;
  lastSnapshotAt?: string;
  growth?: {
    followers7d?: number;
    followers30d?: number;
    hearts7d?: number;
    hearts30d?: number;
  };
  latestSnapshot?: {
    followerCount?: number;
    heartCount?: number;
    videoCount?: number;
    snapshotAt?: string;
  };
  isCompetitor: boolean;
  crawledStats: {
    videosCrawled: number;
    commentsCrawled: number;
    repliesCrawled: number;
    leadComments: number;
    videosDownloaded: number;
    totalViews: number;
    avgEngagementRate: number;
    updatedAt?: string;
  };
};

const competitorOptions = [
  { label: "All", value: "all" },
  { label: "Competitors", value: "yes" },
  { label: "Non-competitors", value: "no" }
];

export default function ProfilesPage() {
  const [items, setItems] = useState<ProfileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [competitor, setCompetitor] = useState("all");
  const [sort, setSort] = useState("lastCrawled");
  const [busyUsername, setBusyUsername] = useState<string | null>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ competitor, sort });
      if (search.trim()) params.set("search", search.trim());
      apiFetch<ProfileRow[]>(`/dashboard/profiles?${params}`)
        .then(setItems)
        .catch(console.error)
        .finally(() => setLoading(false));
    }, 180);
    return () => window.clearTimeout(timeout);
  }, [competitor, search, sort]);

  const summary = useMemo(() => ({
    total: items.length,
    competitors: items.filter((item) => item.isCompetitor).length,
    videos: items.reduce((sum, item) => sum + (item.crawledStats?.videosCrawled ?? 0), 0),
    leads: items.reduce((sum, item) => sum + (item.crawledStats?.leadComments ?? 0), 0)
  }), [items]);

  async function toggleCompetitor(profile: ProfileRow) {
    setBusyUsername(profile.username);
    try {
      const updated = await apiFetch<ProfileRow>(`/dashboard/profiles/${profile.username}/competitor`, {
        method: "POST",
        body: JSON.stringify({ isCompetitor: !profile.isCompetitor, displayName: profile.nickname })
      });
      setItems((current) => current.map((item) => item.username === profile.username ? updated : item));
    } finally {
      setBusyUsername(null);
    }
  }

  return (
    <DashboardShell title="Profiles">
      <div className="grid cols-4" style={{ marginBottom: 24 }}>
        <Stat icon={<Users size={18} />} label="Profiles" value={formatNum(summary.total)} />
        <Stat icon={<ShieldCheck size={18} />} label="Competitors" value={formatNum(summary.competitors)} />
        <Stat icon={<Video size={18} />} label="Videos Crawled" value={formatNum(summary.videos)} />
        <Stat icon={<MessageCircle size={18} />} label="Lead Comments" value={formatNum(summary.leads)} />
      </div>

      <section className="card" style={{ marginBottom: 24, display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ alignItems: "center", display: "flex", gap: 10, minWidth: 260 }}>
          <Search size={18} className="muted" />
          <input className="input" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search username or nickname" style={{ width: "100%" }} />
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {competitorOptions.map((option) => (
            <button key={option.value} className={`button ${competitor === option.value ? "cta" : "secondary"}`} onClick={() => setCompetitor(option.value)}>
              {option.label}
            </button>
          ))}
        </div>
        <select className="input" value={sort} onChange={(event) => setSort(event.target.value)} style={{ marginLeft: "auto", minWidth: 210 }}>
          <option value="lastCrawled">Recently Crawled</option>
          <option value="followers">Most Followers</option>
          <option value="videos">Most Videos Crawled</option>
          <option value="comments">Most Comments</option>
          <option value="leads">Most Leads</option>
          <option value="engagement">Highest Avg ER</option>
        </select>
      </section>

      {loading ? (
        <section className="card" style={{ color: "var(--muted)", padding: 48, textAlign: "center" }}>Loading profiles...</section>
      ) : items.length === 0 ? (
        <section className="card" style={{ padding: 48, textAlign: "center" }}>
          <Users size={44} className="muted" style={{ marginBottom: 14 }} />
          <h2 style={{ margin: "0 0 8px" }}>No profiles found</h2>
          <p className="muted" style={{ margin: 0 }}>Crawl a TikTok profile first, then it will appear here.</p>
        </section>
      ) : (
        <div className="grid cols-3">
          {items.map((profile) => (
            <article key={profile.username} className="card profile-card">
              <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
                {profile.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={profile.avatar} alt={`${profile.username} avatar`} className="profile-avatar" />
                ) : (
                  <div className="profile-avatar profile-avatar-fallback">{profile.username.slice(0, 1).toUpperCase()}</div>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ alignItems: "center", display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <h2 style={{ fontSize: 18, margin: 0, overflowWrap: "anywhere" }}>{profile.nickname || profile.username}</h2>
                    {profile.verified && <CheckCircle2 size={16} color="var(--accent)" />}
                    {profile.isCompetitor && <span className="badge warning">COMPETITOR</span>}
                  </div>
                  <div className="muted mono" style={{ fontSize: 13, marginTop: 4 }}>@{profile.username}</div>
                </div>
              </div>

              <p className="muted" style={{ minHeight: 42, lineHeight: 1.45, margin: "16px 0" }}>
                {profile.signature || "No profile signature crawled yet."}
              </p>

              <div className="profile-stat-grid">
                <MiniStat label="Followers" value={formatNum(profile.latestSnapshot?.followerCount)} />
                <MiniStat label="Followers 7d" value={formatSigned(profile.growth?.followers7d)} />
                <MiniStat label="Hearts" value={formatNum(profile.latestSnapshot?.heartCount)} />
                <MiniStat label="Followers 30d" value={formatSigned(profile.growth?.followers30d)} />
                <MiniStat label="Videos" value={formatNum(profile.crawledStats?.videosCrawled)} />
                <MiniStat label="Comments" value={formatNum(profile.crawledStats?.commentsCrawled)} />
                <MiniStat label="Leads" value={formatNum(profile.crawledStats?.leadComments)} />
                <MiniStat label="Snapshot" value={profile.lastSnapshotAt ? new Date(profile.lastSnapshotAt).toLocaleDateString() : "-"} />
              </div>

              <div style={{ alignItems: "center", display: "flex", gap: 10, marginTop: 18 }}>
                <Link className="button cta" href={`/profiles/${encodeURIComponent(profile.username)}`} style={{ flex: 1 }}>View Profile</Link>
                <button className="button secondary" onClick={() => toggleCompetitor(profile)} disabled={busyUsername === profile.username}>
                  {profile.isCompetitor ? "Unmark" : "Mark"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <style dangerouslySetInnerHTML={{ __html: `
        .profile-card { display: flex; flex-direction: column; }
        .profile-avatar {
          border: 1px solid var(--panel-border);
          border-radius: 999px;
          height: 58px;
          object-fit: cover;
          width: 58px;
        }
        .profile-avatar-fallback {
          align-items: center;
          background: rgba(99, 102, 241, 0.16);
          color: var(--accent);
          display: flex;
          font-weight: 700;
          justify-content: center;
        }
        .profile-stat-grid {
          display: grid;
          gap: 10px;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          margin-top: auto;
        }
        .profile-mini-stat {
          background: rgba(255,255,255,0.035);
          border: 1px solid var(--panel-border);
          border-radius: 12px;
          padding: 10px;
        }
        .profile-mini-stat span {
          color: var(--muted);
          display: block;
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.06em;
          text-transform: uppercase;
        }
        .profile-mini-stat strong {
          display: block;
          font-family: var(--font-mono);
          margin-top: 5px;
        }
      ` }} />
    </DashboardShell>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <section className="card">
      <div className="metric" style={{ alignItems: "center", display: "flex", gap: 8 }}>{icon}{label}</div>
      <div className="value">{value}</div>
    </section>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="profile-mini-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function formatNum(value?: number) {
  const number = Number(value ?? 0);
  if (number >= 1000000) return `${(number / 1000000).toFixed(1)}M`;
  if (number >= 1000) return `${(number / 1000).toFixed(1)}K`;
  return String(number);
}

function formatSigned(value?: number) {
  if (value === undefined) return "-";
  const formatted = formatNum(Math.abs(value));
  return value > 0 ? `+${formatted}` : value < 0 ? `-${formatted}` : "0";
}

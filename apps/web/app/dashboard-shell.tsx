"use client";

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { BrainCircuit, LayoutDashboard, Users, Video, MessageSquareHeart, Activity, ScanFace, UserRoundSearch, Radar } from "lucide-react";

const nav = [
  { href: "/overview", label: "Overview", icon: LayoutDashboard },
  { href: "/strategy", label: "Strategy", icon: BrainCircuit },
  { href: "/competitors", label: "Competitors", icon: Users },
  { href: "/profiles", label: "Profiles", icon: UserRoundSearch },
  { href: "/monitors", label: "Monitors", icon: Radar },
  { href: "/videos", label: "Video Library", icon: Video },
  { href: "/leads", label: "Lead Comments", icon: MessageSquareHeart },
  { href: "/jobs", label: "Crawl Jobs", icon: Activity }
];

export function DashboardShell({ title, children }: { title: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    apiFetch("/auth/me")
      .then(() => setReady(true))
      .catch(() => router.replace("/login"));
  }, [router]);

  if (!ready) return <main className="main">Loading...</main>;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <ScanFace size={24} color="var(--accent)" />
          BTB Intel
        </div>
        <nav className="nav">
          {nav.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className={pathname?.startsWith(href) ? "active" : ""}>
              <Icon size={18} />
              {label}
            </Link>
          ))}
        </nav>
      </aside>
      <main className="main">
        <div className="topbar">
          <h1 className="title">{title}</h1>
        </div>
        {children}
      </main>
    </div>
  );
}

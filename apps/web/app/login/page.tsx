"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { setToken } from "../../lib/api";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("root");
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const res = await fetch(`${API_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) {
      setError("Login failed");
      return;
    }
    const data = await res.json();
    setToken(data.token);
    router.replace("/overview");
  }

  return (
    <main className="login">
      <form className="card stack" onSubmit={submit}>
        <div>
          <h1 className="title">BTB Intelligence</h1>
          <p className="muted">Admin dashboard</p>
        </div>
        <input className="input" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Username" />
        <input className="input" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Password" type="password" />
        {error ? <div className="danger">{error}</div> : null}
        <button className="button">Login</button>
      </form>
    </main>
  );
}


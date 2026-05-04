"use client";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

export function getToken() {
  if (typeof window === "undefined") return undefined;
  return window.localStorage.getItem("btb_token") ?? undefined;
}

export function setToken(token: string) {
  window.localStorage.setItem("btb_token", token);
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {})
    }
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

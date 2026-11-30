/**
 * Same-origin proxy to the two FastAPI backends. The browser only talks to the Next.js server, so no CORS setup is
 * needed, and each backend's address is read when a request arrives rather than baked into the build.
 */
import type { NextRequest } from "next/server";

const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "content-encoding", "host"]);

type Context = { params: Promise<{ path: string[] }> };

/** `target` maps the decoded path segments to a full backend URL (without the query string). */
export function createProxy(name: string, target: (path: string[]) => string) {
  return async function proxy(req: NextRequest, ctx: Context): Promise<Response> {
    const { path } = await ctx.params;
    // fetch() resolves "." and "..", which could reach backend paths outside the intended prefix.
    if (path.some((segment) => segment === "." || segment === "..")) {
      return Response.json({ detail: "invalid path" }, { status: 400 });
    }
    const url = target(path.map(encodeURIComponent)) + req.nextUrl.search;
    const headers = new Headers();
    req.headers.forEach((value, key) => {
      if (!HOP_BY_HOP.has(key) && key !== "content-length") headers.set(key, value);
    });
    let upstream: Response;
    try {
      upstream = await fetch(url, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer(),
        cache: "no-store",
        redirect: "manual",
      });
    } catch (err) {
      console.error(`${name} API unreachable:`, (err as Error).message);
      return Response.json({ detail: `${name} API is offline`, offline: true }, { status: 502 });
    }
    const out = new Headers();
    upstream.headers.forEach((value, key) => {
      if (!HOP_BY_HOP.has(key)) out.set(key, value);
    });
    // fetch() transparently decompresses; a stale length would truncate the body.
    if (upstream.headers.has("content-encoding")) out.delete("content-length");
    return new Response(upstream.body, { status: upstream.status, headers: out });
  };
}

export const backend = (variable: string, fallback: string) => (process.env[variable] ?? fallback).replace(/\/$/, "");

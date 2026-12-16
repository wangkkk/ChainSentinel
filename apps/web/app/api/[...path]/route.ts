export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

async function forward(request: Request, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  const route = path.join("/");
  if (!route || route.includes("..")) return Response.json({ error: "invalid_path" }, { status: 400 });

  const base = (process.env.CHAIN_SENTINEL_API_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
  const url = `${base}/api/${route}${new URL(request.url).search}`;
  const headers = new Headers({ accept: request.headers.get("accept") ?? "application/json" });
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  const init: RequestInit = { method: request.method, headers, cache: "no-store" };
  if (!["GET", "HEAD"].includes(request.method)) {
    const body = await request.arrayBuffer();
    if (body.byteLength > 3 * 1024 * 1024) return Response.json({ error: "request_too_large" }, { status: 413 });
    init.body = body;
  }
  try {
    const upstream = await fetch(url, init);
    const responseHeaders = new Headers();
    for (const name of ["content-type", "content-disposition", "cache-control", "set-cookie"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    responseHeaders.set("cache-control", "no-store");
    return new Response(await upstream.arrayBuffer(), {
      status: upstream.status,
      headers: responseHeaders
    });
  } catch {
    return Response.json({ error: "api_unavailable" }, { status: 502 });
  }
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;

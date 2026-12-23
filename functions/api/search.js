const RAILRADAR_BASE_URL = "https://api.railradar.in/v1";
const SEARCH_CACHE_TTL_SECONDS = 86400; // 24 hours cache so 500 req/month free quota bache

function jsonResponse(body, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });

  return new Response(JSON.stringify(body), { status, headers });
}

function normalizeSearchItem(item) {
  return {
    number: item?.number ? String(item.number) : null,
    name: item?.name || null,
    sourceCode: item?.source || null,
    sourceName: item?.sourceName || null,
    destCode: item?.dest || null,
    destName: item?.destName || item?.destination || null,
    type: item?.type || null,
    runDays: Array.isArray(item?.runDays) ? item.runDays : null,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const requestUrl = new URL(request.url);
  const rawQuery = (requestUrl.searchParams.get("q") ?? "").trim();

  if (rawQuery.length < 2 || rawQuery.length > 60) {
    return jsonResponse(
      { ok: false, error: "Train khojne ke liye kam se kam 2 akshar ya train number daalein." },
      400
    );
  }

  const apiKey = env?.RAILRADAR_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith("rg_yahan_")) {
    return jsonResponse(
      {
        ok: false,
        error: "Server par RAILRADAR_API_KEY secret set nahi hai. Cloudflare Pages Settings ya .dev.vars mein key daalein.",
      },
      500
    );
  }

  const normalizedQuery = rawQuery.replace(/\s+/g, " ").toLowerCase();
  const canonicalUrl = new URL("/api/search", requestUrl.origin);
  canonicalUrl.searchParams.set("q", normalizedQuery);

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(canonicalUrl.toString(), { method: "GET" });

  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set("X-Cache", "HIT");
      return new Response(cached.body, { status: cached.status, headers });
    }
  }

  const upstreamUrl = new URL(`${RAILRADAR_BASE_URL}/lookup/search/trains`);
  upstreamUrl.searchParams.set("q", rawQuery);
  upstreamUrl.searchParams.set("limit", "10");

  let upstream;
  try {
    upstream = await fetch(upstreamUrl.toString(), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });
  } catch {
    return jsonResponse(
      { ok: false, error: "RailRadar search service se connection nahi ho paya." },
      502
    );
  }

  if (!upstream.ok) {
    if (upstream.status === 429) {
      return jsonResponse(
        { ok: false, error: "Abhi search API limit poori ho gayi hai. Thodi der baad try karein." },
        429
      );
    }
    if (upstream.status === 401 || upstream.status === 403) {
      return jsonResponse(
        { ok: false, error: "API key galat hai ya search endpoint par active nahi hai." },
        502
      );
    }
    return jsonResponse(
      { ok: false, error: "Train search karne mein dikkat aayi. Baad mein try karein." },
      502
    );
  }

  let payload = null;
  try {
    payload = await upstream.json();
  } catch {
    return jsonResponse(
      { ok: false, error: "RailRadar search API se sahi format mein data nahi mila." },
      502
    );
  }

  if (payload?.success === false) {
    return jsonResponse(
      { ok: false, error: payload?.error?.message || "Koi train nahi mili." },
      404
    );
  }

  const rawList = Array.isArray(payload?.data) ? payload.data : [];
  const results = rawList
    .map(normalizeSearchItem)
    .filter((item) => item.number && item.name);

  const response = jsonResponse(
    {
      ok: true,
      query: rawQuery,
      results,
      fetchedAt: new Date().toISOString(),
    },
    200,
    {
      "Cache-Control": `public, max-age=${SEARCH_CACHE_TTL_SECONDS}`,
      "X-Cache": "MISS",
    }
  );

  if (cache && typeof context.waitUntil === "function") {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

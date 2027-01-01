const RAILRADAR_BASE_URL = "https://api.railradar.in/v1";
const COACH_CACHE_TTL_SECONDS = 3600; // 1 hour cache so 500 req/month free quota bache

function jsonResponse(body, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });

  return new Response(JSON.stringify(body), { status, headers });
}

function normalizeCoachItem(coach, index) {
  return {
    position: coach?.position ?? index + 1,
    code: coach?.code || null,
    classType: coach?.classType || null,
    className: coach?.className || null,
    category: coach?.category || null,
    totalBerths: coach?.totalBerths ?? null,
    hasSeats: Boolean(coach?.hasSeats),
  };
}

function normalizeTrainCoaches(data, trainNumber) {
  const rake = Array.isArray(data?.rake) ? data.rake.map(normalizeCoachItem) : [];
  const legs = Array.isArray(data?.legs)
    ? data.legs.map((leg, idx) => ({
        legIndex: leg?.legIndex ?? idx,
        fromStation: leg?.fromStation || null,
        toStation: leg?.toStation || null,
        fromStationName: leg?.fromStationName || null,
        toStationName: leg?.toStationName || null,
        isReversed: Boolean(leg?.isReversed),
        coaches: Array.isArray(leg?.coaches) ? leg.coaches.map(normalizeCoachItem) : [],
      }))
    : [];

  const reversals = Array.isArray(data?.stationVariations?.reversals)
    ? data.stationVariations.reversals
    : [];

  const rawStops = data?.stationVariations?.stops;
  const stationVariations = {};
  if (rawStops && typeof rawStops === "object") {
    for (const [code, info] of Object.entries(rawStops)) {
      if (!info || typeof info !== "object") continue;
      stationVariations[code] = {
        stationCode: info.stationCode || code,
        stationName: info.stationName || null,
        platform: info.platform || null,
        reversal: Boolean(info.reversal),
        formation: info.formation || null,
      };
    }
  }

  return {
    ok: true,
    mode: "train",
    trainNumber: data?.trainNumber || trainNumber,
    trainName: data?.trainName || null,
    totalCoaches: data?.totalCoaches ?? (rake.length || null),
    coachPosition: data?.coachPosition || null,
    summary: data?.summary && typeof data.summary === "object" ? data.summary : null,
    rake,
    legs,
    reversals,
    stationVariations,
    fetchedAt: new Date().toISOString(),
  };
}

function normalizeStationCoaches(data, trainNumber, stationCode) {
  const rake = Array.isArray(data?.rake) ? data.rake.map(normalizeCoachItem) : [];
  const st = data?.station && typeof data.station === "object" ? data.station : {};
  return {
    ok: true,
    mode: "station",
    trainNumber: data?.trainNumber || trainNumber,
    trainName: data?.trainName || null,
    station: {
      code: st.code || stationCode,
      name: st.name || null,
      platform: st.platform || null,
    },
    reversal: Boolean(data?.reversal),
    totalCoaches: data?.totalCoaches ?? (rake.length || null),
    formation: data?.formation || null,
    rake,
    fetchedAt: new Date().toISOString(),
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const requestUrl = new URL(request.url);
  const trainNumber = (requestUrl.searchParams.get("number") ?? "").trim();
  const rawStation = (requestUrl.searchParams.get("station") ?? "").trim().toUpperCase();

  if (!/^\d{5}$/.test(trainNumber)) {
    return jsonResponse(
      { ok: false, error: "Kripya 5 anko (digits) ka sahi train number daalein, jaise 14113." },
      400
    );
  }

  if (rawStation && !/^[A-Z0-9]{1,8}$/.test(rawStation)) {
    return jsonResponse(
      { ok: false, error: "Sahi station code chunein." },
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

  const canonicalUrl = new URL("/api/coaches", requestUrl.origin);
  canonicalUrl.searchParams.set("number", trainNumber);
  if (rawStation) {
    canonicalUrl.searchParams.set("station", rawStation);
  }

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

  const upstreamUrl = rawStation
    ? `${RAILRADAR_BASE_URL}/trains/${encodeURIComponent(trainNumber)}/coaches/${encodeURIComponent(rawStation)}`
    : `${RAILRADAR_BASE_URL}/trains/${encodeURIComponent(trainNumber)}/coaches`;

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });
  } catch {
    return jsonResponse(
      { ok: false, error: "RailRadar coach service se connection nahi ho paya." },
      502
    );
  }

  let payload = null;
  try {
    payload = await upstream.json();
  } catch {
    payload = null;
  }

  if (!upstream.ok || payload?.success === false) {
    if (upstream.status === 429) {
      return jsonResponse(
        {
          ok: false,
          error: "RailRadar ki API limit (500 requests/mahina ya per-minute limit) poori ho gayi hai. Thodi der baad try karein.",
        },
        429
      );
    }
    if (upstream.status === 401 || upstream.status === 403) {
      return jsonResponse(
        {
          ok: false,
          error: "API key invalid hai ya coach position endpoint ke liye active nahi hai.",
        },
        upstream.status === 403 ? 403 : 502
      );
    }
    return jsonResponse(
      { ok: false, error: "Coach position available nahi hai" },
      upstream.status === 404 ? 404 : 502
    );
  }

  const data = payload?.data ?? payload;
  const normalized = rawStation
    ? normalizeStationCoaches(data, trainNumber, rawStation)
    : normalizeTrainCoaches(data, trainNumber);

  const hasData = rawStation
    ? normalized.rake.length > 0
    : normalized.rake.length > 0 || normalized.legs.length > 0;

  if (!hasData) {
    return jsonResponse({ ok: false, error: "Coach position available nahi hai" }, 404);
  }

  const response = jsonResponse(normalized, 200, {
    "Cache-Control": `public, max-age=${COACH_CACHE_TTL_SECONDS}`,
    "X-Cache": "MISS",
  });

  if (cache && typeof context.waitUntil === "function") {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

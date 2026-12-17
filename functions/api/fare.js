const RAILRADAR_BASE_URL = "https://api.railradar.in/v1";
const CACHE_TTL_SECONDS = 86400; // 24 hours cache so 500 req/month free quota jaldi khatam na ho
const ALLOWED_CLASSES = new Set(["1A", "2A", "3A", "3E", "CC", "EC", "SL", "2S"]);
const ALLOWED_QUOTAS = new Set(["GN", "TQ", "PT", "LD", "SS"]);

function jsonResponse(body, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });

  return new Response(JSON.stringify(body), { status, headers });
}

function toNumberOrNull(val) {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function normalizeFareResponse(payload, query) {
  const data = payload?.data ?? payload ?? {};
  const breakdown = data.breakdown || data.breakup || {};
  const totalFare = toNumberOrNull(data.totalFare ?? breakdown.totalFare);

  const normalizedBreakdown = {
    baseFare: toNumberOrNull(breakdown.baseFare),
    reservationCharge: toNumberOrNull(breakdown.reservationCharge),
    superfastCharge: toNumberOrNull(breakdown.superfastCharge),
    gst: toNumberOrNull(breakdown.goodsServiceTax ?? breakdown.gst),
    cateringCharge: toNumberOrNull(breakdown.cateringCharge),
    tatkalFare: toNumberOrNull(breakdown.tatkalFare),
    dynamicFare: toNumberOrNull(breakdown.dynamicFare),
    otherCharge: toNumberOrNull(breakdown.otherCharge),
  };

  const availableClasses = Array.isArray(data.availableClasses)
    ? data.availableClasses
        .map((item) => ({
          classCode: item?.class || item?.classCode || null,
          className: item?.className || null,
          totalFare: toNumberOrNull(item?.totalFare),
        }))
        .filter((item) => item.classCode && item.totalFare !== null)
    : [];

  const activeClassCode = data.classCode || query.classCode;
  const classMap = new Map();

  for (const item of availableClasses) {
    classMap.set(item.classCode, {
      classCode: item.classCode,
      className: item.className,
      totalFare: item.totalFare,
      breakdown: item.classCode === activeClassCode ? normalizedBreakdown : null,
    });
  }

  if (activeClassCode && totalFare !== null) {
    const existing = classMap.get(activeClassCode);
    classMap.set(activeClassCode, {
      classCode: activeClassCode,
      className: existing?.className || null,
      totalFare,
      breakdown: normalizedBreakdown,
    });
  }

  const classFares = Array.from(classMap.values());

  return {
    ok: true,
    fare: {
      trainNumber: data.trainNumber || query.number,
      trainName: data.trainName || null,
      source: data.source || query.source,
      destination: data.destination || query.destination,
      journeyDate: data.journeyDate || query.date,
      classCode: activeClassCode,
      quotaCode: data.quotaCode || query.quotaCode,
      distance: toNumberOrNull(data.distance),
      totalFare,
      breakdown: normalizedBreakdown,
      availableClasses,
      classFares,
    },
    fetchedAt: new Date().toISOString(),
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  const number = (url.searchParams.get("number") ?? "").trim();
  const source = (url.searchParams.get("source") ?? "").trim().toUpperCase();
  const destination = (url.searchParams.get("destination") ?? "").trim().toUpperCase();
  const date = (url.searchParams.get("date") ?? "").trim();
  const classCode = (url.searchParams.get("classCode") ?? "SL").trim().toUpperCase();
  const quotaCode = (url.searchParams.get("quotaCode") ?? "GN").trim().toUpperCase();

  if (!/^\d{5}$/.test(number)) {
    return jsonResponse({ ok: false, error: "Sahi 5-digit train number zaroori hai." }, 400);
  }
  if (!/^[A-Z0-9]{1,8}$/.test(source) || !/^[A-Z0-9]{1,8}$/.test(destination) || source === destination) {
    return jsonResponse({ ok: false, error: "Alag-alag From aur To station chunein." }, 400);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return jsonResponse({ ok: false, error: "Sahi journey date chunein (YYYY-MM-DD)." }, 400);
  }
  if (!ALLOWED_CLASSES.has(classCode)) {
    return jsonResponse({ ok: false, error: "Unsupported travel class chuni gayi hai." }, 400);
  }
  if (!ALLOWED_QUOTAS.has(quotaCode)) {
    return jsonResponse({ ok: false, error: "Unsupported quota chuna gaya hai." }, 400);
  }

  const apiKey = env?.RAILRADAR_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith("rg_yahan_")) {
    return jsonResponse(
      { ok: false, error: "Server par RAILRADAR_API_KEY secret set nahi hai." },
      500
    );
  }

  const canonicalUrl = new URL("/api/fare", url.origin);
  canonicalUrl.searchParams.set("number", number);
  canonicalUrl.searchParams.set("source", source);
  canonicalUrl.searchParams.set("destination", destination);
  canonicalUrl.searchParams.set("date", date);
  canonicalUrl.searchParams.set("classCode", classCode);
  canonicalUrl.searchParams.set("quotaCode", quotaCode);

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

  const upstreamUrl = new URL(`${RAILRADAR_BASE_URL}/trains/${encodeURIComponent(number)}/fare`);
  upstreamUrl.searchParams.set("source", source);
  upstreamUrl.searchParams.set("destination", destination);
  upstreamUrl.searchParams.set("journeyDate", date);
  upstreamUrl.searchParams.set("classCode", classCode);
  upstreamUrl.searchParams.set("quotaCode", quotaCode);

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
      { ok: false, error: "RailRadar Fare API se connection nahi ho paya." },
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
    const errorCode = payload?.error?.code;
    if (upstream.status === 403 && errorCode === "PLAN_UPGRADE_REQUIRED") {
      return jsonResponse(
        {
          ok: false,
          code: "PLAN_UPGRADE_REQUIRED",
          error: "Fare abhi uplabdh nahi hai.",
          detail:
            "RailRadar Fare endpoint abhi aapke free API plan par active nahi hai (Developer/Growth/Scale plan chahiye).",
        },
        403
      );
    }
    if (upstream.status === 404) {
      return jsonResponse(
        { ok: false, error: "Fare abhi uplabdh nahi hai." },
        404
      );
    }
    if (upstream.status === 429) {
      return jsonResponse(
        { ok: false, error: "Fare abhi uplabdh nahi hai. API limit poori ho gayi hai, thodi der baad try karein." },
        429
      );
    }
    return jsonResponse(
      {
        ok: false,
        error: "Fare abhi uplabdh nahi hai.",
        detail: payload?.error?.message || null,
      },
      upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502
    );
  }

  const normalized = normalizeFareResponse(payload, {
    number,
    source,
    destination,
    date,
    classCode,
    quotaCode,
  });

  if (normalized.fare.totalFare === null && normalized.fare.availableClasses.length === 0) {
    return jsonResponse(
      { ok: false, error: "RailRadar se is route ka fare amount nahi mila." },
      404
    );
  }

  const response = jsonResponse(normalized, 200, {
    "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
    "X-Cache": "MISS",
  });

  if (cache && typeof context.waitUntil === "function") {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

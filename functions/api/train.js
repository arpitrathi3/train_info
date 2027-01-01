const RAILRADAR_BASE_URL = "https://api.railradar.in/v1";
const CACHE_TTL_SECONDS = 21600; // 6 hours cache so API quota bache aur response fast mile

/**
 * Helper to create consistent JSON responses with security headers.
 */
function jsonResponse(body, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });

  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Normalizes a single station stop from RailRadar's response without inventing missing fields.
 */
function normalizeStop(stop) {
  return {
    stationCode: stop?.stationCode || stop?.station?.code || null,
    stationName: stop?.stationName || stop?.station?.name || null,
    arrival: stop?.arrival || null,
    departure: stop?.departure || null,
    day: stop?.day ?? stop?.arrivalDay ?? stop?.departureDay ?? null,
    distanceKm: stop?.distanceKm ?? stop?.distance ?? null,
    platform: stop?.platform || null,
    haltMinutes: stop?.haltMinutes ?? stop?.halt ?? null,
    isReversal: Boolean(stop?.isReversal),
    legIndex: stop?.legIndex ?? null,
  };
}

/**
 * Maps RailRadar upstream HTTP errors to safe, beginner-friendly Hinglish messages.
 */
function mapUpstreamError(status) {
  if (status === 404) {
    return jsonResponse(
      { ok: false, error: "Is train number ki jankari nahi mili. Number check karke dobara try karein." },
      404
    );
  }
  if (status === 401 || status === 403) {
    return jsonResponse(
      { ok: false, error: "API key galat hai ya active nahi hai. Cloudflare secret check karein." },
      502
    );
  }
  if (status === 429) {
    return jsonResponse(
      { ok: false, error: "Abhi bahut zyada requests aa gayi hain. Thodi der baad dobara try karein." },
      429
    );
  }
  return jsonResponse(
    { ok: false, error: "RailRadar server se data laane mein dikkat aayi. Baad mein try karein." },
    502
  );
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const requestUrl = new URL(request.url);
  const trainNumber = (requestUrl.searchParams.get("number") ?? "").trim();

  if (!/^\d{5}$/.test(trainNumber)) {
    return jsonResponse(
      { ok: false, error: "Kripya 5 anko (digits) ka sahi train number daalein, jaise 12919." },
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

  // Cloudflare Cache API check (sirf valid GET request ke liye)
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(
    new URL(`/api/train?number=${encodeURIComponent(trainNumber)}`, requestUrl.origin).toString(),
    { method: "GET" }
  );

  if (cache) {
    const cachedResponse = await cache.match(cacheKey);
    if (cachedResponse) {
      const headers = new Headers(cachedResponse.headers);
      headers.set("X-Cache", "HIT");
      return new Response(cachedResponse.body, {
        status: cachedResponse.status,
        headers,
      });
    }
  }

  let upstream;
  try {
    const upstreamUrl = `${RAILRADAR_BASE_URL}/trains/${encodeURIComponent(trainNumber)}?haltsOnly=true`;
    upstream = await fetch(upstreamUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });
  } catch {
    return jsonResponse(
      { ok: false, error: "RailRadar API se connection nahi ho paya. Internet ya server check karein." },
      502
    );
  }

  if (!upstream.ok) {
    return mapUpstreamError(upstream.status);
  }

  let payload;
  try {
    payload = await upstream.json();
  } catch {
    return jsonResponse(
      { ok: false, error: "RailRadar API se sahi format mein data nahi mila." },
      502
    );
  }

  if (payload?.success === false) {
    return jsonResponse(
      { ok: false, error: payload?.error?.message || "Is train ki jankari uplabdh nahi hai." },
      404
    );
  }

  const data = payload?.data ?? payload;
  const rawTrain = data?.train ?? {};
  const rawStops = Array.isArray(data?.schedule)
    ? data.schedule
    : Array.isArray(data?.route)
      ? data.route
      : [];

  const stops = rawStops.map(normalizeStop);

  if (!rawTrain?.name && stops.length === 0) {
    return jsonResponse(
      { ok: false, error: "Is train number ke liye koi route ya timing data nahi mila." },
      404
    );
  }

  const classes = Array.isArray(rawTrain.availableClasses)
    ? rawTrain.availableClasses
    : Array.isArray(rawTrain.classes)
      ? rawTrain.classes
      : null;

  const normalized = {
    ok: true,
    train: {
      number: rawTrain.number || trainNumber,
      name: rawTrain.name || null,
      type: rawTrain.type || null,
      category: rawTrain.category || null,
      source: rawTrain.source || null,
      destination: rawTrain.destination || null,
      runDays: Array.isArray(rawTrain.runDays) ? rawTrain.runDays : null,
      classes,
      hasReversal: Boolean(rawTrain.hasReversal),
      reversalStations: Array.isArray(rawTrain.reversalStations) ? rawTrain.reversalStations : [],
    },
    stops,
    fetchedAt: new Date().toISOString(),
  };

  const response = jsonResponse(normalized, 200, {
    "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
    "X-Cache": "MISS",
  });

  if (cache && typeof context.waitUntil === "function") {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

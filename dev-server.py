"""Local beginner-friendly dev server for Train Jankari (mirrors functions/api/train.js and fare.js)."""

from __future__ import annotations

import json
import mimetypes
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = ROOT_DIR / "public"
DEV_VARS_PATH = ROOT_DIR / ".dev.vars"
HOST = "127.0.0.1"
PORT = 8788
RAILRADAR_BASE_URL = "https://api.railradar.in/v1"
CACHE_TTL_SECONDS = 21600  # 6 hours for train schedule
FARE_CACHE_TTL_SECONDS = 86400  # 24 hours for fare so free quota lasts longer
SEARCH_CACHE_TTL_SECONDS = 86400  # 24 hours for train name search

ALLOWED_CLASSES = {"1A", "2A", "3A", "3E", "CC", "EC", "SL", "2S"}
ALLOWED_QUOTAS = {"GN", "TQ", "PT", "LD", "SS"}

# Simple in-memory caches: {cache_key: (expires_at, payload_bytes)}
TRAIN_CACHE: dict[str, tuple[float, bytes]] = {}
FARE_CACHE: dict[str, tuple[float, bytes]] = {}
SEARCH_CACHE: dict[str, tuple[float, bytes]] = {}


def load_railradar_key() -> str:
    """Reads RAILRADAR_API_KEY fresh from .dev.vars (or env) so edits work without restart."""
    if DEV_VARS_PATH.is_file():
        for raw_line in DEV_VARS_PATH.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            if key.strip() == "RAILRADAR_API_KEY":
                return value.strip().strip('"').strip("'")
    return os.environ.get("RAILRADAR_API_KEY", "").strip()


def to_number_or_null(val) -> float | int | None:
    if val is None or val == "":
        return None
    try:
        num = float(val)
        return int(num) if num.is_integer() else num
    except (TypeError, ValueError):
        return None


def normalize_stop(stop: dict) -> dict:
    station = stop.get("station") if isinstance(stop.get("station"), dict) else {}
    day = stop.get("day")
    if day is None:
        day = stop.get("arrivalDay")
    if day is None:
        day = stop.get("departureDay")

    distance_km = stop.get("distanceKm")
    if distance_km is None:
        distance_km = stop.get("distance")

    return {
        "stationCode": stop.get("stationCode") or station.get("code") or None,
        "stationName": stop.get("stationName") or station.get("name") or None,
        "arrival": stop.get("arrival") or None,
        "departure": stop.get("departure") or None,
        "day": day,
        "distanceKm": distance_km,
        "platform": stop.get("platform") or None,
        "haltMinutes": stop.get("haltMinutes") if stop.get("haltMinutes") is not None else stop.get("halt"),
    }


def normalize_fare_response(payload: dict, query: dict) -> dict:
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    breakdown = data.get("breakdown") or data.get("breakup") or {}
    total_fare = to_number_or_null(
        data.get("totalFare") if data.get("totalFare") is not None else breakdown.get("totalFare")
    )

    gst_raw = breakdown.get("goodsServiceTax")
    if gst_raw is None:
        gst_raw = breakdown.get("gst")

    normalized_breakdown = {
        "baseFare": to_number_or_null(breakdown.get("baseFare")),
        "reservationCharge": to_number_or_null(breakdown.get("reservationCharge")),
        "superfastCharge": to_number_or_null(breakdown.get("superfastCharge")),
        "gst": to_number_or_null(gst_raw),
        "cateringCharge": to_number_or_null(breakdown.get("cateringCharge")),
        "tatkalFare": to_number_or_null(breakdown.get("tatkalFare")),
        "dynamicFare": to_number_or_null(breakdown.get("dynamicFare")),
        "otherCharge": to_number_or_null(breakdown.get("otherCharge")),
    }

    available_classes = []
    if isinstance(data.get("availableClasses"), list):
        for item in data["availableClasses"]:
            if not isinstance(item, dict):
                continue
            cls_code = item.get("class") or item.get("classCode")
            cls_fare = to_number_or_null(item.get("totalFare"))
            if cls_code and cls_fare is not None:
                available_classes.append(
                    {
                        "classCode": cls_code,
                        "className": item.get("className"),
                        "totalFare": cls_fare,
                    }
                )

    active_class = data.get("classCode") or query["classCode"]
    class_map: dict[str, dict] = {}

    for item in available_classes:
        cls_code = item["classCode"]
        class_map[cls_code] = {
            "classCode": cls_code,
            "className": item.get("className"),
            "totalFare": item["totalFare"],
            "breakdown": normalized_breakdown if cls_code == active_class else None,
        }

    if active_class and total_fare is not None:
        existing = class_map.get(active_class) or {}
        class_map[active_class] = {
            "classCode": active_class,
            "className": existing.get("className"),
            "totalFare": total_fare,
            "breakdown": normalized_breakdown,
        }

    return {
        "ok": True,
        "fare": {
            "trainNumber": data.get("trainNumber") or query["number"],
            "trainName": data.get("trainName"),
            "source": data.get("source") or query["source"],
            "destination": data.get("destination") or query["destination"],
            "journeyDate": data.get("journeyDate") or query["date"],
            "classCode": active_class,
            "quotaCode": data.get("quotaCode") or query["quotaCode"],
            "distance": to_number_or_null(data.get("distance")),
            "totalFare": total_fare,
            "breakdown": normalized_breakdown,
            "availableClasses": available_classes,
            "classFares": list(class_map.values()),
        },
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }


def map_upstream_error(status: int) -> tuple[int, dict]:
    if status == 404:
        return 404, {"ok": False, "error": "Is train number ki jankari nahi mili. Number check karke dobara try karein."}
    if status in (401, 403):
        return 502, {"ok": False, "error": "API key galat hai ya active nahi hai. .dev.vars mein key check karein."}
    if status == 429:
        return 429, {"ok": False, "error": "Abhi bahut zyada requests aa gayi hain. Thodi der baad dobara try karein."}
    return 502, {"ok": False, "error": "RailRadar server se data laane mein dikkat aayi. Baad mein try karein."}


class TrainHandler(BaseHTTPRequestHandler):
    def send_json(self, body: dict | bytes, status: int = 200, extra_headers: dict[str, str] | None = None) -> None:
        raw = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(raw)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        else:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def handle_train_api(self, query_string: str) -> None:
        params = urllib.parse.parse_qs(query_string)
        train_number = (params.get("number", [""])[0]).strip()

        if not re.fullmatch(r"\d{5}", train_number):
            self.send_json(
                {"ok": False, "error": "Kripya 5 anko (digits) ka sahi train number daalein, jaise 12919."},
                status=400,
            )
            return

        api_key = load_railradar_key()
        if not api_key or api_key.startswith("rg_yahan_"):
            self.send_json(
                {
                    "ok": False,
                    "error": "RAILRADAR_API_KEY set nahi hai. Project folder mein '.dev.vars' file kholkar apni RailRadar key paste karein.",
                },
                status=500,
            )
            return

        cached = TRAIN_CACHE.get(train_number)
        if cached and cached[0] > time.time():
            self.send_json(
                cached[1],
                status=200,
                extra_headers={
                    "Cache-Control": f"public, max-age={CACHE_TTL_SECONDS}",
                    "X-Cache": "HIT",
                },
            )
            return

        upstream_url = f"{RAILRADAR_BASE_URL}/trains/{urllib.parse.quote(train_number)}?haltsOnly=true"
        req = urllib.request.Request(
            upstream_url,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Accept": "application/json",
                "User-Agent": "TrainJankariLocalDev/1.0",
            },
            method="GET",
        )

        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw_payload = resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            status_code, err_body = map_upstream_error(err.code)
            self.send_json(err_body, status=status_code)
            return
        except Exception:
            self.send_json(
                {"ok": False, "error": "RailRadar API se connection nahi ho paya. Internet check karein."},
                status=502,
            )
            return

        try:
            payload = json.loads(raw_payload)
        except json.JSONDecodeError:
            self.send_json({"ok": False, "error": "RailRadar API se sahi format mein data nahi mila."}, status=502)
            return

        if payload.get("success") is False:
            err_msg = (payload.get("error") or {}).get("message") or "Is train ki jankari uplabdh nahi hai."
            self.send_json({"ok": False, "error": err_msg}, status=404)
            return

        data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
        raw_train = data.get("train") if isinstance(data.get("train"), dict) else {}
        raw_stops = data.get("schedule") if isinstance(data.get("schedule"), list) else data.get("route")
        if not isinstance(raw_stops, list):
            raw_stops = []

        stops = [normalize_stop(s) for s in raw_stops if isinstance(s, dict)]

        if not raw_train.get("name") and not stops:
            self.send_json(
                {"ok": False, "error": "Is train number ke liye koi route ya timing data nahi mila."},
                status=404,
            )
            return

        classes = raw_train.get("availableClasses")
        if not isinstance(classes, list):
            classes = raw_train.get("classes") if isinstance(raw_train.get("classes"), list) else None

        normalized = {
            "ok": True,
            "train": {
                "number": raw_train.get("number") or train_number,
                "name": raw_train.get("name") or None,
                "type": raw_train.get("type") or None,
                "category": raw_train.get("category") or None,
                "source": raw_train.get("source") or None,
                "destination": raw_train.get("destination") or None,
                "runDays": raw_train.get("runDays") if isinstance(raw_train.get("runDays"), list) else None,
                "classes": classes,
            },
            "stops": stops,
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
        }

        encoded = json.dumps(normalized).encode("utf-8")
        TRAIN_CACHE[train_number] = (time.time() + CACHE_TTL_SECONDS, encoded)

        self.send_json(
            encoded,
            status=200,
            extra_headers={
                "Cache-Control": f"public, max-age={CACHE_TTL_SECONDS}",
                "X-Cache": "MISS",
            },
        )

    def handle_fare_api(self, query_string: str) -> None:
        params = urllib.parse.parse_qs(query_string)
        number = (params.get("number", [""])[0]).strip()
        source = (params.get("source", [""])[0]).strip().upper()
        destination = (params.get("destination", [""])[0]).strip().upper()
        date = (params.get("date", [""])[0]).strip()
        class_code = (params.get("classCode", ["SL"])[0]).strip().upper()
        quota_code = (params.get("quotaCode", ["GN"])[0]).strip().upper()

        if not re.fullmatch(r"\d{5}", number):
            self.send_json({"ok": False, "error": "Sahi 5-digit train number zaroori hai."}, status=400)
            return
        if not re.fullmatch(r"[A-Z0-9]{1,8}", source) or not re.fullmatch(r"[A-Z0-9]{1,8}", destination) or source == destination:
            self.send_json({"ok": False, "error": "Alag-alag From aur To station chunein."}, status=400)
            return
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            self.send_json({"ok": False, "error": "Sahi journey date chunein (YYYY-MM-DD)."}, status=400)
            return
        if class_code not in ALLOWED_CLASSES:
            self.send_json({"ok": False, "error": "Unsupported travel class chuni gayi hai."}, status=400)
            return
        if quota_code not in ALLOWED_QUOTAS:
            self.send_json({"ok": False, "error": "Unsupported quota chuna gaya hai."}, status=400)
            return

        api_key = load_railradar_key()
        if not api_key or api_key.startswith("rg_yahan_"):
            self.send_json(
                {"ok": False, "error": "Server par RAILRADAR_API_KEY secret set nahi hai."},
                status=500,
            )
            return

        cache_key = f"{number}|{source}|{destination}|{date}|{class_code}|{quota_code}"
        cached = FARE_CACHE.get(cache_key)
        if cached and cached[0] > time.time():
            self.send_json(
                cached[1],
                status=200,
                extra_headers={
                    "Cache-Control": f"public, max-age={FARE_CACHE_TTL_SECONDS}",
                    "X-Cache": "HIT",
                },
            )
            return

        query_params = urllib.parse.urlencode(
            {
                "source": source,
                "destination": destination,
                "journeyDate": date,
                "classCode": class_code,
                "quotaCode": quota_code,
            }
        )
        upstream_url = f"{RAILRADAR_BASE_URL}/trains/{urllib.parse.quote(number)}/fare?{query_params}"
        req = urllib.request.Request(
            upstream_url,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Accept": "application/json",
                "User-Agent": "TrainJankariLocalDev/1.0",
            },
            method="GET",
        )

        status_code = 200
        raw_payload = ""
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                status_code = resp.status
                raw_payload = resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            status_code = err.code
            raw_payload = err.read().decode("utf-8", errors="replace")
        except Exception:
            self.send_json(
                {"ok": False, "error": "RailRadar Fare API se connection nahi ho paya."},
                status=502,
            )
            return

        try:
            payload = json.loads(raw_payload) if raw_payload else {}
        except json.JSONDecodeError:
            payload = {}

        if status_code >= 400 or payload.get("success") is False:
            error_obj = payload.get("error") if isinstance(payload.get("error"), dict) else {}
            error_code = error_obj.get("code")
            if status_code == 403 and error_code == "PLAN_UPGRADE_REQUIRED":
                self.send_json(
                    {
                        "ok": False,
                        "code": "PLAN_UPGRADE_REQUIRED",
                        "error": "Fare abhi uplabdh nahi hai.",
                        "detail": (
                            "RailRadar Fare endpoint abhi aapke free API plan par active nahi hai "
                            "(Developer/Growth/Scale plan chahiye)."
                        ),
                    },
                    status=403,
                )
                return
            if status_code == 404:
                self.send_json({"ok": False, "error": "Fare abhi uplabdh nahi hai."}, status=404)
                return
            if status_code == 429:
                self.send_json(
                    {"ok": False, "error": "Fare abhi uplabdh nahi hai. API limit poori ho gayi hai, thodi der baad try karein."},
                    status=429,
                )
                return
            self.send_json(
                {
                    "ok": False,
                    "error": "Fare abhi uplabdh nahi hai.",
                    "detail": error_obj.get("message"),
                },
                status=status_code if 400 <= status_code < 500 else 502,
            )
            return

        normalized = normalize_fare_response(
            payload,
            {
                "number": number,
                "source": source,
                "destination": destination,
                "date": date,
                "classCode": class_code,
                "quotaCode": quota_code,
            },
        )
        if normalized["fare"]["totalFare"] is None and not normalized["fare"]["availableClasses"]:
            self.send_json({"ok": False, "error": "Fare abhi uplabdh nahi hai."}, status=404)
            return

        encoded = json.dumps(normalized).encode("utf-8")
        FARE_CACHE[cache_key] = (time.time() + FARE_CACHE_TTL_SECONDS, encoded)

        self.send_json(
            encoded,
            status=200,
            extra_headers={
                "Cache-Control": f"public, max-age={FARE_CACHE_TTL_SECONDS}",
                "X-Cache": "MISS",
            },
        )

    def handle_search_api(self, query_string: str) -> None:
        params = urllib.parse.parse_qs(query_string)
        raw_query = (params.get("q", [""])[0]).strip()

        if len(raw_query) < 2 or len(raw_query) > 60:
            self.send_json(
                {"ok": False, "error": "Train khojne ke liye kam se kam 2 akshar ya train number daalein."},
                status=400,
            )
            return

        api_key = load_railradar_key()
        if not api_key or api_key.startswith("rg_yahan_"):
            self.send_json(
                {"ok": False, "error": "Server par RAILRADAR_API_KEY secret set nahi hai."},
                status=500,
            )
            return

        norm_query = re.sub(r"\s+", " ", raw_query).lower()
        cached = SEARCH_CACHE.get(norm_query)
        if cached and cached[0] > time.time():
            self.send_json(
                cached[1],
                status=200,
                extra_headers={
                    "Cache-Control": f"public, max-age={SEARCH_CACHE_TTL_SECONDS}",
                    "X-Cache": "HIT",
                },
            )
            return

        query_params = urllib.parse.urlencode({"q": raw_query, "limit": "10"})
        upstream_url = f"{RAILRADAR_BASE_URL}/lookup/search/trains?{query_params}"
        req = urllib.request.Request(
            upstream_url,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Accept": "application/json",
                "User-Agent": "TrainJankariLocalDev/1.0",
            },
            method="GET",
        )

        status_code = 200
        raw_payload = ""
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                status_code = resp.status
                raw_payload = resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            status_code = err.code
            raw_payload = err.read().decode("utf-8", errors="replace")
        except Exception:
            self.send_json({"ok": False, "error": "RailRadar search service se connection nahi ho paya."}, status=502)
            return

        try:
            payload = json.loads(raw_payload) if raw_payload else {}
        except json.JSONDecodeError:
            payload = {}

        if status_code >= 400 or payload.get("success") is False:
            if status_code == 429:
                self.send_json({"ok": False, "error": "Abhi search API limit poori ho gayi hai. Thodi der baad try karein."}, status=429)
                return
            if status_code in (401, 403):
                self.send_json({"ok": False, "error": "API key galat hai ya search endpoint par active nahi hai."}, status=502)
                return
            err_msg = (payload.get("error") or {}).get("message") if isinstance(payload.get("error"), dict) else None
            self.send_json({"ok": False, "error": err_msg or "Train search karne mein dikkat aayi."}, status=502)
            return

        raw_list = payload.get("data") if isinstance(payload.get("data"), list) else []
        results = []
        for item in raw_list:
            if not isinstance(item, dict):
                continue
            num = item.get("number")
            name = item.get("name")
            if num and name:
                results.append(
                    {
                        "number": str(num),
                        "name": name,
                        "sourceCode": item.get("source"),
                        "sourceName": item.get("sourceName"),
                        "destCode": item.get("dest"),
                        "destName": item.get("destName") or item.get("destination"),
                        "type": item.get("type"),
                        "runDays": item.get("runDays") if isinstance(item.get("runDays"), list) else None,
                    }
                )

        normalized = {
            "ok": True,
            "query": raw_query,
            "results": results,
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
        }
        encoded = json.dumps(normalized).encode("utf-8")
        SEARCH_CACHE[norm_query] = (time.time() + SEARCH_CACHE_TTL_SECONDS, encoded)

        self.send_json(
            encoded,
            status=200,
            extra_headers={
                "Cache-Control": f"public, max-age={SEARCH_CACHE_TTL_SECONDS}",
                "X-Cache": "MISS",
            },
        )

    def serve_static(self, raw_path: str) -> None:
        rel = raw_path.lstrip("/") or "index.html"
        target = (PUBLIC_DIR / rel).resolve()

        if PUBLIC_DIR.resolve() not in target.parents and target != PUBLIC_DIR.resolve():
            self.send_error(HTTPStatus.FORBIDDEN, "Access denied")
            return

        if not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        content = target.read_bytes()
        mime_type, _ = mimetypes.guess_type(str(target))
        if not mime_type:
            mime_type = "application/octet-stream"
        if mime_type.startswith("text/") or mime_type == "application/javascript":
            mime_type = f"{mime_type}; charset=utf-8"

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime_type)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/api/train":
            self.handle_train_api(parsed.query)
            return
        if parsed.path == "/api/fare":
            self.handle_fare_api(parsed.query)
            return
        if parsed.path == "/api/search":
            self.handle_search_api(parsed.query)
            return
        self.serve_static(parsed.path)


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), TrainHandler)
    print(f"Train Jankari local server chal raha hai: http://{HOST}:{PORT}", flush=True)
    server.serve_forever()

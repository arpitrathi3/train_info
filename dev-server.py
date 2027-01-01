"""Local beginner-friendly dev server for Train Jankari (mirrors functions/api/train.js, search.js, coaches.js)."""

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
SEARCH_CACHE_TTL_SECONDS = 86400  # 24 hours for train name search
COACH_CACHE_TTL_SECONDS = 3600  # 1 hour for coach position

# Simple in-memory caches: {cache_key: (expires_at, payload_bytes)}
TRAIN_CACHE: dict[str, tuple[float, bytes]] = {}
SEARCH_CACHE: dict[str, tuple[float, bytes]] = {}
COACH_CACHE: dict[str, tuple[float, bytes]] = {}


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
        "isReversal": bool(stop.get("isReversal")),
        "legIndex": stop.get("legIndex"),
    }


def normalize_coach_item(coach: dict, index: int) -> dict:
    return {
        "position": coach.get("position") if coach.get("position") is not None else index + 1,
        "code": coach.get("code") or None,
        "classType": coach.get("classType") or None,
        "className": coach.get("className") or None,
        "category": coach.get("category") or None,
        "totalBerths": coach.get("totalBerths"),
        "hasSeats": bool(coach.get("hasSeats")),
    }


def normalize_train_coaches(data: dict, train_number: str) -> dict:
    raw_rake = data.get("rake") if isinstance(data.get("rake"), list) else []
    rake = [normalize_coach_item(c, idx) for idx, c in enumerate(raw_rake) if isinstance(c, dict)]

    raw_legs = data.get("legs") if isinstance(data.get("legs"), list) else []
    legs = []
    for idx, leg in enumerate(raw_legs):
        if not isinstance(leg, dict):
            continue
        leg_coaches = leg.get("coaches") if isinstance(leg.get("coaches"), list) else []
        legs.append(
            {
                "legIndex": leg.get("legIndex") if leg.get("legIndex") is not None else idx,
                "fromStation": leg.get("fromStation") or None,
                "toStation": leg.get("toStation") or None,
                "fromStationName": leg.get("fromStationName") or None,
                "toStationName": leg.get("toStationName") or None,
                "isReversed": bool(leg.get("isReversed")),
                "coaches": [normalize_coach_item(c, i) for i, c in enumerate(leg_coaches) if isinstance(c, dict)],
            }
        )

    sv = data.get("stationVariations") if isinstance(data.get("stationVariations"), dict) else {}
    reversals = sv.get("reversals") if isinstance(sv.get("reversals"), list) else []
    raw_stops = sv.get("stops") if isinstance(sv.get("stops"), dict) else {}
    station_variations = {}
    for code, info in raw_stops.items():
        if not isinstance(info, dict):
            continue
        station_variations[code] = {
            "stationCode": info.get("stationCode") or code,
            "stationName": info.get("stationName") or None,
            "platform": info.get("platform") or None,
            "reversal": bool(info.get("reversal")),
            "formation": info.get("formation") or None,
        }

    return {
        "ok": True,
        "mode": "train",
        "trainNumber": data.get("trainNumber") or train_number,
        "trainName": data.get("trainName") or None,
        "totalCoaches": data.get("totalCoaches") if data.get("totalCoaches") is not None else (len(rake) or None),
        "coachPosition": data.get("coachPosition") or None,
        "summary": data.get("summary") if isinstance(data.get("summary"), dict) else None,
        "rake": rake,
        "legs": legs,
        "reversals": reversals,
        "stationVariations": station_variations,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }


def normalize_station_coaches(data: dict, train_number: str, station_code: str) -> dict:
    raw_rake = data.get("rake") if isinstance(data.get("rake"), list) else []
    rake = [normalize_coach_item(c, idx) for idx, c in enumerate(raw_rake) if isinstance(c, dict)]
    st = data.get("station") if isinstance(data.get("station"), dict) else {}
    return {
        "ok": True,
        "mode": "station",
        "trainNumber": data.get("trainNumber") or train_number,
        "trainName": data.get("trainName") or None,
        "station": {
            "code": st.get("code") or station_code,
            "name": st.get("name") or None,
            "platform": st.get("platform") or None,
        },
        "reversal": bool(data.get("reversal")),
        "totalCoaches": data.get("totalCoaches") if data.get("totalCoaches") is not None else (len(rake) or None),
        "formation": data.get("formation") or None,
        "rake": rake,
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
                "hasReversal": bool(raw_train.get("hasReversal")),
                "reversalStations": raw_train.get("reversalStations") if isinstance(raw_train.get("reversalStations"), list) else [],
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

    def handle_coaches_api(self, query_string: str) -> None:
        params = urllib.parse.parse_qs(query_string)
        train_number = (params.get("number", [""])[0]).strip()
        station_code = (params.get("station", [""])[0]).strip().upper()

        if not re.fullmatch(r"\d{5}", train_number):
            self.send_json(
                {"ok": False, "error": "Kripya 5 anko (digits) ka sahi train number daalein, jaise 14113."},
                status=400,
            )
            return

        if station_code and not re.fullmatch(r"[A-Z0-9]{1,8}", station_code):
            self.send_json({"ok": False, "error": "Sahi station code chunein."}, status=400)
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

        cache_key = f"{train_number}|{station_code}"
        cached = COACH_CACHE.get(cache_key)
        if cached and cached[0] > time.time():
            self.send_json(
                cached[1],
                status=200,
                extra_headers={
                    "Cache-Control": f"public, max-age={COACH_CACHE_TTL_SECONDS}",
                    "X-Cache": "HIT",
                },
            )
            return

        if station_code:
            upstream_url = f"{RAILRADAR_BASE_URL}/trains/{urllib.parse.quote(train_number)}/coaches/{urllib.parse.quote(station_code)}"
        else:
            upstream_url = f"{RAILRADAR_BASE_URL}/trains/{urllib.parse.quote(train_number)}/coaches"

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
            with urllib.request.urlopen(req, timeout=20) as resp:
                status_code = resp.status
                raw_payload = resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            status_code = err.code
            raw_payload = err.read().decode("utf-8", errors="replace")
        except Exception:
            self.send_json({"ok": False, "error": "RailRadar coach service se connection nahi ho paya."}, status=502)
            return

        try:
            payload = json.loads(raw_payload) if raw_payload else {}
        except json.JSONDecodeError:
            payload = {}

        if status_code >= 400 or payload.get("success") is False:
            if status_code == 429:
                self.send_json(
                    {
                        "ok": False,
                        "error": "RailRadar ki API limit (500 requests/mahina ya per-minute limit) poori ho gayi hai. Thodi der baad try karein.",
                    },
                    status=429,
                )
                return
            if status_code in (401, 403):
                self.send_json(
                    {"ok": False, "error": "API key invalid hai ya coach position endpoint ke liye active nahi hai."},
                    status=403 if status_code == 403 else 502,
                )
                return
            self.send_json(
                {"ok": False, "error": "Coach position available nahi hai"},
                status=404 if status_code == 404 else 502,
            )
            return

        data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
        normalized = (
            normalize_station_coaches(data, train_number, station_code)
            if station_code
            else normalize_train_coaches(data, train_number)
        )
        has_data = bool(normalized["rake"]) if station_code else bool(normalized["rake"] or normalized["legs"])
        if not has_data:
            self.send_json({"ok": False, "error": "Coach position available nahi hai"}, status=404)
            return

        encoded = json.dumps(normalized).encode("utf-8")
        COACH_CACHE[cache_key] = (time.time() + COACH_CACHE_TTL_SECONDS, encoded)
        self.send_json(
            encoded,
            status=200,
            extra_headers={
                "Cache-Control": f"public, max-age={COACH_CACHE_TTL_SECONDS}",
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
        if parsed.path == "/api/search":
            self.handle_search_api(parsed.query)
            return
        if parsed.path == "/api/coaches":
            self.handle_coaches_api(parsed.query)
            return
        self.serve_static(parsed.path)


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), TrainHandler)
    print(f"Train Jankari local server chal raha hai: http://{HOST}:{PORT}", flush=True)
    server.serve_forever()

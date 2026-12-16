"""Local beginner-friendly dev server for Train Jankari (mirrors functions/api/train.js)."""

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
CACHE_TTL_SECONDS = 21600  # 6 hours

# Simple in-memory cache: {train_number: (expires_at, payload_bytes)}
TRAIN_CACHE: dict[str, tuple[float, bytes]] = {}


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
    return {
        "stationCode": stop.get("stationCode") or station.get("code") or None,
        "stationName": stop.get("stationName") or station.get("name") or None,
        "arrival": stop.get("arrival") or None,
        "departure": stop.get("departure") or None,
        "day": stop.get("day"),
        "distanceKm": stop.get("distanceKm"),
        "platform": stop.get("platform") or None,
        "haltMinutes": stop.get("haltMinutes") if stop.get("haltMinutes") is not None else stop.get("halt"),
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
        self.serve_static(parsed.path)


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), TrainHandler)
    print(f"Train Jankari local server chal raha hai: http://{HOST}:{PORT}", flush=True)
    server.serve_forever()

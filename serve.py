#!/usr/bin/env python3
"""Local preview server.

Same as `python -m http.server`, with two differences. It tells the browser never to
cache; without this, edits to assets/*.js and data.json appear not to take effect until
a hard refresh. And it adds the private trips, which are kept outside this folder:

    ../Trips/<any name>/Website data/data.json   ->   /trips/<slug>/data.json
    the list of all of them                      ->   /trips.json

It answers only this computer, because those trips are private.

    python serve.py [port]     # default 8080, or $PORT if set
"""
import glob
import json
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
DRAFTS = os.path.join(os.path.dirname(HERE), "Trips", "*", "Website data", "data.json")
CARD = ("slug", "title", "destination", "emoji", "startDate", "endDate")


def drafts():
    """Every private trip, by slug."""
    found = {}
    for path in glob.glob(DRAFTS):
        try:
            with open(path, encoding="utf-8") as f:
                trip = json.load(f)
            found[trip["slug"]] = trip
        except (ValueError, KeyError) as e:
            print(f"Skipping {path}: {e!r}")
    return found


class PreviewHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=HERE, **kwargs)

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/trips.json":
            return self.send_json([{k: t.get(k) for k in CARD} for t in drafts().values()])
        parts = path.split("/")
        if len(parts) == 4 and parts[1] == "trips" and parts[3] == "data.json":
            trip = drafts().get(parts[2])
            if trip:
                return self.send_json(trip)
        super().do_GET()

    def send_json(self, value):
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, fmt, *args):  # quieter output
        if not str(args[0]).startswith(("GET /assets", "GET /favicon")):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1] if len(sys.argv) > 1 else os.environ.get("PORT") or 8080)
    print(f"Serving http://localhost:{port}  (Ctrl+C to stop)")
    ThreadingHTTPServer(("127.0.0.1", port), PreviewHandler).serve_forever()

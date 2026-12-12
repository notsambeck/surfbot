#!/usr/bin/env python3
"""Serve the forecast display and keep its data fresh.

    python3 serve.py [--config config.json] [--host 127.0.0.1] [--port 8080]

Fetches new data at startup and then every refresh_minutes (from the config), in the
background. A failed fetch is logged and the last good data stays up.
"""
import argparse
import functools
import sys
import threading
import time
import traceback
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import fetch

WEB = fetch.ROOT / "web"


class Handler(SimpleHTTPRequestHandler):
    # Every response tells the browser to check back before reusing its copy. Without it,
    # a browser guesses how long a file stays fresh from its age, and after an update it
    # can pair an old index.html with a new app.js.
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, format, *args):
        pass


def log(message):
    print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {message}", flush=True)


def keep_fresh(config_path, minutes):
    while True:
        try:
            fetch.update(config_path)
            log("Fetched new data")
        except fetch.ConfigError as error:
            log(f"Config error: {error}")
        except Exception:
            log("Fetch failed, keeping the last data:\n" + traceback.format_exc())
        time.sleep(minutes * 60)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", default=fetch.DEFAULT_CONFIG, help="config file (default: config.json)")
    parser.add_argument("--host", default="127.0.0.1", help="address to listen on (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8080, help="port (default: 8080)")
    parser.add_argument("--no-fetch", action="store_true", help="serve only; run fetch.py yourself")
    args = parser.parse_args()

    if not args.no_fetch:
        try:
            minutes = fetch.load_config(args.config)["refresh_minutes"]
        except fetch.ConfigError as error:
            sys.exit(f"Config error: {error}")
        threading.Thread(target=keep_fresh, args=(args.config, minutes), daemon=True).start()

    server = ThreadingHTTPServer((args.host, args.port), functools.partial(Handler, directory=str(WEB)))
    log(f"Serving on http://{args.host}:{args.port}/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

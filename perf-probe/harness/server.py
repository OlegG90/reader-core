"""The server of the performance harness.

Serves the reader-core checkout (so the harness imports the real foliate-js),
prints the timings the page sends to /log, and DONE when it is finished.

    python server.py [port]
"""
import http.server
import sys
import urllib.parse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8901


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/log":
            m = urllib.parse.parse_qs(parsed.query).get("m", [""])[0]
            print(f"[HPERF] {m}", flush=True)
            self.send_response(204)
            self.end_headers()
        elif parsed.path == "/DONE":
            print("[HPERF] DONE", flush=True)
            self.send_response(204)
            self.end_headers()
        else:
            super().do_GET()


http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()

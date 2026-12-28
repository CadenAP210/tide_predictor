"""Serve the repository for local use: python3 serve.py, then open http://localhost:8778/web/

The page loads the Python package from ../tides, so the server's root is the repository.
Caching is off so edits show up on reload."""

import http.server
import os

PORT = 8778


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    print(f"http://localhost:{PORT}/web/")
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), NoCache).serve_forever()

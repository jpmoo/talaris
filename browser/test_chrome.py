# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The extension in a real Chrome (pnpm test:chrome): headless, with a home and a profile made for the test and thrown away,
and stand-ins for Talaris. Nothing of yours is opened or read: not your Chrome, its sign-ins or your projects.

`--google` also reads a Google document, over the network: Google's own public sample, signed in as nobody.
`--shots <folder>` keeps pictures.
"""

from __future__ import annotations

import base64
import http.server
import json
import os
import select
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHOTS = Path(sys.argv.pop(sys.argv.index("--shots") + 1)) if "--shots" in sys.argv else None
GOOGLE = "--google" in sys.argv
sys.argv = [a for a in sys.argv if a not in ("--shots", "--google")]
sys.path.insert(0, str(HERE))
import install  # noqa: E402

SAMPLE = "https://docs.google.com/document/d/195j9eDD3ccgjQRttHhJPymLJUCOUjs-jmwTrekvdjFE/edit"
PAGES = {
    "/oak": "<title>Oak</title><nav>Menu</nav><article>" + "Oak is a hard wood. " * 60 + "</article>",
    "/login": "<title>Sign in</title><p>Secret words</p><input type=password>",
}

#: Gmail, as far as it is read: the list behind, and an email being written over it.
MAIL = """<title>Inbox (14) - me@example.org - Gmail</title><div role=main>Dana: Budget. Library: Your card.</div>
<div role=dialog><span email="sam@example.org" name="Sam Ortiz">Sam</span><input name=subjectbox value="Slip fees">
<div role=textbox contenteditable=true>Hi Sam, are the slip fees for next season settled?</div></div>"""


class Web(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        body = PAGES.get(self.path.split("?")[0], "").encode()
        self.send_response(200 if body else 404)
        self.send_header("content-type", "text/html")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_a) -> None:
        pass


class Unix(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True


class Chrome:
    """Chrome by its debugging pipe: the one way it takes an extension without a person choosing the folder."""

    def __init__(self, home: Path, env: dict) -> None:
        out_r, self.w = os.pipe()
        self.r, in_w = os.pipe()

        def fds() -> None:
            a, b = os.dup(out_r), os.dup(in_w)
            os.dup2(a, 3)
            os.dup2(b, 4)
        self.p = subprocess.Popen([shutil.which("google-chrome") or "chromium", "--headless=new", f"--user-data-dir={home}/profile", "--remote-debugging-pipe",
                                   "--enable-unsafe-extension-debugging", "--no-first-run", "--window-size=900,700", "about:blank"], env=env, preexec_fn=fds, close_fds=False,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.close(out_r)
        os.close(in_w)
        self.n, self.buf = 0, b""

    def do(self, method: str, session: str | None = None, **params):
        self.n += 1
        mine = self.n
        os.write(self.w, json.dumps({"id": self.n, "method": method, "params": params, **({"sessionId": session} if session else {})}).encode() + b"\0")
        while True:
            while b"\0" not in self.buf:
                if not select.select([self.r], [], [], 10)[0]:
                    raise RuntimeError(f"{method}: no answer")
                got = os.read(self.r, 1 << 16)
                if not got:
                    raise RuntimeError("Chrome went")
                self.buf += got
            one, self.buf = self.buf.split(b"\0", 1)
            m = json.loads(one)
            if m.get("method") == "Fetch.requestPaused":
                # A site stood in for: its page is the test's, and nothing goes to it.
                self.n += 1
                os.write(self.w, json.dumps({"id": self.n, "method": "Fetch.fulfillRequest", "sessionId": m["sessionId"], "params": {
                    "requestId": m["params"]["requestId"], "responseCode": 200, "responseHeaders": [{"name": "content-type", "value": "text/html"}],
                    "body": base64.b64encode(MAIL.encode()).decode()}}).encode() + b"\0")
            if m.get("id") == mine:
                if "error" in m:
                    raise RuntimeError(f"{method}: {m['error']}")
                return m["result"]

    def attach(self, target: str) -> str:
        return self.do("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]

    def js(self, session: str, text: str):
        return self.do("Runtime.evaluate", session, expression=text, returnByValue=True, awaitPromise=True)["result"].get("value")


def until(what, seconds: float = 20):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if got := what():
            return got
        time.sleep(0.1)
    raise AssertionError("waited too long")


class InChrome(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        home = Path(cls.tmp.name)
        (home / ".config/google-chrome").mkdir(parents=True)
        cls.saves: list = []
        cls.seen: list = []
        cls.mused = 0
        cls.reads = {"reads": 0, "never": []}
        cls.lines: list = []

        class Core(http.server.BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                if self.path == "/musings/looked":
                    cls.seen.append(json.loads(self.rfile.read(int(self.headers["content-length"]))))
                    self.send_response(200)
                    self.send_header("content-length", "13")
                    self.end_headers()
                    self.wfile.write(b'{"made":true}')
                    return
                cls.saves.append((self.path, json.loads(self.rfile.read(int(self.headers["content-length"])))))
                body = json.dumps({"kind": "bookmark", "project": "boat", "where": "x", "title": "Bookmarks"}).encode()
                self.send_response(200)
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def address_string(self) -> str:
                return ""

            def log_message(self, *_a) -> None:
                pass

        class Desk(socketserver.StreamRequestHandler):
            def handle(self) -> None:
                if json.loads(self.rfile.readline()).get("do") == "mused":
                    cls.mused += 1
                    self.wfile.write(b'{"ok": true}\n')
                    return
                cls.lines.append(self)
                self.tell()
                time.sleep(60)
            def tell(self) -> None:
                self.wfile.write(json.dumps({"project": {"id": "boat", "name": "Boat"}, "theme": {"mode": "dark", "accent": "#c98a5b"}, **cls.reads}).encode() + b"\n")
        for name, handler in (("core", Core), ("desk", Desk)):
            threading.Thread(target=Unix(str(home / name), handler).serve_forever, daemon=True).start()
        web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Web)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        cls.web = f"http://127.0.0.1:{web.server_port}"
        env = {**os.environ, "HOME": str(home), "TALARIS_CONFIG_DIR": str(home / "none"), "TALARIS_SOCKET": str(home / "core"),
               "TALARIS_SURFACES_SOCKET": str(home / "desk"), "HEYMORGAN_SOCKET": str(home / "none")}
        subprocess.run([sys.executable, str(HERE / "install.py")], env=env, check=True, capture_output=True)
        # Chrome takes no debugging in its usual folder: the helper as installed, copied to where a profile elsewhere looks.
        (home / "profile").mkdir()
        shutil.copytree(home / ".config/google-chrome/NativeMessagingHosts", home / "profile/NativeMessagingHosts")
        cls.chrome = Chrome(home, env)
        cls.addClassCleanup(cls.stop)
        cls.id = cls.chrome.do("Extensions.loadUnpacked", path=str(HERE / "dist/chrome"))["id"]

    @classmethod
    def stop(cls) -> None:
        cls.chrome.p.terminate()
        cls.chrome.p.wait(10)
        cls.tmp.cleanup()

    def press(self, url: str, shot: str = "") -> tuple[str, dict]:
        """A page opened and the extension's button pressed on it: the button's page, and what it came to say."""
        c = self.chrome
        page = c.do("Target.createTarget", url=url)["targetId"]
        s = c.attach(page)
        until(lambda: c.js(s, "location.href !== 'about:blank' && document.readyState") == "complete")
        tab = next(t["targetId"] for t in c.do("Target.getTargets", filter=[{"type": "tab"}])["targetInfos"] if t["url"] == c.js(s, "location.href"))
        c.do("Extensions.triggerAction", id=self.id, targetId=tab)
        popup = until(lambda: next((t["targetId"] for t in c.do("Target.getTargets")["targetInfos"] if t["url"].endswith("/popup.html")), None))
        p = c.attach(popup)
        until(lambda: c.js(p, "document.getElementById('how')?.textContent") not in (None, "", "Reading…"))
        said = c.js(p, "({how: how.textContent, words: words.textContent, title: title.textContent})")
        if SHOTS and shot:
            until(lambda: c.js(p, "!save.hidden"))
            SHOTS.mkdir(parents=True, exist_ok=True)
            (SHOTS / f"{shot}.png").write_bytes(base64.b64decode(c.do("Page.captureScreenshot", p)["data"]))
        self.addCleanup(lambda: [c.do("Target.closeTarget", targetId=t) for t in (popup, page)])
        return p, said

    def test_it_is_the_extension_the_helper_answers(self) -> None:
        self.assertEqual(self.id, install.CHROME_ID)

    def test_a_page_read_and_saved(self) -> None:
        p, said = self.press(f"{self.web}/oak", "page")
        self.assertEqual((said["how"], said["title"]), ("300 words, from the page", "Oak"))
        self.assertNotIn("Menu", said["words"])
        until(lambda: self.chrome.js(p, "!save.hidden && save.textContent") == "Save to Boat")
        self.chrome.js(p, "save.click()")
        until(lambda: self.chrome.js(p, "said.textContent") == "Saved")
        self.assertEqual(self.saves[-1], ("/projects/boat/weblinks", {"url": f"{self.web}/oak", "title": "Oak", "to": {}}))

    def test_a_page_asking_for_a_password_is_not_read(self) -> None:
        _, said = self.press(f"{self.web}/login")
        self.assertEqual((said["how"], said["words"]), ("Not read: it asks for a password or a card", ""))

    def test_read_by_itself_once_settled_and_never_what_is_private(self) -> None:
        c = self.chrome

        def turn(**now) -> None:
            self.reads.update(now)
            for line in list(self.lines):
                try:
                    line.tell()
                except OSError:
                    self.lines.remove(line)

        def go(path: str) -> None:
            page = c.do("Target.createTarget", url=f"{self.web}{path}")["targetId"]
            self.addCleanup(lambda: c.do("Target.closeTarget", targetId=page))
            c.do("Target.activateTarget", targetId=page)
        until(lambda: self.lines)
        go("/oak")
        time.sleep(1.5)
        self.assertEqual(self.seen, [], "nothing while Musings are off")
        turn(reads=1)
        until(lambda: self.seen)
        self.assertEqual({k: self.seen[0][k] for k in ("url", "title", "project")}, {"url": f"{self.web}/oak", "title": "Oak", "project": "boat"})
        self.assertIn("Oak is a hard wood.", self.seen[0]["text"])
        until(lambda: self.mused == 1)  # and the desktop told that something came of it
        go("/login")
        time.sleep(2)
        turn(never=["127.0.0.1"])
        go("/oak?again")
        time.sleep(2)
        self.assertEqual(len(self.seen), 1, "a page with a password, and a site never read")
        turn(never=[])
        # Gmail, stood in for: the email being written, by its own subject, and nothing of the list; nor the list alone.
        page = c.do("Target.createTarget", url="about:blank")["targetId"]
        self.addCleanup(lambda: c.do("Target.closeTarget", targetId=page))
        c.do("Target.activateTarget", targetId=page)
        s = c.attach(page)
        c.do("Fetch.enable", s, patterns=[{"urlPattern": "https://mail.google.com/*"}])
        c.do("Page.navigate", s, url="https://mail.google.com/mail/u/0/#inbox")
        time.sleep(2)
        self.assertEqual(len(self.seen), 1, "a list of mail")
        c.js(s, "location.hash = '#inbox?compose=new'")
        until(lambda: c.js(s, "1") and len(self.seen) > 1)
        self.assertEqual((self.seen[1]["title"], self.seen[1]["text"]), ("Slip fees", "To: Sam Ortiz\nSubject: Slip fees\n\nHi Sam, are the slip fees for next season settled?"))
        turn(reads=0)

    @unittest.skipUnless(GOOGLE, "--google")
    def test_a_google_document(self) -> None:
        _, said = self.press(SAMPLE, "google")
        self.assertIn(", from Google", said["how"])
        self.assertTrue(said["words"].startswith("Sample doc"), said)


if __name__ == "__main__":
    unittest.main()

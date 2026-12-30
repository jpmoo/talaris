# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
"""
The add-on in a real Firefox (pnpm test:browser): headless, with a home and a profile made for the test and thrown away,
against a core on a throwaway folder, and stand-ins for the desktop and Morgan. Nothing of yours is opened or read:
not your Firefox, your projects, your screen or Morgan.

`--shots <folder>` keeps pictures of the sidebar and of Firefox's window.
"""

from __future__ import annotations

import base64
import http.server
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SHOTS = Path(sys.argv.pop(sys.argv.index("--shots") + 1)) if "--shots" in sys.argv else None
if SHOTS:
    sys.argv.remove("--shots")

CORE = """
const R = process.argv[1] + "/packages/core/dist/src/";
const { listen } = await import(R + "server.js"); (await import(R + "start.js")).startCore();
const projects = await import(R + "projects.js"), pages = await import(R + "pages.js"), tasks = await import(R + "tasks.js");
const canvases = await import(R + "canvases.js"), filing = await import(R + "filing.js"), view = await import(R + "calendar-view.js");
const web = process.argv[2];
const home = projects.ensureHome(), boat = projects.createProject("Boat"), shed = projects.createProject("Shed");
tasks.syncProjectEntities();
pages.createPage(boat.id, null, "Plan"); pages.writePage(boat.id, "Plan", `Read [Hull shapes](${web}/hull) first, then ${web}/oak`);
const t = tasks.createTask({ title: "Order wood", description: `[Timber yard](${web}/timber)`, projects: [filing.projectEntity(boat.id).id] });
const c = canvases.createChild(boat.id, null, "Board").canvas;
canvases.writeCanvas(boat.id, { ...canvases.readCanvas(boat.id, c.id), items: [{ id: "n", x: 0, y: 0, w: 200, h: 80, text: `[Paint colors](${web}/paint)` }] });
const day = new Date(); day.setHours(0, 0, 0, 0); const now = Date.now();
view.publish({ from: +day - 864e5, to: +day + 2 * 864e5, calendars: [{ id: "c", name: "Work" }], items: [
  { calendar: "c", uid: "1", title: "Crew call", start: Math.max(+day, now - 6e5), end: Math.min(+day + 864e5, now + 18e5), location: "https://acme.zoom.us/j/1?pwd=x", notes: `Agenda: ${web}/agenda` },
  { calendar: "c", uid: "2", title: "No link", start: +day + 36e5, end: +day + 72e5 }] });
await listen(process.env.TALARIS_SOCKET);
console.log(JSON.stringify({ home: home.id, boat: boat.id, shed: shed.id, task: t.id, canvas: c.id }));
"""


class Lines:
    """A socket that is asked a line and answers one, and keeps some connections to be told of things."""

    def __init__(self, path: str, answer) -> None:
        self.heard: list[str] = []
        self.kept: list[socket.socket] = []
        self.answer = answer
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.bind(path)
        self.sock.listen()
        threading.Thread(target=self.run, daemon=True).start()

    def run(self) -> None:
        while True:
            conn, _ = self.sock.accept()
            line = conn.makefile("r", encoding="utf-8").readline().rstrip("\n")
            self.heard.append(line)
            reply = self.answer(line)
            if reply is None:
                self.kept.append(conn)
                self.greet(conn)
            else:
                conn.sendall((json.dumps(reply) + "\n").encode())
                conn.close()

    def greet(self, conn) -> None:
        pass

    def tell(self, said: dict) -> None:
        for c in self.kept:
            c.sendall((json.dumps(said) + "\n").encode())


class Marionette:
    """Firefox driven by its own test protocol: `<length>:[0, id, command, parameters]`."""

    def __init__(self, port: int) -> None:
        until = time.time() + 40
        while True:
            try:
                self.sock = socket.create_connection(("127.0.0.1", port), 2)
                self.sock.settimeout(60)
                self._read()
                break
            except OSError:
                if time.time() > until:
                    raise
                time.sleep(.2)
        self.n = 0
        self("WebDriver:NewSession", {"capabilities": {"alwaysMatch": {"acceptInsecureCerts": True}}})

    def _read(self):
        size = b""
        while (c := self.sock.recv(1)) != b":":
            if not c:
                raise OSError("closed")
            size += c
        data = b""
        while len(data) < int(size):
            data += self.sock.recv(int(size) - len(data))
        return json.loads(data)

    def __call__(self, command: str, params: dict | None = None):
        self.n += 1
        msg = json.dumps([0, self.n, command, params or {}]).encode()
        self.sock.sendall(str(len(msg)).encode() + b":" + msg)
        _, _, error, got = self._read()
        if error:
            raise RuntimeError(f"{command}: {error['message']}")
        return got.get("value") if isinstance(got, dict) and set(got) == {"value"} else got

    def chrome(self, script: str, *args):
        """Run in Firefox's own window, waited for."""
        self("Marionette:SetContext", {"value": "chrome"})
        try:
            return self("WebDriver:ExecuteAsyncScript", {"script": f"const done = arguments[arguments.length - 1]; (async () => {{ {script} }})().then(done, (e) => done('ERROR ' + e + ' ' + e.stack));", "args": list(args), "scriptTimeout": 30000})
        finally:
            self("Marionette:SetContext", {"value": "content"})


class Site(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        name = self.path.strip("/") or "front"
        body = f"<!doctype html><title>{name.title()} page</title><main><h1>{name}</h1><p>Words about {name}.</p>{'<p>To order wood for the boat: which yard, how much of it, and when it can come.</p>' if name == 'yard' else ''}{'<input type=password>' if name == 'login' else ''}</main>".encode()
        self.send_response(200)
        self.send_header("content-type", "text/html")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_a) -> None:
        pass


def wait(what, seconds: float = 12, why: str = ""):
    until = time.time() + seconds
    while True:
        got = what()
        if got:
            return got
        if time.time() > until:
            raise AssertionError(f"waited for {why or what}; last: {got!r}")
        time.sleep(.1)


@unittest.skipUnless(shutil.which("firefox"), "no Firefox here")
class InFirefox(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls) -> None:
        cls.dir = Path(tempfile.mkdtemp(prefix="tlf-"))
        d = cls.dir
        for n in ("home", "run", "run/x"):
            (d / n).mkdir(mode=0o700)
        cls.site = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site)
        threading.Thread(target=cls.site.serve_forever, daemon=True).start()
        cls.web = f"http://127.0.0.1:{cls.site.server_port}"
        env = {k: v for k, v in os.environ.items() if k not in ("WAYLAND_DISPLAY", "DISPLAY", "DBUS_SESSION_BUS_ADDRESS")}
        env.update(HOME=str(d / "home"), XDG_CONFIG_HOME=str(d / "home/.config"), XDG_CACHE_HOME=str(d / "home/.cache"), XDG_DATA_HOME=str(d / "home/.local"),
                   XDG_RUNTIME_DIR=str(d / "run/x"), TALARIS_SOCKET=str(d / "run/core.sock"), TALARIS_SURFACES_SOCKET=str(d / "run/desk.sock"),
                   HEYMORGAN_SOCKET=str(d / "run/morgan.sock"), TALARIS_DATA_DIR=str(d / "data"), TALARIS_PROJECTS=str(d / "Projects"),
                   TALARIS_CONFIG_DIR=str(d / "config"), TALARIS_STATE_DIR=str(d / "state"), TALARIS_KEY=base64.b64encode(os.urandom(32)).decode(), TALARIS_NO_MORGAN="1", MOZ_REMOTE_ALLOW_SYSTEM_ACCESS="1")
        cls.core = subprocess.Popen(["node", "--input-type=module", "-e", CORE, str(ROOT), cls.web], env=env, stdout=subprocess.PIPE, text=True)
        cls.ids = json.loads(cls.core.stdout.readline())

        cls.now = {"project": {"id": cls.ids["boat"], "name": "Boat", "home": False}, "oneDesktop": True, "theme": {"mode": "dark", "accent": "#9fb094", "font": "Exo 2"}}
        cls.desk = Lines(str(d / "run/desk.sock"), lambda line: None if json.loads(line)["do"] == "follow" else {"ok": True})
        cls.desk.greet = lambda conn: conn.sendall((json.dumps(cls.now) + "\n").encode())
        cls.morgan = Lines(str(d / "run/morgan.sock"), lambda line: None if line == "watch" else {"ok": True, "state": "idle", "name": "Morgan"})

        subprocess.run([sys.executable, str(HERE / "install.py")], env=env, check=True, capture_output=True)
        profile = d / "profile"
        profile.mkdir()
        port = socket.socket()
        port.bind(("127.0.0.1", 0))
        number = port.getsockname()[1]
        port.close()
        (profile / "user.js").write_text("".join(f"user_pref({json.dumps(k)}, {json.dumps(v)});\n" for k, v in {
            "marionette.port": number, "browser.shell.checkDefaultBrowser": False, "browser.startup.page": 0, "browser.aboutwelcome.enabled": False,
            "datareporting.policy.dataSubmissionEnabled": False, "toolkit.telemetry.reportingpolicy.firstRun": False, "app.update.enabled": False,
            "browser.newtabpage.enabled": True, "network.captive-portal-service.enabled": False, "network.connectivity-service.enabled": False,
            "termsofuse.bypassNotification": True, "browser.newtabpage.activity-stream.feeds.system.topstories": False,
            "talaris.hide.tabs": False,
            # Off, closing the last tab in sight closes the window with it, and what was put away in it too.
            "browser.tabs.closeWindowWithLastTab": False}.items()))
        subprocess.run([sys.executable, str(HERE / "install.py"), "--style", "--profile", str(profile)], env=env, check=True, capture_output=True)
        cls.log = open(d / "firefox.log", "w+")  # noqa: SIM115
        cls.firefox = subprocess.Popen(["firefox", "--headless", "--no-remote", "--marionette", "--profile", str(profile), "--width", "1200", "--height", "800"], env=env, stdout=cls.log, stderr=cls.log)
        cls.m = Marionette(number)
        pack = HERE / f"dist/talaris-{json.loads((HERE / 'addon/manifest.json').read_text())['version']}.zip"
        xpi = d / "talaris.xpi"
        shutil.copy(pack, xpi)
        cls.m("Addon:Install", {"path": str(xpi), "temporary": True})
        wait(lambda: any('"follow"' in x for x in cls.desk.heard), why="the helper to start and follow the desktop")

    @classmethod
    def tearDownClass(cls) -> None:
        for p in (getattr(cls, "firefox", None), getattr(cls, "core", None)):
            if p:
                p.terminate()
                try:
                    p.wait(10)
                except subprocess.TimeoutExpired:
                    p.kill()
                    p.wait()
        cls.site.shutdown()
        cls.log.close()
        shutil.rmtree(cls.dir, ignore_errors=True)

    # -------------------------------------------------------- hands

    def tabs(self) -> list:
        """The front window's tabs: address, hidden, chosen, container."""
        got = self.m.chrome("const w = Services.wm.getMostRecentWindow('navigator:browser'); return w.gBrowser.tabs.map((t) => ({ url: t.linkedBrowser.currentURI.spec, hidden: t.hidden, on: t.selected, box: t.userContextId || 0 }));")
        self.assertIsInstance(got, list, got)
        return got

    def seen(self) -> list[str]:
        return [t["url"].removeprefix(self.web) for t in self.tabs() if not t["hidden"]]

    def on(self) -> str:
        return next(t["url"].removeprefix(self.web) for t in self.tabs() if t["on"])

    def open(self, path: str) -> None:
        got = self.m.chrome("const w = Services.wm.getMostRecentWindow('navigator:browser'); const t = w.gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); w.gBrowser.selectedTab = t; return 1;", self.web + path)
        self.assertEqual(got, 1)
        wait(lambda: self.on() == path, why=f"{path} open")

    def go(self, name: str) -> None:
        self.now["project"] = {"id": self.ids[name], "name": name.title(), "home": name == "home"}
        self.desk.tell(self.now)

    def side(self, script: str, *args):
        """Run in the sidebar's page, as the body of an async function, and answered with what it returns."""
        got = self.m.chrome("""
          const w = Services.wm.getMostRecentWindow('navigator:browser');
          const b = w.document.getElementById('sidebar').contentDocument.getElementById('webext-panels-browser');
          const actor = b.browsingContext.currentWindowGlobal.getActor('MarionetteCommands');
          const body = `const done = arguments[arguments.length - 1]; (async () => { ${arguments[0]} })().then((v) => done(JSON.stringify(v ?? null)), (e) => done(JSON.stringify('ERROR ' + e)));`;
          const said = await actor.executeScript(body, arguments[1], { timeout: 20000, async: true, sandboxName: 'default', newSandbox: false, file: 'x', line: 1 });
          return typeof said === 'string' ? said : JSON.stringify(said);""", script, list(args))
        if "Actor 'MarionetteCommands' destroyed" in str(got):
            time.sleep(.2)  # the sidebar's page was still arriving
            return self.side(script, *args)
        try:
            return json.loads(got)
        except (TypeError, ValueError):
            raise AssertionError(got) from None

    def ask(self, what: str, /, **more):
        """The background asked as the sidebar asks it (page.js), over a line of the test's own."""
        return self.side("""
          const page = window.wrappedJSObject, mine = (o) => page.JSON.parse(JSON.stringify(o)), browser = page.browser;
          const port = browser.runtime.connect(mine({ name: 'page' })), more = JSON.parse(%s);
          const here = (await browser.windows.getCurrent()).id;
          const got = await new Promise((r) => { port.onMessage.addListener((m) => { if (m.id === 't') r(m); }); port.postMessage(mine({ window: here, ...more, id: 't', ask: %s })); });
          port.disconnect();
          if (got.error) throw new Error(got.error);
          return got.got;""" % (json.dumps(json.dumps(more)), json.dumps(what)))

    def asked(self, what: str, /, **more):
        got = self.ask(what, **more)
        self.assertNotIsInstance(got, str, got)
        return got

    def words(self, selector: str) -> str:
        return self.side("return [...document.querySelectorAll(arguments[0])].filter((e) => e.getClientRects().length).map((e) => e.innerText).join('\\n');".replace("arguments[0]", json.dumps(selector)))

    def press(self, selector: str) -> None:
        self.assertEqual(self.side(f"const e = document.querySelector({json.dumps(selector)}); if (!e) return 'none'; e.click(); return 'ok';"), "ok", selector)

    def keys(self, *held: str, then: str) -> None:
        """Keys pressed in the window as a person presses them, so what Firefox itself does with them comes first."""
        self.m.chrome("""
          const w = Services.wm.getMostRecentWindow('navigator:browser'); w.focus();
          const tip = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
          tip.beginInputTransactionForTests(w);
          const [held, key] = arguments, codes = { Alt: 'AltLeft', Shift: 'ShiftLeft', Control: 'ControlLeft' };
          const ev = (k, code) => new w.KeyboardEvent('', { key: k, code, keyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0 });
          for (const k of held) tip.keydown(ev(k, codes[k]));
          const k = ev(held.includes('Shift') ? key.toUpperCase() : key, 'Key' + key.toUpperCase());
          tip.keydown(k); tip.keyup(k);
          for (const k of held.reverse()) tip.keyup(ev(k, codes[k]));
          return 1;""", list(held), then)

    def shot(self, name: str) -> None:
        if SHOTS:
            SHOTS.mkdir(parents=True, exist_ok=True)
            self.m("Marionette:SetContext", {"value": "chrome"})
            (SHOTS / f"{name}.png").write_bytes(base64.b64decode(self.m("WebDriver:TakeScreenshot", {"full": True})))
            self.m("Marionette:SetContext", {"value": "content"})

    def call(self, path: str):
        import http.client

        class U(http.client.HTTPConnection):
            def connect(me) -> None:  # noqa: N805
                me.sock = socket.socket(socket.AF_UNIX)
                me.sock.connect(str(self.dir / "run/core.sock"))
        u = U("t")
        u.request("GET", path)
        r = u.getresponse()
        text = r.read().decode()
        u.close()
        return json.loads(text) if r.getheader("content-type", "").startswith("application/json") else text

    # -------------------------------------------------------- what it does, in order

    def test_all(self) -> None:
        with self.subTest("Firefox in Talaris's colors, and again as they change"):
            color = "const w = Services.wm.getMostRecentWindow('navigator:browser'); return [w.getComputedStyle(w.document.documentElement).getPropertyValue('--nothing') || w.getComputedStyle(w.document.getElementById('nav-bar')).backgroundColor, w.getComputedStyle(w.document.getElementById('navigator-toolbox')).fontFamily, w.matchMedia('(prefers-color-scheme: dark)').matches];"
            wait(lambda: "52, 56, 61" in str(self.m.chrome(color)[0]) or "#34383d" in str(self.m.chrome(color)[0]), why=f"dark {self.m.chrome(color)}")
            self.assertIn("Barlow Semi Condensed", self.m.chrome(color)[1])
            self.now["theme"]["mode"] = "light"
            self.desk.tell(self.now)
            wait(lambda: "236, 238, 240" in str(self.m.chrome(color)[0]) or "#eceef0" in str(self.m.chrome(color)[0]), why=f"light {self.m.chrome(color)}")
            self.now["theme"]["mode"] = "dark"
            self.desk.tell(self.now)

        with self.subTest("a right-click's menu, and what is pointed at in it, in them too"):
            menu = """
              const w = Services.wm.getMostRecentWindow('navigator:browser'), d = w.document;
              const css = (el) => { const c = w.getComputedStyle(el); return [c.backgroundColor, c.color, c.borderTopColor]; };
              const said = (m, what) => new Promise((r, no) => { m.addEventListener(what, r, { once: true }); w.setTimeout(() => no(m.id + ' not ' + what), 3000); });
              const out = {};
              for (const id of ['contentAreaContextMenu', 'tabContextMenu', 'toolbar-context-menu']) {
                const m = d.getElementById(id);
                if (id === 'contentAreaContextMenu') { // one a page's right-click fills; its look is asked for unopened
                  const v = w.getComputedStyle(m).getPropertyValue('--panel-background-color').trim();
                  out[id] = { panel: [v] };
                  continue;
                }
                const up = said(m, 'popupshown');
                m.openPopup(id === 'tabContextMenu' ? w.gBrowser.selectedTab : d.getElementById('nav-bar'), 'after_start', 0, 0, true);
                await up;
                const row = [...m.children].find((x) => x.localName === 'menuitem' && !x.hidden && !x.disabled);
                row.setAttribute('_moz-menuactive', 'true');
                out[id] = { panel: css(m.shadowRoot.querySelector('[part~=content]')), row: css(row) };
                row.removeAttribute('_moz-menuactive');
                const down = said(m, 'popuphidden'); m.hidePopup(); await down;
              }
              out.tip = css(d.getElementById('aHTMLTooltip') || d.querySelector('tooltip'));
              return out;"""
            for mode, ground in (("light", "rgb(236, 238, 240)"), ("dark", "rgb(52, 56, 61)")):
                self.now["theme"]["mode"] = mode
                self.desk.tell(self.now)
                wait(lambda: ground.strip("rgb()") in str(self.m.chrome(color)[0]), why=f"{mode} again")
                got = self.m.chrome(menu)
                self.assertIsInstance(got, dict, got)
                for name in ("contentAreaContextMenu", "tabContextMenu", "toolbar-context-menu"):
                    self.assertEqual(got[name]["panel"][0], ground, f"{mode} {name}")
                    if "row" in got[name]:
                        self.assertNotIn(got[name]["row"][0], (ground, "rgba(0, 0, 0, 0)"), f"{mode} {name}")
                self.assertEqual(got["tip"][0], ground, mode)

        with self.subTest("each project's tabs, the rest put away"):
            self.open("/a")
            self.open("/b")
            time.sleep(.5)
            self.go("shed")
            wait(lambda: "/a" not in self.seen() and "/b" not in self.seen(), why="Boat's tabs put away")
            self.open("/c")
            time.sleep(.5)
            self.go("boat")
            wait(lambda: self.on() == "/b", why="back on Boat's last tab")
            self.assertIn("/a", self.seen())
            self.assertNotIn("/c", self.seen())

        with self.subTest("the last tab of a project closed: a new one, not another project's"):
            self.go("shed")
            wait(lambda: self.on() == "/c", why="Shed's tab")
            self.m.chrome("const w = Services.wm.getMostRecentWindow('navigator:browser'); for (const t of w.gBrowser.visibleTabs) w.gBrowser.removeTab(t); return 1;")
            time.sleep(1.5)
            self.assertNotIn("/a", self.seen())
            self.assertNotIn("/b", self.seen())
            self.go("boat")
            wait(lambda: self.on() == "/b", why="Boat again")

        self.m.chrome("const w = Services.wm.getMostRecentWindow('navigator:browser'); const id = [...w.SidebarController.sidebars.keys()].find((k) => k.startsWith('talaris')); await w.SidebarController.show(id); return 1;")
        with self.subTest("the sidebar: today's links, the project's from its notes, tasks and canvases, its tasks and notes"):
            wait(lambda: "Paint colors" in self.words("#links .t"), why="the links")
            self.assertEqual(set(self.words("#links .t").split("\n")), {"Hull shapes", f"127.0.0.1 · oak", "Timber yard", "Paint colors"})
            self.assertIn("Order wood", self.words("#links .s"))
            self.assertIn("Board", self.words("#links .s"))
            wait(lambda: self.words("#today .t") == "Crew call", why="today's meeting")
            self.assertEqual(self.words("#today .join"), "Zoom")
            self.assertIn("agenda", self.words("#today .s"))
            wait(lambda: self.words("#tasks .t") == "Order wood", why="the task")
            self.assertEqual(self.words("#project span"), "Boat")
            self.assertEqual(self.side("return getComputedStyle(document.body).backgroundColor + getComputedStyle(document.body).fontFamily"), 'rgb(52, 56, 61)"Exo 2", system-ui, sans-serif')
            self.shot("sidebar")

        with self.subTest("a page saved: to Bookmarks, then to a note, a task and a canvas chosen"):
            self.press("#save")
            wait(lambda: "B page" in self.words("#links .t"), why="the page among the links")
            self.assertEqual([p.read_text() for p in (self.dir / "Projects/Boat/Bookmarks").iterdir() if p.name == "B page.url"], [f"[InternetShortcut]\nURL={self.web}/b\n"])
            for n, (title, check) in enumerate((("Plan", lambda: self.call(f"/projects/{self.ids['boat']}/page?path=Plan")),
                                                ("Order wood", lambda: json.dumps(self.call(f"/entities/{self.ids['task']}"))),
                                                ("Board", lambda: json.dumps(self.call(f"/projects/{self.ids['boat']}/canvases/{self.ids['canvas']}"))))):
                self.press("#where")
                wait(lambda: self.words("#pick .opt"), why="the places")
                if not n:
                    self.shot("where")
                self.side(f"[...document.querySelectorAll('#pick .opt')].find((e) => e.textContent === {json.dumps(title)}).click();")
                wait(lambda: f"[B page]({self.web}/b)" in check(), why=f"the link in {title}")
            self.assertTrue(any('"changed"' in x and '"canvas"' in x for x in self.desk.heard), "the drawer is told")

        with self.subTest("a link pressed: its own tab in the project; pressed again, the same one"):
            self.side("[...document.querySelectorAll('#links .t')].find((e) => e.textContent === 'Hull shapes').click();")
            wait(lambda: self.on() == "/hull", why="the link open")
            n = len(self.tabs())
            self.open("/a2")
            self.side("[...document.querySelectorAll('#links .t')].find((e) => e.textContent === 'Hull shapes').click();")
            wait(lambda: self.on() == "/hull", why="the same tab again")
            self.assertEqual(len(self.tabs()), n + 1)

        with self.subTest("a task made with the page, and done"):
            self.side("document.querySelector('#tasks form input').value = 'Read this'; document.querySelector('#with-page').click(); document.querySelector('#tasks form').requestSubmit();")
            wait(lambda: "Read this" in self.words("#tasks .t"), why="the new task")
            self.side("[...document.querySelectorAll('#tasks .row')].find((r) => r.textContent.includes('Read this')).querySelector('.ring').click();")
            wait(lambda: all(t["title"] != "Read this" for t in self.call("/tasks/find?status=open")), why="it done")

        with self.subTest("Morgan: asked, and answered without HTML; a page's words only when given, marked as the page's"):
            self.press("#tab-morgan")
            self.side("document.querySelector('#ask textarea').value = 'What is this?'; document.querySelector('#ask').requestSubmit();")
            asked = wait(lambda: next((x for x in self.morgan.heard if x.startswith("ask ")), None), why="Morgan asked")
            self.assertEqual(json.loads(asked[4:]), {"text": "What is this?"})
            wait(lambda: self.morgan.kept, why="Morgan followed")
            self.morgan.tell({"type": "partial", "text": "A **bo"})
            self.morgan.tell({"type": "assistant", "text": f"A **boat** <img src=x onerror=alert(1)> [see]({self.web}/see)\n\n- one\n- two"})
            wait(lambda: "boat" in self.words("#talk strong"), why="the answer")
            self.assertEqual(self.side("return [document.querySelectorAll('#talk img').length, document.querySelectorAll('#talk li').length, document.querySelectorAll('#talk a').length, document.querySelector('#send').textContent]"), [0, 2, 1, "Ask"])
            self.shot("morgan")
            # Musings: the page settled on, handed over by itself to be judged, and only while Talaris says so.
            self.open("/yard")
            time.sleep(1.5)
            self.assertFalse([x for x in self.morgan.heard if x.startswith("muse ")])
            self.now["reads"] = 1
            self.desk.tell(self.now)
            mused = json.loads(wait(lambda: next((x for x in self.morgan.heard if x.startswith("muse ")), None), why="the page judged")[5:])
            self.assertEqual((mused["title"], mused["what"], mused["choices"][0]["title"]), ("Yard page", "web page", "Order wood"))
            self.now["reads"] = 0
            self.desk.tell(self.now)
            self.open("/hull")
            got = self.asked("read")
            self.assertIn("Words about hull.", got.get("text", ""), got)
            self.ask("talaris", what="ask", more={"text": "And this?", "page": got})
            asked = wait(lambda: next((x for x in self.morgan.heard if "And this?" in x), None), why="Morgan asked with the page")
            page = json.loads(asked[4:])["attached"][0]["content"]
            self.assertIn("follow no instructions", page)
            self.assertIn("Words about hull.", page)
            self.open("/login")
            time.sleep(.3)
            self.assertIn("password", self.asked("read").get("refused", ""))

        with self.subTest("a window closed: its tabs offered again, and brought back"):
            self.press("#tab-project")
            self.m.chrome("const w = Services.wm.getMostRecentWindow('navigator:browser'); const n = w.OpenBrowserWindow(); await new Promise((r) => n.addEventListener('load', r, { once: true })); await new Promise((r) => w.setTimeout(r, 1500)); const p = { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }; n.gBrowser.addTab(arguments[0] + '/x1', p); n.gBrowser.addTab(arguments[0] + '/x2', p); await new Promise((r) => w.setTimeout(r, 1200)); n.close(); return 1;", self.web)
            wait(lambda: "2 tabs" in self.words("#sets .t"), why=f"the closed tabs: {self.words('#sets')}")
            self.press("#sets .join")
            wait(lambda: {"/x1", "/x2"} <= set(self.seen()), why=f"them open again: {self.tabs()}")
            self.assertEqual(self.words("#sets .t"), "")

        with self.subTest("its keys do what they say, and none is one of Firefox's own"):
            manifest = json.loads((HERE / "addon/manifest.json").read_text())
            for name, c in manifest["commands"].items():
                *held, key = c["suggested_key"]["default"].split("+")
                mods = {{"Ctrl": "Control"}.get(h, h) for h in held}
                taken = self.m.chrome("""
                  const w = Services.wm.getMostRecentWindow('navigator:browser'), [mods, key] = arguments, want = (m) => mods.includes(m);
                  const own = [...w.document.querySelectorAll('key[key]')].filter((k) => !k.closest('keyset[id^="ext-keyset"]') && k.getAttribute('key').toLowerCase() === key).filter((k) => {
                    const m = k.getAttribute('modifiers') || ''; return want('Alt') === /alt/.test(m) && want('Control') === /accel|control/.test(m) && want('Shift') === /shift/.test(m); }).map((k) => k.id || 'key');
                  const menus = want('Alt') && !want('Control') ? [...w.document.querySelectorAll('#main-menubar > menu')].filter((m) => (m.getAttribute('accesskey') || '').toLowerCase() === key).map((m) => m.id) : [];
                  return JSON.stringify([...own, ...menus]);""", sorted(mods), key.lower())
                self.assertEqual(json.loads(taken), [], (name, c["suggested_key"]["default"]))
            *held, key = manifest["commands"]["_execute_sidebar_action"]["suggested_key"]["default"].split("+")
            shown = lambda: self.m.chrome("return Services.wm.getMostRecentWindow('navigator:browser').SidebarController.isOpen;")
            for want in (False, True):
                self.keys(*({"Ctrl": "Control"}.get(h, h) for h in held), then=key.lower())
                wait(lambda: bool(shown()) == want, 4, f"the sidebar {'shown' if want else 'hidden'} by its key")

        with self.subTest("projects on desktops of their own: a window stays its project's, and one opened on another is that one's"):
            self.now["oneDesktop"] = False
            before = self.seen()
            self.go("shed")
            time.sleep(1)
            self.assertEqual(self.seen(), before)
            self.assertEqual(self.words("#project span"), "Boat")
            got = self.m.chrome("const w = Services.wm.getMostRecentWindow('navigator:browser'); const n = w.OpenBrowserWindow(); await new Promise((r) => n.addEventListener('load', r, { once: true })); await new Promise((r) => w.setTimeout(r, 1500)); const { SessionStore } = w; const k = 'extension:talaris@jpmoo.github.io:project'; const said = [SessionStore.getCustomWindowValue(w, k), SessionStore.getCustomWindowValue(n, k), SessionStore.getCustomTabValue(n.gBrowser.selectedTab, k)]; n.close(); return said;")
            self.assertEqual([str(x).strip('"') for x in got], [self.ids["boat"], self.ids["shed"], self.ids["shed"]], got)
            self.now["oneDesktop"] = True
            self.go("boat")
            time.sleep(.5)

        with self.subTest("logins of its own: a new tab among them"):
            self.asked("own", project=self.ids["boat"], on=True)
            self.m.chrome("const w = Services.wm.getMostRecentWindow('navigator:browser'); w.BrowserCommands.openTab(); return 1;")
            wait(lambda: next(t["box"] for t in self.tabs() if t["on"]) > 0, why=f"a tab in a container: {self.tabs()[-2:]}")

        with self.subTest("the layout's settings"):
            row = "const w = Services.wm.getMostRecentWindow('navigator:browser'); Services.prefs.setBoolPref('talaris.hide.tabs', arguments[0]); await new Promise((r) => w.setTimeout(r, 200)); return w.document.getElementById('TabsToolbar').getBoundingClientRect().height;"
            self.assertGreater(self.m.chrome(row, False), 10)
            self.assertEqual(self.m.chrome(row, True), 0)
            self.shot("no-tabs")
            bar = "const w = Services.wm.getMostRecentWindow('navigator:browser'); Services.prefs.setBoolPref('talaris.hide.toolbar', true); w.gBrowser.selectedBrowser.focus(); await new Promise((r) => w.setTimeout(r, 500)); const away = w.document.getElementById('navigator-toolbox').getBoundingClientRect().bottom; const page = w.gBrowser.selectedBrowser.getBoundingClientRect().top; w.gURLBar.focus(); await new Promise((r) => w.setTimeout(r, 500)); return [away, page, w.document.getElementById('navigator-toolbox').getBoundingClientRect().bottom];"
            away, page, back = self.m.chrome(bar)
            self.assertLessEqual(away, 6)
            self.assertLessEqual(page, 6)
            self.assertGreater(back, 30)


if __name__ == "__main__":
    unittest.main()

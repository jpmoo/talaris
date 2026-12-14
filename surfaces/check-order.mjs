#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Order check for classic scripts: for each surfaces/ui/*.html, the scripts it loads, in order, sharing one global
// lexical scope. Reports
//   TDZ     a top-level name used while load-time code runs, before the script declaring it has loaded / its line ran
//   REDECL  one top-level lexical name declared by two scripts of a page (a SyntaxError at load)
//   DUPFN   a function declared top-level by two scripts (the later silently wins)
//   UNKNOWN a free name that no script of the page declares and that is no known global
// Load time: top-level statements, IIFEs, sync array callbacks, and (transitively) bodies of functions called from them.
//   GLOBAL  a top-level name that hides a browser global
// Only TDZ, REDECL and DUPFN fail it (they break a page at load); the others are shown with --all.
// usage: node surfaces/check-order.mjs [--all] [page.html ...]   (pnpm check:order)

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as parser from "@babel/parser";
import traverseModule from "@babel/traverse";

const traverse = traverseModule.default ?? traverseModule;
const UI = join(dirname(fileURLToPath(import.meta.url)), "ui");
const all = process.argv.includes("--all");
const only = process.argv.slice(2).filter((a) => a !== "--all");
const BROWSER = new Set(`window document navigator location history localStorage sessionStorage console
setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame requestIdleCallback
cancelIdleCallback queueMicrotask fetch performance getComputedStyle matchMedia alert confirm prompt open close
HTMLElement Element Node NodeFilter Text Event CustomEvent KeyboardEvent MouseEvent PointerEvent DragEvent
ClipboardItem ResizeObserver MutationObserver IntersectionObserver DOMParser XMLSerializer FileReader Blob File Image
Audio URL URLSearchParams FormData Headers Request Response AbortController WebSocket Worker CSS CSSStyleSheet
DOMRect DOMMatrix Path2D ImageData OffscreenCanvas createImageBitmap screen devicePixelRatio innerWidth innerHeight
scrollX scrollY scrollTo scrollBy getSelection Range Selection InputEvent FocusEvent WheelEvent TouchEvent
AnimationEvent TransitionEvent Notification speechSynthesis SpeechSynthesisUtterance crypto indexedDB caches
TextEncoder TextDecoder structuredClone atob btoa self top parent frames frameElement name opener
HTMLInputElement HTMLTextAreaElement HTMLImageElement HTMLCanvasElement HTMLVideoElement HTMLAnchorElement
SVGElement ShadowRoot DocumentFragment CSSAnimation Animation KeyframeEffect EventSource BroadcastChannel
MessageChannel postMessage visualViewport origin isSecureContext qt QWebChannel onerror onunhandledrejection
addEventListener removeEventListener dispatchEvent print Intl globalThis undefined NaN Infinity arguments
ClipboardEvent DataTransfer HTMLSelectElement HTMLButtonElement HTMLDivElement HTMLSpanElement MediaRecorder
MediaStream AudioContext webkitAudioContext reportError PerformanceObserver EventTarget scrollTop innerText
status scroll focus blur stop find print closed length event external toolbar menubar personalbar scrollbars
statusbar locationbar customElements screenX screenY screenLeft screenTop outerWidth outerHeight pageXOffset pageYOffset moveTo moveBy
resizeTo resizeBy chrome navigation clientInformation styleMedia sidebar cookieStore scheduler trustedTypes fence
originAgentCluster crossOriginIsolated credentialless onload onresize onmessage onkeydown onclick onfocus onblur
onscroll onpopstate onbeforeunload onunload onhashchange onstorage oninput onchange onsubmit onwheel onpointerdown
HTMLIFrameElement HTMLMediaElement HTMLAudioElement Option NodeList HTMLCollection SVGSVGElement ErrorEvent`.split(/\s+/));
for (const n of Object.getOwnPropertyNames(globalThis)) BROWSER.add(n);

const SYNC_CB = new Set(["forEach", "map", "filter", "reduce", "reduceRight", "some", "every", "find", "findIndex",
  "findLast", "findLastIndex", "sort", "flatMap", "from", "replace", "replaceAll", "toSorted"]);

function scriptsOf(html, dir) {
  const out = [];
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    if (/type="module"/.test(attrs)) out.push({ module: true });
    const src = /src="([^"]+)"/.exec(attrs);
    if (src) {
      if (src[1].startsWith("qrc:")) continue;
      const f = join(UI, dir, src[1]);
      out.push({ name: src[1], code: existsSync(f) ? readFileSync(f, "utf8") : null });
    } else if (m[2].trim() && !/type="(?!text\/javascript)/.test(attrs)) {
      out.push({ name: `<inline@${html.slice(0, m.index).split("\n").length}>`, code: m[2] });
    }
  }
  return out.filter((s) => !s.module);
}

// Is this function path run as part of the code around it (an IIFE, a sync array callback)?
function inline(fn) {
  const p = fn.parentPath;
  if (p.isCallExpression() && p.node.callee === fn.node) return true;
  if (p.isCallExpression() && p.node.arguments.includes(fn.node)) {
    const c = p.node.callee;
    const prop = c.type === "MemberExpression" && !c.computed ? c.property.name : null;
    if (prop && SYNC_CB.has(prop)) return true;
  }
  if (p.isParenthesizedExpression?.()) return inline(p);
  return false;
}

// The top-level function (named) that a reference is inside, or null if it runs at load time / "deferred" otherwise.
function context(path) {
  let fn = path.getFunctionParent();
  while (fn && inline(fn)) fn = fn.parentPath.getFunctionParent();
  if (!fn) return { load: true };
  // a top-level function declaration or a top-level const f = () => …
  let name = null;
  if (fn.isFunctionDeclaration() && fn.parentPath.isProgram()) name = fn.node.id.name;
  else if (fn.parentPath.isVariableDeclarator() && fn.parentPath.parentPath.parentPath.isProgram()) name = fn.parentPath.node.id.name;
  if (name) return { fn: name };
  return { deferred: true };
}

function analyze(page) {
  const scripts = scriptsOf(readFileSync(join(UI, page), "utf8"), dirname(page));
  const decl = new Map(); // name -> {script, pos, kind}
  const findings = [];
  const parsed = [];
  scripts.forEach((s, i) => {
    if (s.code == null) { findings.push(`MISSING ${s.name}`); return; }
    let ast;
    try { ast = parser.parse(s.code, { sourceType: "script", errorRecovery: false, allowReturnOutsideFunction: false }); }
    catch (e) { findings.push(`PARSE ${s.name}: ${e.message}`); return; }
    const refs = []; // {name, pos, ctx, typeof}
    const calls = []; // {name, pos, ctx} calls of free/top-level names
    const winAssign = [];
    traverse(ast, {
      Program(p) {
        for (const [name, b] of Object.entries(p.scope.bindings)) {
          const kind = b.kind; // var let const hoisted
          const pos = b.identifier.start;
          const prev = decl.get(name);
          const lexical = kind === "let" || kind === "const" || b.path.isClassDeclaration();
          if (prev && prev.script !== i) {
            if (lexical || prev.lexical) findings.push(`REDECL ${name}: ${scripts[prev.script].name} and ${s.name}`);
            else if (kind === "hoisted" && prev.kind === "hoisted") findings.push(`DUPFN ${name}: ${scripts[prev.script].name} and ${s.name}`);
          }
          if (!prev || prev.script !== i) decl.set(name, { script: i, pos, kind, lexical, node: b.path });
          // A top-level function or var is a property of window: one named as the browser's replaces it (calendar.js's
          // open() once replaced window.open); a let or const hides it from every script of the page.
          if (BROWSER.has(name) && name !== "undefined") findings.push(`GLOBAL ${name} (${kind}) declared top-level in ${s.name}`);
        }
      },
      AssignmentExpression(p) {
        const l = p.node.left;
        if (l.type === "MemberExpression" && !l.computed && l.object.type === "Identifier" && l.object.name === "window" && !p.scope.getBinding("window")) {
          winAssign.push({ name: l.property.name, pos: p.node.start });
        }
      },
      ReferencedIdentifier(p) {
        const name = p.node.name;
        if (p.parentPath.isJSXAttribute?.()) return;
        const b = p.scope.getBinding(name);
        if (b && b.scope.path.type !== "Program") return;
        const isTypeof = p.parentPath.isUnaryExpression({ operator: "typeof" });
        const ctx = context(p);
        refs.push({ name, pos: p.node.start, ctx, isTypeof });
        if (p.parentPath.isCallExpression() && p.parentPath.node.callee === p.node) calls.push({ name, pos: p.node.start, ctx });
      },
    });
    parsed[i] = { refs, calls, winAssign, name: s.name, code: s.code };
  });
  const winNames = new Map();
  parsed.forEach((p, i) => p && p.winAssign.forEach((w) => { if (!winNames.has(w.name)) winNames.set(w.name, i); }));

  const line = (i, pos) => parsed[i].code.slice(0, pos).split("\n").length;
  // ok(name, execScript, execPos): is name usable when code runs at that point?
  const ok = (name, ex, pos) => {
    const d = decl.get(name);
    if (!d) return true; // free: handled by UNKNOWN
    if (d.script < ex) return true;
    if (d.script > ex) return false;
    if (d.kind === "hoisted" || d.kind === "var") return true; // var: undefined, not a throw
    return d.pos < pos;
  };
  const seen = new Set();
  const runFn = (fname, ex, pos, via) => {
    const d = decl.get(fname);
    if (!d) return;
    const key = `${fname}@${ex}:${pos}`;
    if (seen.has(key)) return;
    seen.add(key);
    const p = parsed[d.script];
    for (const r of p.refs) if (r.ctx.fn === fname) check(r, ex, pos, `${via} → ${fname}()`, d.script);
    for (const c of p.calls) if (c.ctx.fn === fname) runFn(c.name, ex, pos, `${via} → ${fname}()`);
  };
  const check = (r, ex, pos, via, own) => {
    if (r.isTypeof && !decl.has(r.name)) return;
    if (!ok(r.name, ex, pos)) {
      const d = decl.get(r.name);
      findings.push(`TDZ ${r.name} (declared ${parsed[d.script].name}:${line(d.script, d.pos)}) used at load from ${parsed[own].name}:${line(own, r.pos)}${via ? " via " + via : ""} while ${parsed[ex].name}:${line(ex, pos)} runs`);
    }
  };
  parsed.forEach((p, i) => {
    if (!p) return;
    for (const r of p.refs) if (r.ctx.load) check(r, i, r.pos, "", i);
    for (const c of p.calls) if (c.ctx.load) runFn(c.name, i, c.pos, `${p.name}:${line(i, c.pos)}`);
    for (const r of p.refs) {
      if (decl.has(r.name) || winNames.has(r.name) || BROWSER.has(r.name) || r.isTypeof) continue;
      findings.push(`UNKNOWN ${r.name} in ${p.name}:${line(i, r.pos)}`);
    }
  });
  return [...new Set(findings)];
}

const pages = only.length ? only : [...readdirSync(UI).filter((f) => f.endsWith(".html")).sort(), "morgan/index.html"];
const FAILS = /^(TDZ|REDECL|DUPFN) /;
let n = 0, shown = 0;
for (const page of pages) {
  for (const x of analyze(page)) {
    if (FAILS.test(x)) n++;
    if (FAILS.test(x) || all) { console.log(`${page}: ${x}`); shown++; }
  }
}
console.error(`${n} fault(s) in the order pages load their scripts${all ? `; ${shown - n} other finding(s)` : ""}`);
process.exit(n ? 1 : 0);

// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore

/*
 * A script's text, beside the canvas (docs/CANVAS-SCRIPT.md).
 *
 * One pane, for whatever's script was asked for: an item's, a region's, a
 * connector's, or the canvas's own. The text is saved as it is typed, like a
 * note's; what is wrong is said under it as it is found, and a line clicked there
 * is gone to. What an item is made from shows below its own, read-only, with the
 * way to go and change it there.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { WORDS_TO_COLOR, check, offers, type Ref } from "@talaris/script";
import { BlocksView } from "./BlocksView.tsx";
import { libraryAllowed, setLibraryAllowed } from "../scripts.ts";
import { scriptMarks, scriptPane, closeScript, openScript, scriptContext, scriptName, setScriptText, subscribeMarks, subscribeScriptPane, scriptText, prototypesOf } from "../scripts.ts";

interface Problem { line: number; col?: number; severity: "error" | "warning"; message: string }
interface CodeEditor { readonly text: string; set(t: string): void; focus(): void; goTo(line: number): void; destroy(): void }
type Make = (host: HTMLElement, text: string, o: Record<string, unknown>) => CodeEditor;

let made: Promise<Make> | null = null;
/** The drawer's own editor, as notes use it (LongTextField): a code editor from the same CodeMirror. */
function editorModule(): Promise<Make> {
  const where = "../editor.js";
  made ??= (import(/* @vite-ignore */ where) as Promise<{ createCodeEditor: Make }>).then((m) => m.createCodeEditor);
  return made;
}

const KIND: Record<Ref["ref"], "canvas" | "item" | "connector" | "region"> = { canvas: "canvas", item: "item", connector: "connector", region: "region", card: "item" };

function language(r: Ref) {
  return {
    ...WORDS_TO_COLOR,
    offer: (before: string, text: string) => offers(before, text, scriptContext()),
    problems: (text: string) => check(text, { kind: KIND[r.ref], ...scriptContext() }).diagnostics,
    opens: /^(when|every|at|if|else|repeat|for)\b/i,
    closes: /^(end|else)\b/i,
  };
}

function Editor({ owner, readOnly, onProblems, editorRef }: { owner: Ref; readOnly?: boolean; onProblems?: (p: Problem[]) => void; editorRef?: { current: CodeEditor | null } }) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(onProblems);
  latest.current = onProblems;
  useEffect(() => {
    let dead = false;
    let ed: CodeEditor | null = null;
    void editorModule().then((make) => {
      if (dead || !host.current) return;
      ed = make(host.current, scriptText(owner), {
        language: language(owner),
        readOnly,
        placeholder: readOnly ? "" : owner.ref === "canvas" ? "every 1 seconds …, when I receive …, attribute …" : "when clicked …",
        onChange: (t: string) => setScriptText(owner, t),
        onProblems: (p: Problem[]) => latest.current?.(p),
      });
      if (editorRef) editorRef.current = ed;
      if (!readOnly) ed.focus();
    });
    return () => {
      dead = true;
      ed?.destroy();
      if (editorRef) editorRef.current = null;
    };
    // One editor per script: a new one when the pane shows another's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner.ref, owner.id, readOnly]);
  return <div className={`cv-script-editor${readOnly ? " read-only" : ""}`} ref={host} />;
}

const VIEW = "talaris.script.view";

export function ScriptPane() {
  const owner = useSyncExternalStore(subscribeScriptPane, scriptPane);
  const marks = useSyncExternalStore(subscribeMarks, scriptMarks);
  const [problems, setProblems] = useState<Problem[]>([]);
  // Text or blocks: the same script either way, the view kept from one script to the next.
  const [view, setView] = useState<"text" | "blocks">(() => (localStorage.getItem(VIEW) === "blocks" ? "blocks" : "text"));
  const show = (v: "text" | "blocks") => { localStorage.setItem(VIEW, v); setView(v); };
  const editor = useRef<CodeEditor | null>(null);
  useEffect(() => setProblems([]), [owner?.ref, owner?.id]);
  if (!owner) return null;
  // What stopped it as it ran; a mistake found as it was read is in the list already.
  const mark = marks.errors.get(owner.id);
  const stopped = mark && !problems.some((p) => `Line ${p.line}: ${p.message}` === mark) ? mark : undefined;
  const protos = owner.ref === "item" ? prototypesOf(owner.id) : [];
  return (
    <aside className={`cv-script-pane${view === "blocks" ? " blocks" : ""}`} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) closeScript(); }}>
      <header>
        <span className="title">Script · {scriptName(owner)}</span>
        <span className="cv-seg" role="tablist">
          <button role="tab" aria-selected={view === "text"} className={view === "text" ? "on" : ""} onClick={() => show("text")}>Text</button>
          <button role="tab" aria-selected={view === "blocks"} className={view === "blocks" ? "on" : ""} onClick={() => show("blocks")}>Blocks</button>
        </span>
        <button className="icon-btn" title="Close" onClick={closeScript}><X size={15} /></button>
      </header>
      {owner.ref === "canvas" && <LibrarySwitch />}
      {view === "text"
        ? <Editor owner={owner} onProblems={setProblems} editorRef={editor} />
        : <BlocksView owner={owner} onText={(t) => setProblems(check(t, { kind: KIND[owner.ref], ...scriptContext() }).diagnostics)} />}
      {(stopped || problems.length > 0) && (
        <ul className="cv-script-problems">
          {stopped && <li className="error">Stopped: {stopped}</li>}
          {problems.map((p, i) => (
            <li key={i} className={p.severity} onClick={() => { if (view === "text") editor.current?.goTo(p.line); else show("text"); }}>
              Line {p.line}: {p.message}
            </li>
          ))}
        </ul>
      )}
      {protos.map((p) => (
        <section key={p.id} className="cv-script-inherited">
          <header>
            <span>From {scriptName(p)}</span>
            <button className="ghost" onClick={() => openScript(p)}>Edit on {scriptName(p)}</button>
          </header>
          {scriptText(p).trim() ? <Editor owner={p} readOnly /> : <p className="hint">No script</p>}
        </section>
      ))}
    </aside>
  );
}

/** The canvas's own: whether its scripts may read and change its cards' fields in the Library (`status of card`). */
function LibrarySwitch() {
  const [on, setOn] = useState(libraryAllowed);
  return (
    <label className="cv-script-switch" title="Off, a script reading or setting a card's status, due date or words is stopped and says why">
      <input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); setLibraryAllowed(e.target.checked); }} />
      Scripts may read and change this canvas's cards in the Library
    </label>
  );
}

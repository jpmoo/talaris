// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
/*
 * The scraps (scraps.ts), looked through and brought in; and what is selected saved as one. Both open where they were
 * asked for, as "Bring in…" does, so what is chosen lands where the pointer already said.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { Pencil, TextCursorInput, Trash2 } from "lucide-react";
import type { Clip } from "@talaris/script";
import { clipSize } from "@talaris/script";
import { deleteScrap, fromHere, readScraps, renameScrap, savesOver, saveScrap, scrapNamed, scraps, subscribeScraps, type Scrap } from "../scraps.ts";
import { PointerMenu } from "./PointerMenu.tsx";

const WHICH = "talaris.scraps.from";

/** A press anywhere else puts it away. */
function useAway(onClose: () => void) {
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest?.(".cv-scraps")) onClose(); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
}

/** What it looks like, small: its items' places, shapes and colors. */
function Preview({ clip }: { clip: Clip }) {
  const { w, h } = clipSize(clip);
  const pad = Math.max(w, h) * 0.06;
  return (
    <svg className="cv-scrap-look" viewBox={`${-pad} ${-pad} ${w + pad * 2 || 1} ${h + pad * 2 || 1}`} aria-hidden="true">
      {clip.links.map((l) => {
        const end = (id: unknown) => clip.items.find((i) => i.id === id);
        const a = end(l.from), b = end(l.to);
        const mid = (i: typeof a) => [Number(i!.x) + Number(i!.w) / 2, Number(i!.y) + Number(i!.h) / 2] as const;
        if (!a || !b) return null;
        const [x1, y1] = mid(a), [x2, y2] = mid(b);
        return <line key={l.id} x1={x1} y1={y1} x2={x2} y2={y2} vectorEffect="non-scaling-stroke" />;
      })}
      {clip.items.map((i) => {
        const [x, y, iw, ih] = [Number(i.x), Number(i.y), Number(i.w) || 200, Number(i.h) || 120];
        const style = { fill: typeof i.fill === "string" ? i.fill : "var(--surface)" };
        if (i.shape === "ellipse") return <ellipse key={i.id} cx={x + iw / 2} cy={y + ih / 2} rx={iw / 2} ry={ih / 2} style={style} vectorEffect="non-scaling-stroke" />;
        if (i.shape === "triangle") return <path key={i.id} d={`M${x + iw / 2} ${y} L${x + iw} ${y + ih} L${x} ${y + ih} Z`} style={style} vectorEffect="non-scaling-stroke" />;
        return <rect key={i.id} x={x} y={y} width={iw} height={ih} rx={i.shape ? 0 : Math.min(iw, ih) * 0.15} style={style} vectorEffect="non-scaling-stroke" />;
      })}
    </svg>
  );
}

const said = (e: unknown) => String((e as Error).message || e);

export function ScrapsPanel({ x, y, onPick, onEdit, onClose, say }: { x: number; y: number; onPick: (s: Scrap) => void; /** Brought in to be changed, and saved over. */ onEdit: (s: Scrap) => void; onClose: () => void; say: (text: string) => void }) {
  const all = useSyncExternalStore(subscribeScraps, scraps);
  const mine = all.filter(fromHere);
  const [chosen, setChosen] = useState<"here" | "all" | null>(() => localStorage.getItem(WHICH) as "here" | "all" | null);
  // Nothing of this canvas's own: there is only everyone's to show.
  const which = chosen === "here" || (!chosen && mine.length > 0) ? "here" : "all";
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [naming, setNaming] = useState<{ id: string; name: string } | null>(null);
  const [going, setGoing] = useState<string | null>(null);
  useEffect(() => { void readScraps(); }, []);
  useAway(onClose);
  const words = q.trim().toLowerCase();
  const rows = (which === "here" ? mine : all).filter((s) => !words || `${s.name} ${which === "all" ? `${s.canvasTitle} ${s.projectName}` : ""}`.toLowerCase().includes(words));
  const choose = (w: "here" | "all") => { localStorage.setItem(WHICH, w); setChosen(w); setAt(0); setGoing(null); };
  const rename = () => {
    const n = naming;
    setNaming(null);
    if (n && n.name.trim() && n.name.trim() !== all.find((s) => s.id === n.id)?.name) renameScrap(n.id, n.name).catch((e) => say(said(e)));
  };
  return (
    <PointerMenu x={x} y={y} className="menu cv-menu cv-scraps">
      <div className="cv-seg" role="tablist">
        {([["here", "From this canvas"], ["all", "From all"]] as const).map(([w, label]) => (
          <button key={w} role="tab" aria-selected={which === w} className={which === w ? "on" : ""} onClick={() => choose(w)}>{label}</button>
        ))}
      </div>
      <input className="cv-menu-filter" autoFocus placeholder="Find a scrap…" value={q}
        onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") { e.preventDefault(); onClose(); }
          else if (e.key === "ArrowDown" && rows.length) { e.preventDefault(); setAt((i) => (i + 1) % rows.length); }
          else if (e.key === "ArrowUp" && rows.length) { e.preventDefault(); setAt((i) => (i - 1 + rows.length) % rows.length); }
          else if (e.key === "Enter" && rows[at]) { e.preventDefault(); onPick(rows[at]!); }
        }} />
      <div className="cv-scrap-list">
        {rows.map((s, i) => (
          <div key={s.id} className={`cv-scrap-row${i === at ? " active" : ""}`} onPointerEnter={() => setAt(i)}>
            {naming?.id === s.id ? (
              <input className="cv-menu-filter" autoFocus value={naming.name} onChange={(e) => setNaming({ id: s.id, name: e.target.value })} onBlur={rename}
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); rename(); }
                  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setNaming(null); }
                }} />
            ) : (
              <>
                <button className="menu-item cv-scrap-pick" onClick={() => onPick(s)}>
                  <Preview clip={s.clip} />
                  <span className="cv-scrap-name">
                    <span>{s.name}</span>
                    {which === "all" && s.canvasTitle && <span className="where">{s.canvasTitle} · {s.projectName}</span>}
                  </span>
                </button>
                <button className="icon-btn" title="Edit on this canvas" onClick={() => onEdit(s)}><Pencil size={13} /></button>
                <button className="icon-btn" title="Rename" onClick={() => setNaming({ id: s.id, name: s.name })}><TextCursorInput size={13} /></button>
                <button className={`icon-btn${going === s.id ? " cv-going" : ""}`} title={going === s.id ? "Press again to delete" : "Delete"}
                  onClick={() => { if (going !== s.id) { setGoing(s.id); return; } setGoing(null); deleteScrap(s.id).catch((e) => say(said(e))); }}>
                  {going === s.id ? "Delete?" : <Trash2 size={13} />}
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      {!rows.length && <div className="cv-menu-empty">{words ? "None" : which === "here" && all.length ? "None from this canvas" : "No scraps yet"}</div>}
    </PointerMenu>
  );
}

/** Before a scrap is saved over, always: and told when what would go is a later save than this copy came from. */
export function UpdateScrap({ x, y, name, selected, onNew, onClose, say }: { x: number; y: number; name: string; selected: string[]; /** Kept as another scrap instead. */ onNew: () => void; onClose: () => void; say: (text: string) => void }) {
  useSyncExternalStore(subscribeScraps, scraps);
  // One saved on another machine since counts too.
  useEffect(() => { void readScraps(); }, []);
  useAway(onClose);
  const over = savesOver(selected);
  const newer = over?.name === name ? over.newer : null;
  const go = () => { onClose(); saveScrap(name, selected).then(() => say(`Updated “${name}” in Scraps`), (e) => say(said(e))); };
  return (
    <PointerMenu x={x} y={y} className="menu cv-menu cv-scraps">
      <div className="cv-scrap-ask">Update “{name}”?</div>
      {newer !== null && <div className="cv-scrap-newer">This copy is an older version. The newer one, saved {new Date(newer).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}, will be replaced.</div>}
      <div className="cv-scrap-answers" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}>
        <button className="ghost" autoFocus onClick={onClose}>Cancel</button>
        {newer !== null && <button className="ghost" onClick={onNew}>Save as new…</button>}
        <button className={newer !== null ? "danger" : "primary"} onClick={go}>{newer !== null ? "Replace" : "Update"}</button>
      </div>
    </PointerMenu>
  );
}

/** That name, or with the next number when there is one of it: "Counter 2". */
function unused(name: string): string {
  if (!name || !scrapNamed(name)) return name;
  const stem = name.replace(/ \d+$/, "");
  let n = 2;
  while (scrapNamed(`${stem} ${n}`)) n++;
  return `${stem} ${n}`;
}

/** *Save as scrap…*: its name, and one of that name already said to be replaced. */
export function SaveScrap({ x, y, clip, selected, onClose, say }: { x: number; y: number; clip: Clip; selected: string[]; onClose: () => void; say: (text: string) => void }) {
  useSyncExternalStore(subscribeScraps, scraps);
  const first = String(clip.items[0]?.text ?? "").split("\n").find((l) => l.trim())?.replace(/^#+\s*/, "").replace(/<[^>]+>/g, "").trim() ?? "";
  // A copy of a scrap by that one's name; else its first words, and a counter's 0 is no name for it. Never one that is taken.
  const [name, setName] = useState(() => unused(savesOver(selected)?.name ?? (/[\p{L}]/u.test(first) ? first.slice(0, 60) : "")));
  useEffect(() => { void readScraps(); }, []);
  useAway(onClose);
  const there = scrapNamed(name);
  const [asking, setAsking] = useState<string | null>(null);
  const go = () => {
    if (!name.trim()) return;
    if (there) { setAsking(there.name); return; }
    onClose();
    saveScrap(name.trim(), selected).then(() => say(`Saved “${name.trim()}” to Scraps`), (e) => say(said(e)));
  };
  if (asking) return <UpdateScrap x={x} y={y} name={asking} selected={selected} onNew={() => { setAsking(null); setName(unused(asking)); }} onClose={onClose} say={say} />;
  return (
    <PointerMenu x={x} y={y} className="menu cv-menu cv-scraps">
      <div className="cv-menu-hint">Save as scrap</div>
      <input className="cv-menu-filter" autoFocus placeholder="Name" maxLength={120} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); go(); } else if (e.key === "Escape") { e.preventDefault(); onClose(); } }} />
      <button className="menu-item" disabled={!name.trim()} onClick={go}>{there ? `Update “${there.name}”…` : "Save"}</button>
    </PointerMenu>
  );
}

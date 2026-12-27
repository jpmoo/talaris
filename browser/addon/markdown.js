// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// Morgan's answers drawn: the Markdown Morgan writes, made as elements and never as HTML, since an answer may carry
// words from a web page.

"use strict";

const Markdown = (() => {
  const make = (tag, ...kids) => { const e = document.createElement(tag); e.append(...kids); return e; };
  function inline(text, visit) {
    const out = [];
    let at = 0;
    for (const m of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\s][^*\n]*)\*|\[([^\]\n]+)\]\(([^()\s]+)\)|(https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?])/g)) {
      if (m.index > at) out.push(text.slice(at, m.index));
      at = m.index + m[0].length;
      const url = m[5] || m[6];
      if (m[1]) out.push(make("code", m[1]));
      else if (m[2]) out.push(make("strong", ...inline(m[2], visit)));
      else if (m[3]) out.push(make("em", ...inline(m[3], visit)));
      else if (/^https?:\/\//i.test(url)) {
        const a = make("a", m[4] || url);
        a.href = url;
        a.title = url;
        a.addEventListener("click", (e) => { e.preventDefault(); visit(url, e.ctrlKey || e.metaKey); });
        out.push(a);
      } else out.push(m[4].replace(/^@/, "")); // a mention, or a file: a thing of Talaris's, not the web's
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }
  function draw(text, visit) {
    const out = document.createDocumentFragment();
    const lines = String(text).split("\n");
    for (let i = 0; i < lines.length;) {
      const l = lines[i];
      if (!l.trim()) { i++; continue; }
      if (/^\s*```/.test(l)) {
        const code = [];
        for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
        i++;
        out.append(make("pre", code.join("\n")));
        continue;
      }
      const bullet = /^\s*(?:([-*+])|\d+[.)])\s+/;
      if (bullet.test(l)) {
        const list = make(bullet.exec(l)[1] ? "ul" : "ol");
        for (; i < lines.length && bullet.test(lines[i]); i++) list.append(make("li", ...inline(lines[i].replace(bullet, ""), visit)));
        out.append(list);
        continue;
      }
      const head = /^#{1,6}\s+(.*)/.exec(l);
      if (head) { out.append(make("h4", ...inline(head[1], visit))); i++; continue; }
      const para = [];
      for (; i < lines.length && lines[i].trim() && !bullet.test(lines[i]) && !/^(\s*```|#{1,6}\s)/.test(lines[i]); i++) para.push(lines[i]);
      out.append(make("p", ...inline(para.join(" "), visit)));
    }
    return out;
  }
  return { draw };
})();

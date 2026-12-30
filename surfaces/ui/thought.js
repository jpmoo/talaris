// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// A musing (docs/MUSINGS.md) as a thought bubble over a panel, which covers the bar and its date pill: in the dim above
// it, trailing up to the pill, so that nothing in the panel is under it. Put into whichever page is out, by overlay.py
// (`mused`), after livepill.js, whose words it uses. Never the keyboard's, and gone by itself; the musing waits in Today.

window.Thought = window.Thought || (() => {
  const CSS = `
#muse { position: fixed; z-index: var(--z-pop); left: 50%; transform: translateX(-50%); box-sizing: border-box; max-width: min(760px, 80vw); display: flex; align-items: center; gap: 8px;
  padding: 4px 8px 4px 16px; color: var(--text); background: var(--surface); border: 1px solid var(--accent); border-radius: var(--radius-pill); font: inherit; font-size: var(--t-md); cursor: default;
  box-shadow: var(--menu-shadow); animation: muse .25s ease-out; }
#muse[hidden] { display: none; }
#muse .m-t { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#muse button { flex: none; }
#muse i { position: absolute; border-radius: 50%; background: var(--surface); border: 1px solid var(--accent); }
#muse i:nth-of-type(1) { width: 11px; height: 11px; left: calc(50% - 12px); top: -10px; }
#muse i:nth-of-type(2) { width: 7px; height: 7px; left: calc(50% - 3px); top: -18px; }
#muse i:nth-of-type(3) { width: 4px; height: 4px; left: calc(50% + 3px); top: -24px; }
@keyframes muse { from { opacity: 0; transform: translate(-50%, 6px); } }
html[data-motion="none"] #muse { animation: none; }`;
  let box = null, timer = 0;
  const hide = () => { clearTimeout(timer); if (box) box.hidden = true; };
  const wait = () => { clearTimeout(timer); timer = setTimeout(hide, 20000); };
  function make() {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.append(style);
    box = document.createElement("div");
    box.id = "muse";
    box.setAttribute("role", "status");
    box.innerHTML = '<span class="m-t"></span><button class="t-btn small primary"></button><button class="t-btn small">Not this</button><i></i><i></i><i></i>';
    box.onmouseenter = () => clearTimeout(timer);
    box.onmouseleave = wait;
    // Not in the body: in most pages that is the panel, and moves as it comes and goes.
    document.documentElement.append(box);
  }
  function show(m) {
    if (!box) make();
    const [yes, no] = box.querySelectorAll("button");
    const reply = (ok) => { hide(); if (window.talarisMuse) window.talarisMuse(m.id, ok); };
    box.querySelector(".m-t").textContent = LivePill.museSaid(m, 40);
    box.querySelector(".m-t").title = LivePill.museSaid(m);
    const does = LivePill.museDoes(m);
    yes.textContent = does.yes;
    no.textContent = does.no;
    yes.onclick = () => reply(true);
    no.onclick = () => reply(false);
    box.hidden = false;
    const panel = document.querySelector("[data-arrives]") || document.body;
    // Over the panel; or, no room there, just inside its top.
    box.style.top = `${Math.max(28, panel.getBoundingClientRect().top - box.offsetHeight - 7)}px`;
    wait();
  }
  return { show, hide };
})();

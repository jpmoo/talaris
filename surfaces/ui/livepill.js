// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The live pill: which one thing the bar says where the date is, and when to look again. Pure — what is going on in,
// what to show out — so it can be tried without a bar (test_livepill.mjs). Drawn by bar.js; its panel is today.js.
//
// One thing at a time, the most pressing first. The time is never given up for it, and listening is never hidden by it:
// whatever else is shown, `hearing` says to keep the red dot.

const LivePill = (() => {
  const MIN = 60000;
  /** How long before it begins an event is said, how long after, and when it comes ahead of listening. */
  const LEAD = 15 * MIN, AFTER = 5 * MIN, PRESSING = 5 * MIN;
  /** A timer is counted down within the hour; a reminder said ten minutes before. */
  const TIMER = 60 * MIN, REMINDER = 10 * MIN;

  const two = (n) => String(n).padStart(2, "0");
  function span(ms) {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
  }
  const minutes = (ms) => Math.ceil(ms / MIN);

  /** The event coming up or just begun, if one is near: timed, not declined. */
  function nearEvent(events, now) {
    return (events || []).filter((e) => !e.allDay && !e.declined && e.start - now <= LEAD && now < Math.min(e.start + AFTER, Math.max(e.end, e.start + MIN)))
      .sort((a, b) => Math.abs(a.start - now) - Math.abs(b.start - now))[0] || null;
  }
  /** The next of Morgan's timers and reminders that is near enough to say. */
  function nearTimer(timers, now) {
    return (timers || []).filter((t) => t.at > now && t.at - now <= (t.text ? REMINDER : TIMER)).sort((a, b) => a.at - b.at)[0] || null;
  }

  /**
   * What to show: `{kind, key, text, title, hearing, …}`, `kind` "" for the date, `key` the same while it is about the
   * same thing (its words scroll by once for each); and `next`, how many milliseconds until it
   * would read differently on its own (0: not until something is told).
   */
  function pick({ now = Date.now(), live = {}, listening = {}, timers = [] }) {
    const l = listening, hearing = !!l.up && !l.paused;
    const event = nearEvent(live.events, now), timer = nearTimer(timers, now);
    const second = 1000 - (now % 1000);
    const eventSaid = () => {
      const to = event.start - now, title = live.private ? "Meeting" : event.title;
      // When first: it is what is seen while the rest scrolls by.
      return { kind: "event", key: `event ${event.start} ${title}`, text: `${to > 0 ? `${minutes(to)} min` : "Now"}\u2002${title}`, title: `${title} ${to > 0 ? `in ${minutes(to)} min` : "now"}`, next: to > 0 ? to % MIN || MIN : event.start + AFTER - now };
    };
    const timerSaid = () => {
      const what = !timer.text ? "" : live.private ? "Reminder" : timer.text;
      return { kind: "timer", key: `timer ${timer.at} ${what}`, text: what ? `${span(timer.at - now + 999)}\u2002${what}` : span(timer.at - now + 999), title: what || "Timer", next: second };
    };
    // The soonest that something not yet near will be, so the pill wakes for it and nothing need be asked.
    const waits = [
      ...(live.events || []).filter((e) => !e.allDay && !e.declined && e.start - LEAD > now).map((e) => e.start - LEAD - now),
      ...(event ? [event.start - PRESSING - now, event.start + AFTER - now] : []),
      ...timers.filter((t) => t.at > now).map((t) => t.at - (t.text ? REMINDER : TIMER) - now),
    ].filter((ms) => ms > 0);
    const wake = waits.length ? Math.min(...waits) : 0;
    const said = (() => {
      if (live.level) return { kind: "level", ...{ level: live.level }, text: "", title: "", next: 0 };
      if (live.code) return { kind: "code", text: live.code.code, title: `Code copied${live.code.sender ? `, from ${live.code.sender}` : ""}`, next: 0 };
      if (timer && timer.at - now <= MIN) return timerSaid();
      if (event && event.start - now <= PRESSING) return eventSaid();
      if (l.up && l.paused) return { kind: "listening", text: "Paused", title: "Listening is paused: nothing is heard", next: 0 };
      if (l.up) {
        const held = l.held ? ` holding ${Math.max(1, Math.round(l.held / 60))} min` : "";
        return { kind: "listening", text: span(now - (l.since || now)) + held, title: l.held ? "Listening. Morgan is out of reach: what was said is held in memory and sent when it is back" : "Listening", next: second };
      }
      if (timer) return timerSaid();
      if (event) return eventSaid();
      if (l.busy) return { kind: "listening", text: l.held ? "Waiting for Morgan" : "Distilling…", title: l.held ? "What was said is held in memory until Morgan is in reach again" : "What was heard is being distilled into a draft for your review", next: 0 };
      // A task just pinned, by its name, once (live.py says for how long); then the date again, with its badge.
      if (live.pin) { const title = live.private ? "Task pinned" : live.pin.title; return { kind: "pin", key: `pin ${live.pin.id}`, text: title, title: live.private ? title : `Pinned: ${title}`, next: 0 }; }
      // What Morgan matched to what you are at, once, the same way (docs/MUSINGS.md); then it waits in Today.
      if (live.muse) { const m = live.muse, text = live.private ? "Morgan noticed something" : museSaid(m, 40); return { kind: "muse", key: `muse ${m.id}`, text, title: live.private ? text : museSaid(m), next: 0 }; }
      return { kind: "", text: "", title: "", next: 0 };
    })();
    const next = [said.next, wake].filter((ms) => ms > 0);
    return { key: said.kind, ...said, hearing, next: next.length ? Math.min(...next) : 0 };
  }

  /** A musing in words: “Draft” in Google Docs looks like …; `most`, the longest its title may be. */
  const dayOf = (d) => new Date(`${d}T12:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }); // look: put into panels alone, without the kit (overlay.py); worded as Kit.day
  const museSaid = (m, most = 300) => museParts(m, most).join("");
  /** The same in three: what is before the name, the name, and after. */
  function museParts(m, most = 300) {
    const title = m.title || "This page", at = title === m.app ? title : `“${title.length > most ? `${title.slice(0, most - 1).trimEnd()}…` : title}”${m.app ? ` in ${m.app}` : ""}`;
    switch (m.kind) {
      case "task": return [`${at} looks like `, m.name, ""];
      case "finished": return ["Looks finished: ", m.name, ""];
      case "promise": return ["You said you would: ", m.name, m.due ? ` (by ${dayOf(m.due)})` : ""];
      case "earlier": return [`${at} is like something you wrote before: `, m.name, ""];
      case "meeting": return ["This meeting seems to be about ", m.name, ""];
      case "coming": return ["Before ", m.name, m.why ? `: ${m.why}` : ""];
      case "day": case "gut": return ["", m.name, `: ${m.why}`];
      default: return [`${at} looks like part of `, m.name, ""];
    }
  }
  /** Its two buttons, and what is said once the first has been pressed. */
  function museDoes(m) {
    const no = "Ignore";
    switch (m.kind) {
      case "task": return { yes: "Pin task", no, did: "Pinned" };
      case "finished": return { yes: "Check off", no: "Not yet", did: "Checked off" };
      case "promise": return { yes: "Make a task", no, did: "Task made" };
      case "earlier": return { yes: "Open it", no, did: "", opens: true };
      case "meeting": return { yes: "File it there", no, did: `Filed under ${m.name}` };
      case "day": case "gut": return { yes: "Open today", no: "Dismiss", did: "", opens: true };
      case "coming": return { yes: "Open", no: "Dismiss", did: "", opens: true };
      case "belongs": return m.app === "Notes" ? { yes: "Move it there", no, did: `Moved to ${m.name}`, opens: true } : { yes: "Add a shortcut there", no, did: `Shortcut in ${m.name}` };
      default: return { yes: "Save page there", no, did: `Saved to ${m.name}` };
    }
  }

  /** The address a meeting is joined at, from its place and its notes; "" if there is none. */
  function joinUrl(words) {
    const urls = String(words || "").match(/https:\/\/[^\s<>"')\]]+/g) || [];
    return urls.find((u) => /^https:\/\/([\w-]+\.)*(zoom\.us\/(j|my|w|s)\/|zoomgov\.com\/j\/|meet\.google\.com\/[a-z]|teams\.microsoft\.com\/(l\/meetup-join|meet)|teams\.live\.com\/meet|webex\.com\/)/i.test(u)) || "";
  }

  return { pick, museSaid, museParts, museDoes, nearEvent, nearTimer, span, joinUrl, LEAD, AFTER, PRESSING };
})();

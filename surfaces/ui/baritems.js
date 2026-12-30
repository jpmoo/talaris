// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The bar's library (barlist.js, `library`): what each of its items says now. Worked out from what the bar was told and
// the time, with nothing of the page in it, so it can be checked alone (test_barlayout.mjs). Drawn by bar.js.

const BarItems = (() => {
  const DAY = 86400000;
  const MONTH = 29.530588853 * DAY, NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
  const PHASES = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
  /** How far round the moon is, 0 new to .5 full to 1 new again. */
  const moonAt = (now) => (((now - NEW_MOON) % MONTH) + MONTH) % MONTH / MONTH;
  const phase = (now) => PHASES[Math.round(moonAt(now) * 8) % 8];
  /** The moon as it is lit: from the right as it grows, from the left as it goes (seen from the north). */
  function moonIcon(now) {
    const p = moonAt(now), r = 5.5, waxing = p < .5, across = Math.abs(Math.cos(2 * Math.PI * p)) * r;
    const thin = p < .25 || p > .75;
    const lit = `M8 2.5A${r} ${r} 0 0 ${waxing ? 1 : 0} 8 13.5A${across.toFixed(2)} ${r} 0 0 ${waxing === thin ? 0 : 1} 8 2.5Z`;
    return `<svg class="ic" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2"><circle cx="8" cy="8" r="${r}" opacity=".55"/><path d="${lit}" fill="currentColor" stroke="none"/></svg>`;
  }
  const gb = (bytes) => bytes / 1073741824;
  const size = (bytes) => (gb(bytes) >= 1000 ? `${(gb(bytes) / 1024).toFixed(1)} TB` : `${Math.round(gb(bytes))} GB`);
  const rate = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(b >= 10485760 ? 0 : 1)} MB/s` : `${Math.round(b / 1024)} KB/s`);
  const hm = (min) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;
  const at = (ms, hours, timeZone) => new Date(ms).toLocaleTimeString("en-US", { hour: hours === "24" ? "2-digit" : "numeric", minute: "2-digit", hour12: hours !== "24", ...(timeZone ? { timeZone } : {}) }); // look: checked alone, without the kit
  /** An hour as the forecast has it, the place's own: "2026-12-27T15:00". */
  const hour = (t, hours) => { const h = Number(t.slice(11, 13)); return hours === "24" ? `${String(h).padStart(2, "0")}:00` : `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`; };
  /** "45m", "3h 20m", "2d 4h". */
  function span(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
  }
  /** Whole days from today to a day kept as YYYY-MM-DD. */
  function daysTo(day, now) {
    const [y, m, d] = day.split("-").map(Number), t = new Date(now);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())) / DAY);
  }

  /**
   * The Talaris menu's badge: what its rows' own would say between them, `{how, n, says}`, each as its item's settings
   * have it, so one told to show none adds nothing. A number while any that has something counts, else a dot.
   */
  function menuBadge({ look = {}, news = 0 } = {}) {
    const which = { all: "", breaking: "breaking " }[look.newsCounts] ?? "major ";
    const rows = [{ how: look.newsBadge || "dot", n: news || 0, says: `${news} ${which}unread in News` }].filter((r) => r.how !== "none" && r.n > 0);
    return { how: rows.some((r) => r.how === "count") ? "count" : "dot", n: rows.reduce((sum, r) => sum + r.n, 0), says: rows.map((r) => r.says).join(", ") };
  }

  /**
   * What `id` says: `{icon, text, title}`, `icon` one of Icons' names or an svg (or `sky`, a weather icon's), or null with nothing to say (no
   * timer set, nothing playing), when it is not on the bar. `every` is how soon it should be asked again, in ms, if
   * sooner than the next minute.
   */
  function say(id, { now = Date.now(), look = {}, info = {}, live = {}, timers = [], fitness = {}, clock = {}, news = 0, answering = "" }) {
    const sky = info.forecast;
    const unset = (text) => ({ text, title: "Set in Settings, Bar" });
    switch (id) {
      case "next": {
        const e = (live.events || []).find((x) => !x.declined && !x.allDay && x.end > now);
        if (!e) return null;
        const title = live.private ? "Meeting" : e.title, today = new Date(e.start).toDateString() === new Date(now).toDateString();
        const when = e.start <= now ? "Now" : `${today ? "" : `${new Date(e.start).toLocaleDateString("en-US", { weekday: "short" })} `}${at(e.start, clock.hours)}`; // look: checked alone, without the kit
        return { icon: "event", text: `${when} ${title}`, title: `${title}, ${at(e.start, clock.hours)} to ${at(e.end, clock.hours)}` };
      }
      case "due": {
        if (!info.due) return null;
        const { today, late } = info.due;
        return { icon: "tasks", text: String(today + late), title: `${today} due today${late ? `, ${late} late` : ""}`, warn: late > 0 };
      }
      case "timer": {
        const t = timers.filter((x) => x.at > now).sort((a, b) => a.at - b.at)[0];
        if (!t) return null;
        const left = t.at - now, s = Math.ceil(left / 1000), near = left < 3600000;
        const what = live.private ? "" : t.text || "";
        const when = near ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : at(t.at, clock.hours);
        return { icon: "timer", text: what ? `${when} ${what}` : when, title: `${what || "Timer"}, ${at(t.at, clock.hours)}`, ...(near ? { every: 1000 } : {}) };
      }
      case "music": {
        const m = info.music;
        if (!m || !m.title) return null;
        return { icon: m.playing ? "playing" : "paused", text: m.title, title: `${[m.title, m.artist].filter(Boolean).join(", ")} (press to ${m.playing ? "pause" : "play"})` };
      }
      case "cpu": return info.cpu == null ? null : { icon: "activity", text: `${Math.round(info.cpu)}%`, title: "Processor in use" };
      case "mem": return !info.mem ? null : { icon: "chip", text: `${Math.round(100 * info.mem.used / info.mem.total)}%`, title: `Memory: ${gb(info.mem.used).toFixed(1)} of ${size(info.mem.total)} in use` };
      case "temp": {
        if (info.temp == null) return null;
        const f = info.unit === "f";
        return { icon: "thermometer", text: `${Math.round(f ? info.temp * 9 / 5 + 32 : info.temp)}°`, title: `Processor temperature, °${f ? "F" : "C"}` };
      }
      case "disk": return !info.disk ? null : { icon: "disk", text: size(info.disk.free), title: `${size(info.disk.free)} free of ${size(info.disk.total)}` };
      case "speed": return !info.speed ? null : { icon: "down", text: rate(info.speed.down), title: `Down ${rate(info.speed.down)}, up ${rate(info.speed.up)}` };
      case "sun": return !info.sun ? null : { icon: info.sun.up ? "moon" : "sun", text: at(info.sun.at, clock.hours), title: `${info.sun.up ? "Sunset" : "Sunrise"} at ${at(info.sun.at, clock.hours)}` };
      case "moon": return { icon: moonIcon(now), text: "", title: phase(now) };
      case "zone": {
        if (!look.zone) return unset("Second clock");
        const place = look.zone.split("/").pop().replace(/_/g, " ");
        try {
          return { icon: "clock", text: `${place} ${at(now, clock.hours, look.zone)}`, title: `${new Date(now).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: look.zone })} in ${place}` }; // look: checked alone, without the kit
        } catch { return unset(place); }
      }
      case "count": {
        const c = look.count || {};
        if (!/^\d{4}-\d\d-\d\d$/.test(c.day || "")) return unset("Countdown");
        const n = daysTo(c.day, now), days = `${Math.abs(n)} day${Math.abs(n) === 1 ? "" : "s"}`;
        const text = [c.name, n === 0 ? "today" : n > 0 ? days : `${days} ago`].filter(Boolean).join(" ");
        return { icon: "today", text, title: new Date(`${c.day}T12:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) }; // look: checked alone, without the kit
      }
      case "words": return look.words ? { text: look.words, title: look.words } : unset("Your words");
      case "free": {
        const e = (live.events || []).filter((x) => !x.declined && !x.allDay && x.end > now);
        const on = e.find((x) => x.start <= now), next = e.find((x) => x.start > now);
        if (on) return { icon: "event", text: `Until ${at(Math.max(...e.filter((x) => x.start <= now).map((x) => x.end)), clock.hours)}`, title: "In an event now" };
        const today = next && new Date(next.start).toDateString() === new Date(now).toDateString();
        return { icon: "event", text: today ? `Free ${span(next.start - now)}` : "Free today", title: today ? `Until ${at(next.start, clock.hours)}` : "Nothing more today" };
      }
      case "talaris": {
        const badge = menuBadge({ look, news });
        return { icon: "talaris", text: "", badge, title: `Talaris: ${badge.says || "its panels, and what is open"}` };
      }
      case "news": {
        const n = news || 0, which = { all: "", breaking: "breaking " }[look.newsCounts] ?? "major ";
        return { icon: "news", text: "", badge: { how: look.newsBadge || "dot", n }, warn: answering === "some", bad: answering === "none",
          title: `News${n ? `, ${n} ${which}unread` : ""}${{ some: ", some sources not answering", none: ", no source answering" }[answering] || ""} (Super+Shift+E)` };
      }
      case "week": {
        // ISO's: the week its Thursday is in.
        const d = new Date(now), t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
        t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
        const n = Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
        return { icon: "today", text: `Week ${n}`, title: `Week ${n} of ${t.getUTCFullYear()}` };
      }
      case "feels": return !sky ? null : { icon: "thermometer", text: `Feels ${sky.now.feels}°`, title: `${sky.now.temp}${sky.unit}, feels like ${sky.now.feels}${sky.unit}` };
      case "rain": {
        if (!sky || !sky.hours.length) return null;
        const most = sky.hours.reduce((a, b) => (b.rain > a.rain ? b : a));
        return { icon: "drop", text: `${most.rain}%`, title: `Chance of rain in the next ${sky.hours.length} hours${most.rain ? `, most around ${hour(most.at, clock.hours)}` : ""}` };
      }
      case "hilo": return !sky || !sky.days[0] ? null : { icon: "thermometer", text: `${sky.days[0].hi}° ${sky.days[0].lo}°`, title: `High ${sky.days[0].hi}${sky.unit}, low ${sky.days[0].lo}${sky.unit}` };
      case "tomorrow": return !sky || !sky.days[1] ? null : { sky: sky.days[1].icon, text: `${sky.days[1].hi}° ${sky.days[1].lo}°`, title: `Tomorrow: ${sky.days[1].sky}, high ${sky.days[1].hi}${sky.unit}, low ${sky.days[1].lo}${sky.unit}, ${sky.days[1].rain}% chance of rain` };
      case "left": {
        const b = info.battery;
        return !b || b.hours == null || b.hours > 48 ? null : { icon: "battery", text: hm(b.hours * 60), title: b.charging ? "Until the battery is full" : "Battery left at this rate" };
      }
      case "watts": return !info.battery || !info.battery.watts ? null : { icon: "bolt", text: `${info.battery.watts} W`, title: info.battery.charging ? "Going into the battery" : "Drawn from the battery" };
      case "fan": return info.fan == null ? null : { icon: "fan", text: info.fan ? `${info.fan.toLocaleString("en-US")} rpm` : "Off", title: "The fastest fan" };
      case "load": return info.load == null ? null : { icon: "activity", text: info.load.toFixed(2), title: "Load over the last minute" };
      case "uptime": return !info.booted ? null : { icon: "power", text: span(now - info.booted), title: `On since ${new Date(info.booted).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}, ${at(info.booted, clock.hours)}` }; // look: checked alone, without the kit
      case "updates": return !info.updates ? null : { icon: "refresh", text: String(info.updates), title: `${info.updates} system update${info.updates === 1 ? "" : "s"} waiting` };
      case "steps": return !fitness.connected || fitness.steps == null ? null : { icon: "steps", text: fitness.steps.toLocaleString("en-US"), title: "Steps today" };
      case "heart": return !fitness.connected || !fitness.heartRate ? null : { icon: "heart", text: String(fitness.heartRate.bpm), title: `Heart rate${fitness.heartRate.at ? `, read at ${at(new Date(fitness.heartRate.at).getTime(), clock.hours)}` : ""}` };
      case "score": return !fitness.connected || !(fitness.sleepQuality || {}).score ? null : { icon: "moon", text: String(fitness.sleepQuality.score), title: "Sleep score" };
      case "hrv": return !fitness.connected || fitness.hrv == null ? null : { icon: "activity", text: `${Math.round(fitness.hrv)} ms`, title: "Heart rate variability" };
      case "oxygen": return !fitness.connected || fitness.spo2 == null ? null : { icon: "drop", text: `${Math.round(fitness.spo2)}%`, title: "Blood oxygen" };
      case "tracker": return !fitness.connected || (fitness.device || {}).battery == null ? null : { icon: "battery", text: `${fitness.device.battery}%`, title: `${fitness.device.name || "Tracker"} battery`, warn: fitness.device.battery <= 15 };
      case "sleep": return !fitness.connected || !fitness.sleep ? null : { icon: "moon", text: hm(fitness.sleep.asleep), title: "Asleep last night" };
      case "pulse": return !fitness.connected || fitness.restingHeartRate == null ? null : { icon: "heart", text: String(Math.round(fitness.restingHeartRate)), title: "Resting heart rate" };
      default: return null;
    }
  }
  return { say, menuBadge, daysTo, moonAt, phase };
})();
if (typeof module !== "undefined") module.exports = BarItems;

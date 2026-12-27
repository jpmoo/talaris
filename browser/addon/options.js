// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
//
// The add-on's settings, each kept as it is changed.

"use strict";

const form = document.querySelector("form");
const show = (s) => { form.follow.value = s.follow; form.colors.checked = s.colors; form.never.value = s.never.join("\n"); };
Page.hear((m) => { if (m.state?.look) Look.apply(m.state.look); });
Page.ask("start", { window: -1 }).then(({ state }) => { if (state.look) Look.apply(state.look); show(state.settings); });
form.addEventListener("submit", (e) => e.preventDefault());
form.addEventListener("change", () => Page.ask("settings", { set: { follow: form.follow.value, colors: form.colors.checked, never: form.never.value.split(/\s+/).filter(Boolean) } }));

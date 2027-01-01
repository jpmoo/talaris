// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Jeff Moore
import { Type } from "lucide-react";

/**
 * A small drawing of a shape: on the strip's button that drops one, and in a node's menu, so a shape looks the same
 * wherever it is chosen. `""` is Rounded, the shape a document says nothing about.
 */
export function ShapeMark({ shape }: { shape: string }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.6 } as const;
  // Plain text wears the letter it is, which is also the glyph this button had
  // before it started showing shapes.
  if (shape === "plain") return <Type size={15} />;
  if (shape === "ellipse") return <svg viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="6" {...common} /></svg>;
  if (shape === "triangle") return <svg viewBox="0 0 16 16" width="15" height="15"><path d="M8 2.2 14 13.4H2z" {...common} strokeLinejoin="round" /></svg>;
  if (shape === "rectangle") return <svg viewBox="0 0 16 16" width="15" height="15"><rect x="2" y="3" width="12" height="10" {...common} strokeLinejoin="miter" /></svg>;
  if (shape === "postIt") {
    return (
      <svg viewBox="0 0 16 16" width="15" height="15">
        <path d="M2.5 3h11v6.5L10 13H2.5z" {...common} strokeLinejoin="round" />
        <path d="M13.5 9.5H10V13" {...common} strokeLinejoin="round" />
      </svg>
    );
  }
  return <svg viewBox="0 0 16 16" width="15" height="15"><rect x="2" y="3" width="12" height="10" rx="4" {...common} /></svg>;
}

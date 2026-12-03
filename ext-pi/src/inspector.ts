// The inspector: a full view of one run. The steps are on the left, and the
// selected step is on the right with its prompt, its response, and its answer.

import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Run } from "./run.ts";
import { type Style, detailLines, headline, itemLine } from "./view.ts";

export interface Inspector {
  render(width: number): string[];
  handleInput(data: string): void;
  invalidate(): void;
}

export function inspector(run: () => Run, style: Style, rows: () => number, redraw: () => void, close: () => void): Inspector {
  let selected = -1; // An index into the items. -1 follows the latest step.
  let scroll = 0;

  const stepIndexes = () => run().items.flatMap((item, index) => (item.kind === "step" ? [index] : []));
  const current = () => {
    const indexes = stepIndexes();
    return selected >= 0 && indexes.includes(selected) ? selected : (indexes.at(-1) ?? -1);
  };
  const move = (by: number) => {
    const indexes = stepIndexes();
    const at = indexes.indexOf(current());
    selected = indexes[Math.min(indexes.length - 1, Math.max(0, at + by))] ?? -1;
    scroll = 0;
  };
  const pad = (line: string, width: number) => {
    const cut = truncateToWidth(line, width);
    return cut + " ".repeat(Math.max(0, width - visibleWidth(cut)));
  };

  return {
    render(width) {
      const now = Date.now();
      const height = Math.max(8, rows() - 4);
      const left = Math.min(46, Math.max(24, Math.floor(width * 0.38)));
      const right = width - left - 3;
      const items = run().items;
      const at = current();
      // Keep the selected step inside the visible part of the list.
      const first = Math.max(0, Math.min(at - Math.floor(height / 2), items.length - height));
      const list = items.slice(first, first + height).map((item, offset) => {
        const line = itemLine(item, now, left - 2, style);
        return first + offset === at ? style.fg("accent", "▌ ") + line : `  ${line}`;
      });
      const item = items[at];
      const detail = item?.kind === "step"
        ? detailLines(item.step, now, style).flatMap((line) => (line === "" ? [""] : wrapTextWithAnsi(line, right)))
        : [style.fg("dim", "No step has started.")];
      scroll = Math.max(0, Math.min(scroll, detail.length - height));
      const shown = detail.slice(scroll, scroll + height);
      const more = detail.length > scroll + height ? ` · ${detail.length - scroll - height} more lines` : "";
      const body = Array.from({ length: height }, (_unused, row) =>
        `${pad(list[row] ?? "", left)} ${style.fg("dim", "│")} ${pad(shown[row] ?? "", right)}`);
      return [
        pad(headline(run(), now, style), width),
        style.fg("dim", "─".repeat(width)),
        ...body,
        style.fg("dim", pad(`↑↓ step · PgUp/PgDn or j/k scroll · f follow latest · q or Esc close${more}`, width)),
      ];
    },
    handleInput(data) {
      const page = Math.max(4, rows() - 8);
      if (matchesKey(data, "escape") || data === "q") return close();
      if (matchesKey(data, "up")) move(-1);
      else if (matchesKey(data, "down")) move(1);
      else if (matchesKey(data, "pageUp")) scroll -= page;
      else if (matchesKey(data, "pageDown") || data === " ") scroll += page;
      else if (data === "k") scroll -= 3;
      else if (data === "j") scroll += 3;
      else if (data === "f") selected = -1;
      else return;
      redraw();
    },
    invalidate() {},
  };
}

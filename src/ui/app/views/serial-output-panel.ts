// Serial output panel: shown in the replay view when the program sent at least one byte.
// Hidden when the record is empty; visible otherwise, displaying serialTextAt(record, cursorCycle).
import type { SerialEntry } from "../../../engine/serial-render";
import { serialTextAt } from "../../../engine/serial-render";
import { el } from "./dom";

export interface SerialOutputPanel {
  node: HTMLElement;
  paint(record: ReadonlyArray<SerialEntry>, cursorCycle: number): void;
}

export function createSerialOutputPanel(): SerialOutputPanel {
  const pre = el("pre", { class: "serial-output-pre" });
  const node = el("section", { "aria-label": "Serial output", class: "serial-output-panel" }, [
    el("h3", { class: "serial-output-heading" }, ["Serial output"]),
    pre,
  ]);
  node.hidden = true;

  return {
    node,
    paint(record, cursorCycle) {
      if (record.length === 0) {
        node.hidden = true;
      } else {
        node.hidden = false;
        pre.textContent = serialTextAt(record, cursorCycle);
        pre.scrollTop = pre.scrollHeight;
      }
    },
  };
}

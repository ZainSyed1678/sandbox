"use client";

import type { NodeType } from "../store/design";
import { useDesign } from "../store/useDesign";
import { CATALOG, FAMILIES } from "./catalog";
import { ComponentIcon } from "./icons";

export const DRAG_TYPE = "application/x-sds-component";

/** Components grouped by family. Drag one onto the pad, or press it to drop it in the middle of the view. */
export function Palette({ onAdd }: { onAdd: (type: NodeType | "note") => void }) {
  const types = Object.keys(CATALOG) as NodeType[];
  const readOnly = useDesign((s) => s.readOnly);
  return (
    <nav aria-label="Components" className="overflow-auto border-r border-rule bg-pad-raised px-5 pb-5">
      {readOnly && (
        <p className="mt-4 rounded-sheet border border-pen bg-pen-soft px-2 py-1.5 text-[12px] leading-4 text-pen-deep">
          Read-only: the design is locked. Change users or kill components to explore it.
        </p>
      )}
      <fieldset disabled={readOnly} className="disabled:opacity-50">
      {FAMILIES.map(({ family, label }) => (
        <section key={family}>
          <h2 className="pt-4 pb-1 text-[14px] font-semibold leading-5">{label}</h2>
          <ul>
            {types
              .filter((t) => CATALOG[t].family === family)
              .map((type) => (
                <li key={type}>
                  <button
                    type="button"
                    draggable={!readOnly}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, type);
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    onClick={() => onAdd(type)}
                    title={CATALOG[type].note}
                    aria-label={`Add ${CATALOG[type].label}`}
                    className="-mx-2 flex h-9 w-[calc(100%+16px)] cursor-grab items-center gap-2 whitespace-nowrap rounded-sheet px-2 text-left hover:bg-pen-soft active:cursor-grabbing"
                  >
                    <ComponentIcon type={type} />
                    {CATALOG[type].label}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
      <section>
        <h2 className="pt-4 pb-1 text-[14px] font-semibold leading-5">Annotate</h2>
        <button
          type="button"
          onClick={() => onAdd("note")}
          title="A text note pinned to the pad"
          aria-label="Add note"
          className="-mx-2 flex h-9 w-[calc(100%+16px)] items-center gap-2 whitespace-nowrap rounded-sheet px-2 text-left hover:bg-pen-soft"
        >
          <ComponentIcon type="note" />
          Add note
        </button>
      </section>
      </fieldset>
      <p className="mt-4 text-[12px] leading-4 text-pencil">
        Drag a component onto the pad, or press it to add one. Connect a card&apos;s right terminal to another card&apos;s left terminal.
      </p>
    </nav>
  );
}

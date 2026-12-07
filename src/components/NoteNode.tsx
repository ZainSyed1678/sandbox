"use client";

import type { Node, NodeProps } from "@xyflow/react";
import type { Note } from "../store/design";
import { designStore, useDesign } from "../store/useDesign";

export type NoteCard = Node<{ note: Note }, "note">;
/** Flow ids for notes are prefixed so they never clash with a component id. */
export const NOTE_PREFIX = "note:";

/** D24c: a text note pinned to the pad. Editable while editing; plain text when read-only. */
export function NoteNode({ data }: NodeProps<NoteCard>) {
  const { note } = data;
  const readOnly = useDesign((s) => s.readOnly);
  if (readOnly && note.text.trim() === "") return null;
  return (
    <div className="group relative w-[220px] rounded-sheet border border-dashed border-pencil bg-pad-raised px-3 py-2 text-[13px] leading-5">
      {readOnly ? (
        <p className="whitespace-pre-wrap">{note.text}</p>
      ) : (
        <>
          <textarea
            value={note.text}
            placeholder="Write a note…"
            aria-label={`Note ${note.id}`}
            rows={3}
            onChange={(e) => designStore.getState().updateNote(note.id, e.currentTarget.value)}
            className="nodrag block min-h-[60px] w-full resize-none bg-transparent outline-none [field-sizing:content] placeholder:text-pencil"
          />
          <button
            type="button"
            aria-label={`Delete ${note.id}`}
            onClick={() => designStore.getState().deleteNote(note.id)}
            className="absolute -top-3 -right-3 hidden h-6 w-6 rounded-full border border-pencil bg-sheet text-[13px] leading-none text-pencil group-focus-within:block group-hover:block hover:border-hot hover:text-hot"
          >
            ×
          </button>
        </>
      )}
    </div>
  );
}

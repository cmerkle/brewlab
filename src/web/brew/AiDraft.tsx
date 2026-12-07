import { useEffect, useRef } from "react";

/**
 * An editor opened from an assistant draft: `resume` is what was typed into it last time (so reopening the
 * draft keeps those edits), `onEdit` reports the editor's state as it changes, and `warnings` are the notes
 * the server attached to the draft (an id or grind it left empty), shown in the editor too.
 */
export type DraftProps = { resume?: Record<string, any>; onEdit?: (state: Record<string, any>) => void; warnings?: string[] };

/** Report an editor's state to `onEdit` whenever it changes (not on every render). */
export function useReportEdits(onEdit: DraftProps["onEdit"], state: Record<string, any>) {
  const latest = useRef(onEdit);
  latest.current = onEdit;
  const json = JSON.stringify(state);
  useEffect(() => { latest.current?.(JSON.parse(json)); }, [json]);
}

/** The "AI-generated" line at the top of a draft editor, with the server's notes about the draft. */
export function AiDraftNote({ text, warnings }: { text: string; warnings?: string[] }) {
  return <div className="muted small" data-testid="ai-draft-note"><p>{text}</p>{!!warnings?.length && <ul className="assistant-warnings">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}</div>;
}

import { useEffect, useRef } from "react";

/**
 * An editor opened from an assistant draft: `resume` is what was typed into it last time (so reopening the
 * draft keeps those edits), `onEdit` reports the editor's state as it changes, `warnings` are the notes the
 * server attached to this draft, `changes` summarises a change draft ("Coffee: 15 g → 18 g"). With `onEdit`,
 * Back returns to the chat keeping what was typed, so closing doesn't ask; `onDiscard` ("Start over from the
 * suggestion") drops those edits.
 */
/** `savedId`: the item this draft was already saved as (kept by the chat), so a save after "Start over from the
 * suggestion" (which reopens the editor afresh) updates it instead of making a second one. */
export type DraftProps = { resume?: Record<string, any>; onEdit?: (state: Record<string, any>) => void; warnings?: string[]; aiEdit?: boolean; changes?: string[]; onDiscard?: () => void; savedId?: number | null };
/** Shown when an editor opens an existing item with the assistant's changes filled in (`aiEdit`). */
export const AI_EDIT_NOTE = "The assistant's suggested changes are filled in. Check them before saving.";

/** Report an editor's state to `onEdit` whenever it changes (not on every render). */
export function useReportEdits(onEdit: DraftProps["onEdit"], state: Record<string, any>) {
  const latest = useRef(onEdit);
  latest.current = onEdit;
  const json = JSON.stringify(state);
  useEffect(() => { latest.current?.(JSON.parse(json)); }, [json]);
}

/** The "AI-generated" line at the top of a draft editor, with the server's notes about the draft. */
export function AiDraftNote({ text, warnings, changes, onDiscard }: { text: string; warnings?: string[]; changes?: string[]; onDiscard?: () => void }) {
  const restart = onDiscard && <p><button type="button" className="link small" data-testid="ai-draft-discard" onClick={() => { if (confirm("Discard your edits and start again from the assistant's suggestion?")) onDiscard(); }}>Start over from the suggestion</button> · Back keeps your edits for later.</p>;
  return <div className="muted small" data-testid="ai-draft-note"><p>{text}</p>{restart}{!!changes?.length && <ul className="assistant-changes" data-testid="ai-draft-changes" aria-label="Suggested changes">{changes.map((c, i) => <li key={i}>{c}</li>)}</ul>}{!!warnings?.length && <ul className="assistant-warnings">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}</div>;
}

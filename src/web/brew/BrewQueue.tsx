// Brews waiting for a connection: the bar under the title, the sending, and the list on the Brew Log (brewQueue.ts).
import { useCallback, useEffect, useState } from "react";
import { useMe } from "../Auth";
import { fmtDate, useData } from "../ui";
import { askSaved, discardQueued, repairQueued, sendQueued, useQueuedBrews, useSending, type QueuedBrew } from "./brewQueue";

const RETRY_MS = 30_000;
const brews = (n: number) => `${n} brew${n === 1 ? "" : "s"}`;

function useSend() {
  const { me } = useMe();
  const { reload, toast } = useData();
  const uid = me.user?.id ?? 1;
  return useCallback(async () => {
    const r = await sendQueued(uid);
    if (r?.sent) { toast(`${brews(r.sent)} sent to your log`); await reload(["brews", "bags", "water"]).catch(() => {}); }
    return r;
  }, [uid, reload, toast]);
}

/** Sends waiting brews when the app opens, comes back to the front or online, and every 30 s while it's open. */
export function BrewQueueBar({ online, onLog }: { online: boolean; /** On the Brew Log already, where they're listed. */ onLog: boolean }) {
  const { me } = useMe();
  const list = useQueuedBrews(me.user?.id ?? 1);
  const send = useSend();
  const waiting = list.filter((q) => !q.refused).length;
  useEffect(() => {
    if (!waiting) return;
    const go = () => { if (document.visibilityState !== "hidden") void send(); };
    go();
    const t = setInterval(go, RETRY_MS);
    window.addEventListener("online", go);
    window.addEventListener("focus", go);
    document.addEventListener("visibilitychange", go);
    return () => { clearInterval(t); window.removeEventListener("online", go); window.removeEventListener("focus", go); document.removeEventListener("visibilitychange", go); };
  }, [waiting, send]);
  return (
    <>
      {!online && <div className="offline" role="status">You're offline. Brews you save are kept on this device and sent when you're back.</div>}
      {list.length > 0 && (
        <div className="update-bar" role="status" data-testid="queue-bar">
          <span>{waiting ? `${brews(waiting)} waiting to be sent.` : `${brews(list.length)} couldn't be saved.`}</span>
          {!onLog && <a className="button small-btn" href="#/brew/log">See in Brew Log</a>}
        </div>
      )}
    </>
  );
}

/** The Brew Log's list of brews not sent yet. */
export function WaitingBrews() {
  const { me } = useMe();
  const uid = me.user?.id ?? 1;
  const list = useQueuedBrews(uid);
  const send = useSend();
  const { toast } = useData();
  const trying = useSending();
  const [asking, setAsking] = useState(false);
  if (!list.length) return null;
  const tryNow = async () => { const r = await send(); if (r?.stopped) toast(r.stopped, "err"); };
  // An earlier try may have got through without its reply: ask before saying the brew isn't in the log.
  const discard = async (q: QueuedBrew) => {
    setAsking(true);
    const at = await askSaved(q.opId);
    setAsking(false);
    if (confirm(at?.saved ? "This brew is already in your log. Remove it from this list? The one in your log stays as it is."
      : at ? "Discard this brew? It isn't in your log yet."
      : "Remove this brew from this device? Brewlab can't say right now whether an earlier try reached your log, so check there later.")) discardQueued(uid, q.opId);
  };
  return (
    <section className="card stack" data-testid="waiting-brews">
      <div className="card-head"><span className="card-title"><h2>Waiting to be sent</h2></span>
        {list.some((q) => !q.refused) && <button type="button" className="small-btn" disabled={trying} onClick={tryNow}>{trying ? "Sending…" : "Try now"}</button>}
      </div>
      <p className="muted small">Kept on this device only until they reach your Brewlab.</p>
      <ul className="plain waiting-list">
        {list.map((q) => (
          <li key={q.opId} className="stack tight">
            <div><strong>{q.body.coffee || q.body.recipeName || "Brew"}</strong> <span className="muted small">{fmtDate(q.body.brewedAt ?? q.savedAt)} · {q.body.doseG} g / {q.body.waterG} g</span></div>
            {q.refused && <p className="note small" role="status">Not saved: {q.refused}</p>}
            <div className="row wrap">
              {q.refused && <button type="button" className="small-btn" disabled={trying} onClick={() => repairQueued(uid, q.opId)}>{q.body.repair ? "Try again" : "Save without what's gone"}</button>}
              <button type="button" className="link danger small" disabled={trying || asking} onClick={() => discard(q)}>Discard</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

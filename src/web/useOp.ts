import { useRef, useState } from "react";
import { opId } from "./api";

export type Op = { key: string; id: string };
/** One id per thing sent (`key` = what it says): a retry after a lost answer sends the same id, so it's never saved twice. `kept`: from before a page reload. */
export function useOp(kept?: Op | null) {
  const ref = useRef<Op | null>(kept ?? null), [now, setNow] = useState(ref.current);
  const set = (op: Op | null) => { ref.current = op; setNow(op); };
  return { now, idFor: (key: string) => { if (ref.current?.key !== key) set({ key, id: opId() }); return ref.current!.id; }, done: () => set(null) };
}

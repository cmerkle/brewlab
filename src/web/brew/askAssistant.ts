// "Ask the assistant" from a bag, recipe, brew or Brew setup: the title-bar button (App.tsx) says whether
// the assistant is available and opens it with what the person was looking at.
import type { FiltersUsed } from "../../shared/coffeefilter";
import { createContext, useContext, useSyncExternalStore } from "react";

/** What the assistant was opened about (checked again on the server, which sends the details). */
export interface AskFocus {
  kind: "bag" | "recipe" | "brew" | "setup";
  id?: number | string | null;
  setup?: { recipeId?: number | null; bagId?: number | null; grinderId?: string | null; doseG?: number | null; waterG?: number | null; tempC?: number | null; grindSetting?: number | null; preGround?: boolean; aidenBasket?: "ss" | "batch" | null; basket?: { name: string; grams: number | null } | null; puckPrep?: { step: string; id: string | null; name: string | null }[] | null; accessories?: { id: string | null; name: string }[] | null; aidenRatio?: number | null; aidenPulses?: number | null; drink?: string | null; milkG?: number | null; milkType?: string | null; filters?: FiltersUsed } | null;
  /** Shown in the assistant ("About: …"). */
  label: string;
}

let available = false;
const listeners = new Set<() => void>();
export function setAssistantAvailable(v: boolean) {
  if (v === available) return;
  available = v;
  listeners.forEach((l) => l());
}
/** True inside the open assistant (its draft editors and the Brew setup they open): the chat is already there. */
export const InsideAssistant = createContext(false);
/** Whether "Ask the assistant" entries should show: the assistant is on and a provider is connected, and this isn't
 * already inside the assistant. */
export const useAssistantAvailable = () => {
  const on = useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => available, () => false);
  return on && !useContext(InsideAssistant);
};

export const ASK_EVENT = "brewlab:ask";
export const askAssistant = (focus: AskFocus) => window.dispatchEvent(new CustomEvent<AskFocus>(ASK_EVENT, { detail: focus }));

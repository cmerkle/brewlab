import { isGrindSize, preGroundWords, type GrindSize } from "../shared/grindsize";
import { bladeWords, byBlade, isBlade } from "../shared/blade";
import { offered } from "../shared/gear";
import { useMemo } from "react";
import type { Gear, Recipe } from "./api";
import { useData } from "./ui";
import { convertSetting, fmtGrind, fmtDialReference, NO_DATA_MESSAGE, CATEGORY_METHOD, METHOD_LABELS, canGrind, type Method, rangeFor, valueToDial } from "../shared/grind";

export function useGrinders() {
  const { gear } = useData();
  return useMemo(() => gear.filter((g) => g.type === "grinder"), [gear]);
}

/** Grinders with a dial: what conversion, ranges and grind moves are about (a blade grinder has none). */
export function useDialGrinders() {
  const grinders = useGrinders();
  return useMemo(() => grinders.filter((g) => !isBlade(g)), [grinders]);
}

export function methodOf(r: { method: Method | null; brewerId: string | null }, gear: Gear[]): Method {
  if (r.method) return r.method;
  const b = gear.find((g) => g.id === r.brewerId);
  return (b?.defaultMethod as Method) || (b?.category ? CATEGORY_METHOD[b.category] : undefined) || "pourover";
}

export interface GrindChoice {
  grinderId: string | null;
  grinderName: string | null;
  /** Dial number on the chosen grinder. */
  setting: number | null;
  converted: boolean;
  /** On a blade grinder: the recipe's own size and time (a recipe for another grinder has neither to give). */
  grindSize?: GrindSize | null;
  grindTimeSec?: number | null;
}

/**
 * Converted setting for a recipe on a chosen grinder. The recipe's own grinder
 * returns its recorded grindSetting unchanged.
 */
export function grindFor(
  recipe: Pick<Recipe, "grinderId" | "grinderName" | "grindSetting" | "method" | "brewerId"> & { preGround?: boolean | null; grindSize?: string | null; grindTimeSec?: number | null },
  targetId: string | null,
  grinders: Gear[],
  gear: Gear[],
): GrindChoice & { message?: string; warning?: string } {
  const orig = grinders.find((g) => g.id === recipe.grinderId);
  if (!targetId || targetId === recipe.grinderId) {
    if (byBlade(orig, recipe)) return { grinderId: recipe.grinderId, grinderName: orig?.name ?? recipe.grinderName, setting: null, converted: false, grindSize: isGrindSize(recipe.grindSize) ? recipe.grindSize : null, grindTimeSec: recipe.grindTimeSec ?? null };
    return { grinderId: recipe.grinderId, grinderName: orig?.name ?? recipe.grinderName, setting: recipe.grindSetting, converted: false };
  }
  const target = grinders.find((g) => g.id === targetId);
  if (!target) return { grinderId: null, grinderName: null, setting: null, converted: false, message: "Grinder not found" };
  const m = methodOf(recipe, gear);
  // Nothing converts to or from a blade grinder: a size to look for, or the range to start in.
  if (isBlade(target)) return { grinderId: target.id, grinderName: target.name, setting: null, converted: false, message: `${target.name} has no dial to convert to: go by grind size.` };
  if (byBlade(orig, recipe)) {
    const r = rangeFor(target, m);
    return { grinderId: target.id, grinderName: target.name, setting: null, converted: false,
      message: `The recipe was ground on a blade grinder${bladeWords(recipe) ? ` (${bladeWords(recipe)!.toLowerCase()})` : ""}, so there's no setting to convert.${r ? ` ${target.name}'s range for ${METHOD_LABELS[m]}: ${fmtGrind(valueToDial(target, r.low), target)} to ${fmtGrind(valueToDial(target, r.high), target)}.` : ""}` };
  }
  // A recipe for ground coffee never had a grinder.
  if (recipe.preGround) return { grinderId: target.id, grinderName: target.name, setting: null, converted: false, message: "The recipe is for pre-ground coffee, so there's no setting to start from." };
  if (!orig) {
    return { grinderId: target.id, grinderName: target.name, setting: null, converted: false,
      message: `The recipe's grinder (${recipe.grinderName ?? "unknown"}) isn't in your gear, so there's nothing to convert from — type a setting.` };
  }
  const v = recipe.grindSetting;
  if (v == null) return { grinderId: target.id, grinderName: target.name, setting: null, converted: false, message: "The recipe's grind setting has no number to convert." };
  const r = convertSetting(v, orig, target, m);
  if (!r.ok) return { grinderId: target.id, grinderName: target.name, setting: null, converted: false, message: r.message };
  return { grinderId: target.id, grinderName: target.name, setting: r.value, converted: true, warning: r.warning };
}

export function GrinderSwitcher({
  recipe, value, onChange, idPrefix, onEditGrinder, withSetting = false,
}: {
  recipe: Pick<Recipe, "grinderId" | "grinderName" | "grindSetting" | "method" | "brewerId" | "grindSecondary" | "preGround" | "grindSize" | "grindTimeSec">;
  value: string | null;
  onChange: (id: string) => void;
  idPrefix: string;
  onEditGrinder?: (id: string) => void;
  /** A form with its own Grind setting below: the recipe's own setting isn't said twice, only where a converted one comes from. */
  withSetting?: boolean;
}) {
  const grinders = useGrinders();
  const { gear } = useData();
  const choice = grindFor(recipe, value, grinders, gear);
  const m = methodOf(recipe, gear);
  const id = `${idPrefix}-grinder`;
  const noData = choice.message?.startsWith(NO_DATA_MESSAGE);
  const origMissing = recipe.grinderId && !grinders.some((g) => g.id === recipe.grinderId);
  const target = grinders.find((g) => g.id === choice.grinderId) ?? null;
  const orig = grinders.find((g) => g.id === recipe.grinderId) ?? null;
  return (
    <div className="switcher">
      <label htmlFor={id}>Grinder</label>
      <select id={id} value={value ?? recipe.grinderId ?? ""} onChange={(e) => onChange(e.target.value)}>
        {origMissing || !recipe.grinderId ? (
          <option value={recipe.grinderId ?? ""}>{recipe.grinderName ? `${recipe.grinderName} (original${origMissing ? " — removed from gear" : ""})` : "None"}</option>
        ) : null}
        {offered(grinders, value, recipe.grinderId).map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
            {g.id === recipe.grinderId && value && value !== g.id ? " (original)" : ""}
            {!isBlade(g) && !rangeFor(g, m) ? (canGrind(g, m) ? " — no data" : ` — can't do ${METHOD_LABELS[m]}`) : ""}
          </option>
        ))}
      </select>
      {(choice.setting != null || choice.message || bladeWords(choice)) && !(withSetting && !choice.converted && !choice.message && !fmtDialReference(choice.setting, target)) && <div className="grind-out" data-testid={`${idPrefix}-grind`}>
        {choice.setting == null && bladeWords(choice) ? <><strong>{bladeWords(choice)}</strong><span className="muted"> · original</span></> : choice.setting != null ? (
          <>
            <strong>{fmtGrind(choice.setting, target)}</strong>
            {fmtDialReference(choice.setting, target) && <span className="muted"> · {fmtDialReference(choice.setting, target)}</span>}
            {choice.converted ? <span className="muted"> · estimated from {fmtGrind(recipe.grindSetting, orig)} using {METHOD_LABELS[m]} ranges; dial in to taste</span> : <span className="muted"> · original</span>}
            {choice.converted && recipe.grindSecondary && <p className="hint">The original secondary setting ({recipe.grindSecondary}) is not included in this conversion. Set the target grinder's secondary dial separately.</p>}
            {choice.warning && <p className="note" role="status">{choice.warning}</p>}
          </>
        ) : (
          <span className={target && (isBlade(target) || !canGrind(target, m)) ? "muted" : "note"}>
            {choice.message}
            {noData && onEditGrinder && value && (
              <>
                {" "}
                <button type="button" className="link" onClick={() => onEditGrinder(value)}>Edit grinder</button>
              </>
            )}
          </span>
        )}
      </div>}
    </div>
  );
}

/** "K-Ultra at 88 clicks" / "Ode at 5.1" / "Kitchen blade, coarse, 12 s" for a recorded brew or recipe (grinder looked up by id). */
export function grindLabel(r: { grinderId: string | null; grinderName: string | null; grindSetting: number | null; grindSecondary?: string | null; preGround?: boolean | null; grindSize?: string | null; grindTimeSec?: number | null }, gear: Gear[], withName = true): string {
  const ground = preGroundWords(r);
  if (ground) return ground;
  const g = gear.find((x) => x.id === r.grinderId) ?? null;
  const n = [r.grindSetting == null ? bladeWords(r) : fmtGrind(r.grindSetting, g), r.grindSecondary ? `${g?.grindRanges?.secondaryLabel || "Secondary"}: ${r.grindSecondary}` : ""].filter(Boolean).join(" · ");
  const name = g?.name ?? r.grinderName;
  if (!withName) return n || "—";
  if (!name) return n || "—";
  return !n ? name : r.grindSetting != null ? `${name} at ${n}` : `${name}, ${n.replace(/^[A-Z]/, (c) => c.toLowerCase())}`;
}

/** Unit word for a grinder's number field ("clicks", "rotations"), or "". */
export const grindUnits = (g: Gear | null | undefined) => g?.units ?? "";

// "How much did you drink?": asked for a large brew or one several people drank (Settings → Brewing → Daily caffeine limit), in ml or fl oz, kept per drinker in ml.
// It only changes the caffeine counted as yours: the coffee is used, and paid for, either way.
import { beverageMl } from "../../shared/caffeine";
import { NumInput, useData, usePref, useVocab, type WaterUnit } from "../ui";

const ML_PER_FL_OZ = 29.5735;

export function DrankField({ idPrefix, brew, value, onChange, shared = false }: {
  idPrefix: string; brew: { waterG?: number | null; doseG?: number | null; method?: string | null }; value: number | null; onChange: (ml: number | null) => void;
  /** Others drank it too: left empty means an even share. */ shared?: boolean;
}) {
  const { settings } = useData();
  const vocab = useVocab();
  // Starts as the water fields' unit on this device, then remembered on its own.
  const [water] = usePref<WaterUnit>("waterUnit", "g");
  const [picked, setPicked] = usePref<"ml" | "oz" | null>("drankUnit", null);
  const unit = picked ?? (water === "oz" ? "oz" : "ml"), per = unit === "oz" ? ML_PER_FL_OZ : 1;
  const asks = settings.largeBrewG != null && (shared || (brew.waterG != null && brew.waterG >= settings.largeBrewG));
  if (!asks && value == null) return null;
  const id = `${idPrefix}-drank`, made = beverageMl(brew, vocab.caffeine);
  const say = (ml: number) => (unit === "oz" ? `${Math.round(ml / per)} oz` : `${Math.round(ml / 5) * 5} ml`);
  return (
    <div className="field" data-testid="drank">
      <div className="label-row">
        <label htmlFor={id}>How much did you drink?</label>
        <div className="seg" role="group" aria-label="Units for how much you drank">
          {(["ml", "oz"] as const).map((u) => <button key={u} type="button" className={unit === u ? "on" : ""} aria-pressed={unit === u} onClick={() => setPicked(u)}>{u}</button>)}
        </div>
      </div>
      <div className="with-suffix">
        <NumInput id={id} value={value == null ? null : value / per} decimals={unit === "oz" ? 1 : 0} min={1 / per} max={5000 / per}
          onChange={(n) => onChange(n == null ? null : Math.round(n * per * 10) / 10)} />
        <span className="suffix">{unit}</span>
      </div>
      <div className="hint">{made != null && value != null && value > made ? `That's more than this brew makes (about ${say(made)}), so it counts as all of it.`
        : `${made != null ? `This brew makes about ${say(made)}. ` : ""}Leave it empty if ${shared ? "you shared it evenly" : "you drank it all"}. It's for your caffeine estimate.`}</div>
    </div>
  );
}

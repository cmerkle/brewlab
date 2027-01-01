// "How much did you drink?": asked for a large brew or one several people drank (Settings → Brewing → Daily caffeine limit), in ml or
// fl oz, kept per drinker in ml. It only changes the caffeine counted as theirs: the coffee is used, and paid for, either way.
import { beverageMl, drankShares } from "../../shared/caffeine";
import { useMe } from "../Auth";
import { Field, NumInput, useData, usePref, useVocab, type WaterUnit } from "../ui";
import { Seg } from "../parts";

const ML_PER_FL_OZ = 29.5735;
type Sized = { waterG?: number | null; doseG?: number | null; method?: string | null };
type Unit = "ml" | "oz";

/** The amounts of the people still ticked. */
export const pickKeys = (x: Record<number, number | null>, ids: number[]) => Object.fromEntries(ids.filter((id) => x[id] !== undefined).map((id) => [id, x[id]]));

export function useDrankUnit() {
  // Starts as the water fields' unit on this device, then remembered on its own.
  const [water] = usePref<WaterUnit>("waterUnit", "g");
  const [picked, setUnit] = usePref<Unit | null>("drankUnit", null);
  const unit: Unit = picked ?? (water === "oz" ? "oz" : "ml");
  return { unit, setUnit, /** An amount someone gave, as given. */ exact: (ml: number) => (unit === "oz" ? `${Math.round((ml / ML_PER_FL_OZ) * 10) / 10} oz` : `${Math.round(ml)} ml`), say: (ml: number) => (unit === "oz" ? `${Math.round(ml / ML_PER_FL_OZ)} oz` : `${Math.round(ml / 5) * 5} ml`) };
}

/** What nobody had, in ml: said only once it's more than the last sips. */
function leftOver(made: number | null, parts: (number | null)[]) {
  if (made == null) return 0;
  const rest = made * (1 - drankShares(parts, made).reduce((a, x) => a + x, 0));
  return rest >= Math.max(15, made * 0.03) ? rest : 0;
}

const UnitSwitch = ({ unit, onUnit }: { unit: Unit; onUnit: (u: Unit) => void }) => (
  <Seg label="Units for how much was drunk" value={unit} onChange={onUnit} options={[["ml", "ml"], ["oz", "oz"]]} />
);

function MlInput({ id, unit, value, onChange }: { id: string; unit: Unit; value: number | null; onChange: (ml: number | null) => void }) {
  const per = unit === "oz" ? ML_PER_FL_OZ : 1;
  return (
    <div className="with-suffix">
      <NumInput id={id} value={value == null ? null : value / per} decimals={unit === "oz" ? 1 : 0} min={1 / per} max={5000 / per}
        onChange={(n) => onChange(n == null ? null : Math.round(n * per * 10) / 10)} />
      <span className="suffix">{unit}</span>
    </div>
  );
}

/** Your own part of a brew. `shared`: others drank it too, so left empty means an even share. */
export function DrankField({ idPrefix, brew, value, onChange, shared = false, others = 0 }: {
  idPrefix: string; brew: Sized; value: number | null; onChange: (ml: number | null) => void; shared?: boolean; /** What the others said they had, in ml. */ others?: number;
}) {
  const { settings } = useData();
  const vocab = useVocab();
  const { unit, setUnit, say } = useDrankUnit();
  const asks = settings.largeBrewG != null && (shared || (brew.waterG != null && brew.waterG >= settings.largeBrewG));
  if (!asks && value == null) return null;
  const id = `${idPrefix}-drank`, made = beverageMl(brew, vocab.caffeine), rest = shared ? 0 : leftOver(made, [value]);
  return (
    <div className="field" data-testid="drank">
      <div className="label-row"><label htmlFor={id}>How much did you drink?</label><UnitSwitch unit={unit} onUnit={setUnit} /></div>
      <MlInput id={id} unit={unit} value={value} onChange={onChange} />
      <div className="hint">{made != null && value != null && value + others > made + 1 ? `${others > 0 ? `With the ${say(others)} the others had, that's` : "That's"} more than this brew makes (about ${say(made)}), so ${shared ? "everyone's part is scaled down to fit" : "it counts as all of it"}.`
        : `${made != null ? `This brew makes about ${say(made)}${rest ? `, so about ${say(rest)} wasn't drunk` : ""}. ` : ""}Leave it empty if ${shared ? "you shared it evenly" : "you drank it all"}. It's for your caffeine estimate.`}</div>
    </div>
  );
}

/** The brewer's form: how much each person ticked in "Who drank this?" had, yours included (whoever poured knows). Alone: DrankField. */
export function DrankAmounts({ idPrefix, brew, self, mine, onMine, drinkers, theirs, onTheirs, guests, guestMl, onGuestMl }: {
  idPrefix: string; brew: Sized; /** false: you didn't drink it. */ self: boolean; mine: number | null; onMine: (ml: number | null) => void;
  drinkers: number[]; theirs: Record<number, number | null>; onTheirs: (x: Record<number, number | null>) => void;
  guests: number; /** All the guests together. */ guestMl: number | null; onGuestMl: (ml: number | null) => void;
}) {
  const { settings } = useData();
  const { me } = useMe();
  const vocab = useVocab();
  const { unit, setUnit, say } = useDrankUnit();
  if (!drinkers.length && !guests) return self ? <div className="group drank-alone"><DrankField idPrefix={idPrefix} brew={brew} value={mine} onChange={onMine} /></div> : null;
  const said = [...(self ? [mine] : []), ...drinkers.map((id) => theirs[id] ?? null), ...Array<number | null>(guests).fill(guestMl == null ? null : guestMl / guests)], total = said.reduce<number>((a, x) => a + (x ?? 0), 0);
  if (settings.largeBrewG == null && !total) return null;
  const made = beverageMl(brew, vocab.caffeine), rest = leftOver(made, said);
  // Real numbers in the boxes, to start from and adjust (rounded down, so they never come to more than the brew).
  const splitEvenly = () => {
    const each = Math.floor(made! / said.length);
    if (self) onMine(each);
    onTheirs({ ...theirs, ...Object.fromEntries(drinkers.map((id) => [id, each])) });
    if (guests) onGuestMl(each * guests);
  };
  const name = (id: number) => me.household?.find((u) => u.id === id)?.name ?? "Someone";
  // One amount to give: nothing to split.
  const only = self || drinkers.length + (guests ? 1 : 0) > 1 ? null : drinkers.length ? name(drinkers[0]) : guests === 1 ? "the guest" : "the guests";
  return (
    <div className="group" role="group" aria-labelledby={`${idPrefix}-drank-title`} aria-describedby={`${idPrefix}-drank-hint`} data-testid="drank">
      <div className="drank-head"><span id={`${idPrefix}-drank-title`}>How much did {only ?? "each"} drink?</span><UnitSwitch unit={unit} onUnit={setUnit} /></div>
      {self && <Field label="You" htmlFor={`${idPrefix}-drank`}><MlInput id={`${idPrefix}-drank`} unit={unit} value={mine} onChange={onMine} /></Field>}
      {drinkers.map((id) => <Field key={id} label={name(id)} htmlFor={`${idPrefix}-drank-${id}`}>
        <MlInput id={`${idPrefix}-drank-${id}`} unit={unit} value={theirs[id] ?? null} onChange={(ml) => onTheirs({ ...theirs, [id]: ml })} /></Field>)}
      {guests > 0 && <Field label={guests === 1 ? "Guest" : `${guests} guests together`} htmlFor={`${idPrefix}-drank-guests`}><MlInput id={`${idPrefix}-drank-guests`} unit={unit} value={guestMl} onChange={onGuestMl} /></Field>}
      {made != null && !only && <div className="drank-even"><button type="button" className="link" data-testid="drank-even" onClick={splitEvenly}>Split evenly</button></div>}
      <p className="hint" id={`${idPrefix}-drank-hint`} data-testid="drank-hint">{made != null && total > made + 1 ? `That's more than this brew makes (about ${say(made)}), so the amounts are scaled down to it.`
        : `${made != null ? `This brew makes about ${say(made)}${rest ? `, so about ${say(rest)} wasn't drunk` : total && !only ? `; these come to ${say(total)}` : ""}. ` : ""}Empty means ${only ? "all of it" : "an even share"}.${self || drinkers.length ? ` It's for caffeine estimates${drinkers.length ? `, and ${only ?? "each person"} can change their own` : ""}.` : ""}`}</p>
    </div>
  );
}

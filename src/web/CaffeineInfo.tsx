import { useState } from "react";
import { FullScreen, InfoIcon, useVocab } from "./ui";

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;
const title = "How caffeine is estimated";

export function CaffeineInfo({ forLimit = false }: { forLimit?: boolean }) {
  const [open, setOpen] = useState(false);
  const model = useVocab().caffeine;
  return <>
    <button type="button" className="info-btn caffeine-info" aria-label={title} title={title} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <InfoIcon />
    </button>
    {open && model && <FullScreen title={title} onClose={() => setOpen(false)}>
      <div className="stack">
        {forLimit && <p>Your daily limit is a personal reference. It sets the dashed line in Insights and the limit shown beside today’s estimate.</p>}
        <p>Brewlab multiplies the dry coffee dose by the estimated caffeine per gram and the fraction that ends up in the cup.</p>
        <section className="card stack">
          <h3>Dose and coffee</h3>
          <p>The model uses {model.species.map((s) => `${s.mgPerGram} mg/g for ${s.label}`).join(", ")}, and {model.decafMgPerGram} mg/g for decaf. Other or unknown species use {model.unknownMgPerGram} mg/g, the Arabica value.</p>
          {model.varieties?.length ? <p>Some varieties are measured apart from their species: {model.varieties.map((v) => `${v.label} ${v.mgPerGram} mg/g`).join(", ")}. Set the bag's <strong>Variety</strong> (or a blend component's) to use it.</p> : null}
          <p>Set <strong>Decaffeination</strong> on the linked bag or on individual blend components. Brewlab also recognizes decaf and half-caf in older descriptions. Half-caf averages regular and decaf. The model weights blend components by their shares and splits any remaining percentage evenly among components without a share.</p>
        </section>
        <section className="card stack">
          <h3>Brewing method</h3>
          {(() => { const { espresso, other } = model.extraction; return <>
          <p>For espresso, Brewlab starts with {percent(espresso.base)} of the caffeine in the grounds at a 1:{espresso.baseRatio} dose-to-yield ratio. Yield is the weight of the shot in the cup. Each extra gram of yield per gram of coffee adds {Math.round(espresso.perRatio * 100)} percentage points, and each gram less subtracts the same amount. The model keeps that fraction between {percent(espresso.min)} and {percent(espresso.max)} and uses 1:{espresso.baseRatio} if yield is missing.</p>
          <p>For other methods, the model uses {percent(other)} extraction. A 20 g filter brew of unknown species comes to about {Math.round(20 * model.unknownMgPerGram * other)} mg.</p>
          </>; })()}
        </section>
        <section className="card stack">
          <h3>Your share and daily totals</h3>
          <p>A shared brew is split evenly among the people marked in <strong>Who drank this?</strong> For a large or shared brew, set <strong>How much did you drink?</strong> if you had only part of it. Insights adds up each person’s share of logged brews using the server’s configured timezone. Week and month bars show a daily average, including days with no logged brews.</p>
          {!forLimit && <p>The dashed line is the selected person’s daily limit, which they can set in Brewing settings.</p>}
        </section>
        <p className="muted small">Actual caffeine varies with the coffee and how it was brewed. The chart covers coffee logged in Brewlab and drinks you add. Sources: {model.sources.map((url, i) => <span key={url}>{i ? " · " : ""}<a href={url} target="_blank" rel="noreferrer">{new URL(url).hostname}</a></span>)}</p>
      </div>
    </FullScreen>}
  </>;
}

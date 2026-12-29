/** What a duplicate is called: "Ode (Copy)", or "Ode (Copy 2)" when that's taken. A copy of a copy is numbered, not "(Copy) (Copy)". */
export function copyName(name: string, taken: string[]): string {
  const base = name.replace(/ \(Copy(?: \d+)?\)$/, ""), used = new Set(taken.map((x) => x.toLowerCase()));
  for (let n = 1; ; n++) {
    const to = `${base} (Copy${n > 1 ? ` ${n}` : ""})`;
    if (!used.has(to.toLowerCase())) return to;
  }
}

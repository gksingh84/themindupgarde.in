/**
 * Proportionally scales a count map to sum to an exact integer targetTotal
 * using largest-remainder (Hamilton) apportionment.
 */
export function scaleCountMapToTotal(
  map: Record<string, number> | undefined | null,
  targetTotal: number
): Record<string, number> {
  if (!map || typeof map !== 'object') return {};
  const entries = Object.entries(map)
    .map(([k, v]) => [k, Math.max(0, Number(v || 0))] as [string, number])
    .filter(([, v]) => v > 0);

  if (entries.length === 0 || targetTotal <= 0) return {};

  const currentSum = entries.reduce((s, [, v]) => s + v, 0);
  if (currentSum <= 0) return {};
  if (currentSum === targetTotal) {
    return Object.fromEntries(entries);
  }

  const exact = entries.map(([k, v]) => {
    const raw = (v / currentSum) * targetTotal;
    const floored = Math.floor(raw);
    return { key: k, floored, remainder: raw - floored };
  });

  let remainderUnits = targetTotal - exact.reduce((s, e) => s + e.floored, 0);
  exact.sort((a, b) => b.remainder - a.remainder);

  const result: Record<string, number> = {};
  for (const item of exact) {
    let val = item.floored;
    if (remainderUnits > 0) {
      val += 1;
      remainderUnits--;
    }
    if (val > 0) {
      result[item.key] = val;
    }
  }
  return result;
}

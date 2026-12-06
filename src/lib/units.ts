/**
 * Units that are the same measure at another scale, and how many of each make
 * the unit they are shown in: a refinery yields cSCU, a hangar holds SCU, and
 * 100 cSCU make one SCU. The inventory shows both in SCU, so a resource is one
 * card whatever unit its lots were counted in — as on the web.
 */
const SCALED_UNITS: Record<string, { unit: string; perUnit: number }> = {
  scu: { unit: "SCU", perUnit: 1 },
  cscu: { unit: "SCU", perUnit: 100 },
};

export type DisplayUnit = {
  /** The unit shown, when there is one. */
  unit?: string;
  /** How many of the stored unit make one of the shown unit. */
  perUnit: number;
};

/** Clears float noise: 7.000000000000001 is 7. */
export function roundQty(value: number) {
  return Math.round(value * 1e10) / 1e10;
}

/** The unit a quantity stored in `unit` is shown in. */
export function displayUnit(unit?: string | null): DisplayUnit {
  const trimmed = unit?.trim();
  if (!trimmed) return { perUnit: 1 };
  return SCALED_UNITS[trimmed.toLowerCase()] ?? { unit: trimmed, perUnit: 1 };
}

/** A quantity stored in `unit`, in the unit it is shown in. */
export function toDisplayQty(quantity: number, unit?: string | null): number {
  return roundQty(quantity / displayUnit(unit).perUnit);
}

/** A quantity typed in the shown unit, back in the stored `unit`. */
export function fromDisplayQty(quantity: number, unit?: string | null): number {
  return roundQty(quantity * displayUnit(unit).perUnit);
}

/**
 * How many of each make one SCU, the game's volumes included: an object's
 * tooltip gives its volume in µSCU. Only for converting, not for showing — a
 * lot counted in µSCU stays shown in µSCU, being far too small for SCU.
 */
const SCU_SCALES: Record<string, number> = {
  scu: 1,
  cscu: 100,
  // The game's micro sign, the Greek mu that looks the same, and a plain u.
  µscu: 1_000_000,
  μscu: 1_000_000,
  uscu: 1_000_000,
};

/**
 * A quantity counted in `from`, in `to`: when both are the same unit, or the
 * same measure at another scale (SCU, cSCU, µSCU). `undefined` otherwise.
 */
export function convertQty(
  quantity: number,
  from?: string | null,
  to?: string | null,
): number | undefined {
  const source = (from?.trim() ?? "").toLowerCase();
  const target = (to?.trim() ?? "").toLowerCase();
  if (source === target) return quantity;
  const sourceScale = SCU_SCALES[source];
  const targetScale = SCU_SCALES[target];
  if (sourceScale === undefined || targetScale === undefined) return undefined;
  return roundQty((quantity / sourceScale) * targetScale);
}

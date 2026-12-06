/**
 * Item tooltips read from a capture, on their way to the bulk add: the
 * capture is read in the search palette, a window of its own, and the main
 * window only takes a route (see `openMainRoute`), so the lots travel in it —
 * as a refinery work order does (`refinery-work-order.ts`).
 */

import {
  TOOLTIP_UNITS,
  type TooltipLot,
  type TooltipParseResult,
} from "@/lib/item-tooltip";

/** Search parameter carrying a captured tooltip to the bulk add. */
export const TOOLTIP_PARAM = "tooltip";

/** A lot read from a tooltip, as the bulk add receives it. */
export type TooltipImportLot = Pick<
  TooltipLot,
  "name" | "quality" | "quantity" | "unit" | "raw"
>;

/** The route that opens the bulk add with the lots of a captured tooltip. */
export function tooltipImportRoute(result: TooltipParseResult): string {
  const lots: TooltipImportLot[] = result.lots.map(
    ({ name, quality, quantity, unit, raw }) => ({
      name,
      quality,
      quantity,
      unit,
      raw,
    }),
  );
  const params = new URLSearchParams({
    [TOOLTIP_PARAM]: JSON.stringify(lots),
  });
  return `/inventory/quick-add?${params}`;
}

/** The lots a bulk-add route carries, or `null` when it holds none. */
export function readTooltipImport(
  raw: string | null,
): TooltipImportLot[] | null {
  if (!raw) return null;
  try {
    const payload = JSON.parse(raw) as unknown;
    if (!Array.isArray(payload)) return null;
    const lots = payload.flatMap((lot): TooltipImportLot[] => {
      // A lot whose name OCR lost still counts when its quantity was read.
      if (
        typeof lot?.name !== "string" ||
        (!lot.name.trim() && typeof lot.quantity !== "number")
      ) {
        return [];
      }
      const number = (value: unknown) =>
        typeof value === "number" && Number.isFinite(value) ? value : undefined;
      return [
        {
          name: lot.name,
          quality: number(lot.quality),
          quantity: number(lot.quantity),
          unit: TOOLTIP_UNITS.includes(lot.unit) ? lot.unit : undefined,
          raw: typeof lot.raw === "string" ? lot.raw : lot.name,
        },
      ];
    });
    return lots.length > 0 ? lots : null;
  } catch {
    return null;
  }
}

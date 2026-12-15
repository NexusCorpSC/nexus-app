import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import type {
  BlueprintCraftedStat,
  BlueprintQualityModifier,
  BlueprintRecipe,
} from "@/types/nexus";
import {
  QUALITY_MAX,
  QUALITY_PRESETS,
  betterWhen,
  clampQuality,
  combineEffects,
  componentMinQuality,
  craftedStatValue,
  deltaTone,
  effectTone,
  modifierAt,
  percentDelta,
  presetQuality,
  statTone,
  type DeltaTone,
  type QualityPreset,
} from "@/lib/blueprint-quality";
import { Card, SectionTitle } from "@/components/ui";
import { cn } from "@/lib/utils";

const TONE_CLASS: Record<DeltaTone, string> = {
  better: "text-emerald-300",
  worse: "text-red-300",
  neutral: "text-nexus-dim",
};

function useNumber() {
  const locale = useLocale();
  return useMemo(() => {
    const format = (min: number, max: number) =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: min,
        maximumFractionDigits: max,
      });
    const byDigits = [0, 1, 2, 3, 5].map((digits) => format(0, digits));
    const fixed2 = format(2, 2);
    const fixed3 = format(3, 3);
    return {
      /** A stat value: fewer decimals as it grows. */
      value(value: number) {
        const abs = Math.abs(value);
        const index = abs >= 1000 ? 0 : abs >= 100 ? 1 : abs >= 1 ? 2 : 4;
        return byDigits[index].format(value);
      },
      /** A curve multiplier: ×0.925, ×1.2. */
      ratio: (value: number) => byDigits[3].format(value),
      percent: (value: number) => fixed2.format(value),
      multiplier: (value: number) => fixed3.format(value),
    };
  }, [locale]);
}

/**
 * The material quality simulator of a blueprint, as on the site: a slider
 * per slot, what each quality does to the item's properties, and the crafted
 * item's stats before and after. The maths live in `lib/blueprint-quality`,
 * shared word for word with Nexus Tools.
 */
export function BlueprintQualitySimulator({
  recipe,
}: {
  recipe: BlueprintRecipe;
}) {
  const t = useTranslations("Blueprints.quality");
  const number = useNumber();
  const components = recipe.components;
  const [options, setOptions] = useState<number[]>(() =>
    components.map(() => 0),
  );
  const [qualities, setQualities] = useState<number[]>(() =>
    components.map((component) => presetQuality("base", component)),
  );

  const effects = useMemo(
    () => combineEffects(components, qualities),
    [components, qualities],
  );

  // The game's labels (English) stand in for a property no file translates.
  const translated = (path: string) =>
    t.has(path as never) ? t(path as never) : undefined;
  const label = (key: string, fallback: string) =>
    translated(`props.${key}`) ?? fallback;
  const statLabel = (stat: BlueprintCraftedStat) =>
    translated(`stats.${stat.id}`) ?? stat.id;
  // "Burst #2": two modes sharing a name, numbered by the import.
  const modeLabel = (group: string) => {
    const [, name = group, rank] = /^(.*?)(?: ?#(\d+))?$/.exec(group) ?? [];
    const label = (name && translated(`modes.${name}`)) || name;
    return rank ? `${label} #${rank}`.trim() : label;
  };

  const setQuality = (index: number, value: number, optionIndex?: number) =>
    setQualities((current) =>
      current.map((quality, i) =>
        i === index
          ? Math.max(
              componentMinQuality(components[i], optionIndex ?? options[i]),
              clampQuality(value),
            )
          : quality,
      ),
    );

  const applyPreset = (preset: QualityPreset) =>
    setQualities(
      components.map((component, index) =>
        presetQuality(preset, component, options[index]),
      ),
    );

  const stats = recipe.craftedStats ?? [];
  const covered = new Set(stats.flatMap((stat) => stat.keys));
  const uncovered = [...effects.values()].filter(
    (effect) => !covered.has(effect.key),
  );
  const groups = [...new Set(stats.map((stat) => stat.group ?? ""))];

  const deltaCell = (delta: number | null, tone: DeltaTone) => (
    <td
      className={cn(
        "py-1.5 pl-3 text-right font-mono text-[11px] whitespace-nowrap tabular-nums",
        TONE_CLASS[tone],
      )}
    >
      {delta === null || Math.abs(delta) < 0.005
        ? "—"
        : `${delta > 0 ? "+" : ""}${number.percent(delta)} %`}
    </td>
  );

  return (
    <Card className="p-5">
      <SectionTitle>{t("title")}</SectionTitle>
      <p className="-mt-1 mb-3 text-xs text-nexus-muted">{t("intro")}</p>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="text-[10.5px] font-semibold tracking-wider text-nexus-dim uppercase">
          {t("presets")}
        </span>
        {QUALITY_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => applyPreset(preset)}
            className="rounded-sm border border-nexus-accent/20 px-2.5 py-1 text-xs text-nexus-white hover:border-nexus-accent/60"
          >
            {t(`preset.${preset}`)}
          </button>
        ))}
      </div>

      {stats.length > 0 || uncovered.length > 0 ? (
        <div className="mb-4 overflow-x-auto rounded-sm border border-nexus-accent/12">
          <table className="w-full text-xs">
            <caption className="bg-nexus-deep/60 px-3 py-2 text-left text-[10.5px] font-semibold tracking-wider text-nexus-muted uppercase">
              {t("productStats")}
            </caption>
            <thead className="text-[11px] text-nexus-dim">
              <tr className="border-b border-nexus-accent/12">
                <th className="px-3 py-1.5 text-left font-medium">
                  {t("stat")}
                </th>
                <th className="py-1.5 pl-3 text-right font-medium">
                  {t("base")}
                </th>
                <th className="py-1.5 pl-3 text-right font-medium">
                  {t("modified")}
                </th>
                <th className="py-1.5 pr-3 pl-3 text-right font-medium">
                  {t("delta")}
                </th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group || "-"} className="[&>tr>td:last-child]:pr-3">
                {group ? (
                  <tr>
                    <th
                      colSpan={4}
                      className="px-3 pt-3 pb-1 text-left text-[11px] font-semibold text-amber-300"
                    >
                      {modeLabel(group)}
                    </th>
                  </tr>
                ) : null}
                {stats
                  .filter((stat) => (stat.group ?? "") === group)
                  .map((stat) => {
                    const value = craftedStatValue(stat, effects);
                    const unit = stat.unit ? ` ${stat.unit}` : "";
                    const tone = statTone(stat, effects);
                    return (
                      <tr key={`${stat.group}-${stat.id}`}>
                        <td className="px-3 py-1.5 text-nexus-muted">
                          {statLabel(stat)}
                        </td>
                        <td className="py-1.5 pl-3 text-right font-mono whitespace-nowrap text-nexus-dim tabular-nums">
                          {number.value(stat.value)}
                          {unit}
                        </td>
                        <td
                          className={cn(
                            "py-1.5 pl-3 text-right font-mono font-semibold whitespace-nowrap tabular-nums",
                            tone === "neutral"
                              ? "text-nexus-white"
                              : TONE_CLASS[tone],
                          )}
                        >
                          {number.value(value)}
                          {unit}
                        </td>
                        {deltaCell(percentDelta(stat.value, value), tone)}
                      </tr>
                    );
                  })}
              </tbody>
            ))}
            {uncovered.length > 0 ? (
              <tbody className="[&>tr>td:last-child]:pr-3">
                {stats.length > 0 ? (
                  <tr>
                    <th
                      colSpan={4}
                      className="px-3 pt-3 pb-1 text-left text-[11px] font-semibold text-amber-300"
                    >
                      {t("otherEffects")}
                    </th>
                  </tr>
                ) : null}
                {uncovered.map((effect) => {
                  const tone = effectTone(effect);
                  return (
                    <tr key={effect.key}>
                      <td className="px-3 py-1.5 text-nexus-muted">
                        {label(effect.key, effect.label)}
                      </td>
                      <td className="py-1.5 pl-3 text-right text-nexus-dim">
                        —
                      </td>
                      <td
                        className={cn(
                          "py-1.5 pl-3 text-right font-mono font-semibold whitespace-nowrap tabular-nums",
                          tone === "neutral"
                            ? "text-nexus-white"
                            : TONE_CLASS[tone],
                        )}
                      >
                        {effect.mode === "additive"
                          ? `${effect.value > 0 ? "+" : ""}${effect.value}`
                          : `×${number.multiplier(effect.value)}`}
                      </td>
                      {deltaCell(
                        effect.mode === "additive"
                          ? null
                          : (effect.value - 1) * 100,
                        tone,
                      )}
                    </tr>
                  );
                })}
              </tbody>
            ) : null}
          </table>
          <p className="border-t border-nexus-accent/10 px-3 py-2 text-[11px] text-nexus-dim">
            {uncovered.length > 0 ? `${t("noBaseValue")} ` : ""}
            {t("combineNote")}
          </p>
        </div>
      ) : null}

      <ul className="space-y-3">
        {components.map((component, index) => {
          const option =
            component.options[options[index]] ?? component.options[0];
          const min = componentMinQuality(component, options[index]);
          const quality = qualities[index];
          return (
            <li
              key={`${component.name}-${index}`}
              className="rounded-sm border border-nexus-accent/12 bg-nexus-deep/40 p-3.5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-semibold text-nexus-accent">
                  {component.name}
                </p>
                {option ? (
                  <span className="font-mono text-[11px] text-nexus-dim">
                    {number.value(option.quantity)}{" "}
                    {option.unit === "unit" ? t("units") : "SCU"}
                  </span>
                ) : null}
              </div>
              {component.options.length > 1 ? (
                <label className="mt-1 flex items-center gap-2 text-xs">
                  <span className="text-nexus-dim">{t("material")}</span>
                  <select
                    value={options[index]}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      setOptions((current) =>
                        current.map((value, i) => (i === index ? next : value)),
                      );
                      setQuality(index, quality, next);
                    }}
                    className="rounded-sm border border-nexus-accent/20 bg-nexus-deep px-2 py-1 text-nexus-white"
                  >
                    {component.options.map((candidate, i) => (
                      <option key={`${candidate.name}-${i}`} value={i}>
                        {candidate.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="mt-0.5 text-xs text-nexus-white">
                  {option?.name}
                </p>
              )}

              {component.modifiers?.length ? (
                <>
                  <div className="mt-3 flex items-center gap-3">
                    <span className="text-[10.5px] tracking-wider text-nexus-dim uppercase">
                      {t("quality")}
                    </span>
                    <input
                      type="range"
                      min={min}
                      max={QUALITY_MAX}
                      step={1}
                      value={quality}
                      onChange={(event) =>
                        setQuality(index, Number(event.target.value))
                      }
                      aria-label={t("qualityOf", { slot: component.name })}
                      className="h-1.5 flex-1 cursor-pointer accent-sky-400"
                    />
                    <input
                      type="number"
                      min={min}
                      max={QUALITY_MAX}
                      value={quality}
                      onChange={(event) =>
                        setQuality(index, Number(event.target.value))
                      }
                      aria-label={t("qualityOf", { slot: component.name })}
                      className="w-16 rounded-sm border border-nexus-accent/20 bg-nexus-deep px-2 py-1 text-right font-mono text-xs text-nexus-white tabular-nums"
                    />
                  </div>
                  <ul className="mt-2 divide-y divide-nexus-accent/8 border-t border-nexus-accent/10">
                    {component.modifiers.map((modifier) => (
                      <ModifierRow
                        key={modifier.key}
                        modifier={modifier}
                        quality={quality}
                        label={label(modifier.key, modifier.label)}
                      />
                    ))}
                  </ul>
                </>
              ) : (
                <p className="mt-2 text-[11px] text-nexus-dim">
                  {t("noEffect")}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function ModifierRow({
  modifier,
  quality,
  label,
}: {
  modifier: BlueprintQualityModifier;
  quality: number;
  label: string;
}) {
  const t = useTranslations("Blueprints.quality");
  const number = useNumber();
  const value = modifierAt(modifier, quality);
  const additive = modifier.mode === "additive";
  const tone = deltaTone(betterWhen(modifier), additive ? value : value - 1);
  const first = modifier.segments[0];
  const last = modifier.segments[modifier.segments.length - 1];
  const range = additive
    ? modifier.segments
        .map(
          (segment) =>
            `${segment.from}–${segment.to} → ${segment.start > 0 ? "+" : ""}${segment.start}`,
        )
        .join(" · ")
    : t("rangeHint", {
        from: first.from,
        to: last.to,
        start: number.ratio(first.start),
        end: number.ratio(last.end),
      });
  return (
    <li className="py-1.5">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-nexus-muted">{label}</span>
        <span className="flex items-baseline gap-3 font-mono tabular-nums">
          <span className="text-[11px] text-nexus-dim">
            {additive
              ? `${value > 0 ? "+" : ""}${value}`
              : `×${number.multiplier(value)}`}
          </span>
          {!additive ? (
            <span className={cn("font-semibold", TONE_CLASS[tone])}>
              {Math.abs(value - 1) < 0.00005
                ? "—"
                : `${value > 1 ? "+" : ""}${number.percent((value - 1) * 100)} %`}
            </span>
          ) : null}
        </span>
      </div>
      <p className="mt-0.5 text-[10.5px] text-nexus-dim">{range}</p>
    </li>
  );
}

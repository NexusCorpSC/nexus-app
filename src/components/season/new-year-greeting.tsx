import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { LampIcon } from "@/components/season/lamp-icon";
import { YearDials } from "@/components/season/year-dials";
import { useNewYearClock } from "@/hooks/use-new-year-clock";

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * The top of the home page in the new year dress: the year on its dials, the
 * time left before midnight, then the wishes instead of the greeting.
 */
export function NewYearGreeting({
  name,
  greeting,
  children,
}: {
  name: string | null;
  greeting: string;
  children: ReactNode;
}) {
  const t = useTranslations("Home.season");
  const { year, begun, left } = useNewYearClock();
  const wishes = name
    ? t("wishesTo", { year: String(year), name })
    : t("wishes", { year: String(year) });

  return (
    <div className="flex items-center gap-5 pt-4">
      <YearDials year={year} begun={begun} className="shrink-0 gap-1.5 [&>svg]:w-14" />
      <div>
        <h1 className="nexus-title font-display text-[30px] leading-tight font-bold text-nexus-white">
          {begun ? wishes : greeting}
        </h1>
        {left ? (
          <p
            role="timer"
            className="mt-1 flex items-center gap-1.5 font-display text-sm font-semibold text-nexus-accent-2 tabular-nums"
          >
            <LampIcon className="size-4" />
            {t("countdown", {
              year: String(year + 1),
              hours: pad(left.hours),
              minutes: pad(left.minutes),
              seconds: pad(left.seconds),
            })}
          </p>
        ) : null}
        {children}
      </div>
    </div>
  );
}

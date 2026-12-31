import { NavLink } from "react-router-dom";
import { useTranslations } from "use-intl";
import { LampIcon } from "@/components/season/lamp-icon";
import { useDocumentTheme } from "@/hooks/use-document-theme";
import { MANUFACTURER_NAMES } from "@/lib/themes";

/**
 * On the rail, the manufacturer whose colours the interface wears, while it
 * is not Nexus's own, or the lamp of the new year. A click opens Settings › Appearance.
 */
export function RailThemeChip() {
  const t = useTranslations("SettingsAppearance");
  const theme = useDocumentTheme();
  if (theme === "nexus") return null;
  if (theme === "luminalia") {
    return (
      <NavLink
        to="/settings?section=appearance"
        title={t("seasonChip")}
        aria-label={t("seasonChip")}
        className="flex size-8 items-center justify-center rounded-nexus-sm text-nexus-accent-2 transition-colors hover:bg-nexus-accent/10"
      >
        <LampIcon className="size-5" />
      </NavLink>
    );
  }
  const name = MANUFACTURER_NAMES[theme];
  return (
    <NavLink
      to="/settings?section=appearance"
      title={t("chip", { maker: name })}
      aria-label={t("chip", { maker: name })}
      className="nexus-label w-[54px] !tracking-[0.08em] truncate rounded-nexus-sm border border-nexus-accent/40 px-1 py-1 text-center text-[9px] font-semibold text-nexus-accent transition-colors hover:bg-nexus-accent/10"
    >
      {name.split(" ")[0]}
    </NavLink>
  );
}

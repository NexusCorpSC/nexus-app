import { useEffect, useState } from "react";
import { DEFAULT_THEME, isThemeId, type ThemeId } from "@/lib/themes";

function read(): ThemeId {
  const theme = document.documentElement.dataset.theme;
  return isThemeId(theme) ? theme : DEFAULT_THEME;
}

/** The theme on this window's document, kept in step with it. */
export function useDocumentTheme(): ThemeId {
  const [theme, setTheme] = useState<ThemeId>(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(read()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    setTheme(read());
    return () => observer.disconnect();
  }, []);
  return theme;
}

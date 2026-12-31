import nexusLogo from "@/assets/nexus-logo.png";
import seasonLogo from "@/assets/season/logo.png";
import { useDocumentTheme } from "@/hooks/use-document-theme";

/** The Nexus logo, with its lamp while the interface wears the new year. */
export function NexusLogo({ className }: { className?: string }) {
  const theme = useDocumentTheme();
  return (
    <img
      src={theme === "luminalia" ? seasonLogo : nexusLogo}
      alt=""
      className={className}
    />
  );
}

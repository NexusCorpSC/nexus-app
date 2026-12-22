/** The leader's word to the squad, and the raid's: read by all, written by those who command. */
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import { BellRing, Check, Megaphone, Pencil, Send } from "lucide-react";
import { ANNOUNCEMENTS_MAX_LENGTH } from "@/types/nexus";
import { cn } from "@/lib/utils";
import { OverlayButton, SURFACE } from "@/components/squad/overlay-ui";

/**
 * Text until someone writes it: a field with nothing in it is noise over a game.
 *
 * Sent on a gesture, never as it is typed. Every write reaches every overlay of
 * the squad — or of the raid — as a notification, so a text committed each
 * time the typing paused arrived as a string of toasts, «RDV», «RDV Grim»,
 * «RDV Grim Hex», before the sentence was even finished. Entrée or « Envoyer »
 * sends, Maj+Entrée goes to the line, Échap or « Annuler » drops the draft.
 *
 * Once sent, « Renvoyer » sends the same words again: the server stamps every
 * send, so everybody gets the notification a second time — for whoever was
 * looking elsewhere the first.
 */
export function Announcement({
  value,
  editable,
  onCommit,
  placeholder,
  icon,
  compact = false,
}: {
  value: string;
  editable: boolean;
  onCommit: (value: string) => void;
  placeholder: string;
  icon?: React.ReactNode;
  /** A squad's line on the raid board: smaller, and kept to two lines. */
  compact?: boolean;
}) {
  const t = useTranslations("Squad");
  /** `null` while nobody is writing. */
  const [draft, setDraft] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    if (!resent) return;
    const timer = setTimeout(() => setResent(false), 1_500);
    return () => clearTimeout(timer);
  }, [resent]);

  const size = compact ? "text-[10.5px]" : "text-[11.5px]";

  if (draft !== null && editable) {
    const cancel = () => setDraft(null);
    const send = () => {
      setDraft(null);
      // Unchanged is not a send: « Renvoyer » is there for that, on purpose.
      if (draft !== value) onCommit(draft);
    };

    return (
      <form
        className="flex shrink-0 flex-col gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <textarea
          aria-label={placeholder}
          value={draft}
          maxLength={ANNOUNCEMENTS_MAX_LENGTH}
          rows={2}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              send();
            }
            if (event.key === "Escape") {
              // The draft, not the window: the page closes on Échap otherwise.
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          }}
          placeholder={placeholder}
          className={cn(
            "resize-none rounded px-2 py-1 leading-relaxed",
            size,
            SURFACE,
            "text-nexus-soft placeholder:text-nexus-accent/40",
          )}
        />

        <div className="flex items-center justify-end gap-1">
          <OverlayButton type="button" onClick={cancel}>
            {t("cancel")}
          </OverlayButton>
          <OverlayButton type="submit" title={t("announcement.sendHint")}>
            <Send className="size-3.5" />
            {t("announcement.send")}
          </OverlayButton>
        </div>
      </form>
    );
  }

  if (!value && !editable) return null;

  const body = (
    <>
      {icon ?? (
        <Megaphone className="mt-0.5 size-3 shrink-0 text-nexus-accent/55" />
      )}
      <span
        className={cn(
          "min-w-0 flex-1 whitespace-pre-wrap text-left leading-relaxed",
          size,
          compact && "line-clamp-2",
          value ? "text-nexus-soft" : "text-nexus-accent/40",
        )}
      >
        {value || placeholder}
      </span>
    </>
  );

  if (!editable) {
    return (
      <div
        title={compact ? value : undefined}
        className="nexus-ov-banner flex shrink-0 items-start gap-1.5 px-1 py-0.5"
      >
        {body}
      </div>
    );
  }

  return (
    <div className="nexus-ov-banner flex shrink-0 items-start gap-0.5">
      <button
        type="button"
        title={
          value ? t("announcement.clickToEdit", { text: value }) : placeholder
        }
        onClick={() => setDraft(value)}
        className="flex min-w-0 flex-1 items-start gap-1.5 rounded px-1 py-0.5 text-left transition hover:bg-nexus-accent/10"
      >
        {body}
        <Pencil className="mt-0.5 size-3 shrink-0 text-nexus-accent/40" />
      </button>

      {value.trim() ? (
        <button
          type="button"
          title={t("announcement.resend")}
          onClick={() => {
            onCommit(value);
            setResent(true);
          }}
          className="nexus-ov-icon flex size-5 shrink-0 items-center justify-center rounded text-nexus-accent/60 transition hover:bg-nexus-accent/15 hover:text-nexus-bright"
        >
          <span className="sr-only">{t("announcement.resend")}</span>
          {resent ? (
            <Check className="size-3 text-emerald-300" />
          ) : (
            <BellRing className="size-3" />
          )}
        </button>
      ) : null}
    </div>
  );
}

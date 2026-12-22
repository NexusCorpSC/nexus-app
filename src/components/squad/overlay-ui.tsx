/** The small pieces every part of the squad overlay is made of. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "use-intl";
import { ArrowLeft, Check, Copy, X } from "lucide-react";
import { useSquad } from "@/hooks/use-squad";
import {
  POSITION_MAX_LENGTH,
  type Squad,
  type SquadMember,
} from "@/types/nexus";
import { cn } from "@/lib/utils";

/** Long enough that typing a position does not send a request per keystroke. */
const COMMIT_DELAY = 600;

/**
 * The faint tint every control gets. The window has no background on purpose,
 * but a field or a button with nothing behind it is unusable over a game.
 */
export const SURFACE =
  "nexus-ov-ctl border border-nexus-accent/20 bg-nexus-abyss/50 backdrop-blur-sm focus:border-nexus-accent/50 focus:outline-none";

/** A sheet that takes the whole window: at 420px there is no room for two. */
export const SHEET =
  "absolute inset-0 z-30 flex flex-col rounded-nexus border border-nexus-accent/10 bg-nexus-abyss/[0.98] backdrop-blur-xl";

/** A sheet covers the roster whole; only one at a time. */
export type Sheet =
  | { kind: "roles"; squadId: string }
  | { kind: "raid" }
  | null;

export type SquadApi = ReturnType<typeof useSquad>;

/*
 * The one question the whole screen turns on, and the same one the API asks:
 * the leader and the lieutenants they appointed have identical powers, so
 * nothing below tells them apart.
 *
 * Disabling a button is a courtesy, not a rule — every one of these acts is
 * refused server-side too.
 */
export function commandsSquad(squad: Squad, userId: string): boolean {
  return (
    squad.leaderId === userId ||
    squad.members.some(
      (member) => member.userId === userId && member.lieutenant,
    )
  );
}

/** Longest-standing first, which is also the order of succession. */
export function inJoinOrder(members: SquadMember[]): SquadMember[] {
  return [...members].sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
}

export function tally(squads: Squad[]) {
  const members = squads.flatMap((squad) => squad.members);

  return {
    total: members.length,
    // A member who is down is not «prêt», whatever their row last said. The
    // API clears the flag on elimination, so this only matters for a squad
    // whose rows were written before it did — counting them would make a wiped
    // squad read as ready.
    ready: members.filter((member) => member.ready && member.alive).length,
    down: members.filter((member) => !member.alive).length,
  };
}

export function SheetHeader({
  icon,
  title,
  onBack,
  onClose,
}: {
  icon: React.ReactNode;
  title: string;
  onBack?: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("Squad");

  return (
    <div className="flex shrink-0 items-center gap-2 px-3 py-2">
      {onBack ? (
        <IconButton label={t("back")} onClick={onBack}>
          <ArrowLeft className="size-4" />
        </IconButton>
      ) : (
        icon
      )}

      <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-nexus-bright">
        {title}
      </p>

      <IconButton label={t("close")} onClick={onClose}>
        <X className="size-4" />
      </IconButton>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Fields that are typed into                                          */
/* ------------------------------------------------------------------ */

/**
 * A field whose value is being written by someone while the poll keeps handing
 * over the server's.
 *
 * The rule: what the user typed wins until it has been sent. Nothing else is
 * acceptable — a refresh landing mid-word must never take the word away.
 */
function useTypedField(value: string, onCommit: (value: string) => void) {
  const [draft, setDraft] = useState(value);
  const [dirty, setDirty] = useState(false);

  // Kept in a ref because the caller passes a fresh closure on every render,
  // and the timer below must not restart every time the poll re-renders us.
  const commit = useRef(onCommit);
  useEffect(() => {
    commit.current = onCommit;
  }, [onCommit]);

  // The server's value only flows in while the field is clean.
  useEffect(() => {
    if (!dirty) setDraft(value);
  }, [value, dirty]);

  useEffect(() => {
    if (!dirty) return;

    const timer = setTimeout(() => {
      commit.current(draft);
      setDirty(false);
    }, COMMIT_DELAY);

    return () => clearTimeout(timer);
  }, [draft, dirty]);

  return {
    draft,
    type(next: string) {
      setDraft(next);
      setDirty(true);
    },
    /** On the way out, without waiting for the delay. */
    flush() {
      if (!dirty) return;
      commit.current(draft);
      setDirty(false);
    },
  };
}

/**
 * Committed on Enter or on the way out, not per keystroke: a name is read by
 * everyone, and half of one flashing through four other overlays is noise.
 */
export function NameField({
  value,
  max,
  onDone,
}: {
  value: string;
  max: number;
  onDone: (value: string) => void;
}) {
  const t = useTranslations("Squad");
  const [draft, setDraft] = useState(value);

  return (
    <input
      aria-label={t("nameLabel")}
      value={draft}
      maxLength={max}
      autoFocus
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onDone(draft)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onDone(draft);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          onDone(value);
        }
      }}
      className={cn(
        "min-w-0 flex-1 rounded px-1.5 py-0.5 text-sm font-medium",
        SURFACE,
        "text-nexus-bright",
      )}
    />
  );
}

export function PositionField({
  value,
  onCommit,
  onDone,
}: {
  value: string;
  onCommit: (value: string) => void;
  onDone: () => void;
}) {
  const t = useTranslations("Squad.menu");
  const field = useTypedField(value, onCommit);

  return (
    <input
      aria-label={t("position")}
      value={field.draft}
      maxLength={POSITION_MAX_LENGTH}
      autoFocus
      onChange={(event) => field.type(event.target.value)}
      onBlur={() => {
        field.flush();
        onDone();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
      placeholder={t("position")}
      spellCheck={false}
      className={cn(
        "ml-[44px] w-[calc(100%-44px)] rounded px-1.5 py-px text-[11px]",
        SURFACE,
        "text-nexus-accent placeholder:text-nexus-accent/40",
      )}
    />
  );
}

export function Segment({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "nexus-ov-btn flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium transition",
        active
          ? "bg-nexus-accent/25 text-nexus-bright"
          : "text-nexus-accent/55 hover:text-nexus-bright",
      )}
    >
      {children}
      <span className={active ? undefined : "sr-only"}>{label}</span>
    </button>
  );
}

/**
 * A little panel hung off a row, and the invisible sheet that closes it.
 *
 * The backdrop is what makes a click anywhere else dismiss the thing, which is
 * the only behaviour anyone expects from a menu — and over a game, the only one
 * that does not leave a popover stranded on the cockpit.
 *
 * Portalled to the body and placed against its anchor, not hung inside the
 * row: a row lives in a list that scrolls, and on the raid board in a list per
 * squad, so a panel positioned inside one was cut off by the list's own edge —
 * the `⋯` of the last member of a squad opened onto nothing. Below the anchor
 * when there is room, above it when there is not, and never out of the window.
 */
export function Popover({
  anchor,
  align = "start",
  onClose,
  className,
  children,
}: {
  /** What the panel hangs off. */
  anchor: React.RefObject<HTMLElement | null>;
  /** Which edge of the anchor the panel lines up with. */
  align?: "start" | "end";
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  // Dans un ref parce que l'appelant passe une fermeture neuve à chaque rendu,
  // et que la liste est re-rendue à chaque sondage.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);

  /*
   * Mesuré avant de peindre : le panneau est rendu une première fois invisible,
   * à sa taille réelle, et placé dans la foulée — sans quoi il clignoterait en
   * haut à gauche le temps d'une image.
   */
  useLayoutEffect(() => {
    function position() {
      const from = anchor.current?.getBoundingClientRect();
      const own = panel.current;
      if (!from || !own) return;

      const margin = 4;
      const width = own.offsetWidth;
      const height = own.scrollHeight;
      const room = window.innerHeight - 2 * margin;

      const left = Math.min(
        Math.max(align === "end" ? from.right - width : from.left, margin),
        window.innerWidth - width - margin,
      );

      const below = from.bottom + 2;
      const above = from.top - 2 - height;
      const top =
        below + height <= window.innerHeight - margin
          ? below
          : above >= margin
            ? above
            : // Taller than either side: pinned to the top, and it scrolls.
              margin;

      const next = { top, left: Math.max(left, margin), maxHeight: room };
      setPlace((was) =>
        was &&
        was.top === next.top &&
        was.left === next.left &&
        was.maxHeight === next.maxHeight
          ? was
          : next,
      );
    }

    /*
     * Suivi à chaque image tant que le panneau est ouvert, pas seulement au
     * redimensionnement : sa ligne peut bouger sous lui — une liste qui défile,
     * un membre qui arrive ou part au-dessus par le flux — et un panneau hors
     * de la liste ne la suit pas tout seul. Une lecture de rectangle par image,
     * et un rendu seulement quand la place change.
     */
    let frame = 0;
    const follow = () => {
      position();
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [anchor, align]);

  /*
   * Échap referme le popover, et rien d'autre.
   *
   * La page a son propre gestionnaire d'Échap, qui ferme la fenêtre : sans
   * celui-ci, annuler un choix de rôle emporterait l'overlay avec lui. À la
   * capture sur le document, donc avant le gestionnaire délégué que React
   * pose sur la racine — que `stopPropagation` n'atteint jamais.
   */
  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape") return;

      event.stopPropagation();
      event.preventDefault();
      close.current();
    }

    document.addEventListener("keydown", dismiss, true);
    return () => document.removeEventListener("keydown", dismiss, true);
  }, []);

  return createPortal(
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        ref={panel}
        style={
          place
            ? { top: place.top, left: place.left, maxHeight: place.maxHeight }
            : { top: 0, left: 0, visibility: "hidden" }
        }
        className={cn(
          "fixed z-50 overflow-y-auto rounded-nexus-sm border border-nexus-accent/25 bg-nexus-deep p-1.5 text-nexus-accent shadow-xl shadow-black/50",
          className,
        )}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

export function MenuItem({
  icon,
  tone,
  onClick,
  children,
}: {
  icon: React.ReactNode;
  tone?: "danger";
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs transition hover:bg-nexus-accent/10",
        tone === "danger" ? "text-red-300" : "text-nexus-bright",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

/** The two states a row shows without being asked. */
export function RowToggle({
  title,
  disabled,
  dimmed,
  onClick,
  children,
}: {
  title: string;
  disabled: boolean;
  dimmed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "nexus-ov-icon flex size-5 shrink-0 items-center justify-center rounded transition",
        disabled ? "cursor-default" : "hover:bg-nexus-accent/15",
        dimmed && "opacity-30",
      )}
    >
      <span className="sr-only">{title}</span>
      {children}
    </button>
  );
}

export function CodeInput({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const t = useTranslations("Squad");

  return (
    <input
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value.toUpperCase())}
      placeholder={t("codePlaceholder")}
      spellCheck={false}
      className={cn(
        "w-28 rounded px-2 py-1 font-mono text-sm uppercase tracking-widest",
        SURFACE,
        "text-nexus-bright placeholder:text-nexus-accent/40",
      )}
    />
  );
}

/** The code, and a click to put it on the clipboard for whoever asks. */
export function CodeButton({ code, tone }: { code: string; tone?: "raid" }) {
  const t = useTranslations("Squad");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      title={t("copyCode")}
      onClick={() => {
        void navigator.clipboard
          .writeText(code)
          .then(() => setCopied(true))
          // The code is written right there and selectable, so a refused
          // clipboard costs nothing worth reporting.
          .catch(() => undefined);
      }}
      className={cn(
        "nexus-ov-chip flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] tracking-widest",
        SURFACE,
        tone === "raid" && "border-amber-300/35",
        "text-nexus-bright hover:bg-nexus-abyss/80",
      )}
    >
      {code}
      {copied ? (
        <Check className="size-3 text-emerald-300" />
      ) : (
        <Copy className="size-3 text-nexus-accent/60" />
      )}
    </button>
  );
}

export function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      onClick={onClick}
      className="nexus-ov-icon shrink-0 rounded p-1 text-nexus-accent/70 transition hover:bg-nexus-abyss/60 hover:text-nexus-bright"
    >
      <span className="sr-only">{label}</span>
      {children}
    </button>
  );
}

export function OverlayButton({
  children,
  tone = "normal",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "normal" | "danger";
}) {
  return (
    <button
      {...props}
      className={cn(
        "nexus-ov-btn inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs transition",
        SURFACE,
        tone === "danger" && "nexus-ov-btn-danger",
        tone === "danger"
          ? "text-red-300 hover:bg-red-500/20"
          : "text-nexus-bright hover:bg-nexus-abyss/80",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function Footer({
  counts,
  children,
}: {
  counts: { ready: number; total: number; down: number };
  children: React.ReactNode;
}) {
  const t = useTranslations("Squad.footer");

  return (
    <div className="nexus-ov-footer flex shrink-0 items-center justify-between gap-2">
      {/* Not dimmed like a caption would be on a panel: over a bright scene
          there is nothing to be quiet against. */}
      <p className="text-[11px] text-nexus-accent/80">
        {t("ready", { ready: counts.ready, total: counts.total })}
        {counts.down ? (
          <span className="text-red-300">
            {" · "}
            {t("down", { count: counts.down })}
          </span>
        ) : null}
      </p>

      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

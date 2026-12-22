import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  ChevronsUpDown,
  Flag,
  ListChecks,
  Loader2,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Route as RouteIcon,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { useRadialBridge } from "@/hooks/use-radial-bridge";
import { useTelemetrySquadStatus } from "@/hooks/use-telemetry-squad-status";
import { useSquad } from "@/hooks/use-squad";
import { useTransparentWindow } from "@/hooks/use-transparent-window";
import { useOverlayMode } from "@/hooks/use-overlay-opacity";
import { useOverlayLocked } from "@/hooks/use-overlay-lock";
import { OverlayOpacityButton } from "@/components/overlay-opacity-button";
import { OverlayLockButton } from "@/components/overlay-lock-button";
import { overlaySkin } from "@/lib/overlay-opacity";
import {
  RAID_NAME_MAX_LENGTH,
  type Raid,
  SQUAD_NAME_MAX_LENGTH,
  type Squad,
  type SquadMembership,
} from "@/types/nexus";
import { cn } from "@/lib/utils";
import { showOverlay } from "@/lib/windows";
import {
  CodeButton,
  CodeInput,
  IconButton,
  MenuItem,
  NameField,
  OverlayButton,
  Popover,
  SURFACE,
  Segment,
  type Sheet,
  type SquadApi,
  commandsSquad,
  errorText,
  tally,
  Footer,
} from "@/components/squad/overlay-ui";
import { RaidBanner, RaidBoard } from "@/components/squad/raid-board";
import { RaidSheet, RolesSheet } from "@/components/squad/sheets";
import { Announcement } from "@/components/squad/announcement";
import { MemberList } from "@/components/squad/member-list";

/**
 * The squad, over the game.
 *
 * This one is see-through by default: it is meant to sit on the cockpit and be
 * read through, so there is no panel and only light blue text is left.
 * Legibility over arbitrary pixels comes from a shadow behind every glyph
 * rather than from a surface. What has to be *clicked*, on the other hand, does
 * get a faint tint whichever mode is on: a button nobody can find is not a
 * button.
 *
 * The panel can be brought back from the header button — by way of a shade,
 * for a cockpit too bright for bare text — or from the global shortcut that
 * lines the overlays up (`src/lib/overlay-opacity.ts`). The lock beside
 * it turns the window into a picture the clicks go through.
 *
 * It also carries its own management — create, join by code, leave, roles,
 * raids — because there is no squad screen in the main window. So it has three
 * states: signed out, no squad, and in a squad.
 *
 * **One player, usually one squad.** A raid's organiser is the exception: they
 * open the raid's other squads from its management sheet and lead each until
 * somebody takes it over, so they are in several at once. The overlay then
 * looks at one of them — `current` — and offers to switch; and on the raid
 * board, every squad they are in is theirs to act on, not only the one on
 * screen.
 *
 * **One line per member, and never two.** The window is 420 pixels of cockpit;
 * everything that is not a name, a role and a state hides behind the `⋯` at the
 * end of the row, and the position only takes a second line when there is one
 * to show.
 */
export default function SquadOverlayPage() {
  const t = useTranslations("Squad");
  const { user, loading: session } = useAuth();

  /**
   * The squad the overlay looks at, or `null` for the one the API picks —
   * the only one, for nearly everybody. Set from the switcher, and dropped
   * when the squad is left or turns out to be gone.
   */
  const [current, setCurrent] = useState<string | null>(null);

  // The one window that rings for the squad: see `useSquad`.
  const squadApi = useSquad(Boolean(user), current, user?.id ?? null, {
    notifies: true,
  });
  const { state } = squadApi;

  // The radial menu reads the reader's row from here and writes through here:
  // this window has the session, and lives as long as the app.
  useRadialBridge(state.squad, user?.id ?? null, squadApi.patchMember);

  // Down or dead in the game, «éliminé» here: the telemetry says so, and this
  // window is the one that can write it.
  useTelemetrySquadStatus(current, user?.id ?? null, squadApi.patchMember);

  useTransparentWindow();

  // This one alone starts see-through: it was built that way. The header
  // button brings its panel back, and the global shortcut lines the three
  // overlays up on the same mode.
  const mode = useOverlayMode("squad");

  // Locked, the window is a picture the clicks go through — all but the one on
  // the lock itself, which Rust keeps live.
  const locked = useOverlayLocked("squad");

  /**
   * Which of the two rosters is on screen.
   *
   * `null` is «whatever fits»: a squad in a raid opens on the raid, because
   * that is the thing you cannot see anywhere else. Touching the toggle pins a
   * choice until the window is closed.
   */
  const [pinned, setPinned] = useState<"squad" | "raid" | null>(null);

  const [sheet, setSheet] = useState<Sheet>(null);

  const squad = state.squad ?? null;
  const raid = state.raid ?? null;

  const raiding = Boolean(raid) && (pinned ?? "raid") === "raid";

  /** Any squad the view holds rows for: the one on screen, or one of the raid. */
  function rosterOf(squadId: string): Squad | null {
    if (squad?.id === squadId) return squad;
    return raid?.squads.find((sub) => sub.id === squadId) ?? null;
  }

  const rolesTarget = sheet?.kind === "roles" ? rosterOf(sheet.squadId) : null;

  function close() {
    void invoke("close_squad_overlay");
  }

  useEffect(() => {
    // The raid ended, or the squad did: a pin on a roster that is gone would
    // leave the window on an empty view until someone thought to press a button.
    if (!raid && pinned === "raid") setPinned(null);
    if (!squad && sheet) setSheet(null);
    // The squad whose roles were being edited left the view — put out of the
    // raid, or left — and the sheet would be editing a ghost.
    if (sheet?.kind === "roles" && !rolesTarget) setSheet(null);
  }, [raid, squad, pinned, sheet, rolesTarget]);

  useEffect(() => {
    // Looking at a squad one is no longer in — left, or removed from — falls
    // back to the API's pick rather than to an empty window.
    if (
      current &&
      !state.loading &&
      !state.memberships.some((membership) => membership.id === current)
    ) {
      setCurrent(null);
    }
  }, [current, state.loading, state.memberships]);

  function leave(squadId: string) {
    squadApi.leave.mutate(squadId, {
      // The answer is what the API picks from what is left, which is what a
      // dropped choice shows.
      onSuccess: () => setCurrent(null),
    });
  }

  return (
    <div
      className={cn(
        "relative flex h-screen w-screen flex-col overflow-hidden text-nexus-accent",
        // See-through, this is a shadow behind every glyph; opaque, it is the
        // same panel the other two overlays wear; shaded, both at once.
        overlaySkin(mode),
      )}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        if (sheet) setSheet(null);
        else close();
      }}
    >
      {/* No decorations, so the header doubles as the title bar. */}
      <div
        data-tauri-drag-region
        className="nexus-ov-header flex shrink-0 cursor-grab items-center gap-1.5 px-3 py-2"
      >
        {/*
         * Where the header's icon stood, the switch between the two rosters —
         * which is what the icon was there to say. With no raid there is
         * nothing to switch to, and the icon stays.
         */}
        {squad && raid ? (
          <ViewSwitch view={raiding ? "raid" : "squad"} onChange={setPinned} />
        ) : (
          <Users className="pointer-events-none size-4 shrink-0 text-nexus-accent/70" />
        )}

        {/*
         * Whether the view is live. Green while the stream (or its fallback)
         * feeds it, amber while it is being brought back; nothing otherwise —
         * a window with no session has nothing to be connected to.
         */}
        {user && (state.connected || state.feed === "reconnecting") ? (
          <span
            className={cn(
              "pointer-events-none size-1.5 shrink-0 rounded-full",
              state.connected ? "bg-emerald-400" : "bg-amber-400",
            )}
            title={state.connected ? t("live") : t("reconnecting")}
          >
            <span className="sr-only">
              {state.connected ? t("live") : t("reconnecting")}
            </span>
          </span>
        ) : null}

        <Title
          squad={squad}
          raid={raid}
          raiding={raiding}
          onRename={(name) => {
            if (!squad) return;
            if (raiding) {
              squadApi.renameRaid.mutate({ squadId: squad.id, name });
            } else {
              squadApi.rename.mutate({ squadId: squad.id, name });
            }
          }}
          editable={Boolean(
            squad &&
            user &&
            commandsSquad(squad, user.id) &&
            (!raiding || raid?.leadSquadId === squad.id),
          )}
        />

        {!raiding && squad && state.memberships.length > 1 ? (
          <SquadSwitcher
            current={squad.id}
            memberships={state.memberships}
            onPick={setCurrent}
          />
        ) : null}

        {raiding && raid ? <CodeButton code={raid.code} tone="raid" /> : null}
        {!raiding && squad ? <CodeButton code={squad.code} /> : null}

        {/* The squad's flight plan, one click from the roster it is drawn for. */}
        {squad ? (
          <IconButton
            label={t("openPlan")}
            onClick={() =>
              void showOverlay("plan").catch((error) =>
                console.error("cannot open the flight plan", error),
              )
            }
          >
            <RouteIcon className="size-4" />
          </IconButton>
        ) : null}

        <OverlayOpacityButton
          label="squad"
          mode={mode}
          className="text-nexus-accent/70 hover:bg-nexus-abyss/60 hover:text-nexus-bright"
        />

        <OverlayLockButton
          label="squad"
          locked={locked}
          className="text-nexus-accent/70 hover:bg-nexus-abyss/60 hover:text-nexus-bright"
        />

        <IconButton label={t("close")} onClick={close}>
          <X className="size-4" />
        </IconButton>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 px-3 pb-2.5">
        {session ? (
          <p className="text-xs text-nexus-accent/70">{t("session")}</p>
        ) : !user ? (
          <SignedOut />
        ) : state.loading ? (
          <p className="text-xs text-nexus-accent/70">{t("loading")}</p>
        ) : !squad ? (
          <NoSquad
            onCreate={() => squadApi.create.mutate(undefined)}
            creating={squadApi.create.isPending}
            onJoin={(code) => squadApi.join.mutate(code)}
            joining={squadApi.join.isPending}
            joinError={squadApi.join.error}
          />
        ) : raiding && raid ? (
          <RaidBoard
            raid={raid}
            squad={squad}
            userId={user.id}
            api={squadApi}
            onManageRaid={() => setSheet({ kind: "raid" })}
            onRoles={(squadId) => setSheet({ kind: "roles", squadId })}
          />
        ) : (
          <SquadBoard
            squad={squad}
            raid={raid}
            userId={user.id}
            api={squadApi}
            onManageRaid={() => setSheet({ kind: "raid" })}
            onRoles={(squadId) => setSheet({ kind: "roles", squadId })}
            onLeave={() => leave(squad.id)}
          />
        )}
      </div>

      {user && rolesTarget ? (
        <RolesSheet
          squad={rolesTarget}
          editable={commandsSquad(rolesTarget, user.id)}
          api={squadApi}
          onClose={() => setSheet(null)}
        />
      ) : null}

      {user && squad && sheet?.kind === "raid" ? (
        <RaidSheet
          squad={squad}
          raid={raid}
          userId={user.id}
          editable={commandsSquad(squad, user.id)}
          api={squadApi}
          onSwitch={(squadId) => {
            setCurrent(squadId);
            setPinned("squad");
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* No squad yet                                                        */
/* ------------------------------------------------------------------ */

function NoSquad({
  onCreate,
  creating,
  onJoin,
  joining,
  joinError,
}: {
  onCreate: () => void;
  creating: boolean;
  onJoin: (code: string) => void;
  joining: boolean;
  joinError: unknown;
}) {
  const t = useTranslations("Squad.noSquad");
  const [code, setCode] = useState("");

  return (
    <div className="space-y-3">
      <p className="text-xs text-nexus-accent/70">{t("intro")}</p>

      <OverlayButton onClick={onCreate} disabled={creating}>
        {creating ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Plus className="size-3.5" />
        )}
        {t("create")}
      </OverlayButton>

      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          // Trimmed here as well as by the API: what the button checks and what
          // the request carries should be the same string.
          const typed = code.trim();
          if (typed) onJoin(typed);
        }}
      >
        <CodeInput value={code} onChange={setCode} label={t("codeLabel")} />
        <OverlayButton type="submit" disabled={joining || !code.trim()}>
          {joining ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {t("join")}
        </OverlayButton>
      </form>

      {joinError ? (
        <p className="text-xs text-red-300">{errorText(joinError)}</p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* One squad                                                           */
/* ------------------------------------------------------------------ */

function SquadBoard({
  squad,
  raid,
  userId,
  api,
  onManageRaid,
  onRoles,
  onLeave,
}: {
  squad: Squad;
  raid: Raid | null;
  userId: string;
  api: SquadApi;
  onManageRaid: () => void;
  onRoles: (squadId: string) => void;
  onLeave: () => void;
}) {
  const t = useTranslations("Squad.board");
  const commands = commandsSquad(squad, userId);
  const counts = tally([squad]);

  return (
    <>
      {raid ? <RaidBanner raid={raid} editable={false} /> : null}

      <Announcement
        value={squad.announcements}
        editable={commands}
        onCommit={(announcements) =>
          api.announce.mutate({ squadId: squad.id, announcements })
        }
        placeholder={t("announcementPlaceholder")}
      />

      <MemberList
        squad={squad}
        userId={userId}
        commands={commands}
        api={api}
        onRoles={onRoles}
      />

      <Footer counts={counts}>
        {commands ? (
          <OverlayButton
            onClick={() => api.readyCheck.mutate(squad.id)}
            disabled={api.readyCheck.isPending}
            title={t("readyCheckHint")}
          >
            {api.readyCheck.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <ListChecks className="size-3.5" />
            )}
            {t("readyCheck")}
          </OverlayButton>
        ) : null}

        <OverlayButton onClick={onManageRaid}>
          <Flag className="size-3.5" />
          {raid ? t("manageRaid") : t("createRaid")}
        </OverlayButton>

        <OverlayButton
          onClick={onLeave}
          disabled={api.leave.isPending}
          tone="danger"
        >
          {api.leave.isPending ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <LogOut className="size-3.5" />
          )}
          {t("leave")}
        </OverlayButton>
      </Footer>
    </>
  );
}

/** The name of the squad, or of the raid — the same click either way. */
function Title({
  squad,
  raid,
  raiding,
  editable,
  onRename,
}: {
  squad: Squad | null;
  raid: Raid | null;
  raiding: boolean;
  editable: boolean;
  onRename: (name: string) => void;
}) {
  const t = useTranslations("Squad");
  const [editing, setEditing] = useState(false);
  const name = raiding && raid ? raid.name : (squad?.name ?? t("title"));

  if (!squad) {
    return (
      <p className="nexus-ov-title pointer-events-none flex-1 truncate text-sm font-medium text-nexus-bright">
        {t("title")}
      </p>
    );
  }

  if (editing) {
    return (
      <NameField
        value={name}
        max={raiding ? RAID_NAME_MAX_LENGTH : SQUAD_NAME_MAX_LENGTH}
        onDone={(next) => {
          setEditing(false);
          const trimmed = next.trim();
          if (trimmed && trimmed !== name) onRename(trimmed);
        }}
      />
    );
  }

  /*
   * The name itself stays inert, and the pencil beside it is what is clicked.
   *
   * The header *is* the title bar — the window has no decorations — so anything
   * that swallows a drag there costs the only handle the overlay has. A button
   * over the name would take most of it.
   */
  return (
    <>
      <p className="nexus-ov-title pointer-events-none min-w-0 flex-1 truncate text-sm font-medium text-nexus-bright">
        {name}
      </p>

      {editable ? (
        <IconButton
          label={raiding ? t("renameRaid") : t("renameSquad")}
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-3" />
        </IconButton>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Bits and pieces                                                     */
/* ------------------------------------------------------------------ */

/**
 * Which roster is on screen: the squad, or the whole raid.
 *
 * A segmented switch rather than one button that flips. A lone flag reads as
 * «this is the raid» to one person and «go to the raid» to the next; two
 * segments, the lit one being where you are, read the same way to everybody.
 * The lit segment also spells its name, the other keeps to its glyph: the
 * header has a title, a code and four buttons to fit beside this.
 */
function ViewSwitch({
  view,
  onChange,
}: {
  view: "squad" | "raid";
  onChange: (view: "squad" | "raid") => void;
}) {
  const t = useTranslations("Squad.view");

  return (
    <div
      role="group"
      aria-label={t("label")}
      className={cn("flex shrink-0 items-center rounded-md p-px", SURFACE)}
    >
      <Segment
        active={view === "squad"}
        label={t("squad")}
        onClick={() => onChange("squad")}
      >
        <Users className="size-3.5" />
      </Segment>
      <Segment
        active={view === "raid"}
        label={t("raid")}
        onClick={() => onChange("raid")}
      >
        <Flag className="size-3.5" />
      </Segment>
    </div>
  );
}

/**
 * The squads the reader is in, for the one reader who is in several: the
 * organiser of a raid, who opened its squads. Picking one brings the overlay
 * onto it — its name in the title, its rows, its code, its roles.
 */
function SquadSwitcher({
  current,
  memberships,
  onPick,
}: {
  current: string;
  memberships: SquadMembership[];
  onPick: (squadId: string) => void;
}) {
  const t = useTranslations("Squad.switcher");
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);

  return (
    <>
      <span ref={anchor} className="shrink-0">
        <IconButton label={t("label")} onClick={() => setOpen((was) => !was)}>
          <ChevronsUpDown className="size-3.5" />
        </IconButton>
      </span>

      {open ? (
        <Popover
          anchor={anchor}
          onClose={() => setOpen(false)}
          className="w-56"
        >
          <p className="px-2 pb-1 text-[9.5px] font-medium uppercase tracking-wider text-nexus-accent/45">
            {t("mine")}
          </p>

          {memberships.map((membership) => (
            <MenuItem
              key={membership.id}
              icon={
                <Users
                  className={cn(
                    "size-3",
                    membership.id === current
                      ? "text-nexus-bright"
                      : "text-nexus-accent/60",
                  )}
                />
              }
              onClick={() => {
                onPick(membership.id);
                setOpen(false);
              }}
            >
              <span className="min-w-0 flex-1 truncate">{membership.name}</span>
              {membership.id === current ? (
                <Check className="size-3 shrink-0 text-emerald-300" />
              ) : null}
            </MenuItem>
          ))}
        </Popover>
      ) : null}
    </>
  );
}

/**
 * Signed out: the way to sign in, on Nexus Tools in the browser. The session
 * that comes back is broadcast to every window, this one included.
 */
function SignedOut() {
  const t = useTranslations("Squad");
  const { signingIn, signInError, signIn, cancelSignIn } = useAuth();

  return (
    <div className="space-y-3">
      <p className="text-xs text-nexus-accent/80">
        {signingIn
          ? t("signedOut.finishInBrowser")
          : t("signedOut.connectToUse")}
      </p>

      <div className="flex items-center gap-1.5">
        <OverlayButton onClick={() => void signIn()}>
          {signingIn ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <LogIn className="size-3.5" />
          )}
          {signingIn ? t("signedOut.reopenBrowser") : t("signedOut.signIn")}
        </OverlayButton>

        {signingIn ? (
          <OverlayButton onClick={() => void cancelSignIn()}>
            {t("cancel")}
          </OverlayButton>
        ) : null}
      </div>

      {signInError ? (
        <p className="text-xs text-red-300">{signInError}</p>
      ) : null}
    </div>
  );
}

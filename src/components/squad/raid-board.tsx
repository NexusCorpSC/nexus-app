/** The raid as a whole: its squads, folded or not, and its banner. */
import { useState } from "react";
import { useTranslations } from "use-intl";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns3,
  Crown,
  Flag,
  GripVertical,
  ListChecks,
  Loader2,
  Megaphone,
  Skull,
} from "lucide-react";
import { useRaidLayout } from "@/hooks/use-raid-layout";
import { columnsLabel, nextColumns } from "@/lib/raid-layout";
import type { Raid, Squad } from "@/types/nexus";
import { cn } from "@/lib/utils";
import {
  IconButton,
  OverlayButton,
  type SquadApi,
  commandsSquad,
  inJoinOrder,
  Footer,
  tally,
} from "@/components/squad/overlay-ui";
import { Announcement } from "@/components/squad/announcement";
import { MemberList } from "@/components/squad/member-list";

/* ------------------------------------------------------------------ */
/* The raid                                                            */
/* ------------------------------------------------------------------ */

/**
 * Every squad of the raid, each foldable.
 *
 * Folded, a sub-squad is one line and a row of dots — one per member, green for
 * ready, red for down. That is the whole reason the raid view exists: fifteen
 * players do not fit on a cockpit, and fifteen dots do.
 *
 * Only the squads the reader is in are interactive — the one on screen, and
 * for a raid's organiser the ones they opened. The API refuses a write on
 * anybody else's member, so the other rows say so by not offering.
 */
export function RaidBoard({
  raid,
  squad,
  userId,
  api,
  onManageRaid,
  onRoles,
}: {
  raid: Raid;
  squad: Squad;
  userId: string;
  api: SquadApi;
  onManageRaid: () => void;
  onRoles: (squadId: string) => void;
}) {
  const t = useTranslations("Raid");
  const commands = commandsSquad(squad, userId);
  const leads = raid.leadSquadId === squad.id && commands;
  const counts = tally(raid.squads);

  const layout = useRaidLayout(raid);

  const [folded, setFolded] = useState<Record<string, boolean>>({});
  /** The squad being dragged, and the one the pointer is currently over. */
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  /*
   * The colour belongs to the squad, not to its place.
   *
   * Taken from the order the server sends — which nobody rearranges — so that
   * moving Bravo does not repaint it, nor repaint everything it passes. A dot
   * whose colour changed every time somebody tidied the raid would be worse
   * than no dot at all.
   */
  const hues = new Map(
    raid.squads.map((sub, index) => [
      sub.id,
      SQUAD_HUES[index % SQUAD_HUES.length],
    ]),
  );

  function endDrag() {
    setDragging(null);
    setOver(null);
  }

  return (
    <>
      <RaidBanner
        raid={raid}
        editable={leads}
        onCommit={(announcement) =>
          api.announceRaid.mutate({ squadId: squad.id, announcement })
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          className="grid gap-x-2"
          style={{
            gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
          }}
        >
          {layout.squads.map((sub) => {
            // Membership, not identity with the squad on screen: an organiser
            // acts on the squads they opened without switching to them.
            const mine = sub.members.some((member) => member.userId === userId);
            const open = !folded[sub.id];

            return (
              <section
                key={sub.id}
                className={cn(
                  "mb-1 rounded transition",
                  dragging === sub.id && "opacity-40",
                  over === sub.id &&
                    dragging !== sub.id &&
                    "ring-1 ring-nexus-accent/60",
                )}
                onDragOver={(event) => {
                  if (!dragging) return;
                  // Without this the drop never fires: the default is to refuse.
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setOver(sub.id);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragging) layout.dropOnto(dragging, sub.id);
                  endDrag();
                }}
              >
                <SubSquadHeader
                  squad={sub}
                  hue={hues.get(sub.id) ?? SQUAD_HUES[0]}
                  open={open}
                  mine={mine}
                  isLead={raid.leadSquadId === sub.id}
                  columns={layout.columns}
                  canMoveEarlier={layout.canMove(sub.id, -1)}
                  canMoveLater={layout.canMove(sub.id, 1)}
                  dragging={dragging !== null}
                  onMove={(delta) => layout.move(sub.id, delta)}
                  onDragStart={() => setDragging(sub.id)}
                  onDragEnd={endDrag}
                  onToggle={() =>
                    setFolded((previous) => ({
                      ...previous,
                      [sub.id]: !previous[sub.id],
                    }))
                  }
                />

                {/*
                 * Every squad's message, read by the whole raid; written here
                 * by whoever commands that squad, without switching to it.
                 */}
                <div className="pl-[22px]">
                  <Announcement
                    value={sub.announcements}
                    editable={mine && commandsSquad(sub, userId)}
                    onCommit={(announcements) =>
                      api.announce.mutate({ squadId: sub.id, announcements })
                    }
                    placeholder={t("announcementTo", { name: sub.name })}
                    compact
                  />
                </div>

                {open ? (
                  <MemberList
                    squad={sub}
                    userId={mine ? userId : null}
                    commands={mine && commandsSquad(sub, userId)}
                    api={api}
                    onRoles={onRoles}
                    indent
                  />
                ) : null}
              </section>
            );
          })}
        </div>
      </div>

      <Footer counts={counts}>
        <IconButton
          label={t("columnsCycle", {
            current: columnsLabel(layout.columns),
            next: columnsLabel(nextColumns(layout.columns)).toLowerCase(),
          })}
          onClick={layout.cycleColumns}
        >
          <span className="flex items-center gap-1">
            <Columns3 className="size-3.5" />
            <span className="text-[11px] tabular-nums">{layout.columns}</span>
          </span>
        </IconButton>

        {leads ? (
          <OverlayButton
            onClick={() => api.raidReadyCheck.mutate(squad.id)}
            disabled={api.raidReadyCheck.isPending}
            title={t("readyCheckHint")}
          >
            {api.raidReadyCheck.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <ListChecks className="size-3.5" />
            )}
            {t("readyCheck")}
          </OverlayButton>
        ) : null}

        <OverlayButton onClick={onManageRaid}>
          <Flag className="size-3.5" />
          {t("manage")}
        </OverlayButton>
      </Footer>
    </>
  );
}

/**
 * A hue per sub-squad, so a dot is enough to tell them apart.
 *
 * Blues through pinks only: green, amber and red already mean ready, leader and
 * down on the rows underneath, and a squad colour that borrowed one of them
 * would make a glance ambiguous exactly where it has to be quick.
 */
const SQUAD_HUES = [250, 300, 340, 200, 275, 320];

/**
 * How many dots a folded squad draws before it gives up and counts.
 *
 * Twenty of them plus their gaps is 177 pixels of a 420-pixel window, which
 * would push the name and the tally off the row the dots are there to summarise.
 */
const PIPS_SHOWN = 10;

function SubSquadHeader({
  squad,
  hue,
  open,
  mine,
  isLead,
  columns,
  canMoveEarlier,
  canMoveLater,
  dragging,
  onMove,
  onDragStart,
  onDragEnd,
  onToggle,
}: {
  squad: Squad;
  hue: number;
  open: boolean;
  mine: boolean;
  isLead: boolean;
  columns: number;
  canMoveEarlier: boolean;
  canMoveLater: boolean;
  /** True while any squad is being dragged, this one or another. */
  dragging: boolean;
  onMove: (delta: number) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onToggle: () => void;
}) {
  const t = useTranslations("Raid.squad");
  const counts = tally([squad]);

  // Laid out in a column, «earlier» is up; laid out in a grid, it is left.
  // Naming it after the direction the eye travels, not after the array index.
  const Earlier = columns === 1 ? ChevronUp : ChevronLeft;
  const Later = columns === 1 ? ChevronDown : ChevronRight;

  return (
    <div
      /*
       * The whole header is the handle, not the grip beside it.
       *
       * The grip only shows on hover, so it stops existing the moment the
       * pointer leaves the header — which is the first thing a drag does, and
       * a drag whose source vanishes is one the browser cancels. The grip
       * stays as the thing that says «this moves»; the surface under it is
       * what you actually grab.
       *
       * The buttons inside keep working: a press that does not travel is still
       * a click.
       */
      draggable
      onDragStart={(event) => {
        /*
         * The payload is the squad's id, and it is not optional: a drag
         * carrying nothing is not a drag any browser will let you drop. What
         * is read back on the other side is React state — this is here to make
         * the gesture legal, and to say what it is to anything outside the app.
         */
        event.dataTransfer.setData("text/plain", squad.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      className="group/head flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-nexus-accent/5"
    >
      <button
        type="button"
        title={
          open
            ? t("fold", { name: squad.name })
            : t("unfold", { name: squad.name })
        }
        onClick={onToggle}
        className="flex size-4 shrink-0 items-center justify-center text-nexus-accent/65 transition hover:text-nexus-bright"
      >
        <span className="sr-only">
          {open
            ? t("fold", { name: squad.name })
            : t("unfold", { name: squad.name })}
        </span>
        {open ? (
          <ChevronDown className="size-3" />
        ) : (
          <ChevronRight className="size-3" />
        )}
      </button>

      <span
        className="size-[7px] shrink-0 rounded-full"
        style={{ background: `oklch(0.74 0.13 ${hue})` }}
      />

      <span
        className={cn(
          "min-w-0 max-w-[45%] truncate text-xs font-semibold",
          mine ? "text-nexus-bright" : "text-nexus-accent",
        )}
      >
        {squad.name}
      </span>

      {isLead ? (
        <span title={t("lead")}>
          <Crown className="size-3 shrink-0 text-amber-300" />
          <span className="sr-only">{t("lead")}</span>
        </span>
      ) : null}

      {/* Folded, this row is all there is to read: one dot per member. */}
      {!open ? (
        <span className="flex shrink-0 items-center gap-[3px]">
          {inJoinOrder(squad.members)
            .slice(0, PIPS_SHOWN)
            .map((member) => (
              <span
                key={member.userId}
                title={t("pip", {
                  name: member.name,
                  state: !member.alive
                    ? "down"
                    : member.ready
                      ? "ready"
                      : "notReady",
                })}
                className={cn(
                  "size-1.5 rounded-full",
                  !member.alive
                    ? "bg-red-300"
                    : member.ready
                      ? "bg-emerald-300"
                      : "bg-nexus-accent/35",
                )}
              />
            ))}

          {squad.members.length > PIPS_SHOWN ? (
            <span className="text-[10px] text-nexus-accent/50">
              +{squad.members.length - PIPS_SHOWN}
            </span>
          ) : null}
        </span>
      ) : null}

      <span className="flex-1" />

      {/*
       * Arranging the raid, on hover — or on focus.
       *
       * Hidden until then because at three columns a header is barely a
       * hundred pixels wide, and these three controls would cost the name.
       * Nobody needs a rank for them: the arrangement is this player's own and
       * goes no further than this window.
       *
       * `focus-within` is not decoration: `display: none` takes a button out of
       * the tab order entirely, so without it these two would be reachable by
       * pointer only. Focusing the fold button beside them — which is always
       * there — brings them out, and the tab carries on into them.
       */}
      <span
        className={cn(
          "shrink-0 items-center",
          // Kept on screen for as long as a drag lasts: these controls sharing
          // a row with the thing being dragged must not flicker under it.
          dragging
            ? "flex"
            : "hidden group-hover/head:flex group-focus-within/head:flex",
        )}
      >
        <span
          title={t("move", { name: squad.name })}
          className="flex size-4 cursor-grab items-center justify-center text-nexus-accent/50"
        >
          <span className="sr-only">{t("move", { name: squad.name })}</span>
          <GripVertical className="size-3" />
        </span>

        <button
          type="button"
          title={t("earlier", { name: squad.name })}
          disabled={!canMoveEarlier}
          onClick={() => onMove(-1)}
          className="flex size-4 items-center justify-center text-nexus-accent/65 transition hover:text-nexus-bright disabled:cursor-default disabled:opacity-25"
        >
          <span className="sr-only">{t("earlier", { name: squad.name })}</span>
          <Earlier className="size-3" />
        </button>

        <button
          type="button"
          title={t("later", { name: squad.name })}
          disabled={!canMoveLater}
          onClick={() => onMove(1)}
          className="flex size-4 items-center justify-center text-nexus-accent/65 transition hover:text-nexus-bright disabled:cursor-default disabled:opacity-25"
        >
          <span className="sr-only">{t("later", { name: squad.name })}</span>
          <Later className="size-3" />
        </button>
      </span>

      <span
        className={cn(
          "shrink-0 text-[11px] tabular-nums",
          counts.ready === counts.total
            ? "text-emerald-300"
            : "text-nexus-accent/80",
        )}
      >
        {counts.ready}/{counts.total}
      </span>

      {counts.down ? (
        <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-red-300">
          <Skull className="size-3" />
          {counts.down}
        </span>
      ) : null}
    </div>
  );
}

/** The raid's one message, read by every player of every sub-squad. */
export function RaidBanner({
  raid,
  editable,
  onCommit,
}: {
  raid: Raid;
  editable: boolean;
  onCommit?: (text: string) => void;
}) {
  const t = useTranslations("Raid");

  if (!editable && !raid.announcement) return null;

  return (
    <div className="shrink-0 border-l-2 border-amber-300/55 bg-amber-300/[0.07] pl-1.5">
      <Announcement
        value={raid.announcement}
        editable={editable}
        onCommit={onCommit ?? (() => undefined)}
        placeholder={t("announcement")}
        icon={
          <Megaphone className="mt-0.5 size-3 shrink-0 text-amber-300/80" />
        }
      />
    </div>
  );
}

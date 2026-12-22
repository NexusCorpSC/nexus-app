/** The sheets that slide over the board: roles, and the raid. */
import { useState } from "react";
import { useTranslations } from "use-intl";
import {
  ArrowLeftRight,
  Check,
  Copy,
  Crown,
  Flag,
  Loader2,
  Pencil,
  Plus,
  Tag,
  Trash2,
  Unlink,
} from "lucide-react";
import { RoleIcon, rolesOf } from "@/components/squad/role-icon";
import { useRaidLayout } from "@/hooks/use-raid-layout";
import {
  RAID_MAX_SQUADS,
  ROLE_ICON_GROUPS,
  ROLE_LABEL_MAX_LENGTH,
  type Raid,
  type Squad,
  type SquadRoleIcon,
} from "@/types/nexus";
import { cn } from "@/lib/utils";
import {
  CodeInput,
  OverlayButton,
  SHEET,
  SURFACE,
  SheetHeader,
  type SquadApi,
  errorText,
} from "@/components/squad/overlay-ui";

/* ------------------------------------------------------------------ */
/* Sheets                                                              */
/* ------------------------------------------------------------------ */

/** The squad's own list of jobs: rename, re-draw, invent, remove. */
export function RolesSheet({
  squad,
  editable,
  api,
  onClose,
}: {
  squad: Squad;
  editable: boolean;
  api: SquadApi;
  onClose: () => void;
}) {
  const t = useTranslations("SquadRoles");
  const roles = rolesOf(squad);
  const [draft, setDraft] = useState<Draft | null>(null);

  const busy =
    api.addRole.isPending || api.editRole.isPending || api.removeRole.isPending;

  return (
    <div className={SHEET}>
      <SheetHeader
        icon={<Tag className="size-4 text-nexus-accent/70" />}
        title={draft ? (draft.id ? t("editRole") : t("newRole")) : t("title")}
        onBack={draft ? () => setDraft(null) : undefined}
        onClose={onClose}
      />

      {draft ? (
        <RoleEditor
          draft={draft}
          busy={busy}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSave={() => {
            const label = draft.label.trim();
            if (!label) return;

            if (draft.id) {
              api.editRole.mutate({
                squadId: squad.id,
                roleId: draft.id,
                patch: { label, icon: draft.icon },
              });
            } else {
              api.addRole.mutate({
                squadId: squad.id,
                label,
                icon: draft.icon,
              });
            }

            setDraft(null);
          }}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
          <p className="mb-2 text-[11px] leading-relaxed text-nexus-accent/65">
            {t("intro")}
          </p>

          <ul className="min-h-0 flex-1 space-y-px overflow-y-auto">
            {roles.map((role) => (
              <li
                key={role.id}
                className="group flex items-center gap-2 rounded px-1.5 py-1 hover:bg-nexus-accent/5"
              >
                <RoleIcon
                  icon={role.icon}
                  className="size-3.5 shrink-0 text-nexus-accent/90"
                />
                <span className="min-w-0 flex-1 truncate text-xs text-nexus-bright">
                  {role.label}
                </span>
                <span className="shrink-0 text-[9.5px] uppercase tracking-wider text-nexus-accent/35">
                  {role.base ? t("base") : t("custom")}
                </span>

                {editable ? (
                  <button
                    type="button"
                    title={t("edit", { label: role.label })}
                    onClick={() =>
                      setDraft({
                        id: role.id,
                        label: role.label,
                        icon: role.icon,
                        group: groupOf(role.icon),
                      })
                    }
                    className="nexus-ov-icon flex size-5 shrink-0 items-center justify-center rounded text-nexus-accent/70 opacity-0 transition hover:bg-nexus-accent/15 group-hover:opacity-100"
                  >
                    <span className="sr-only">
                      {t("edit", { label: role.label })}
                    </span>
                    <Pencil className="size-3" />
                  </button>
                ) : null}

                <span className="flex size-5 shrink-0 items-center justify-center">
                  {editable && !role.base ? (
                    <button
                      type="button"
                      title={t("delete", { label: role.label })}
                      onClick={() =>
                        api.removeRole.mutate({
                          squadId: squad.id,
                          roleId: role.id,
                        })
                      }
                      className="nexus-ov-icon flex size-5 items-center justify-center rounded text-red-300 opacity-0 transition hover:bg-red-500/20 group-hover:opacity-100"
                    >
                      <span className="sr-only">
                        {t("delete", { label: role.label })}
                      </span>
                      <Trash2 className="size-3" />
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>

          {editable ? (
            <OverlayButton
              className="mt-2 self-start"
              onClick={() =>
                setDraft({
                  id: null,
                  label: "",
                  icon: "crosshair",
                  group: "combat",
                })
              }
            >
              <Plus className="size-3.5" />
              {t("newRole")}
            </OverlayButton>
          ) : null}

          {api.removeRole.error ? (
            <p className="mt-2 text-[11px] text-red-300">
              {errorText(api.removeRole.error)}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

type Draft = {
  /** `null` while inventing one; the role's id while editing it. */
  id: string | null;
  label: string;
  icon: SquadRoleIcon;
  group: string;
};

function groupOf(icon: SquadRoleIcon): string {
  const group = ROLE_ICON_GROUPS.find((candidate) =>
    (candidate.icons as readonly string[]).includes(icon),
  );

  return group?.id ?? ROLE_ICON_GROUPS[0].id;
}

/** A name, and a glyph out of the bank — nothing else makes a role. */
function RoleEditor({
  draft,
  busy,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Draft;
  busy: boolean;
  onChange: (draft: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const t = useTranslations("SquadRoles");
  const group =
    ROLE_ICON_GROUPS.find((candidate) => candidate.id === draft.group) ??
    ROLE_ICON_GROUPS[0];

  const named = Boolean(draft.label.trim());

  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <label className="block shrink-0 space-y-1">
        <span className="text-[10px] font-medium uppercase tracking-wider text-nexus-accent/55">
          {t("editor.name")}
        </span>
        <input
          value={draft.label}
          maxLength={ROLE_LABEL_MAX_LENGTH}
          autoFocus
          placeholder={t("editor.namePlaceholder")}
          onChange={(event) =>
            onChange({ ...draft, label: event.target.value })
          }
          className={cn(
            "w-full rounded px-2 py-1 text-[13px]",
            SURFACE,
            "text-nexus-bright placeholder:text-nexus-accent/35",
          )}
        />
      </label>

      <div className="flex shrink-0 flex-col">
        <span className="mb-1 shrink-0 text-[10px] font-medium uppercase tracking-wider text-nexus-accent/55">
          {t("editor.icon")}
        </span>

        <div className="mb-1.5 flex shrink-0 flex-wrap gap-1">
          {ROLE_ICON_GROUPS.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              onClick={() => onChange({ ...draft, group: candidate.id })}
              className={cn(
                "nexus-ov-btn rounded-full px-2 py-0.5 text-[11px] transition",
                candidate.id === group.id
                  ? "bg-nexus-accent/20 text-nexus-bright"
                  : "bg-nexus-abyss/50 text-nexus-accent/65 hover:text-nexus-bright",
              )}
            >
              {t(`groups.${candidate.id}`)}
            </button>
          ))}
        </div>

        <div className="grid auto-rows-min grid-cols-8 gap-1">
          {group.icons.map((icon) => (
            <button
              key={icon}
              type="button"
              title={icon}
              onClick={() => onChange({ ...draft, icon })}
              className={cn(
                "flex h-8 items-center justify-center rounded border transition",
                icon === draft.icon
                  ? "border-nexus-accent/55 bg-nexus-accent/20 text-nexus-bright"
                  : "border-nexus-accent/15 bg-nexus-abyss/50 text-nexus-accent/70 hover:text-nexus-bright",
              )}
            >
              <span className="sr-only">{icon}</span>
              <RoleIcon icon={icon} className="size-4" />
            </button>
          ))}
        </div>
      </div>

      {/* The preview is the real row, because that is where it will be read. */}
      <div className="flex shrink-0 items-center gap-2 rounded border border-dashed border-nexus-accent/20 px-2 py-1.5">
        <span className="shrink-0 text-[10px] uppercase tracking-wider text-nexus-accent/45">
          {t("editor.preview")}
        </span>
        <RoleIcon
          icon={draft.icon}
          className="size-3.5 shrink-0 text-nexus-accent/90"
        />
        <span className="shrink-0 text-[13px] text-emerald-300">Kalaghan</span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-[11px]",
            named ? "text-nexus-accent/70" : "text-nexus-accent/35",
          )}
        >
          — {draft.label.trim() || t("editor.unnamed")}
        </span>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          className="nexus-ov-btn rounded px-2.5 py-1 text-xs text-nexus-accent/70 transition hover:text-nexus-bright"
        >
          {t("editor.cancel")}
        </button>

        <OverlayButton type="submit" disabled={!named || busy}>
          {busy ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Check className="size-3.5 text-emerald-300" />
          )}
          {t("editor.save")}
        </OverlayButton>
      </div>
    </form>
  );
}

/**
 * What the raid is made of: link a squad in by code, start one, put one out —
 * or open one, empty but for its organiser, for the players still to come.
 *
 * Commanding your own squad is enough to take it in or out. The rest — the
 * name, the unlinking of somebody else's squad, the opening of a new one —
 * asks for the lead squad, and the buttons simply do not appear otherwise.
 *
 * A squad the reader opened is theirs too: its code is shown, and a click
 * brings the overlay onto it, where it can be renamed, handed over and left.
 */
export function RaidSheet({
  squad,
  raid,
  userId,
  editable,
  api,
  onSwitch,
  onClose,
}: {
  squad: Squad;
  raid: Raid | null;
  userId: string;
  editable: boolean;
  api: SquadApi;
  onSwitch: (squadId: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Raid");
  const [code, setCode] = useState("");
  const leads = Boolean(raid && raid.leadSquadId === squad.id && editable);

  // The same arrangement the board is showing, read from the same store: two
  // lists of the same four squads in two different orders would be a puzzle.
  const layout = useRaidLayout(raid);

  const error =
    api.enterRaid.error ??
    api.startRaid.error ??
    api.unlinkSquad.error ??
    api.openRaidSquad.error;

  const full = Boolean(raid && raid.squads.length >= RAID_MAX_SQUADS);

  return (
    <div className={SHEET}>
      <SheetHeader
        icon={<Flag className="size-4 text-nexus-accent/70" />}
        title={raid ? t("manage") : t("create")}
        onClose={onClose}
      />

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-3 pb-3">
        <p className="shrink-0 text-[11px] leading-relaxed text-nexus-accent/65">
          {t("sheet.intro")}
        </p>

        {raid ? (
          <>
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="mb-1 flex shrink-0 items-baseline justify-between">
                <span className="text-[10px] font-medium uppercase tracking-wider text-nexus-accent/55">
                  {t("sheet.linked")}
                </span>
                <span className="text-[10px] text-nexus-accent/45">
                  {t("sheet.summary", {
                    squads: raid.squads.length,
                    players: raid.squads.reduce(
                      (total, sub) => total + sub.members.length,
                      0,
                    ),
                  })}
                </span>
              </div>

              <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                {layout.squads.map((sub) => {
                  const mine = sub.members.some(
                    (member) => member.userId === userId,
                  );

                  return (
                    <li
                      key={sub.id}
                      className={cn(
                        "group flex items-center gap-2 rounded px-2 py-1.5",
                        SURFACE,
                      )}
                    >
                      <span
                        className={cn(
                          "shrink-0 text-xs font-semibold",
                          mine ? "text-nexus-bright" : "text-nexus-accent",
                        )}
                      >
                        {sub.name}
                      </span>

                      {raid.leadSquadId === sub.id ? (
                        <span title={t("sheet.lead")}>
                          <Crown className="size-3 shrink-0 text-amber-300" />
                          <span className="sr-only">{t("sheet.lead")}</span>
                        </span>
                      ) : null}

                      <span className="min-w-0 flex-1 truncate text-[11px] text-nexus-accent/60">
                        {t("sheet.players", { count: sub.members.length })}
                      </span>

                      {/* Only the codes of the squads you are in are yours to
                          hand out — the one you came from, and the ones you
                          opened. */}
                      <span className="shrink-0 font-mono text-[10px] tracking-widest text-nexus-accent/40">
                        {mine ? sub.code : null}
                      </span>

                      {mine && sub.id !== squad.id ? (
                        <button
                          type="button"
                          title={t("sheet.switchTo", { name: sub.name })}
                          onClick={() => onSwitch(sub.id)}
                          className="nexus-ov-icon flex size-5 shrink-0 items-center justify-center rounded text-nexus-accent/70 transition hover:bg-nexus-accent/15 hover:text-nexus-bright"
                        >
                          <span className="sr-only">
                            {t("sheet.switchTo", { name: sub.name })}
                          </span>
                          <ArrowLeftRight className="size-3" />
                        </button>
                      ) : null}

                      {leads && sub.id !== squad.id ? (
                        <button
                          type="button"
                          title={t("sheet.unlink", { name: sub.name })}
                          onClick={() =>
                            api.unlinkSquad.mutate({
                              squadId: squad.id,
                              targetSquadId: sub.id,
                            })
                          }
                          className="nexus-ov-icon flex size-5 shrink-0 items-center justify-center rounded text-red-300 opacity-0 transition hover:bg-red-500/20 group-hover:opacity-100"
                        >
                          <span className="sr-only">
                            {t("sheet.unlink", { name: sub.name })}
                          </span>
                          <Unlink className="size-3" />
                        </button>
                      ) : (
                        <span className="size-5 shrink-0" />
                      )}
                    </li>
                  );
                })}
              </ul>

              {/*
               * The raid's next squad, before anyone is in it. The organiser
               * leads it for now; the code goes out, and the lead goes to
               * whoever it was meant for once they have joined.
               */}
              {leads ? (
                <OverlayButton
                  className="mt-2 self-start"
                  onClick={() =>
                    api.openRaidSquad.mutate({ squadId: squad.id })
                  }
                  disabled={api.openRaidSquad.isPending || full}
                  title={
                    full
                      ? t("sheet.full", { max: RAID_MAX_SQUADS })
                      : t("sheet.newSquadHint")
                  }
                >
                  {api.openRaidSquad.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Plus className="size-3.5" />
                  )}
                  {t("sheet.newSquad")}
                </OverlayButton>
              ) : null}
            </div>

            <div className="shrink-0 space-y-1.5">
              <p className="flex items-center gap-1.5 text-[10.5px] text-nexus-accent/55">
                <Copy className="size-3" />
                {t.rich("sheet.code", {
                  code: raid.code,
                  value: (chunks) => (
                    <span className="font-mono tracking-widest text-nexus-bright">
                      {chunks}
                    </span>
                  ),
                })}
              </p>

              {editable ? (
                <OverlayButton
                  tone="danger"
                  onClick={() => {
                    api.quitRaid.mutate(squad.id);
                    onClose();
                  }}
                  disabled={api.quitRaid.isPending}
                >
                  <Unlink className="size-3.5" />
                  {t("sheet.leave")}
                </OverlayButton>
              ) : null}
            </div>
          </>
        ) : editable ? (
          <div className="shrink-0 space-y-3">
            <OverlayButton
              onClick={() => api.startRaid.mutate({ squadId: squad.id })}
              disabled={api.startRaid.isPending}
            >
              {api.startRaid.isPending ? (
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
                const typed = code.trim();
                if (typed)
                  api.enterRaid.mutate({ squadId: squad.id, code: typed });
              }}
            >
              <CodeInput
                value={code}
                onChange={setCode}
                label={t("sheet.codeLabel")}
              />
              <OverlayButton
                type="submit"
                disabled={api.enterRaid.isPending || !code.trim()}
              >
                {api.enterRaid.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : null}
                {t("sheet.link")}
              </OverlayButton>
            </form>
          </div>
        ) : (
          <p className="shrink-0 text-[11px] text-nexus-accent/70">
            {t("sheet.onlyCommanders")}
          </p>
        )}

        {error ? (
          <p className="shrink-0 text-[11px] text-red-300">
            {errorText(error)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The members of a squad, one line each, and what a line can do. */
import { useRef, useState } from "react";
import { useTranslations } from "use-intl";
import {
  Check,
  Crown,
  MoreHorizontal,
  Pencil,
  Shield,
  Skull,
  Tag,
  UserMinus,
  X,
} from "lucide-react";
import { RoleIcon, roleOf, rolesOf } from "@/components/squad/role-icon";
import type {
  Squad,
  SquadMember,
  SquadMemberPatch,
  SquadRoleIcon,
} from "@/types/nexus";
import { cn } from "@/lib/utils";
import {
  MenuItem,
  Popover,
  PositionField,
  RowToggle,
  type SquadApi,
  inJoinOrder,
} from "@/components/squad/overlay-ui";

export function MemberList({
  squad,
  userId,
  commands,
  api,
  onRoles,
  indent = false,
}: {
  squad: Squad;
  /** Empty on a sub-squad the reader is not in: those rows are read-only. */
  userId: string | null;
  commands: boolean;
  api: SquadApi;
  /** Opens the roles of this squad — the one the row belongs to. */
  onRoles: (squadId: string) => void;
  indent?: boolean;
}) {
  const squadId = squad.id;

  return (
    <ul className={cn("min-h-0 flex-1 overflow-y-auto", indent && "flex-none")}>
      {inJoinOrder(squad.members).map((member) => (
        <MemberRow
          key={member.userId}
          squad={squad}
          member={member}
          isSelf={member.userId === userId}
          isLeader={squad.leaderId === member.userId}
          // A member writes to their own row; whoever commands writes to
          // anyone's — in their own squad only, which is all the API allows.
          editable={member.userId === userId || commands}
          commands={commands}
          indent={indent}
          onPatch={(patch) =>
            api.patchMember.mutate({ squadId, userId: member.userId, patch })
          }
          // Nobody is put out of their own squad, and the leader is never
          // removed — they leave, or hand over first.
          onRemove={
            commands &&
            member.userId !== userId &&
            member.userId !== squad.leaderId
              ? () =>
                  api.removeMember.mutate({ squadId, userId: member.userId })
              : undefined
          }
          // The rank is never self-reported, and the leader outranks it. Own
          // row included: whoever commands may resign the rank, or take the
          // squad — the same act on themselves as on anyone else.
          onMakeLeader={
            commands && member.userId !== squad.leaderId
              ? () => api.makeLeader.mutate({ squadId, userId: member.userId })
              : undefined
          }
          onRank={
            commands && member.userId !== squad.leaderId
              ? (lieutenant: boolean) =>
                  api.patchMember.mutate({
                    squadId,
                    userId: member.userId,
                    patch: { lieutenant },
                  })
              : undefined
          }
          onRoles={() => onRoles(squadId)}
        />
      ))}
    </ul>
  );
}

/**
 * One member, one line.
 *
 * Left to right: the rank, the role, the name, and the two states worth a
 * glance. Everything else — the position, the rank, the succession, the
 * removal — is behind the `⋯`, which only appears for whoever may use it.
 *
 * The colour is the state and nothing else: green is ready, plain blue is alive
 * and not ready yet, red struck through is down. The role stays monochrome so
 * it cannot be mistaken for any of the three.
 */
function MemberRow({
  squad,
  member,
  isSelf,
  isLeader,
  editable,
  commands,
  indent,
  onPatch,
  onRemove,
  onMakeLeader,
  onRank,
  onRoles,
}: {
  squad: Squad;
  member: SquadMember;
  isSelf: boolean;
  isLeader: boolean;
  editable: boolean;
  commands: boolean;
  indent: boolean;
  onPatch: (patch: SquadMemberPatch) => void;
  onRemove?: () => void;
  onMakeLeader?: () => void;
  /**
   * Absent unless the reader commands, and on the leader's row — the rank is
   * beneath them. Present on the reader's own row, though: a lieutenant may
   * resign, exactly as they may take the rank off anybody else.
   */
  onRank?: (lieutenant: boolean) => void;
  onRoles: () => void;
}) {
  const t = useTranslations("Squad.member");
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const [editingPosition, setEditingPosition] = useState(false);
  const roleButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  const role = roleOf(squad, member.role);
  const down = !member.alive;

  /*
   * «À terre» emporte «prêt», sur l'écran comme dans la base.
   *
   * Le serveur retire le drapeau quand un membre tombe, mais la ligne devance
   * sa réponse : sans ça, le clic qui met quelqu'un à terre laisse une seconde
   * de coche verte sur un pseudo rouge barré. Lu ici plutôt que corrigé au
   * moment du clic pour que ce soit vrai aussi d'une ligne écrite avant que le
   * serveur ne s'en charge.
   */
  const ready = member.ready && member.alive;

  return (
    <li
      data-status={down ? "down" : ready ? "ready" : "idle"}
      className={cn(
        "nexus-ov-row group relative rounded px-1 py-px hover:bg-nexus-accent/5",
        indent && "pl-4",
      )}
    >
      <div className="flex items-center gap-1.5">
        <span className="flex size-3 shrink-0 items-center justify-center">
          {isLeader ? (
            <span title={t("leader")}>
              <Crown className="size-3 text-amber-300" />
              <span className="sr-only">{t("leader")}</span>
            </span>
          ) : member.lieutenant ? (
            <span title={t("lieutenant")}>
              <Shield className="size-3 text-nexus-accent" />
              <span className="sr-only">{t("lieutenant")}</span>
            </span>
          ) : null}
        </span>

        <button
          ref={roleButton}
          type="button"
          title={role ? t("role", { label: role.label }) : t("noRole")}
          disabled={!editable}
          onClick={() => setPicking((open) => !open)}
          className={cn(
            "nexus-ov-icon flex size-5 shrink-0 items-center justify-center rounded transition",
            role ? "text-nexus-accent/90" : "text-nexus-accent/35",
            editable ? "hover:bg-nexus-accent/15" : "cursor-default",
            picking && "bg-nexus-accent/15",
          )}
        >
          <span className="sr-only">
            {role ? t("role", { label: role.label }) : t("pickRole")}
          </span>
          <RoleIcon icon={role?.icon} />
        </button>

        <p
          className={cn(
            "min-w-0 flex-1 truncate text-[13px]",
            down
              ? "text-red-300 line-through decoration-red-300/60"
              : ready
                ? "text-emerald-300"
                : "text-nexus-bright",
            isLeader || isSelf ? "font-medium" : null,
          )}
        >
          {member.name}
        </p>

        <RowToggle
          title={ready ? t("ready") : t("notReady")}
          // A member who is down is not «prêt»: the toggle says so by refusing
          // rather than by hiding, so the row keeps its shape as people fall.
          disabled={!editable || down}
          dimmed={down}
          onClick={() => onPatch({ ready: !member.ready })}
        >
          {ready ? (
            <Check className="size-3.5 text-emerald-300" />
          ) : (
            <X className="size-3.5 text-red-300" />
          )}
        </RowToggle>

        <RowToggle
          title={down ? t("down") : t("alive")}
          disabled={!editable}
          // Tomber retire «prêt» dans le même patch : le serveur le fait de
          // toute façon, et l'envoyer rend la supposition optimiste cohérente
          // au lieu de la faire corriger une seconde plus tard.
          onClick={() =>
            onPatch(down ? { alive: true } : { alive: false, ready: false })
          }
        >
          <Skull
            className={cn(
              "size-3.5",
              down ? "text-red-300" : "text-nexus-accent/25",
            )}
          />
        </RowToggle>

        {editable ? (
          <button
            ref={menuButton}
            type="button"
            title={t("actions")}
            onClick={() => setMenu((open) => !open)}
            className={cn(
              "flex h-5 w-4 shrink-0 items-center justify-center rounded text-nexus-accent/70 transition hover:bg-nexus-accent/15",
              menu ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          >
            <span className="sr-only">
              {t("actionsOn", { name: member.name })}
            </span>
            <MoreHorizontal className="size-3.5" />
          </button>
        ) : (
          <span className="w-4 shrink-0" />
        )}
      </div>

      {editingPosition ? (
        <PositionField
          value={member.position}
          onCommit={(position) => onPatch({ position })}
          onDone={() => setEditingPosition(false)}
        />
      ) : member.position ? (
        <button
          type="button"
          disabled={!editable}
          onClick={() => setEditingPosition(true)}
          className={cn(
            "ml-[44px] block max-w-[calc(100%-44px)] truncate text-left text-[11px] text-nexus-accent/60",
            editable && "hover:text-nexus-accent",
          )}
        >
          {member.position}
        </button>
      ) : null}

      {picking ? (
        <RolePicker
          anchor={roleButton}
          squad={squad}
          current={member.role}
          onPick={(roleId) => {
            onPatch({ role: roleId });
            setPicking(false);
          }}
          onManage={() => {
            setPicking(false);
            onRoles();
          }}
          onClose={() => setPicking(false)}
          canManage={commands}
        />
      ) : null}

      {menu ? (
        <RowMenu
          anchor={menuButton}
          member={member}
          onClose={() => setMenu(false)}
          onPosition={() => setEditingPosition(true)}
          onRank={onRank ? () => onRank(!member.lieutenant) : undefined}
          onMakeLeader={onMakeLeader}
          onRemove={onRemove}
        />
      ) : null}
    </li>
  );
}

/** The squad's roles, two to a row, and the way into the list that holds them. */
function RolePicker({
  anchor,
  squad,
  current,
  onPick,
  onManage,
  onClose,
  canManage,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  squad: Squad;
  current: string | undefined;
  onPick: (roleId: string) => void;
  onManage: () => void;
  onClose: () => void;
  canManage: boolean;
}) {
  const t = useTranslations("SquadRoles");
  const roles = rolesOf(squad);

  return (
    <Popover anchor={anchor} onClose={onClose} className="w-64">
      <div className="grid grid-cols-2 gap-0.5">
        <RoleChip
          label={t("none")}
          selected={!current}
          onClick={() => onPick("")}
        />

        {roles.map((role) => (
          <RoleChip
            key={role.id}
            label={role.label}
            icon={role.icon}
            selected={role.id === current}
            onClick={() => onPick(role.id)}
          />
        ))}
      </div>

      {canManage ? (
        <button
          type="button"
          onClick={onManage}
          className="mt-1 flex w-full items-center gap-1.5 border-t border-nexus-accent/15 px-1.5 pt-1.5 text-[11px] text-nexus-accent/70 transition hover:text-nexus-bright"
        >
          <Tag className="size-3" />
          {t("manage")}
        </button>
      ) : null}
    </Popover>
  );
}

function RoleChip({
  label,
  icon,
  selected,
  onClick,
}: {
  label: string;
  icon?: SquadRoleIcon;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "nexus-ov-btn flex items-center gap-1.5 rounded px-1.5 py-1 text-[11px] transition",
        selected
          ? "bg-nexus-accent/20 text-nexus-bright"
          : "text-nexus-accent/75 hover:bg-nexus-accent/10",
      )}
    >
      <RoleIcon icon={icon} className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}

/** Everything a row can do that is not worth a pixel of its own. */
function RowMenu({
  anchor,
  member,
  onClose,
  onPosition,
  onRank,
  onMakeLeader,
  onRemove,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  member: SquadMember;
  onClose: () => void;
  onPosition: () => void;
  onRank?: () => void;
  onMakeLeader?: () => void;
  onRemove?: () => void;
}) {
  const t = useTranslations("Squad.menu");

  return (
    <Popover anchor={anchor} align="end" onClose={onClose} className="w-48">
      <MenuItem
        icon={<Pencil className="size-3 text-nexus-accent/60" />}
        onClick={() => {
          onPosition();
          onClose();
        }}
      >
        {t("position")}
      </MenuItem>

      {onRank ? (
        <MenuItem
          icon={<Shield className="size-3 text-nexus-accent" />}
          onClick={() => {
            onRank();
            onClose();
          }}
        >
          {member.lieutenant ? t("dismissLieutenant") : t("appointLieutenant")}
        </MenuItem>
      ) : null}

      {onMakeLeader ? (
        <MenuItem
          icon={<Crown className="size-3 text-amber-300" />}
          onClick={() => {
            onMakeLeader();
            onClose();
          }}
        >
          {t("makeLeader")}
        </MenuItem>
      ) : null}

      {onRemove ? (
        <MenuItem
          icon={<UserMinus className="size-3" />}
          tone="danger"
          onClick={() => {
            onRemove();
            onClose();
          }}
        >
          {t("remove")}
        </MenuItem>
      ) : null}
    </Popover>
  );
}

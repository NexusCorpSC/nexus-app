import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  ClipboardCheck,
  Package,
  Rocket,
  Shield,
  type LucideIcon,
} from "lucide-react";
import { cn, formatDate, formatNumber } from "@/lib/utils";
import {
  contractQuantityLabel,
  rewardFor,
  type ContractKind,
  type ContractStatus,
  type DeliveryStatus,
  type OrgContract,
} from "@/types/job-board";

/** The Job Board's own tint, as on the site: gold. */
export const JOB_GOLD = "#F5C46B";

export const KIND_ICONS: Record<ContractKind, LucideIcon> = {
  collect: Package,
  mission: Rocket,
  patrol: Shield,
  task: ClipboardCheck,
};

export function KindIcon({
  kind,
  className,
}: {
  kind: ContractKind;
  className?: string;
}) {
  const Icon = KIND_ICONS[kind];
  return <Icon className={cn("size-4 text-[#F5C46B]", className)} />;
}

type Tone = "warn" | "info" | "ok" | "bad" | "dim" | "gold";

const TONE_CLASSES: Record<Tone, string> = {
  warn: "bg-amber-400/12 text-amber-300",
  info: "bg-nexus-accent/12 text-nexus-accent",
  ok: "bg-emerald-400/12 text-emerald-300",
  bad: "bg-red-400/12 text-red-300",
  dim: "bg-nexus-accent/8 text-nexus-muted",
  gold: "bg-[#F5C46B]/14 text-[#F5C46B]",
};

export function Tag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        "rounded px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap",
        TONE_CLASSES[tone],
      )}
    >
      {children}
    </span>
  );
}

const STATUS_TONES: Record<ContractStatus, Tone> = {
  OPEN: "ok",
  TAKEN: "info",
  FILLED: "gold",
  EXPIRED: "dim",
  CLOSED: "dim",
};

const DELIVERY_TONES: Record<DeliveryStatus, Tone> = {
  PENDING: "warn",
  VALIDATED: "ok",
  REFUSED: "bad",
  WITHDRAWN: "dim",
};

export function ContractStatusTag({ status }: { status: ContractStatus }) {
  const t = useTranslations("JobBoard.status");
  return <Tag tone={STATUS_TONES[status]}>{t(status)}</Tag>;
}

export function DeliveryStatusTag({ status }: { status: DeliveryStatus }) {
  const t = useTranslations("JobBoard.deliveryStatus");
  return <Tag tone={DELIVERY_TONES[status]}>{t(status)}</Tag>;
}

/** Validated in gold, pending hatched, promised as an outline. */
export function ContractProgress({
  contract,
  className,
}: {
  contract: Pick<OrgContract, "target" | "validated"> &
    Partial<Pick<OrgContract, "pending" | "promised">>;
  className?: string;
}) {
  const share = (value = 0) =>
    contract.target > 0
      ? Math.max(0, Math.min(100, (value / contract.target) * 100))
      : 0;
  const validated = share(contract.validated);
  const pending = Math.min(100 - validated, share(contract.pending));
  const promised = Math.min(100 - validated - pending, share(contract.promised));
  return (
    <div
      className={cn(
        "flex h-1.5 overflow-hidden rounded-full bg-nexus-accent/10",
        className,
      )}
    >
      <div className="h-full bg-[#F5C46B]" style={{ width: `${validated}%` }} />
      <div
        className="h-full bg-[repeating-linear-gradient(135deg,#F5C46B66_0_3px,transparent_3px_6px)]"
        style={{ width: `${pending}%` }}
      />
      <div
        className="h-full border border-[#F5C46B]/40"
        style={{ width: `${promised}%` }}
      />
    </div>
  );
}

export type JobT = ReturnType<typeof useTranslations<"JobBoard">>;

/** « 10 SCU de Fer », « Tech Smugglers », « 4 créneaux » : ce qu'il faut. */
export function contractObject(
  contract: Pick<
    OrgContract,
    "kind" | "target" | "unit" | "name" | "mission" | "place" | "slots"
  >,
  t: JobT,
): string {
  switch (contract.kind) {
    case "collect":
      return t("object.collect", {
        quantity: contractQuantityLabel(contract.target, contract.unit),
        name: contract.name ?? "",
      });
    case "mission":
      return t("object.mission", {
        count: contract.target,
        mission: contract.mission?.title ?? "",
      });
    case "patrol":
      return t("object.patrol", {
        count: contract.slots?.length ?? contract.target,
        place: contract.place?.name ?? "",
      });
    default:
      return t("object.task", { count: contract.target });
  }
}

/** « 12 000 aUEC / SCU », « Cagnotte 500 000 aUEC », or nothing. */
export function rewardLabel(
  contract: Pick<OrgContract, "reward" | "unit">,
  t: JobT,
): string | null {
  const reward = contract.reward;
  if (reward.kind === "perUnit") {
    return t("reward.perUnit", {
      amount: formatNumber(reward.amount),
      unit: contract.unit ?? t("reward.unitShort"),
    });
  }
  if (reward.kind === "pool") {
    return t("reward.pool", { amount: formatNumber(reward.amount) });
  }
  if (reward.kind === "text") return reward.text;
  return null;
}

/** What a validated quantity pays, as the site computes it. */
export function payFor(
  contract: Pick<OrgContract, "reward" | "target">,
  quantity: number,
): number | undefined {
  return rewardFor(contract.reward, quantity, contract.target);
}

/** The facts of a contract on one line: progress, quality, reward, due date. */
export function contractFacts(contract: OrgContract, t: JobT): string {
  const parts = [
    t("progress", {
      done: contractQuantityLabel(contract.validated, contract.unit),
      target: contractQuantityLabel(contract.target, contract.unit),
    }),
  ];
  if (contract.minQuality !== undefined) {
    parts.push(t("minQuality", { quality: contract.minQuality }));
  }
  const reward = rewardLabel(contract, t);
  if (reward) parts.push(reward);
  parts.push(t("meritEach", { merit: contract.meritPerUnit }));
  if (contract.dueAt) parts.push(t("due", { date: formatDate(contract.dueAt) }));
  return parts.join(" · ");
}

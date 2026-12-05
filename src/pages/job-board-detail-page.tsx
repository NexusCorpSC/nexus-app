import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
import { ExternalLink, FileText, MapPin, ScrollText } from "lucide-react";
import { useTranslations } from "use-intl";
import { useAuth } from "@/auth/auth-context";
import { BackLink } from "@/components/layout/back-link";
import {
  ContractProgress,
  ContractStatusTag,
  contractFacts,
  contractObject,
  DeliveryStatusTag,
  KindIcon,
  payFor,
  type JobT,
} from "@/components/job-board/contract-ui";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  SectionTitle,
  Select,
} from "@/components/ui";
import {
  changeContract,
  declareDelivery,
  getContractDetail,
  leaveContract,
  reviewDelivery,
  takeContract,
  type DeliveryInput,
  type ReviewAction,
} from "@/lib/api/job-board";
import {
  contractDetailKey,
  contractErrorCode,
  MY_JOB_BOARD_KEY,
  ORG_JOB_BOARD_KEY,
  PATROL_EVENT,
  startPatrol,
  stopPatrol,
} from "@/lib/job-board";
import { openOnSite } from "@/lib/org-events";
import { getStoredPatrol, type StoredPatrol } from "@/lib/settings";
import { cn, formatAgo, formatDate, formatUEC } from "@/lib/utils";
import { showOverlay } from "@/lib/windows";
import {
  contractPath,
  contractQuantityLabel,
  DELIVERY_HOWS,
  type ContractDelivery,
  type ContractDetail,
  type DeliveryHow,
  type OrgContract,
} from "@/types/job-board";

function errorText(cause: unknown, t: JobT): string {
  const code = contractErrorCode(cause);
  return code ? t(`errors.${code}`) : t("errors.unknown");
}

/** The patrol in progress, kept in the store and redrawn when it changes. */
function useStoredPatrol(): StoredPatrol | null {
  const [patrol, setPatrol] = useState<StoredPatrol | null>(null);
  useEffect(() => {
    let alive = true;
    void getStoredPatrol().then((stored) => alive && setPatrol(stored));
    const stop = listen<StoredPatrol | null>(PATROL_EVENT, (event) =>
      setPatrol(event.payload),
    );
    return () => {
      alive = false;
      void stop.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);
  return patrol;
}

/**
 * One contract of the Job Board: what it asks, my engagement, the delivery to
 * declare — filled in from the game log or the patrol when the app saw it —
 * and the deliveries, which the receiver validates by hand.
 */
export default function JobBoardDetailPage() {
  const t = useTranslations("JobBoard");
  const { contractId = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const highlighted = searchParams.get("delivery");
  const queryClient = useQueryClient();

  const detail = useQuery({
    queryKey: contractDetailKey(contractId),
    queryFn: () => getContractDetail(contractId),
    enabled: Boolean(contractId),
  });

  useEffect(() => {
    if (!highlighted || !detail.data) return;
    document
      .getElementById(`delivery-${highlighted}`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlighted, detail.data]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: contractDetailKey(contractId) });
    void queryClient.invalidateQueries({ queryKey: ORG_JOB_BOARD_KEY });
    void queryClient.invalidateQueries({ queryKey: MY_JOB_BOARD_KEY });
  };

  if (detail.isLoading) return <LoadingState />;
  if (detail.error || !detail.data) {
    return (
      <div>
        <BackLink to="/job-board">{t("back")}</BackLink>
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      </div>
    );
  }

  const { contract } = detail.data;
  const fromLog = searchParams.get("mission")
    ? {
        missionTitle: searchParams.get("mission") ?? "",
        runId: searchParams.get("run"),
        at: searchParams.get("at") ?? undefined,
      }
    : null;

  return (
    <div className="space-y-5">
      <BackLink to={`/job-board?org=${contract.orgId}`}>{t("back")}</BackLink>
      <header className="flex items-start gap-3">
        <KindIcon kind={contract.kind} className="mt-2 size-5" />
        <div className="min-w-0 flex-1">
          <h1 className="nexus-title font-display text-[26px] leading-tight font-bold text-nexus-white">
            {contract.priority ? "★ " : ""}
            {contract.title}
          </h1>
          <p className="mt-1 text-sm text-nexus-muted">
            {contract.orgName} · {contractObject(contract, t)} ·{" "}
            {t(`modes.${contract.mode}`)}
          </p>
        </div>
        <ContractStatusTag status={contract.status} />
      </header>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          <Card className="space-y-3 p-4">
            <ContractProgress contract={contract} />
            <p className="text-sm text-nexus-bright">{contractFacts(contract, t)}</p>
            <p className="text-xs text-nexus-muted">
              {t("receiver", { name: contract.receiver.name })}
              {contract.recurrence
                ? ` · ${t("recurrence", { days: contract.recurrence.periodDays, date: formatDate(contract.recurrence.nextAt) })}`
                : ""}
            </p>
            {contract.place ? (
              <p className="flex items-center gap-1.5 text-xs text-nexus-muted">
                <MapPin className="size-3.5" />
                {contract.place.name}
              </p>
            ) : null}
            {contract.note ? (
              <p className="text-sm whitespace-pre-wrap text-nexus-bright/90">
                {contract.note}
              </p>
            ) : null}
          </Card>

          {contract.slots && contract.slots.length > 0 ? (
            <Slots contract={contract} onChange={refresh} />
          ) : null}

          <section>
            <SectionTitle aside={String(detail.data.parts.length)}>
              {t("commitments")}
            </SectionTitle>
            {detail.data.parts.length === 0 ? (
              <p className="text-sm text-nexus-muted">{t("noCommitment")}</p>
            ) : (
              <Card className="divide-y divide-nexus-accent/10">
                {detail.data.parts.map((part) => (
                  <div key={part.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="flex-1 truncate text-nexus-white">{part.user.name}</span>
                    <span className="text-xs text-nexus-muted">
                      {t("partLine", {
                        promised: contractQuantityLabel(part.promised, contract.unit),
                        validated: contractQuantityLabel(part.validated, contract.unit),
                      })}
                    </span>
                  </div>
                ))}
              </Card>
            )}
          </section>

          <section>
            <SectionTitle aside={String(detail.data.deliveries.length)}>
              {t("deliveries")}
            </SectionTitle>
            {detail.data.deliveries.length === 0 ? (
              <EmptyState title={t("noDelivery")} />
            ) : (
              <div className="space-y-2">
                {detail.data.deliveries.map((delivery) => (
                  <DeliveryLine
                    key={delivery.id}
                    delivery={delivery}
                    contract={contract}
                    highlighted={delivery.id === highlighted}
                    onChange={refresh}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-4">
          <Engagement contract={contract} onChange={refresh} />
          {contract.myPart?.engaged && contract.kind === "patrol" ? (
            <PatrolCard contract={contract} />
          ) : null}
          {contract.myPart?.engaged &&
          (contract.status === "OPEN" ||
            contract.status === "TAKEN" ||
            contract.status === "FILLED") ? (
            <DeclareForm
              detail={detail.data}
              fromLog={fromLog}
              onDone={() => {
                if (fromLog) {
                  const next = new URLSearchParams(searchParams);
                  next.delete("mission");
                  next.delete("run");
                  next.delete("at");
                  setSearchParams(next, { replace: true });
                }
                refresh();
              }}
            />
          ) : fromLog ? (
            <Card className="p-4 text-sm text-nexus-muted">
              {t("engageFirst", { mission: fromLog.missionTitle })}
            </Card>
          ) : null}
          <Manage contract={contract} onChange={refresh} />
        </aside>
      </div>
    </div>
  );
}

function Engagement({
  contract,
  onChange,
}: {
  contract: OrgContract;
  onChange: () => void;
}) {
  const t = useTranslations("JobBoard");
  const [promised, setPromised] = useState("");
  const [error, setError] = useState<string | null>(null);
  const take = useMutation({
    mutationFn: () =>
      takeContract(contract.id, {
        promised: promised.trim() ? Number(promised) : undefined,
      }),
    onSuccess: () => {
      setError(null);
      onChange();
    },
    onError: (cause) => setError(errorText(cause, t)),
  });
  const leave = useMutation({
    mutationFn: () => leaveContract(contract.id),
    onSuccess: () => {
      setError(null);
      onChange();
    },
    onError: (cause) => setError(errorText(cause, t)),
  });
  const open = contract.status === "OPEN" || contract.status === "TAKEN";
  const part = contract.myPart;

  return (
    <Card className="space-y-3 p-4">
      <SectionTitle className="mb-0">{t("myEngagement")}</SectionTitle>
      {part?.engaged ? (
        <>
          <p className="text-sm text-[#F5C46B]">
            {t("myPart", {
              promised: contractQuantityLabel(part.promised, contract.unit),
              validated: contractQuantityLabel(part.validated, contract.unit),
            })}
          </p>
          {part.pending > 0 ? (
            <p className="text-xs text-amber-300">
              {t("myPending", {
                quantity: contractQuantityLabel(part.pending, contract.unit),
              })}
            </p>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            disabled={leave.isPending}
            onClick={() => leave.mutate()}
          >
            {t("leave")}
          </Button>
        </>
      ) : open &&
        contract.kind !== "patrol" &&
        !(contract.mode === "solo" && contract.participants > 0) ? (
        <>
          {contract.mode === "team" ? (
            <Field label={t("promised")}>
              <Input
                type="number"
                min={0}
                max={contract.perPlayerCap ?? contract.target}
                value={promised}
                placeholder={contractQuantityLabel(contract.remaining, contract.unit)}
                onChange={(event) => setPromised(event.target.value)}
              />
            </Field>
          ) : null}
          <p className="text-xs text-nexus-muted">{t("promiseHint")}</p>
          <Button disabled={take.isPending} onClick={() => take.mutate()}>
            {t("engage")}
          </Button>
        </>
      ) : contract.kind === "patrol" && open ? (
        <p className="text-sm text-nexus-muted">{t("takeSlot")}</p>
      ) : (
        <p className="text-sm text-nexus-muted">{t("notOpen")}</p>
      )}
      {error ? <p className="text-xs text-red-300">{error}</p> : null}
    </Card>
  );
}

function Slots({
  contract,
  onChange,
}: {
  contract: OrgContract;
  onChange: () => void;
}) {
  const t = useTranslations("JobBoard");
  const { user } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const mine = contract.myPart?.slotIds ?? [];
  const toggle = useMutation({
    mutationFn: async (slotId: string) => {
      if (mine.includes(slotId)) await leaveContract(contract.id, slotId);
      else await takeContract(contract.id, { slotIds: [...mine, slotId] });
    },
    onSuccess: () => {
      setError(null);
      onChange();
    },
    onError: (cause) => setError(errorText(cause, t)),
  });
  const open = contract.status === "OPEN" || contract.status === "TAKEN";

  return (
    <section>
      <SectionTitle>{t("slots")}</SectionTitle>
      <Card className="divide-y divide-nexus-accent/10">
        {(contract.slots ?? []).map((slot) => {
          const takenByMe = slot.takenBy?.id === user?.id || mine.includes(slot.id);
          const takenByOther = Boolean(slot.takenBy) && !takenByMe;
          return (
            <div key={slot.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <span className="flex-1 text-nexus-white">
                {formatDate(slot.start)} → {formatDate(slot.end)}
              </span>
              <span className="text-xs text-nexus-muted">
                {slot.takenBy ? slot.takenBy.name : t("slotFree")}
              </span>
              {open && !takenByOther ? (
                <Button
                  size="sm"
                  variant={takenByMe ? "ghost" : "primary"}
                  disabled={toggle.isPending}
                  onClick={() => toggle.mutate(slot.id)}
                >
                  {takenByMe ? t("giveSlot") : t("takeSlotButton")}
                </Button>
              ) : null}
            </div>
          );
        })}
      </Card>
      {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}
    </section>
  );
}

function PatrolCard({ contract }: { contract: OrgContract }) {
  const t = useTranslations("JobBoard");
  const patrol = useStoredPatrol();
  const here = patrol?.contractId === contract.id ? patrol : null;
  const firstSlot = contract.myPart?.slotIds[0] ?? null;

  return (
    <Card className="space-y-2 p-4">
      <SectionTitle className="mb-0">{t("patrol.title")}</SectionTitle>
      {here ? (
        <>
          <p className="text-sm text-nexus-bright">
            {t("patrol.running", {
              since: formatAgo(here.start),
              fixes: here.fixes.length,
            })}
          </p>
          <Button variant="ghost" size="sm" onClick={() => void stopPatrol()}>
            {t("patrol.stop")}
          </Button>
        </>
      ) : (
        <>
          <p className="text-xs text-nexus-muted">{t("patrol.hint")}</p>
          {patrol ? (
            <p className="text-xs text-amber-300">
              {t("patrol.other", { title: patrol.title })}
            </p>
          ) : null}
          <Button
            size="sm"
            disabled={Boolean(patrol)}
            onClick={() =>
              void startPatrol(contract, firstSlot).then(() => showOverlay("nps"))
            }
          >
            {t("patrol.start")}
          </Button>
        </>
      )}
    </Card>
  );
}

function DeclareForm({
  detail,
  fromLog,
  onDone,
}: {
  detail: ContractDetail;
  fromLog: { missionTitle: string; runId: string | null; at?: string } | null;
  onDone: () => void;
}) {
  const t = useTranslations("JobBoard");
  const { contract, lots } = detail;
  const patrol = useStoredPatrol();
  const ownPatrol = patrol?.contractId === contract.id ? patrol : null;
  const left = Math.max(
    1,
    Math.min(
      contract.remaining || 1,
      contract.myPart
        ? contract.myPart.promised - contract.myPart.validated - contract.myPart.pending || contract.remaining || 1
        : 1,
    ),
  );
  const [quantity, setQuantity] = useState(
    contract.kind === "collect" ? String(left) : "1",
  );
  const [quality, setQuality] = useState("");
  const [lotId, setLotId] = useState("");
  const [how, setHow] = useState<DeliveryHow>(
    contract.kind === "collect" ? "deposit" : "other",
  );
  const [slotId, setSlotId] = useState(contract.myPart?.slotIds[0] ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const declare = useMutation({
    mutationFn: async () => {
      const input: DeliveryInput = {
        quantity: Number(quantity),
        quality: quality.trim() ? Number(quality) : null,
        how,
        note: note.trim() || null,
        inventoryItemId: lotId || null,
        slotId: slotId || null,
      };
      if (fromLog) {
        input.proof = {
          gameLog: {
            missionTitle: fromLog.missionTitle,
            runId: fromLog.runId,
            at: fromLog.at,
          },
        };
      } else if (ownPatrol) {
        input.proof = {
          patrol: {
            start: ownPatrol.start,
            end: new Date().toISOString(),
            fixes: ownPatrol.fixes,
          },
        };
      }
      const delivery = await declareDelivery(contract.id, input);
      if (ownPatrol && !fromLog) await stopPatrol();
      return delivery;
    },
    onSuccess: () => {
      setError(null);
      setNote("");
      // La déclaration est faite : le formulaire repart de zéro.
      setLotId("");
      setQuality("");
      setQuantity(contract.kind === "collect" ? "" : "1");
      onDone();
    },
    onError: (cause) => setError(errorText(cause, t)),
  });

  const chosenLot = lots.find((lot) => lot.id === lotId);

  return (
    <Card className="space-y-3 p-4">
      <SectionTitle className="mb-0">{t("declare.title")}</SectionTitle>
      {fromLog ? (
        <p className="flex items-start gap-1.5 rounded bg-[#F5C46B]/10 p-2 text-xs text-[#F5C46B]">
          <ScrollText className="mt-0.5 size-3.5 shrink-0" />
          {t("declare.fromLog", { mission: fromLog.missionTitle })}
        </p>
      ) : ownPatrol ? (
        <p className="rounded bg-[#F5C46B]/10 p-2 text-xs text-[#F5C46B]">
          {t("declare.fromPatrol", { fixes: ownPatrol.fixes.length })}
        </p>
      ) : null}
      {contract.kind === "collect" && lots.length > 0 ? (
        <Field label={t("declare.lot")}>
          <Select
            value={lotId}
            onChange={(event) => {
              const next = lots.find((lot) => lot.id === event.target.value);
              setLotId(event.target.value);
              if (next) {
                setQuantity(String(Math.min(next.quantity, left)));
                if (next.quality !== undefined) setQuality(String(next.quality));
              }
            }}
          >
            <option value="">{t("declare.noLot")}</option>
            {lots.map((lot) => (
              <option key={lot.id} value={lot.id}>
                {lot.name} · {contractQuantityLabel(lot.quantity, contract.unit)}
                {lot.quality !== undefined ? ` · Q${lot.quality}` : ""}
                {lot.locationName ? ` · ${lot.locationName}` : ""}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <Field label={t("declare.quantity")}>
          <Input
            type="number"
            min={0}
            step="any"
            max={chosenLot?.quantity}
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </Field>
        {contract.kind === "collect" ? (
          <Field label={t("declare.quality")}>
            <Input
              type="number"
              min={0}
              max={1000}
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
            />
          </Field>
        ) : null}
      </div>
      {contract.kind === "patrol" && (contract.myPart?.slotIds.length ?? 0) > 0 ? (
        <Field label={t("declare.slot")}>
          <Select value={slotId} onChange={(event) => setSlotId(event.target.value)}>
            {(contract.slots ?? [])
              .filter((slot) => contract.myPart?.slotIds.includes(slot.id))
              .map((slot) => (
                <option key={slot.id} value={slot.id}>
                  {formatDate(slot.start)} → {formatDate(slot.end)}
                </option>
              ))}
          </Select>
        </Field>
      ) : null}
      <Field label={t("declare.how")}>
        <Select
          value={how}
          onChange={(event) => setHow(event.target.value as DeliveryHow)}
        >
          {DELIVERY_HOWS.map((value) => (
            <option key={value} value={value}>
              {t(`how.${value}`)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t("declare.note")}>
        <Input value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <p className="text-xs text-nexus-muted">{t("declare.hint")}</p>
      {error ? <p className="text-xs text-red-300">{error}</p> : null}
      <Button
        disabled={declare.isPending || !(Number(quantity) > 0)}
        onClick={() => declare.mutate()}
      >
        {t("declare.submit")}
      </Button>
    </Card>
  );
}

function DeliveryLine({
  delivery,
  contract,
  highlighted,
  onChange,
}: {
  delivery: ContractDelivery;
  contract: OrgContract;
  highlighted: boolean;
  onChange: () => void;
}) {
  const t = useTranslations("JobBoard");
  const { user } = useAuth();
  const [quantity, setQuantity] = useState(String(delivery.quantity));
  const [reason, setReason] = useState("");
  const [refusing, setRefusing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = useMutation({
    mutationFn: (input: ReviewAction) => reviewDelivery(delivery.id, input),
    onSuccess: () => {
      setError(null);
      setRefusing(false);
      onChange();
    },
    onError: (cause) => setError(errorText(cause, t)),
  });
  const mine = delivery.user.id === user?.id;
  const pending = delivery.status === "PENDING";
  // Un réceptionnaire ne tranche pas ses propres livraisons : un éditeur s'en charge.
  const reviews = contract.canReview && !(mine && !contract.canManage);
  const pay = payFor(contract, delivery.validatedQuantity ?? 0);

  return (
    <Card
      className={cn(
        "space-y-2 p-3",
        highlighted && "border-[#F5C46B]/60",
      )}
    >
      <div id={`delivery-${delivery.id}`} className="flex items-center gap-2 text-sm">
        <span className="flex-1 truncate text-nexus-white">
          {t("deliveredBy", {
            name: delivery.user.name,
            quantity: contractQuantityLabel(delivery.quantity, contract.unit),
          })}
          {delivery.quality !== undefined ? ` · Q${delivery.quality}` : ""}
        </span>
        <span className="text-xs text-nexus-dim">{formatAgo(delivery.createdAt)}</span>
        <DeliveryStatusTag status={delivery.status} />
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-nexus-muted">
        <span>{t(`how.${delivery.how}`)}</span>
        {delivery.lotName ? <span>{t("lot", { name: delivery.lotName })}</span> : null}
        {delivery.proof?.gameLog ? (
          <span className="flex items-center gap-1 text-[#F5C46B]">
            <FileText className="size-3" />
            {t("proof.gameLog", { mission: delivery.proof.gameLog.missionTitle })}
          </span>
        ) : null}
        {delivery.proof?.patrol ? (
          <span className="text-[#F5C46B]">
            {delivery.proof.patrol.nearKm !== undefined
              ? t("proof.patrolNear", {
                  fixes: delivery.proof.patrol.fixes,
                  near: delivery.proof.patrol.nearFixes ?? 0,
                  km: Math.round(delivery.proof.patrol.nearKm * 10) / 10,
                })
              : t("proof.patrol", { fixes: delivery.proof.patrol.fixes })}
          </span>
        ) : null}
        {delivery.nearDelivery ? (
          <span className="text-amber-300">
            {t("proof.near", { name: delivery.nearDelivery.userName })}
          </span>
        ) : null}
        {delivery.status === "VALIDATED" ? (
          <span className="text-emerald-300">
            {t("validatedLine", {
              quantity: contractQuantityLabel(delivery.validatedQuantity ?? 0, contract.unit),
              merit: delivery.merit ?? 0,
            })}
            {pay ? ` · ${formatUEC(pay)}` : ""}
            {delivery.paidAt ? ` · ${t("paid")}` : ""}
          </span>
        ) : null}
        {delivery.reason ? <span className="text-red-300">{delivery.reason}</span> : null}
      </div>
      {delivery.note ? (
        <p className="text-xs whitespace-pre-wrap text-nexus-bright/80">{delivery.note}</p>
      ) : null}

      {reviews && pending ? (
        refusing ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="min-w-40 flex-1"
              placeholder={t("refuseReason")}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <Button
              variant="danger"
              size="sm"
              disabled={act.isPending}
              onClick={() => act.mutate({ action: "refuse", reason: reason.trim() || undefined })}
            >
              {t("refuse")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setRefusing(false)}>
              {t("cancel")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="number"
              min={0}
              max={delivery.quantity}
              step="any"
              className="w-24"
              aria-label={t("validateQuantity")}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
            <Button
              size="sm"
              disabled={act.isPending || !(Number(quantity) > 0)}
              onClick={() => act.mutate({ action: "validate", quantity: Number(quantity) })}
            >
              {t("validate")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setRefusing(true)}>
              {t("refuse")}
            </Button>
          </div>
        )
      ) : null}
      {reviews && delivery.status === "VALIDATED" && pay && !delivery.paidAt ? (
        <Button
          variant="outline"
          size="sm"
          disabled={act.isPending}
          onClick={() => act.mutate({ action: "pay" })}
        >
          {t("markPaid")}
        </Button>
      ) : null}
      {mine && pending ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={act.isPending}
          onClick={() => act.mutate({ action: "withdraw" })}
        >
          {t("withdraw")}
        </Button>
      ) : null}
      {error ? <p className="text-xs text-red-300">{error}</p> : null}
    </Card>
  );
}

function Manage({
  contract,
  onChange,
}: {
  contract: OrgContract;
  onChange: () => void;
}) {
  const t = useTranslations("JobBoard");
  const [error, setError] = useState<string | null>(null);
  const change = useMutation({
    mutationFn: (action: "close" | "reopen") => changeContract(contract.id, action),
    onSuccess: () => {
      setError(null);
      onChange();
    },
    onError: (cause) => setError(errorText(cause, t)),
  });

  return (
    <Card className="space-y-2 p-4">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void openOnSite(contractPath(contract.orgId, contract.id))}
      >
        <ExternalLink className="size-3.5" />
        {t("openOnSite")}
      </Button>
      {contract.canManage ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              void openOnSite(`${contractPath(contract.orgId, contract.id)}/edit`)
            }
          >
            {t("edit")}
          </Button>
          {/* Un contrat rempli se rouvre en relevant son objectif, sur le site. */}
          {contract.status === "FILLED" ? null : contract.status === "CLOSED" ? (
            <Button
              variant="outline"
              size="sm"
              disabled={change.isPending}
              onClick={() => change.mutate("reopen")}
            >
              {t("reopen")}
            </Button>
          ) : (
            <Button
              variant="danger"
              size="sm"
              disabled={change.isPending}
              onClick={() => change.mutate("close")}
            >
              {t("close")}
            </Button>
          )}
        </>
      ) : null}
      {error ? <p className="text-xs text-red-300">{error}</p> : null}
    </Card>
  );
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { CalendarClock, Check, Copy, ExternalLink, MapPin } from "lucide-react";
import { useTranslations } from "use-intl";
import { BackLink } from "@/components/layout/back-link";
import {
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  LoadingState,
} from "@/components/ui";
import { getOrderDetail, sendOrderCommand } from "@/lib/api/orders";
import {
  OPEN_STATUSES,
  openOrder,
  orderDetailKey,
  orderErrorCode,
  ORDERS_KEY,
  STATUS_TONES,
  type StatusTone,
} from "@/lib/orders";
import { cn, formatNumber } from "@/lib/utils";
import { getLocale } from "@/i18n/locale";
import type {
  AppOrderDetail,
  OrderAction,
  OrderCommand,
  OrderStatus,
} from "@/types/nexus";

const TONE_CLASSES: Record<StatusTone, string> = {
  warn: "bg-amber-400/12 text-amber-300",
  info: "bg-nexus-accent/12 text-nexus-accent",
  ok: "bg-emerald-400/12 text-emerald-300",
  bad: "bg-red-400/12 text-red-300",
  dim: "bg-nexus-accent/8 text-nexus-muted",
};

/** The place of each step on the progress bar, as on the site. */
const STEP_OF: Record<OrderStatus, number> = {
  PENDING: 0,
  QUOTED: 1,
  CONFIRMED: 2,
  ACCEPTED: 2,
  READY: 3,
  DELIVERED: 4,
  REFUSED: -1,
  CANCELLED: -1,
};

/** Steps that cannot be taken back: a second click confirms them. */
const CONFIRMED_ACTIONS = ["cancel", "refuse", "decline", "deliver"] as const;
type ConfirmedAction = (typeof CONFIRMED_ACTIONS)[number];

function needsConfirm(action: OrderAction): action is ConfirmedAction {
  return (CONFIRMED_ACTIONS as readonly OrderAction[]).includes(action);
}

/** The codes the site may answer with, each with its own sentence. */
const ERROR_CODES = [
  "NOT_ALLOWED",
  "NOT_ENOUGH_STOCK",
  "INVALID_QUOTE",
  "MESSAGE_REQUIRED",
  "INVALID_DATE",
  "CLOSED",
] as const;
type ErrorCode = (typeof ERROR_CODES)[number];

function isErrorCode(code: string | null): code is ErrorCode {
  return (ERROR_CODES as readonly (string | null)[]).includes(code);
}

const STEP_KEYS = ["0", "1", "2", "3", "4"] as const;
/** Steps that close the order rather than move it on. */
const SECONDARY: OrderAction[] = ["cancel", "refuse", "decline"];
const MAX_MESSAGE = 2000;
/** How often the open order reloads, to show what the other side did. */
const DETAIL_REFRESH_MS = 30_000;

/** An error from the last command, shown next to the form that sent it. */
type CommandError = { where: "controls" | "meeting"; text: string };

function dateTime(value: string, withWeekday = false) {
  return new Date(value).toLocaleString(getLocale(), {
    ...(withWeekday && { weekday: "short" }),
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** «2026-12-06T21:00» for a datetime-local field, in the reader's zone. */
function toLocalInput(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * One marketplace order, from the reader's side: its number and next step,
 * the rendez-vous with the other side's RSI handle, the thread, and what the
 * reader can do now (reply, confirm, quote, mark ready, hand over…).
 */
export default function OrderDetailPage() {
  const t = useTranslations("Orders");
  const { orderId = "" } = useParams();
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: orderDetailKey(orderId),
    queryFn: () => getOrderDetail(orderId),
    enabled: Boolean(orderId),
    // The other side acts too: reload while the page is open.
    refetchInterval: DETAIL_REFRESH_MS,
  });
  const [error, setError] = useState<CommandError | null>(null);

  const command = useMutation({
    mutationFn: (input: OrderCommand) => sendOrderCommand(orderId, input),
    onSuccess: (order) => {
      setError(null);
      queryClient.setQueryData(orderDetailKey(orderId), order);
      // The list only: the detail was just replaced by the answer.
      void queryClient.invalidateQueries({
        queryKey: ORDERS_KEY,
        predicate: (query) => query.queryKey[1] !== "detail",
      });
    },
    onError: (cause, input) => {
      const code = orderErrorCode(cause);
      setError({
        where: input.type === "meeting" ? "meeting" : "controls",
        text: isErrorCode(code)
          ? t(`detail.errors.${code}`)
          : t("detail.errors.generic"),
      });
      // A refusal usually means the order moved on: show where it stands.
      void queryClient.invalidateQueries({
        queryKey: orderDetailKey(orderId),
      });
    },
  });
  /** Sends a command; true once the site took it, so forms clear only then. */
  const run = (input: OrderCommand) =>
    command.mutateAsync(input).then(
      () => true,
      () => false,
    );

  if (detail.isPending) return <LoadingState />;
  // A failed background reload keeps the page and what is being typed.
  if (detail.isError && !detail.data) {
    return (
      <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
    );
  }
  const order = detail.data;

  return (
    <div className="space-y-5">
      <BackLink to="/orders">{t("detail.back")}</BackLink>
      <OrderHeader order={order} />
      <Progress order={order} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="order-2 min-w-0 space-y-4 lg:order-1">
          <Thread order={order} />
          <Controls
            order={order}
            pending={command.isPending}
            error={error?.where === "controls" ? error.text : null}
            onCommand={run}
          />
        </div>
        <div className="order-1 space-y-3 lg:order-2">
          <Meeting
            order={order}
            pending={command.isPending}
            error={error?.where === "meeting" ? error.text : null}
            onCommand={run}
          />
          <Contents order={order} />
          <p className="text-xs text-nexus-muted">{t("detail.paymentNote")}</p>
        </div>
      </div>
    </div>
  );
}

function StatusTag({ status }: { status: OrderStatus }) {
  const t = useTranslations("Orders.status");
  return (
    <span
      className={cn(
        "rounded px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap",
        TONE_CLASSES[STATUS_TONES[status]],
      )}
    >
      {t(status)}
    </span>
  );
}

function OrderHeader({ order }: { order: AppOrderDetail }) {
  const t = useTranslations("Orders");
  const title =
    order.lines.length === 1
      ? `${order.lines[0].quantity} × ${order.lines[0].name}`
      : order.kind === "DIRECT"
        ? t("detail.titleDirect")
        : t("detail.titleCustom");
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h1 className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xl font-bold text-nexus-white">
          {title}
          {order.reference ? (
            <span className="rounded border border-nexus-accent/25 bg-nexus-accent/8 px-2 py-0.5 font-mono text-xs text-nexus-bright">
              {t("detail.number", { number: order.reference })}
            </span>
          ) : null}
        </h1>
        <p className="text-[13px] text-nexus-muted">
          {order.role === "buyer" ? order.shopName : order.buyerName}
          {" · "}
          {dateTime(order.createdAt)}
        </p>
      </div>
      <div className="flex flex-col items-end gap-1.5">
        <div className="flex items-center gap-2">
          <StatusTag status={order.status} />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void openOrder(order.path)}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t("detail.onSite")}
          </Button>
        </div>
        <p className="text-[13px] text-nexus-white">
          <span className="text-nexus-muted">{t("detail.nextStep")} </span>
          {t(`detail.next.${order.role}.${order.status}`)}
        </p>
      </div>
    </header>
  );
}

function Progress({ order }: { order: AppOrderDetail }) {
  const t = useTranslations("Orders");
  const steps = order.kind === "DIRECT" ? [0, 2, 3, 4] : [0, 1, 2, 3, 4];
  const current = STEP_OF[order.status];
  const closed = current < 0;
  return (
    <ol
      className={cn("flex gap-1.5", closed && "opacity-40")}
      aria-label={t("detail.progress")}
    >
      {steps.map((step) => {
        const done = !closed && current >= step;
        return (
          <li
            key={step}
            className={cn(
              "flex flex-1 flex-col gap-1.5 text-xs",
              done ? "text-nexus-white" : "text-nexus-muted",
            )}
          >
            <span
              className={cn(
                "h-1 rounded-full",
                done ? "bg-emerald-300/80" : "bg-nexus-accent/20",
              )}
            />
            {t(`detail.steps.${STEP_KEYS[step]}`)}
          </li>
        );
      })}
    </ol>
  );
}

function Thread({ order }: { order: AppOrderDetail }) {
  const t = useTranslations("Orders");
  return (
    <ol className="space-y-2.5" aria-label={t("detail.thread")}>
      {order.timeline.map((entry) => {
        const name = entry.authorName || t(`detail.roles.${entry.role}`);
        if (entry.kind === "meeting") {
          const meeting = entry.meeting;
          return (
            <li key={entry.id} className="text-center text-xs text-nexus-muted">
              {meeting?.at || meeting?.spot
                ? t("detail.events.meetingSet", { name })
                : t("detail.events.meetingCleared", { name })}
              {meeting?.at ? (
                <>
                  {" : "}
                  <span className="text-nexus-white">
                    {dateTime(meeting.at, true)}
                  </span>
                </>
              ) : null}
              {meeting?.spot ? ` · ${meeting.spot}` : null}
            </li>
          );
        }
        if (entry.kind === "status") {
          return (
            <li key={entry.id} className="text-center text-xs text-nexus-muted">
              {t(`detail.events.${entry.status ?? "PENDING"}`, { name })}
              {" · "}
              {dateTime(entry.at)}
            </li>
          );
        }
        const mine = entry.role === order.role;
        return (
          <li
            key={entry.id}
            className={cn(
              "max-w-[85%] space-y-1",
              mine ? "ml-auto" : "mr-auto",
            )}
          >
            <p className="text-xs text-nexus-muted">
              {name} · {dateTime(entry.at)}
            </p>
            <div
              className={cn(
                "rounded-nexus-sm border px-3 py-2 text-[13px] whitespace-pre-wrap text-nexus-white",
                mine
                  ? "border-nexus-accent/25 bg-nexus-accent/8"
                  : "border-nexus-accent/15 bg-nexus-card",
                entry.kind === "quote" && "border-sky-300/40",
              )}
            >
              {entry.kind === "quote" && entry.quote !== undefined ? (
                <p className="mb-1 font-mono font-semibold text-sky-200">
                  {t("detail.quoteOf", { amount: formatNumber(entry.quote) })}
                </p>
              ) : null}
              {entry.body}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Controls({
  order,
  pending,
  error,
  onCommand,
}: {
  order: AppOrderDetail;
  pending: boolean;
  error: string | null;
  onCommand: (command: OrderCommand) => Promise<boolean>;
}) {
  const t = useTranslations("Orders");
  const [message, setMessage] = useState("");
  const [quote, setQuote] = useState("");
  const [confirming, setConfirming] = useState<ConfirmedAction | null>(null);
  const open = OPEN_STATUSES.includes(order.status);
  if (!open) return null;

  const canQuote = order.actions.includes("quote");
  const primary = order.actions.filter(
    (action) => action !== "quote" && !SECONDARY.includes(action),
  );
  const secondary = order.actions.filter((action) =>
    SECONDARY.includes(action),
  );
  const quoteValue = Number(quote.replace(/\s/g, ""));
  const quoteValid =
    quote.trim() !== "" && Number.isInteger(quoteValue) && quoteValue >= 0;

  const act = (action: OrderAction) => {
    if (needsConfirm(action) && confirming !== action) {
      setConfirming(action);
      return;
    }
    setConfirming(null);
    void onCommand({
      type: "action",
      action,
      ...(message.trim() && { message: message.trim() }),
      ...(action === "quote" && { quote: quoteValue }),
    }).then((done) => {
      if (!done) return;
      setMessage("");
      setQuote("");
    });
  };

  return (
    <div className="sticky bottom-0 space-y-2.5 border-t border-nexus-accent/15 bg-nexus-deep/95 pt-3 pb-1 backdrop-blur-sm">
      <textarea
        rows={3}
        value={message}
        maxLength={MAX_MESSAGE}
        placeholder={t(`detail.write.${order.role}`)}
        aria-label={t(`detail.write.${order.role}`)}
        onChange={(event) => setMessage(event.target.value)}
        disabled={pending}
        className="w-full rounded-nexus-sm border border-nexus-accent/15 bg-nexus-card px-3 py-2 text-[13.5px] text-nexus-white placeholder:text-nexus-dim/80 focus:border-nexus-accent/50 focus:outline-none"
      />
      {canQuote ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t("detail.quoteLabel")} className="w-44">
            <Input
              inputMode="numeric"
              value={quote}
              onChange={(event) => setQuote(event.target.value)}
              disabled={pending}
            />
          </Field>
          <Button
            type="button"
            variant="outline"
            disabled={pending || !quoteValid}
            onClick={() => act("quote")}
          >
            {t("detail.actions.quote")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-[13px] text-red-300">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={primary.length > 0 ? "outline" : "primary"}
          disabled={pending || !message.trim()}
          onClick={() => {
            void onCommand({ type: "message", body: message.trim() }).then(
              (done) => {
                if (done) setMessage("");
              },
            );
          }}
        >
          {t("detail.send")}
        </Button>
        {primary.map((action) => (
          <Button
            key={action}
            type="button"
            disabled={pending}
            onBlur={() => setConfirming(null)}
            onClick={() => act(action)}
          >
            {confirming !== null && confirming === action
              ? t(`detail.confirm.${confirming}`)
              : t(`detail.actions.${action}`)}
          </Button>
        ))}
        {secondary.map((action) => (
          <Button
            key={action}
            type="button"
            variant={confirming === action ? "danger" : "ghost"}
            disabled={pending}
            onBlur={() => setConfirming(null)}
            onClick={() => act(action)}
          >
            {confirming !== null && confirming === action
              ? t(`detail.confirm.${confirming}`)
              : t(`detail.actions.${action}`)}
          </Button>
        ))}
      </div>
    </div>
  );
}

function CopyHandle({ handle }: { handle: string }) {
  const t = useTranslations("Orders");
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : Copy;
  return (
    <span className="flex h-9 items-center gap-2 rounded-nexus-sm bg-nexus-deep/70 pr-1 pl-3">
      <span className="flex-1 truncate font-mono text-[13px] text-nexus-bright">
        {handle}
      </span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={t("detail.meeting.copy", { handle })}
        title={t("detail.meeting.copy", { handle })}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(handle);
          } catch {
            return;
          }
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        <Icon className="h-3.5 w-3.5" />
      </Button>
    </span>
  );
}

function Meeting({
  order,
  pending,
  error,
  onCommand,
}: {
  order: AppOrderDetail;
  pending: boolean;
  error: string | null;
  onCommand: (command: OrderCommand) => Promise<boolean>;
}) {
  const t = useTranslations("Orders");
  const [editing, setEditing] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [when, setWhen] = useState("");
  const [where, setWhere] = useState("");
  const open = OPEN_STATUSES.includes(order.status);
  const holds = ["CONFIRMED", "ACCEPTED", "READY", "DELIVERED"].includes(
    order.status,
  );
  const place = order.pickupPlace;

  return (
    <Card className="space-y-3 p-4 text-[13px]">
      <h2 className="flex items-center gap-2 font-semibold text-nexus-white">
        <CalendarClock className="h-4 w-4 text-nexus-accent" />
        {t("detail.meeting.title")}
      </h2>
      <p className="text-base font-semibold text-nexus-bright">
        {order.meeting?.at ? (
          dateTime(order.meeting.at, true)
        ) : (
          <span className="text-[13px] font-normal text-nexus-muted">
            {t("detail.meeting.noTime")}
          </span>
        )}
      </p>
      {place || order.meeting?.spot ? (
        <p className="flex items-start gap-1.5">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-nexus-accent" />
          <span>
            {place ? (
              <>
                {place.name}
                {place.system ? (
                  <span className="text-nexus-muted"> · {place.system}</span>
                ) : null}
              </>
            ) : null}
            {order.meeting?.spot ? (
              <span className="block text-nexus-white">
                {order.meeting.spot}
              </span>
            ) : null}
            {place?.proposed ? (
              <span className="block text-xs text-nexus-muted">
                {t("detail.meeting.proposed")}
              </span>
            ) : null}
          </span>
        </p>
      ) : null}
      {holds ? (
        <div className="space-y-1.5 border-t border-nexus-accent/12 pt-3">
          {order.counterpartHandles.length > 0 ? (
            <>
              <p className="text-xs text-nexus-muted">
                {t(`detail.meeting.addContact.${order.role}`)}
              </p>
              {order.counterpartHandles.map((handle) => (
                <CopyHandle key={handle} handle={handle} />
              ))}
              <p className="text-[11px] text-nexus-muted">
                {t("detail.meeting.unverified")}
              </p>
            </>
          ) : (
            <p className="text-xs text-nexus-muted">
              {t(`detail.meeting.noHandle.${order.role}`)}
            </p>
          )}
        </div>
      ) : null}
      {order.ownHandleMissing && open ? (
        <p className="text-xs text-nexus-muted">
          {t("detail.meeting.ownMissing")}
        </p>
      ) : null}
      {open && order.role === "seller" ? (
        editing ? (
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              const time = when ? new Date(when).getTime() : undefined;
              // A WebView may show datetime-local as plain text.
              if (time !== undefined && Number.isNaN(time)) {
                setInvalid(true);
                return;
              }
              setInvalid(false);
              void onCommand({
                type: "meeting",
                ...(time !== undefined && {
                  at: new Date(time).toISOString(),
                }),
                spot: where,
              }).then((done) => {
                if (done) setEditing(false);
              });
            }}
          >
            <Field label={t("detail.meeting.when")}>
              <Input
                type="datetime-local"
                value={when}
                onChange={(event) => setWhen(event.target.value)}
              />
            </Field>
            <Field label={t("detail.meeting.spot")}>
              <Input
                value={where}
                maxLength={120}
                placeholder={t("detail.meeting.spotPlaceholder")}
                onChange={(event) => setWhere(event.target.value)}
              />
            </Field>
            {invalid || error ? (
              <p role="alert" className="text-xs text-red-300">
                {invalid ? t("detail.errors.INVALID_DATE") : error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {t("detail.meeting.save")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setInvalid(false);
                  setEditing(false);
                }}
              >
                {t("detail.meeting.cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full"
            onClick={() => {
              setWhen(toLocalInput(order.meeting?.at));
              setWhere(order.meeting?.spot ?? "");
              setEditing(true);
            }}
          >
            {order.meeting?.at || order.meeting?.spot
              ? t("detail.meeting.edit")
              : t("detail.meeting.set")}
          </Button>
        )
      ) : null}
    </Card>
  );
}

function Contents({ order }: { order: AppOrderDetail }) {
  const t = useTranslations("Orders");
  if (order.lines.length === 0 && order.total === undefined) return null;
  return (
    <Card className="space-y-2 p-4 text-[13px]">
      <h2 className="font-semibold text-nexus-white">{t("detail.contents")}</h2>
      <ul className="space-y-1">
        {order.lines.map((line) => (
          <li key={line.listingId} className="flex justify-between gap-2">
            <span className="min-w-0 truncate">
              {line.quantity} × {line.name}
            </span>
            <span className="shrink-0 font-mono">
              {formatNumber(line.unitPrice * line.quantity)}
            </span>
          </li>
        ))}
      </ul>
      {order.total !== undefined ? (
        <p className="flex items-baseline justify-between border-t border-nexus-accent/12 pt-2">
          <span className="font-semibold">{t("detail.total")}</span>
          <span className="font-mono text-base font-bold text-nexus-bright">
            {formatNumber(order.total)} aUEC
          </span>
        </p>
      ) : null}
    </Card>
  );
}

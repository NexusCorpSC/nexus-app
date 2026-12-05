import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ExternalLink, Plus, Trophy } from "lucide-react";
import { useTranslations } from "use-intl";
import { useAuth } from "@/auth/auth-context";
import {
  ContractProgress,
  ContractStatusTag,
  contractFacts,
  contractObject,
  DeliveryStatusTag,
  KindIcon,
} from "@/components/job-board/contract-ui";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  SearchField,
  Segmented,
  Toolbar,
  ToolbarSelect,
} from "@/components/ui";
import { useDebounced } from "@/hooks/use-debounced";
import { oneOf, useInitialParams, useUrlFilters } from "@/hooks/use-url-filters";
import {
  getMyJobBoard,
  listOrgJobBoard,
  listReviewQueue,
  takeContract,
} from "@/lib/api/job-board";
import {
  contractErrorCode,
  contractRoute,
  MY_JOB_BOARD_KEY,
  ORG_JOB_BOARD_KEY,
} from "@/lib/job-board";
import { openOnSite } from "@/lib/org-events";
import { formatAgo } from "@/lib/utils";
import {
  CONTRACT_KINDS,
  contractQuantityLabel,
  jobBoardPath,
  JOB_BOARD_TABS,
  type OrgContract,
} from "@/types/job-board";

const KINDS = ["", ...CONTRACT_KINDS] as const;

/**
 * The Job Board of one of my orgs: the contracts to take, mine, the
 * deliveries I have to validate and the finished ones. Publishing, editing
 * and the merit ranking stay on the site, which the buttons open.
 */
export default function JobBoardPage() {
  const t = useTranslations("JobBoard");
  const { user } = useAuth();
  const initial = useInitialParams();

  const [tab, setTab] = useState(() =>
    oneOf(initial, "tab", JOB_BOARD_TABS, "board"),
  );
  const [kind, setKind] = useState(() => oneOf(initial, "kind", KINDS, ""));
  const [search, setSearch] = useState(initial.get("q") ?? "");
  const [chosenOrg, setChosenOrg] = useState(initial.get("org") ?? "");
  const q = useDebounced(search.trim(), 300);

  const summary = useQuery({
    queryKey: [...MY_JOB_BOARD_KEY, user?.id ?? ""],
    queryFn: () => getMyJobBoard(),
    enabled: Boolean(user),
  });
  const orgs = summary.data?.orgs ?? [];
  const orgId =
    orgs.find((org) => org.id === chosenOrg)?.id ?? orgs[0]?.id ?? "";
  const org = orgs.find((one) => one.id === orgId);

  useUrlFilters({
    tab: tab === "board" ? null : tab,
    kind,
    q,
    org: chosenOrg || null,
  });

  const board = useQuery({
    queryKey: [...ORG_JOB_BOARD_KEY, orgId, tab, kind, q],
    queryFn: () =>
      listOrgJobBoard(orgId, {
        tab,
        kind: kind || undefined,
        q: q || undefined,
      }),
    enabled: Boolean(orgId) && tab !== "review",
  });

  const review = useQuery({
    queryKey: [...ORG_JOB_BOARD_KEY, orgId, "review-queue"],
    queryFn: () => listReviewQueue(orgId),
    enabled: Boolean(orgId) && tab === "review",
  });

  if (summary.isLoading) return <LoadingState />;
  if (summary.error) {
    return (
      <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
    );
  }

  return (
    <div>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          orgId ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  void openOnSite(`${jobBoardPath(orgId)}?tab=merit`)
                }
              >
                <Trophy className="size-4" />
                {t("merit")}
              </Button>
              {org?.isEditor ? (
                <Button
                  size="sm"
                  onClick={() => void openOnSite(`${jobBoardPath(orgId)}/new`)}
                >
                  <Plus className="size-4" />
                  {t("publish")}
                  <ExternalLink className="size-3.5 opacity-70" />
                </Button>
              ) : null}
            </>
          ) : null
        }
      />

      {orgs.length === 0 ? (
        <EmptyState title={t("noOrg")} description={t("noOrgHint")} />
      ) : (
        <>
          <Toolbar>
            {orgs.length > 1 ? (
              <ToolbarSelect
                label={t("org")}
                value={orgId}
                onChange={(event) => setChosenOrg(event.target.value)}
              >
                {orgs.map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.name}
                  </option>
                ))}
              </ToolbarSelect>
            ) : null}
            <Segmented
              label={t("tabsLabel")}
              value={tab}
              onChange={setTab}
              options={JOB_BOARD_TABS.map((value) => ({
                value,
                label:
                  value === "review" && org?.toReview
                    ? `${t(`tabs.${value}`)} (${org.toReview})`
                    : t(`tabs.${value}`),
              }))}
            />
            {tab !== "review" ? (
              <SearchField
                label={t("search")}
                placeholder={t("search")}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            ) : null}
          </Toolbar>
          {tab !== "review" ? (
            <div className="mb-4 flex flex-wrap gap-1.5">
              {KINDS.map((value) => (
                <Chip
                  key={value || "all"}
                  active={kind === value}
                  onClick={() => setKind(value)}
                >
                  {value ? t(`kinds.${value}`) : t("kinds.all")}
                </Chip>
              ))}
            </div>
          ) : null}

          {tab === "review" ? (
            <ReviewQueue query={review} />
          ) : board.isLoading ? (
            <LoadingState />
          ) : board.error ? (
            <ErrorState
              error={board.error}
              onRetry={() => void board.refetch()}
            />
          ) : board.data && board.data.contracts.length > 0 ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {board.data.contracts.map((contract) => (
                <ContractCard key={contract.id} contract={contract} />
              ))}
            </div>
          ) : (
            <EmptyState title={t(`empty.${tab}`)} />
          )}
        </>
      )}
    </div>
  );
}

function ReviewQueue({
  query,
}: {
  query: ReturnType<typeof useQuery<Awaited<ReturnType<typeof listReviewQueue>>>>;
}) {
  const t = useTranslations("JobBoard");
  if (query.isLoading) return <LoadingState />;
  if (query.error) {
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  const items = query.data?.items ?? [];
  if (items.length === 0) return <EmptyState title={t("empty.review")} />;
  return (
    <Card className="divide-y divide-nexus-accent/10">
      {items.map(({ delivery, contract }) => (
        <Link
          key={delivery.id}
          to={contractRoute(contract.id, delivery.id)}
          className="flex items-center gap-3 px-4 py-3 hover:bg-nexus-accent/5"
        >
          <KindIcon kind={contract.kind} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-nexus-white">
              {contract.title}
            </p>
            <p className="truncate text-xs text-nexus-muted">
              {t("deliveredBy", {
                name: delivery.user.name,
                quantity: contractQuantityLabel(delivery.quantity, contract.unit),
              })}
              {" · "}
              {formatAgo(delivery.createdAt)}
            </p>
          </div>
          {delivery.nearDelivery ? (
            <span className="text-[11px] text-amber-300">{t("nearShort")}</span>
          ) : null}
          <DeliveryStatusTag status={delivery.status} />
        </Link>
      ))}
    </Card>
  );
}

function ContractCard({ contract }: { contract: OrgContract }) {
  const t = useTranslations("JobBoard");
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const engage = useMutation({
    mutationFn: () => takeContract(contract.id, {}),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ORG_JOB_BOARD_KEY });
      void queryClient.invalidateQueries({ queryKey: MY_JOB_BOARD_KEY });
    },
    onError: (cause) => {
      const code = contractErrorCode(cause);
      setError(code ? t(`errors.${code}`) : t("errors.unknown"));
    },
  });
  const takeable =
    (contract.status === "OPEN" || contract.status === "TAKEN") &&
    !contract.myPart?.engaged &&
    // A patrol is taken slot by slot, on its page.
    contract.kind !== "patrol" &&
    !(contract.mode === "solo" && contract.participants > 0);

  return (
    <Card className="flex flex-col gap-2.5 p-4">
      <div className="flex items-start gap-2.5">
        <KindIcon kind={contract.kind} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <Link
            to={contractRoute(contract.id)}
            className="block truncate font-medium text-nexus-white hover:text-[#F5C46B]"
          >
            {contract.priority ? "★ " : ""}
            {contract.title}
          </Link>
          <p className="truncate text-xs text-nexus-muted">
            {contractObject(contract, t)}
            {" · "}
            {t(`modes.${contract.mode}`)}
          </p>
        </div>
        <ContractStatusTag status={contract.status} />
      </div>
      <ContractProgress contract={contract} />
      <p className="text-xs text-nexus-muted">{contractFacts(contract, t)}</p>
      {contract.myPart?.engaged ? (
        <p className="text-xs text-[#F5C46B]">
          {t("myPart", {
            promised: contractQuantityLabel(contract.myPart.promised, contract.unit),
            validated: contractQuantityLabel(contract.myPart.validated, contract.unit),
          })}
        </p>
      ) : null}
      {contract.supply ? (
        <p className="text-xs text-emerald-300">
          {t("supply", {
            quantity: contractQuantityLabel(contract.supply.quantity, contract.unit),
          })}
        </p>
      ) : null}
      <div className="mt-auto flex items-center justify-end gap-2">
        {error ? <p className="mr-auto text-xs text-red-300">{error}</p> : null}
        <Link to={contractRoute(contract.id)}>
          <Button variant="ghost" size="sm">
            {t("open")}
          </Button>
        </Link>
        {takeable ? (
          <Button
            size="sm"
            disabled={engage.isPending}
            onClick={() => engage.mutate()}
          >
            {t("engage")}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

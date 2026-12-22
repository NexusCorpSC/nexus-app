/** Keeping the point one stands on: for a place, or as a marker. */
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Crosshair, MapPinned } from "lucide-react";
import { useTranslations } from "use-intl";
import { useDebounced } from "@/hooks/use-debounced";
import { markersChanged } from "@/hooks/use-markers-sync";
import { translator } from "@/i18n/translate";
import { positionErrorMessage, submitPlacePosition } from "@/lib/api/nps";
import { listPlaces } from "@/lib/api/places";
import {
  createMarker,
  createMarkerCollection,
  listMarkers,
  markerErrorMessage,
} from "@/lib/api/markers";
import {
  defaultMarkerName,
  isFresh,
  markerPositionOf,
  nextCollectionColor,
  whereOf,
} from "@/lib/markers";
import { type Fix, inSystem, positionOf } from "@/lib/nps";
import {
  DEFAULT_MARKER_DEFAULTS,
  type MarkerDefaults,
  getMarkerDefaults,
  setMarkerDefaults,
} from "@/lib/settings";
import { cn } from "@/lib/utils";
import type { NpsBody, NpsPlace } from "@/types/nexus";
import {
  DEFAULT_MARKER_COLOR,
  MARKER_KINDS,
  MAX_MARKER_COLLECTION_NAME_LENGTH,
  MAX_MARKER_NAME_LENGTH,
  MAX_MARKER_NOTE_LENGTH,
} from "@/types/markers";
import { PickerHeader } from "@/components/nps/destination-picker";
import { FIELD } from "@/components/nps/coordinates-panel";

/**
 * Proposes the latest reading as the position of a place. Any place of the
 * catalogue, recorded or not: correcting a position is a contribution too.
 */
export function RecordPanel({
  fix,
  system,
  positionFor,
  onDone,
}: {
  fix: Fix;
  /** Where the player is, if known: a place of another system is refused. */
  system: string | null;
  positionFor: () => ReturnType<typeof positionOf>;
  onDone: () => void;
}) {
  const t = useTranslations("NpsOverlay");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const query = useDebounced(search);
  const [picked, setPicked] = useState<{
    slug: string;
    name: string;
    systemSlug?: string;
    systemName?: string;
  } | null>(null);
  const elsewhere = picked ? !inSystem(picked, system) : false;
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<
    { ok: true; published: boolean } | { ok: false; message: string } | null
  >(null);

  const results = useQuery({
    queryKey: ["nps-record-picker", query],
    queryFn: () => listPlaces({ query: query || undefined, limit: 8 }),
    enabled: !picked,
  });

  async function send() {
    if (!picked || elsewhere) return;
    setSending(true);
    try {
      const answer = await submitPlacePosition(picked.slug, positionFor());
      setResult({
        ok: true,
        published: answer.contribution.status === "published",
      });
      void queryClient.invalidateQueries({ queryKey: ["nps"] });
    } catch (error) {
      setResult({ ok: false, message: positionErrorMessage(error) });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
      <PickerHeader title={t("recordTitle")} onCancel={onDone} />

      {result?.ok ? (
        <div className="space-y-2 text-[13px]">
          <p>{result.published ? t("recordPublished") : t("recordPending")}</p>
          <button
            type="button"
            onClick={onDone}
            className="nexus-ov-btn rounded-nexus-sm border border-nexus-accent/15 px-3 py-1 text-[12px] transition hover:bg-nexus-accent/10"
          >
            {t("back")}
          </button>
        </div>
      ) : picked ? (
        <div className="space-y-2 text-[13px]">
          <p>{t("recordConfirm", { name: picked.name })}</p>
          <p className="text-[11px] text-nexus-muted">
            {t("recordHint", { age: Math.round((Date.now() - fix.at) / 1000) })}
          </p>
          {elsewhere ? (
            <p className="text-[12px] text-red-300">
              {t("recordOtherSystem", { system: picked.systemName ?? "?" })}
            </p>
          ) : null}
          {result && !result.ok ? (
            <p className="text-[12px] text-red-300">{result.message}</p>
          ) : null}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={sending || elsewhere}
              onClick={() => void send()}
              className="nexus-ov-btn nexus-ov-btn-primary rounded-nexus-sm border border-nexus-accent/40 bg-nexus-accent/10 px-3 py-1 text-[12px] font-medium transition hover:bg-nexus-accent/20 disabled:opacity-50"
            >
              {sending ? "…" : t("recordSend")}
            </button>
            <button
              type="button"
              onClick={() => {
                setPicked(null);
                setResult(null);
              }}
              className="nexus-ov-btn rounded-nexus-sm px-3 py-1 text-[12px] text-nexus-muted transition hover:bg-nexus-accent/10 hover:text-nexus-white"
            >
              {t("recordOther")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <input
            autoFocus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("searchPlaceholder")}
            className="shrink-0 rounded-nexus-sm border border-nexus-accent/10 bg-black/40 px-3 py-1.5 text-[13px] text-nexus-white placeholder:text-nexus-dim focus:border-nexus-accent/25 focus:outline-none"
          />
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {results.isPending ? (
              <p className="px-1 py-2 text-[12px] text-nexus-dim">…</p>
            ) : results.isError ? (
              <p className="px-1 py-2 text-[12px] text-nexus-dim">
                {t("searchFailed")}
              </p>
            ) : results.data.places.length === 0 ? (
              <p className="px-1 py-2 text-[12px] text-nexus-dim">
                {t("noResults")}
              </p>
            ) : (
              results.data.places.map((place) => (
                <button
                  key={place.id}
                  type="button"
                  onClick={() =>
                    setPicked({
                      slug: place.slug,
                      name: place.name,
                      systemSlug: place.systemSlug,
                      systemName: place.systemName,
                    })
                  }
                  className="block w-full rounded-nexus-sm px-2 py-1.5 text-left transition hover:bg-nexus-accent/10"
                >
                  <span className="block truncate text-[13px] text-nexus-white">
                    {place.name}
                  </span>
                  <span className="block truncate text-[11px] text-nexus-muted">
                    {[place.systemName, place.bodyName, place.parentName]
                      .filter(
                        (name, index, all) =>
                          !!name && all.indexOf(name) === index,
                      )
                      .join(" › ")}
                  </span>
                </button>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * À moins de 50 m d'un marqueur visé : le rocher est miné, l'épave pillée,
 * on peut s'en défaire. Seul son créateur le supprime ; les autres le gardent
 * dans la collection partagée.
 */
export function ArrivedAtMarker({
  canDelete,
  error,
  disabled,
  onDelete,
  onKeep,
}: {
  canDelete: boolean;
  error: string | null;
  disabled: boolean;
  onDelete: () => void;
  onKeep: () => void;
}) {
  const t = useTranslations("NpsOverlay.mark");
  return (
    <div
      className="space-y-1.5 rounded-nexus-sm border px-2.5 py-2 text-[12px]"
      style={{
        borderColor: `${DEFAULT_MARKER_COLOR}55`,
        backgroundColor: `${DEFAULT_MARKER_COLOR}14`,
      }}
    >
      <p style={{ color: DEFAULT_MARKER_COLOR }}>{t("arrived")}</p>
      {error ? <p className="text-red-300">{error}</p> : null}
      <div className="flex gap-2">
        {canDelete ? (
          <button
            type="button"
            disabled={disabled}
            onClick={onDelete}
            className="nexus-ov-btn nexus-ov-btn-danger rounded-nexus-sm border border-red-300/40 bg-red-300/10 px-2.5 py-1 text-red-200 transition hover:bg-red-300/20 disabled:opacity-40"
          >
            {t("delete")}
          </button>
        ) : null}
        <button
          type="button"
          disabled={disabled}
          onClick={onKeep}
          className="nexus-ov-btn rounded-nexus-sm px-2.5 py-1 text-nexus-soft transition hover:bg-nexus-accent/10 disabled:opacity-40"
        >
          {t("keep")}
        </button>
      </div>
    </div>
  );
}

/** « Sans collection », et « Nouvelle collection… » dans la liste. */
const NO_COLLECTION = "";
const NEW_COLLECTION = "\u0000new";

/**
 * Un nouveau marqueur au dernier relevé, sous « Ma position ». Le relevé est
 * figé à l'ouverture : le suivi à l'écran continue pendant qu'on remplit, et
 * le marqueur doit rester où l'on était. Trop vieux, il est relancé comme
 * par « Actualiser ma position » et le premier qui arrive est pris.
 */
export function MarkPanel({
  fix,
  live,
  bodies,
  places,
  bodiesReady,
  system,
  waiting,
  onRefresh,
  onDone,
}: {
  fix: Fix | null;
  /** Le suivi à l'écran tourne : un relevé arrive sans rien faire. */
  live: boolean;
  bodies: NpsBody[];
  /** Pour le nom d'un système sans corps décrits (Nyx). */
  places: NpsPlace[];
  /** Les corps sont lus : la position peut se mettre dans leur repère. */
  bodiesReady: boolean;
  system: string | null;
  /** `/showlocation` est dans le presse-papiers, à coller dans le jeu. */
  waiting: boolean;
  onRefresh: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("NpsOverlay.mark");
  const tk = useTranslations("Markers.kinds");
  const queryClient = useQueryClient();
  const [openedAt] = useState(() => Date.now());
  const [frozen, setFrozen] = useState<Fix | null>(() =>
    isFresh(fix, openedAt) ? fix : null,
  );
  const [defaults, setDefaults] = useState<MarkerDefaults | null>(null);
  const [typedName, setTypedName] = useState<string | null>(null);
  const [kind, setKind] = useState<MarkerDefaults["kind"] | null>(null);
  const [collection, setCollection] = useState<string | null>(null);
  const [newCollection, setNewCollection] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ["markers"],
    queryFn: () => listMarkers(),
  });
  // On ne range un marqueur que dans ses propres collections.
  const collections = useMemo(
    () => list.data?.collections.filter((one) => one.isOwner) ?? [],
    [list.data],
  );

  useEffect(() => {
    let alive = true;
    void getMarkerDefaults()
      .then((stored) => {
        if (alive) setDefaults(stored);
      })
      .catch(() => {
        if (alive) setDefaults(DEFAULT_MARKER_DEFAULTS);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Un relevé trop vieux est relancé une fois, à l'ouverture ; sans relevé
  // du tout, le panneau invite à actualiser.
  useEffect(() => {
    if (!isFresh(fix, openedAt) && fix && !live) onRefresh();
    // Une fois, à l'ouverture : pas à chaque relevé qui arrive ensuite.
  }, []);

  useEffect(() => {
    if (!frozen && fix && fix.at >= openedAt) setFrozen(fix);
  }, [fix, frozen, openedAt]);

  const where = frozen ? whereOf(frozen, { bodies, places }, system) : null;
  const defaultName = frozen
    ? defaultMarkerName(
        where?.body?.name ?? where?.systemName ?? t("defaultWhere"),
        frozen.at,
      )
    : "";
  const name = typedName ?? defaultName;
  const chosenKind = kind ?? defaults?.kind ?? DEFAULT_MARKER_DEFAULTS.kind;
  // La dernière collection, si elle existe encore.
  const remembered = defaults?.collectionId ?? NO_COLLECTION;
  const chosenCollection =
    collection ??
    (collections.some((one) => one.id === remembered)
      ? remembered
      : NO_COLLECTION);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!frozen || !bodiesReady || sending) return;
    setError(null);
    const located = markerPositionOf(frozen, bodies, system);
    if (!located.position?.body && !located.systemSlug) {
      setError(t("noSystem"));
      return;
    }
    if (chosenCollection === NEW_COLLECTION && !newCollection.trim()) {
      setError(t("newCollectionMissing"));
      return;
    }

    setSending(true);
    try {
      let collectionId: string | null =
        chosenCollection === NO_COLLECTION ? null : chosenCollection;
      if (chosenCollection === NEW_COLLECTION) {
        const made = await createMarkerCollection({
          name: newCollection.trim(),
          color: nextCollectionColor(collections),
        });
        collectionId = made.id;
      }
      const label = name.trim() || defaultName;
      await createMarker({
        name: label,
        kind: chosenKind,
        collectionId: collectionId ?? undefined,
        note: note.trim() || undefined,
        ...located,
      });
      await setMarkerDefaults({ collectionId, kind: chosenKind }).catch(
        (cause) => console.error("cannot save the marker defaults", cause),
      );
      markersChanged(queryClient);
      setCreated(label);
    } catch (cause) {
      setError(markerErrorMessage(cause));
    } finally {
      setSending(false);
    }
  }

  if (created) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
        <PickerHeader title={t("title")} onCancel={onDone} />
        <p className="text-[13px]">{t("created", { name: created })}</p>
        <button
          type="button"
          autoFocus
          onClick={onDone}
          className="nexus-ov-btn self-start rounded-nexus-sm border border-nexus-accent/15 px-3 py-1 text-[12px] transition hover:bg-nexus-accent/10"
        >
          {translator("NpsOverlay")("back")}
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={save}
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3"
    >
      <PickerHeader title={t("title")} onCancel={onDone} />

      {!frozen ? (
        <div className="space-y-2 text-[12px]">
          <p className="text-nexus-soft">
            {live
              ? t("waitingScreen")
              : fix || waiting
                ? t("waitingPaste")
                : t("needFix")}
          </p>
          {!live ? (
            <button
              type="button"
              onClick={onRefresh}
              className="nexus-ov-btn flex items-center gap-2 rounded-nexus-sm border border-nexus-accent/15 bg-nexus-accent/5 px-3 py-1 text-[12px] transition hover:bg-nexus-accent/10"
            >
              <Crosshair className="size-3.5" />
              {translator("NpsOverlay")("refresh")}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <label className="space-y-0.5 text-[11px] text-nexus-muted">
            <span>{t("name")}</span>
            <input
              autoFocus
              value={name}
              maxLength={MAX_MARKER_NAME_LENGTH}
              onChange={(event) => setTypedName(event.target.value)}
              className={cn(FIELD, "block w-full")}
            />
          </label>

          <div className="space-y-0.5 text-[11px] text-nexus-muted">
            <span>{t("kind")}</span>
            <div className="flex flex-wrap gap-1">
              {MARKER_KINDS.map((one) => (
                <button
                  key={one}
                  type="button"
                  aria-pressed={chosenKind === one}
                  onClick={() => setKind(one)}
                  className={cn(
                    "nexus-ov-btn rounded-full border px-2 py-0.5 text-[11px] transition",
                    chosenKind === one
                      ? "font-medium"
                      : "border-nexus-accent/15 text-nexus-soft hover:bg-nexus-accent/10",
                  )}
                  style={
                    chosenKind === one
                      ? {
                          color: DEFAULT_MARKER_COLOR,
                          borderColor: `${DEFAULT_MARKER_COLOR}80`,
                          backgroundColor: `${DEFAULT_MARKER_COLOR}1f`,
                        }
                      : undefined
                  }
                >
                  {tk(one)}
                </button>
              ))}
            </div>
          </div>

          <label className="space-y-0.5 text-[11px] text-nexus-muted">
            <span>{t("collection")}</span>
            <select
              value={chosenCollection}
              onChange={(event) => setCollection(event.target.value)}
              className={cn(FIELD, "block w-full")}
            >
              <option value={NO_COLLECTION}>{t("noCollection")}</option>
              {collections.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
              <option value={NEW_COLLECTION}>{t("newCollection")}</option>
            </select>
          </label>
          {chosenCollection === NEW_COLLECTION ? (
            <input
              value={newCollection}
              maxLength={MAX_MARKER_COLLECTION_NAME_LENGTH}
              placeholder={t("newCollectionPlaceholder")}
              onChange={(event) => setNewCollection(event.target.value)}
              className={cn(FIELD, "block w-full")}
            />
          ) : null}
          {list.isError ? (
            <p className="text-[11px] text-amber-200">
              {t("collectionsFailed")}
            </p>
          ) : null}

          <label className="space-y-0.5 text-[11px] text-nexus-muted">
            <span>{t("note")}</span>
            <textarea
              value={note}
              rows={2}
              maxLength={MAX_MARKER_NOTE_LENGTH}
              placeholder={t("notePlaceholder")}
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={(event) => {
                // Entrée enregistre, ici aussi ; Maj+Entrée va à la ligne.
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              className={cn(FIELD, "block w-full resize-none")}
            />
          </label>

          <p className="text-[11px] text-nexus-dim">
            {t("reading", {
              age: Math.max(0, Math.round((Date.now() - frozen.at) / 1000)),
              where: where?.body
                ? t("bodyFrame", { body: where.body.name })
                : (where?.systemName ?? t("defaultWhere")),
            })}
          </p>
        </>
      )}

      {error ? <p className="text-[12px] text-red-300">{error}</p> : null}

      {frozen ? (
        <button
          type="submit"
          disabled={sending || !bodiesReady}
          className="nexus-ov-btn flex shrink-0 items-center justify-center gap-2 rounded-nexus-sm border px-3 py-1.5 text-[12px] font-medium transition disabled:opacity-50"
          style={{
            color: DEFAULT_MARKER_COLOR,
            borderColor: `${DEFAULT_MARKER_COLOR}66`,
            backgroundColor: `${DEFAULT_MARKER_COLOR}1f`,
          }}
        >
          <MapPinned className="size-3.5" />
          {sending || !bodiesReady ? "…" : t("save")}
        </button>
      ) : null}
    </form>
  );
}

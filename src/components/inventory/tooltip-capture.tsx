import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslations } from "use-intl";
import { ImagePlus, X } from "lucide-react";
import { Button } from "@/components/ui";
import {
  isItemTooltip,
  parseItemTooltipText,
  type TooltipLot,
} from "@/lib/item-tooltip";
import { cn } from "@/lib/utils";

type Capture = {
  key: number;
  preview: string;
  status: "waiting" | "reading" | "done" | "nothing" | "error";
  /** What was read, to name it under the thumbnail. */
  summary?: string;
};

/** Thumbnails kept on screen: the last captures, enough to check against. */
const KEPT = 8;

/**
 * The image as PNG bytes, the only format the Rust side decodes: the game
 * saves its screenshots as JPEG, which the webview turns into PNG here.
 */
async function pngBytes(file: File): Promise<Uint8Array> {
  if (file.type === "image/png") {
    return new Uint8Array(await file.arrayBuffer());
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D is not available");
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) throw new Error("cannot convert the image to PNG");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/**
 * Screenshots of in-game item tooltips, pasted (Ctrl+V anywhere on the page),
 * dropped or picked, read by the Windows OCR one after another: each object
 * read becomes a row of the bulk add, to check before anything is added. The
 * capture shortcut does the same from the game (`overlay-page.tsx`); this is
 * for screenshots taken otherwise — and what the web page does.
 */
export function TooltipCapture({
  onLots,
}: {
  /** The lots one capture gave, in the order read. */
  onLots: (lots: TooltipLot[]) => void;
}) {
  const t = useTranslations("QuickAdd");
  const [captures, setCaptures] = useState<Capture[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);
  // One read at a time, so the rows land in the order the captures came.
  const queue = useRef(Promise.resolve());
  const onLotsRef = useRef(onLots);
  useEffect(() => {
    onLotsRef.current = onLots;
  }, [onLots]);

  const update = (key: number, patch: Partial<Capture>) =>
    setCaptures((prev) =>
      prev.map((capture) =>
        capture.key === key ? { ...capture, ...patch } : capture,
      ),
    );

  const read = useCallback((files: File[]) => {
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      const key = nextKey.current++;
      const preview = URL.createObjectURL(file);
      setCaptures((prev) => {
        const next = [...prev, { key, preview, status: "waiting" as const }];
        for (const dropped of next.slice(0, -KEPT)) {
          URL.revokeObjectURL(dropped.preview);
        }
        return next.slice(-KEPT);
      });

      queue.current = queue.current.then(async () => {
        update(key, { status: "reading" });
        try {
          const bytes = await pngBytes(file);
          const text = await invoke<string>("recognize_image", bytes);
          const result = parseItemTooltipText(text);
          if (!isItemTooltip(result)) {
            update(key, { status: "nothing" });
            return;
          }
          onLotsRef.current(result.lots);
          update(key, {
            status: "done",
            summary: result.lots.map((lot) => lot.name || "?").join(", "),
          });
        } catch (cause) {
          console.error("cannot read the capture", cause);
          update(key, { status: "error" });
        }
      });
    }
  }, []);

  // Ctrl+V of a screenshot anywhere on the page. A paste of text is left to
  // the table.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.items ?? [])]
        .filter((item) => item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);
      if (files.length > 0) {
        event.preventDefault();
        read(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [read]);

  // The thumbnails' blobs, freed with the page.
  const capturesRef = useRef(captures);
  useEffect(() => {
    capturesRef.current = captures;
  }, [captures]);
  useEffect(
    () => () => {
      for (const capture of capturesRef.current) {
        URL.revokeObjectURL(capture.preview);
      }
    },
    [],
  );

  return (
    <div
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        read([...event.dataTransfer.files]);
      }}
      className="nexus-ticks mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-nexus border border-dashed border-nexus-accent/25 bg-nexus-card px-4 py-3"
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(event) => {
          read([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <ImagePlus className="size-5 shrink-0 text-nexus-accent" />
      <div className="min-w-60 flex-1">
        <p className="text-[13.5px] font-medium text-nexus-white">
          {t("tooltip.title")}
        </p>
        <p className="text-[12px] text-nexus-muted">{t("tooltip.hint")}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => inputRef.current?.click()}
      >
        {t("tooltip.choose")}
      </Button>

      {captures.length > 0 ? (
        <ul className="flex w-full flex-wrap gap-2">
          {captures.map((capture) => {
            const failed =
              capture.status === "nothing" || capture.status === "error";
            return (
              <li
                key={capture.key}
                className={cn(
                  "relative w-36 overflow-hidden rounded-nexus-sm border bg-nexus-card",
                  capture.status === "done" && "border-emerald-400/40",
                  failed && "border-red-400/40",
                  !failed &&
                    capture.status !== "done" &&
                    "border-nexus-accent/20",
                )}
              >
                <img
                  src={capture.preview}
                  alt=""
                  className="h-16 w-full object-cover object-left-top"
                />
                <p
                  className={cn(
                    "truncate px-2 py-1 text-[11px]",
                    capture.status === "done"
                      ? "text-emerald-300"
                      : failed
                        ? "text-red-300"
                        : "text-nexus-muted",
                  )}
                  title={capture.summary}
                >
                  {capture.status === "waiting" && t("tooltip.waiting")}
                  {capture.status === "reading" && t("tooltip.reading")}
                  {capture.status === "done" && capture.summary}
                  {capture.status === "nothing" && t("tooltip.nothing")}
                  {capture.status === "error" && t("tooltip.error")}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setCaptures((prev) => {
                      URL.revokeObjectURL(capture.preview);
                      return prev.filter((other) => other.key !== capture.key);
                    })
                  }
                  aria-label={t("tooltip.dismiss")}
                  className="absolute top-1 right-1 inline-flex size-5 items-center justify-center rounded bg-black/60 text-nexus-bright hover:text-red-300"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

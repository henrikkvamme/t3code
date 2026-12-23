import { useGT } from "gt-react";
import { ImageOffIcon, MousePointerClickIcon } from "lucide-react";
import { createContext, use, useState } from "react";
import { AttachmentImage } from "~/components/media/AttachmentImage";
import { cn } from "~/lib/utils";
import type { ChatImageAttachment } from "~/types";

export function SelectionNumber({ number }: { number: number }) {
  return (
    <span className="me-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md bg-info/10 px-1 text-info-foreground tabular-nums">
      {number}
    </span>
  );
}

export const DraftMarks = createContext<
  ReadonlyMap<string, { number: number | null; noteId: string; name: string }>
>(new Map());

export function useDraftMark(id: string) {
  const mark = use(DraftMarks).get(id);
  const gt = useGT();
  if (!mark) return null;
  return (
    <button
      type="button"
      aria-label={gt`Edit note for ${{ label: mark.name }}`}
      className="inline-flex h-5 min-w-5 cursor-pointer items-center justify-center rounded-md bg-info/10 px-1 align-middle text-xs font-medium text-info-foreground tabular-nums hover:bg-info/25 focus-visible:outline-2 focus-visible:outline-ring"
      onClick={(event) => {
        const note = event.currentTarget.ownerDocument.getElementById(mark.noteId);
        note?.scrollIntoView({ block: "nearest", inline: "nearest" });
        note?.focus({ preventScroll: true });
      }}
    >
      {mark.number ?? <MousePointerClickIcon className="size-3.5" />}
    </button>
  );
}

export function SelectionPicture({
  image,
  onExpand,
  pending = false,
  name,
}: {
  image: ChatImageAttachment | undefined;
  onExpand: () => void;
  pending?: boolean;
  name: string;
}) {
  const gt = useGT();
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  if ((!image && !pending) || state === "failed") {
    return (
      <ImageOffIcon
        aria-label={gt`Screenshot unavailable`}
        className="size-5 text-muted-foreground"
      />
    );
  }
  return (
    <>
      {state === "loading" && <span className="absolute h-8 w-1/2 rounded-md bg-foreground/5" />}
      {image?.previewUrl && (
        <button
          type="button"
          className="size-full cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={gt`Preview ${{ label: name }}`}
          onClick={onExpand}
        >
          <AttachmentImage
            name={image.name}
            mimeType={image.mimeType}
            src={image.previewUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className={cn("size-full object-scale-down", state === "loading" && "invisible")}
            onLoad={() => setState("ready")}
            onError={() => setState("failed")}
          />
        </button>
      )}
    </>
  );
}

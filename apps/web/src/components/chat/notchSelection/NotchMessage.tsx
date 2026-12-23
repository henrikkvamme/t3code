import { fileDisplayName, resolveWorkspaceFilePath } from "@t3tools/shared/path";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronDownIcon, ImageOffIcon, MousePointerClickIcon } from "lucide-react";
import {
  createContext,
  use,
  useRef,
  useState,
  type ClipboardEventHandler,
  type ReactNode,
} from "react";
import { AttachmentImage } from "~/components/media/AttachmentImage";
import { showAnchoredCopyErrorToast } from "~/components/ui/anchoredCopyToast";
import { InlineButton } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { filesystemEnvironment } from "~/state/filesystem";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import type { ChatImageAttachment } from "~/types";
import { resolvePanelFilePath } from "../ChatMarkdownMedia";
import { buildExpandedImagePreview } from "../ExpandedImagePreview";
import { TimelineRowCtx } from "../timelineRowContext";
import { UserMessageElementDetails } from "../UserMessageContextChips";
import { type NotchSelection, type pairSelections, workspaceSource } from "./selections";

const Highlight = createContext<{
  hovered: string | null;
  focused: string | null;
  hover: (id: string | null) => void;
  focus: (id: string | null) => void;
}>(null!);

function useHighlight(id: string) {
  const { hovered, focused, hover, focus } = use(Highlight);
  return {
    "data-highlighted": hovered === id || focused === id || undefined,
    onPointerEnter: () => hover(id),
    onPointerLeave: () => hover(null),
    onFocus: () => focus(id),
    onBlur: () => focus(null),
  };
}

function Details({ pick, inline = false }: { pick: NotchSelection; inline?: boolean }) {
  const gt = useGT();
  const highlight = useHighlight(pick.record.contextId);
  const label = pick.number ? `${pick.number} · ${pick.name}` : pick.name;
  return (
    <Popover>
      <PopoverTrigger
        {...(inline ? highlight : {})}
        aria-label={gt`${{ label }}. Show details`}
        data-markdown-copy={inline ? pick.copyMarkdown : undefined}
        data-thread-find-ignore
        render={
          <button
            type="button"
            className={cn(
              "cursor-pointer focus-visible:outline-2 focus-visible:outline-ring",
              inline
                ? "inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-info/10 px-1 align-middle text-xs font-medium text-info-foreground tabular-nums transition-colors data-highlighted:bg-info/25"
                : "flex min-w-0 items-center gap-1 rounded-sm font-medium hover:underline",
            )}
          />
        }
      >
        {inline ? (
          (pick.number ?? <MousePointerClickIcon className="size-3.5" />)
        ) : (
          <>
            {pick.number && (
              <span className="me-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md bg-info/10 px-1 text-info-foreground tabular-nums">
                {pick.number}
              </span>
            )}
            <span className="truncate" dir="auto">
              {pick.name}
            </span>
            {!pick.number && <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />}
          </>
        )}
      </PopoverTrigger>
      <PopoverPopup side="top" width="lg" padding="compact">
        <PopoverTitle>{pick.name}</PopoverTitle>
        <div className="mt-2">
          <UserMessageElementDetails record={pick.record} />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function NotchMark({ pick }: { pick: NotchSelection }) {
  return <Details pick={pick} inline />;
}

function Source({ path, line }: { path: string; line: number | null }) {
  const {
    activeThreadEnvironmentId: environmentId,
    threadRef,
    workspaceRoot,
  } = use(TimelineRowCtx);
  const metadata = useAtomQueryRunner(filesystemEnvironment.getMetadata, {
    refresh: true,
    reportFailure: false,
  });
  const ref = useRef<HTMLButtonElement>(null);
  const m = useMessages();
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: (error) => showAnchoredCopyErrorToast(ref, error, m),
  });
  const open = async () => {
    const relative = workspaceSource(path, workspaceRoot);
    if (relative && workspaceRoot && threadRef) {
      const result = await metadata({
        environmentId,
        input: { paths: [resolveWorkspaceFilePath(relative, workspaceRoot)] },
      });
      if (result._tag === "Success" && result.value.entries[0]?.kind === "file") {
        useRightPanelStore
          .getState()
          .openFile(
            threadRef,
            resolvePanelFilePath(threadRef, relative, workspaceRoot),
            line ?? undefined,
          );
        return;
      }
    }
    copyToClipboard(path);
  };
  return (
    <span className="relative min-w-0 max-w-[42%] shrink-0">
      <SharedTooltipTrigger
        label={path}
        render={<InlineButton ref={ref} tone="muted" className="max-w-full" onClick={open} />}
      >
        <span className={cn("truncate", isCopied && "invisible")}>{fileDisplayName(path)}</span>
        {line !== null && <span className={cn("-ms-0.5", isCopied && "invisible")}>:{line}</span>}
        {isCopied && (
          <CheckIcon aria-label={gt`Copied`} className="absolute inset-0 m-auto size-3.5" />
        )}
      </SharedTooltipTrigger>
    </span>
  );
}

function Picture({
  image,
  images,
  name,
}: {
  image: ChatImageAttachment | undefined;
  images: readonly ChatImageAttachment[];
  name: string;
}) {
  const gt = useGT();
  const { onImageExpand } = use(TimelineRowCtx);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  if (!image || state === "failed") {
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
      {image.previewUrl && (
        <button
          type="button"
          className="size-full cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={gt`Preview ${{ label: name }}`}
          onClick={() => {
            const preview = buildExpandedImagePreview(images, image.id);
            if (preview) onImageExpand(preview);
          }}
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

function Card({ pick, images }: { pick: NotchSelection; images: readonly ChatImageAttachment[] }) {
  const highlight = useHighlight(pick.record.contextId);
  const image = images.find((entry) => entry.id === pick.attachmentId);
  const source = pick.record.source;
  return (
    <div
      {...highlight}
      data-markdown-copy={pick.copyMarkdown}
      className="min-w-0 rounded-xl bg-background/70 p-1 transition-colors data-highlighted:bg-info/10 data-highlighted:ring-1 data-highlighted:ring-info/50"
    >
      <div className="relative flex h-28 items-center justify-center overflow-hidden rounded-lg bg-background/80">
        <Picture key={image?.previewUrl} image={image} images={images} name={pick.name} />
      </div>
      <div className="flex h-8 items-center gap-1.5 px-1.5 pt-1 text-xs text-foreground">
        <Details pick={pick} />
        {source?.fileName && <Source path={source.fileName} line={source.lineNumber} />}
        {pick.app && (
          <span className="ms-auto max-w-[24%] shrink-0 truncate text-muted-foreground" dir="auto">
            {pick.app}
          </span>
        )}
      </div>
    </div>
  );
}

function Gallery({
  picks,
  images,
  children,
}: {
  picks: NonNullable<ReturnType<typeof pairSelections>>;
  images: readonly ChatImageAttachment[];
  children: ReactNode;
}) {
  const [hovered, hover] = useState<string | null>(null);
  const [focused, focus] = useState<string | null>(null);
  return (
    <Highlight value={{ hovered, focused, hover, focus }}>
      <div
        dir="ltr"
        data-markdown-copy={picks.hideMarks ? undefined : ""}
        className={cn(
          "grid max-w-full grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-2",
          picks.items.size === 1 ? "w-80" : picks.items.size === 2 ? "w-[32rem]" : "w-[48rem]",
          picks.text && "mb-2.5",
        )}
      >
        {Array.from(picks.items, ([id, pick]) => (
          <Card key={id} pick={pick} images={images} />
        ))}
      </div>
      {children}
    </Highlight>
  );
}

export function NotchMessage({
  picks,
  images,
  onCopyCapture,
  children,
}: {
  picks: ReturnType<typeof pairSelections>;
  images: readonly ChatImageAttachment[];
  onCopyCapture: ClipboardEventHandler<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div onCopyCapture={onCopyCapture}>
      {picks ? (
        <Gallery picks={picks} images={images}>
          {children}
        </Gallery>
      ) : (
        children
      )}
    </div>
  );
}

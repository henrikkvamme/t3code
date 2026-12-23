import {
  collectInlineContextIds,
  formatInlineContextReference,
} from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS } from "@t3tools/contracts/composerContext";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { fileDisplayName } from "@t3tools/shared/path";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { use, useId, useSyncExternalStore } from "react";
import {
  composerTargetKey,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "~/composerDraftStore";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorProps,
} from "~/components/ComposerPromptEditorTiptap";
import { ComposerContextActionsContext } from "~/components/composerContextActions";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Button } from "~/components/ui/button";
import { previewAnnotationContextReference } from "~/lib/composerContextRecords";
import { pendingDraftWork } from "../pendingDraftWork";
import { DraftMarks, SelectionNumber, SelectionPicture } from "./SelectionParts";
import { annotationDetails } from "./selections";

function editNote(
  target: ComposerThreadTarget,
  annotation: PreviewAnnotationPayload,
  comment: string,
) {
  const store = useComposerDraftStore.getState();
  const updated = { ...annotation, comment };
  const reference = previewAnnotationContextReference(updated);
  const prompt = store.getComposerDraft(target)?.prompt;
  if (!prompt) return;
  store.addPreviewAnnotation(target, updated, { appendReference: false });
  store.setPrompt(
    target,
    replaceComposerContextReferences(prompt, (occurrence) =>
      occurrence.contextId === reference.contextId
        ? formatInlineContextReference(reference)
        : occurrence.source,
    ),
  );
}

function draftSelections({ value, answeringQuestion, contextRecords }: ComposerPromptEditorProps) {
  if (answeringQuestion || !value.includes("/preview-annotation/")) return [];
  // Upserting a note moves it to the end of the store. The prompt owns the order.
  return collectInlineContextIds(value).flatMap((id) => {
    const entry = contextRecords.get(id);
    if (entry?.kind !== "preview-annotation" || entry.record.elements.length !== 1) return [];
    const element = entry.record.elements[0]!.element;
    const details = annotationDetails(element, entry.record.pageTitle);
    if (!details) return [];
    return [
      {
        annotation: entry.record,
        image: entry.screenshot,
        source: element.source,
        name: details.name,
        app: details.app,
      },
    ];
  });
}

function Cards({
  picks,
  target,
  disabled,
}: {
  picks: ReturnType<typeof draftSelections>;
  target: ComposerThreadTarget;
  disabled: boolean;
}) {
  const gt = useGT();
  const { expandImage } = use(ComposerContextActionsContext);
  const key = composerTargetKey(target);
  const pending = useSyncExternalStore(
    (notify) => {
      const controller = new AbortController();
      void pendingDraftWork.wait(key, controller.signal)?.then(() => {
        if (!controller.signal.aborted) notify();
      });
      return () => controller.abort();
    },
    () => pendingDraftWork.has(key),
  );
  const marks = use(DraftMarks);
  return (
    <div
      dir="ltr"
      inert={disabled}
      className="@container/picks mb-2.5 flex min-w-0 snap-x gap-2 overflow-x-auto overscroll-x-contain"
    >
      {picks.map(({ annotation, image, source, name, app }) => {
        const { number, noteId } = marks.get(annotation.id)!;
        return (
          <div
            key={annotation.id}
            className="@container/pick group/pick grid min-w-[calc(100%-1rem)] flex-1 snap-start grid-cols-[minmax(0,1fr)] rounded-xl bg-foreground/5 p-1 transition-colors focus-within:bg-info/10 @min-[26rem]/picks:min-w-51 @min-[28rem]/picks:only:grid-cols-[32%_minmax(0,1fr)]"
          >
            <div className="relative flex h-18 @min-[28rem]/picks:group-only/pick:row-span-2 @min-[28rem]/picks:group-only/pick:h-19.5 items-center justify-center overflow-hidden rounded-lg bg-background/80">
              <SelectionPicture
                key={image?.previewUrl}
                image={image}
                pending={pending}
                name={name}
                onExpand={() => expandImage(annotation.id)}
              />
            </div>
            <div className="flex items-start gap-0.5 pt-1.5 ps-0.5 @min-[28rem]/pick:ps-2">
              <textarea
                id={noteId}
                dir="auto"
                rows={2}
                maxLength={COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS}
                aria-label={gt`Note for ${{ label: name }}`}
                placeholder={gt`Add a note`}
                className="h-11 min-w-0 flex-1 resize-none rounded-md bg-transparent px-1 py-0.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground focus:bg-background/80 focus:ring-1 focus:ring-inset focus:ring-info/35"
                value={annotation.comment}
                onChange={(event) => editNote(target, annotation, event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
              />
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Remove ${{ label: name }}`}
                onClick={() =>
                  useComposerDraftStore.getState().removePreviewAnnotation(target, annotation.id)
                }
              >
                <XIcon />
              </Button>
            </div>
            <div className="flex h-7 items-center gap-1.5 px-1.5 text-xs text-muted-foreground @max-[16rem]/pick:h-10 @min-[28rem]/pick:ps-3">
              {number && <SelectionNumber number={number} />}
              <div className="flex min-w-0 flex-1 items-center gap-1.5 @max-[16rem]/pick:flex-col @max-[16rem]/pick:items-stretch @max-[16rem]/pick:gap-0">
                <span className="truncate font-medium text-foreground" dir="auto">
                  {name}
                </span>
                {source?.fileName && (
                  <SharedTooltipTrigger
                    label={source.fileName}
                    render={
                      <span className="max-w-[48%] shrink-0 truncate @max-[16rem]/pick:max-w-full" />
                    }
                  >
                    {fileDisplayName(source.fileName)}
                    {source.lineNumber !== null && `:${source.lineNumber}`}
                  </SharedTooltipTrigger>
                )}
              </div>
              {app && (
                <span className="ms-auto max-w-[35%] shrink-0 truncate" dir="auto">
                  {app}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function NotchComposer({
  target,
  ...editor
}: ComposerPromptEditorProps & { target: ComposerThreadTarget }) {
  const prefix = useId();
  const picks = draftSelections(editor);
  const marks = new Map(
    picks.map(({ annotation, name }, index) => [
      annotation.id,
      { number: picks.length > 1 ? index + 1 : null, noteId: `${prefix}-${index}`, name },
    ]),
  );
  return (
    <DraftMarks value={marks}>
      {picks.length > 0 && <Cards picks={picks} target={target} disabled={editor.disabled} />}
      <ComposerPromptEditorTiptap {...editor} />
    </DraftMarks>
  );
}

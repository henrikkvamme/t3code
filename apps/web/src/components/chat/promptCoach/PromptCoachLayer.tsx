import { useGT } from "gt-react";
import { ChevronDownIcon, XIcon } from "lucide-react";
import { type RefObject, use, useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Kbd } from "../../ui/kbd";
import { usePortalContainer } from "../../ui/portal-container";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { HiddenThreadContext } from "../backgroundThread";
import { CoachFigure } from "./CoachFigure";
import { type CoachPrinciple, isCoachConfigured, loadPrinciples } from "./coachClient";
import { COACH_SKILL } from "./coachStore";
import type { CoachNote, PromptCoach } from "./usePromptCoach";

const CARD_WIDTH = 280;
const GAP = 12;
/** Room between the composer and what floats above it, clear of the skill chip on its edge. */
const LIFT = 16;
const FOLDED_KEY = "t3code:prompt-coach-folded";

interface Layout {
  readonly card: { readonly left: number; readonly top?: number; readonly bottom?: number };
  /** Beside the composer there is room for the whole lesson. */
  readonly isBeside: boolean;
  readonly aside: { readonly left: number; readonly bottom: number; readonly maxWidth: number };
}

/** A suggestion on its own, without the joiner to the sentence before it. */
const newWords = (text: string) => text.replace(/^[.\s]+/, "");

const isSameLayout = (a: Layout, b: Layout) => JSON.stringify(a) === JSON.stringify(b);

function measureLayout(
  surface: HTMLElement,
  card: HTMLElement | null,
  aside: HTMLElement | null,
): Layout | null {
  const view = surface.ownerDocument.defaultView ?? window;
  const composer = surface.getBoundingClientRect();
  if (composer.width === 0) return null;
  const pane = (
    surface.closest("[data-chat-canvas]") ?? view.document.body
  ).getBoundingClientRect();
  const height = card?.offsetHeight ?? 0;

  const details = view.document
    .querySelector("[data-thread-details-card]")
    ?.getBoundingClientRect();
  const right = pane.right - composer.right;
  const left = composer.left - pane.left;
  const needed = CARD_WIDTH + GAP * 2;
  const fitsBelow = composer.top + height + GAP <= view.innerHeight;
  const top = fitsBelow ? composer.top : composer.bottom - height;
  const hitsDetails =
    details !== undefined &&
    details.width > 0 &&
    top < details.bottom + GAP &&
    details.right > composer.right;
  const isRight = right >= needed && !hitsDetails;
  const isBeside = isRight || left >= needed;

  const target = surface.querySelector(".coach-target")?.getBoundingClientRect();
  const maxWidth = Math.min(480, composer.width - GAP * 2);
  const asideWidth = Math.min(aside?.offsetWidth ?? 0, maxWidth);
  // Over the words it is about, and inside the composer's edges.
  const asideLeft = Math.min(
    Math.max(composer.left, target?.left ?? 0) - GAP,
    composer.right - GAP - asideWidth,
  );
  const above = view.innerHeight - composer.top + LIFT;
  return {
    isBeside,
    card: isBeside
      ? {
          left: isRight ? pane.right - GAP - CARD_WIDTH : pane.left + GAP,
          ...(fitsBelow ? { top: composer.top } : { bottom: view.innerHeight - composer.bottom }),
        }
      : { left: composer.left, bottom: above + (aside ? aside.offsetHeight + GAP / 2 : 0) },
    aside: {
      left: Math.max(composer.left + GAP, asideLeft),
      bottom: above,
      maxWidth,
    },
  };
}

/** Follows the composer: it grows, its pane is resized, and the page scrolls. */
function useCoachLayout(
  surfaceRef: RefObject<HTMLElement | null>,
  card: HTMLElement | null,
  aside: HTMLElement | null,
  content: unknown,
): Layout | null {
  const [layout, setLayout] = useState<Layout | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- places the card from the composer's DOM rect, tracking resize and scroll
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !content) return;
    const view = surface.ownerDocument.defaultView ?? window;
    const update = () => {
      const measured = measureLayout(surface, card, aside);
      setLayout((current) => {
        if (!current || !measured) return measured;
        // Words that fade out stay where they were.
        const next = aside ? measured : { ...measured, aside: current.aside };
        return isSameLayout(current, next) ? current : next;
      });
    };
    update();
    view.addEventListener("resize", update);
    view.addEventListener("scroll", update, true);
    const observed: Element[] = [card, aside].filter((element) => element !== null);
    for (let element: Element | null = surface; element; element = element.parentElement) {
      observed.push(element);
    }
    const stopObserving = observeResize(observed, update);
    return () => {
      stopObserving();
      view.removeEventListener("resize", update);
      view.removeEventListener("scroll", update, true);
    };
  }, [surfaceRef, card, aside, content]);
  return layout;
}

function usePrinciples(wanted: boolean) {
  const [principles, setPrinciples] = useState<ReadonlyMap<string, CoachPrinciple> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the lessons from the coach service the first time a note shows
  useEffect(() => {
    if (!wanted || principles) return;
    let isCurrent = true;
    loadPrinciples().then(
      (loaded) => {
        if (isCurrent) setPrinciples(loaded);
      },
      // The note still says why; the next one tries again.
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [wanted, principles]);
  return principles;
}

/** Keeps the last value while it fades out. */
function useLast<Value>(value: Value | null): Value | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}

/** The example with the words that make it better marked. */
function Example({ before, after }: CoachPrinciple["example"]) {
  let same = 0;
  while (same < before.length && before[same] === after[same]) same += 1;
  let tail = 0;
  while (
    tail < before.length - same &&
    before.at(-1 - tail) === after.at(-1 - tail) &&
    same + tail < after.length
  ) {
    tail += 1;
  }
  // The mark starts at a word, not at the punctuation that joins it.
  same += /^[\s.,]*/.exec(after.slice(same))?.[0].length ?? 0;
  return (
    <p className="rounded-md bg-foreground/4 px-2.5 py-2 text-muted-foreground text-xs leading-relaxed">
      {after.slice(0, same)}
      <span className="rounded-sm bg-diff-addition/16 box-decoration-clone px-0.5 py-px text-diff-addition-foreground">
        {after.slice(same, after.length - tail)}
      </span>
      {after.slice(after.length - tail)}
    </p>
  );
}

const readFolded = () => localStorage.getItem(FOLDED_KEY) === "1";

function NoteCard(props: {
  readonly note: CoachNote;
  readonly principle: CoachPrinciple | undefined;
  readonly isBeside: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { note, principle, isBeside, onClose } = props;
  const { edit, accepted, step, steps } = note;
  const [folded, setFolded] = useState(readFolded);
  // Over the conversation the card stays small until it is opened.
  const [openedAbove, setOpenedAbove] = useState(false);
  const isOpen = isBeside ? !folded : openedAbove;
  const toggle = () => {
    if (!isBeside) {
      setOpenedAbove(!openedAbove);
      return;
    }
    localStorage.setItem(FOLDED_KEY, folded ? "0" : "1");
    setFolded(!folded);
  };
  const button =
    "relative inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/6 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none";
  return (
    <>
      <div className="flex items-center gap-1 py-2 pe-2 ps-3.5">
        <h3 className="min-w-0 flex-1 text-balance font-medium text-sm text-foreground leading-snug">
          {principle?.title ?? edit.why}
        </h3>
        <button
          type="button"
          className={button}
          aria-expanded={isOpen}
          aria-label={isOpen ? gt`Hide the lesson` : gt`Show the lesson`}
          onPointerDown={(event) => event.preventDefault()}
          onClick={toggle}
        >
          <ChevronDownIcon
            className={cn(
              "size-3.5 transition-transform duration-200 motion-reduce:transition-none",
              isOpen && "rotate-180",
            )}
          />
        </button>
        <button
          type="button"
          className={button}
          aria-label={gt`Dismiss`}
          onPointerDown={(event) => event.preventDefault()}
          onClick={onClose}
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div
        className={cn(
          "grid transition-[grid-template-rows] duration-250 ease-(--ease-drawer) motion-reduce:transition-none",
          isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-hidden" inert={!isOpen}>
          <div className="relative">
            <CoachFigure kind={edit.kind} accepted={accepted} />
            {steps > 1 ? (
              <span
                role="img"
                aria-label={gt`Change ${{ step }} of ${{ steps }}`}
                className="absolute end-4 bottom-1 flex gap-1"
              >
                {Array.from({ length: steps }, (_, index) => (
                  <span
                    key={index}
                    className={cn(
                      "size-1.5 rounded-full transition-colors duration-200 motion-reduce:transition-none",
                      index + 1 === step ? "bg-primary" : "bg-foreground/20",
                    )}
                  />
                ))}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      {principle && edit.why ? (
        <p className="px-3.5 pt-1 pb-3 text-sm first-letter:uppercase text-foreground leading-relaxed">
          {edit.why}
        </p>
      ) : null}
      {principle ? (
        <div
          className={cn(
            "grid transition-[grid-template-rows] duration-250 ease-(--ease-drawer) motion-reduce:transition-none",
            isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
          )}
        >
          <div className="min-h-0 overflow-hidden" inert={!isOpen}>
            <div className="flex flex-col gap-2.5 border-border/65 border-t px-3.5 py-3">
              <p className="text-muted-foreground text-xs leading-relaxed">{principle.lesson}</p>
              <Example {...principle.example} />
              <a
                href={principle.source.url}
                target="_blank"
                rel="noreferrer"
                className="w-fit text-2xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
              >
                {principle.source.label}
              </a>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function SkillChip(props: { readonly skill: PromptCoach["skill"]; readonly onToggle: () => void }) {
  const gt = useGT();
  const { skill, onToggle } = props;
  if (skill === "none") return null;
  const isOn = skill === "on";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-pressed={isOn}
            aria-label={gt`Send with ${{ skill: COACH_SKILL }}`}
            onPointerDown={(event) => event.preventDefault()}
            onClick={onToggle}
            className={cn(
              "absolute -top-3 end-5 z-20 inline-flex h-6 items-center gap-1.5 rounded-lg border bg-popover px-2 font-medium text-xs transition-[opacity,translate,color] duration-200 ease-out motion-reduce:transition-none starting:translate-y-1 starting:opacity-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none",
              isOn ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "relative h-3 w-5 rounded-full transition-colors duration-200 motion-reduce:transition-none",
                isOn ? "bg-primary" : "bg-foreground/20",
              )}
            >
              <span
                className={cn(
                  "absolute top-0.5 left-0.5 size-2 rounded-full bg-white transition-transform duration-200 ease-out motion-reduce:transition-none",
                  isOn && "translate-x-2",
                )}
              />
            </span>
            {COACH_SKILL}
          </button>
        }
      />
      <TooltipPopup side="top" align="end">
        <span className="block py-1">
          <span className="block font-medium">
            {isOn ? gt`Sends with the poteto-mode skill` : gt`Sends without the poteto-mode skill`}
          </span>
          <span className="mt-1 block text-muted-foreground leading-relaxed">
            {gt`For real work: the agent restates your goal, keeps the change small and checks that it works.`}
          </span>
          <span className="mt-1 block text-muted-foreground leading-relaxed">
            {isOn ? gt`Click to send without it.` : gt`Click to send with it.`}
          </span>
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}

const float =
  "fixed z-40 transition-[opacity,translate,bottom] duration-200 ease-out motion-reduce:transition-none aria-hidden:hidden";

/** What the prompt coach shows around the composer: the lesson, words that do not fit, the skill. */
export function PromptCoachLayer(props: {
  readonly coach: PromptCoach;
  readonly surfaceRef: RefObject<HTMLElement | null>;
  readonly onAccept: () => void;
}) {
  const gt = useGT();
  const { coach, surfaceRef, onAccept } = props;
  const { note, words, aside, skill } = coach;
  const portalContainer = usePortalContainer();
  const isHidden = use(HiddenThreadContext);
  const [card, setCard] = useState<HTMLElement | null>(null);
  const [asideElement, setAsideElement] = useState<HTMLElement | null>(null);
  const principles = usePrinciples(isCoachConfigured && note !== null);
  const layout = useCoachLayout(surfaceRef, card, aside && asideElement, note);
  const shownNote = useLast(note);
  const shownAside = useLast(aside);
  if (!isCoachConfigured || isHidden) return null;

  const isOpen = note !== null && layout !== null;
  const isAsideOpen = aside !== null && layout !== null;
  return (
    <>
      <SkillChip skill={skill} onToggle={coach.toggleSkill} />
      <div role="status" aria-atomic="true" className="sr-only">
        {words ? gt`Suggestion: ${{ words: newWords(words) }} Press Tab to accept.` : ""}
      </div>
      {createPortal(
        <>
          {shownNote ? (
            <aside
              ref={setCard}
              aria-label={gt`Why this change`}
              inert={!isOpen}
              data-prompt-coach-card
              style={{ width: CARD_WIDTH, ...layout?.card }}
              className={cn(
                float,
                "overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-black/4 shadow-lg starting:translate-y-1.5 starting:opacity-0",
                !isOpen && "pointer-events-none translate-y-1.5 opacity-0",
              )}
            >
              <div
                key={`${shownNote.edit.kind}\u0000${shownNote.edit.put}`}
                className="transition-opacity duration-200 motion-reduce:transition-none starting:opacity-0"
              >
                <NoteCard
                  note={shownNote}
                  principle={principles?.get(shownNote.edit.kind)}
                  isBeside={layout?.isBeside ?? true}
                  onClose={coach.dismiss}
                />
              </div>
            </aside>
          ) : null}
          {shownAside ? (
            <button
              type="button"
              ref={setAsideElement}
              tabIndex={-1}
              inert={!isAsideOpen}
              data-prompt-coach-aside
              onPointerDown={(event) => event.preventDefault()}
              onClick={onAccept}
              style={layout?.aside}
              className={cn(
                float,
                "flex w-max items-baseline gap-2.5 rounded-lg border bg-popover px-3 py-1.5 text-start text-foreground text-sm leading-relaxed shadow-black/4 shadow-lg starting:translate-y-1 starting:opacity-0",
                !isAsideOpen && "pointer-events-none translate-y-1 opacity-0",
              )}
            >
              <span className="min-w-0 wrap-break-word">
                <span className="rounded-sm bg-diff-addition/16 box-decoration-clone px-1 py-0.5 text-diff-addition-foreground">
                  {newWords(shownAside.text)}
                </span>
              </span>
              <Kbd variant="outline" className="shrink-0">
                Tab
              </Kbd>
            </button>
          ) : null}
        </>,
        portalContainer ?? document.body,
      )}
    </>
  );
}

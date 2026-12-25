export const CARD_WIDTH = 280;
const GAP = 12;
/** Room between the composer and what floats above it, clear of the skill chip on its edge. */
const LIFT = 16;

export interface CoachLayout {
  readonly card: { readonly left: number; readonly top?: number; readonly bottom?: number };
  /** Beside the composer there is room for the whole lesson. */
  readonly isBeside: boolean;
  readonly aside: { readonly left: number; readonly bottom: number; readonly maxWidth: number };
}

export const isSameLayout = (a: CoachLayout, b: CoachLayout) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The height with the lesson open, also while it is folded or on its way. */
function openHeight(card: HTMLElement): number {
  let height = card.offsetHeight;
  for (const fold of card.querySelectorAll<HTMLElement>("[data-prompt-coach-fold]")) {
    height += fold.scrollHeight - fold.offsetHeight;
  }
  return height;
}

export function measureLayout(
  surface: HTMLElement,
  card: HTMLElement | null,
  aside: HTMLElement | null,
): CoachLayout | null {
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
  const isBelow = (cardHeight: number) => composer.top + cardHeight + GAP <= view.innerHeight;
  const fitsBelow = isBelow(height);
  // The card folds when it moves above the composer. Its height there would call it back beside
  // it, where it opens again, so the side is chosen for the open card.
  const open = card ? openHeight(card) : 0;
  const top = isBelow(open) ? composer.top : composer.bottom - open;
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

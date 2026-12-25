import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import { CARD_WIDTH, measureLayout } from "./coachLayout";

/** A chat with room for the card on the right only, where the thread details are. */
function Chat({ detailsHeight, isOpen }: { detailsHeight: number; isOpen: boolean }) {
  return (
    <div data-chat-canvas style={{ position: "fixed", right: 0, top: 0, width: 1200, height: 900 }}>
      <div
        data-thread-details-card
        style={{ position: "absolute", right: 12, top: 40, width: 280, height: detailsHeight }}
      />
      <div
        data-testid="surface"
        style={{ position: "absolute", left: 60, right: 320, bottom: 20, height: 110 }}
      />
      <div data-testid="card" style={{ position: "fixed", width: CARD_WIDTH }}>
        <div style={{ height: 100 }} />
        <div data-prompt-coach-fold style={{ overflow: "hidden", height: isOpen ? 300 : 0 }}>
          <div style={{ height: 300 }} />
        </div>
      </div>
    </div>
  );
}

it.for([
  { detailsHeight: 560, isBeside: false },
  { detailsHeight: 300, isBeside: true },
])(
  "has one place for a folded and an open card beside details of $detailsHeight px",
  async ({ detailsHeight, isBeside }) => {
    await page.viewport(1500, 900);
    const measure = () =>
      measureLayout(
        page.getByTestId("surface").element() as HTMLElement,
        page.getByTestId("card").element() as HTMLElement,
        null,
      );
    await using screen = await render(<Chat detailsHeight={detailsHeight} isOpen />);
    const open = measure();
    expect(open?.isBeside).toBe(isBeside);
    await screen.rerender(<Chat detailsHeight={detailsHeight} isOpen={false} />);
    const folded = measure();
    expect(folded?.isBeside).toBe(isBeside);
    expect(folded?.card.left).toBe(open?.card.left);
  },
);

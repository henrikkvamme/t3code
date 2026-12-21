import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

const FAINT = "stroke-foreground/25";
const ACCENT = "stroke-primary";

const shape = (accepted: boolean, before: string, after: string, ...always: string[]) =>
  cn("origin-center", always, accepted ? after : before);
const delay = (index: number) => ({ transitionDelay: `${index * 55}ms` });

/** A row with one piece missing. The piece drops in. */
const ask = (accepted: boolean) => (
  <>
    {[0, 1, 3].map((column) => (
      <rect
        key={column}
        x={42 + column * 36}
        y="24"
        width="28"
        height="28"
        rx="7"
        className={cn(FAINT, "fill-foreground/5")}
      />
    ))}
    <rect
      x="114"
      y="24"
      width="28"
      height="28"
      rx="7"
      strokeDasharray="3 4"
      className={shape(accepted, "opacity-100", "opacity-0", FAINT)}
    />
    <rect
      x="114"
      y="24"
      width="28"
      height="28"
      rx="7"
      className={shape(
        accepted,
        "-translate-y-6 opacity-0",
        "opacity-100",
        "fill-primary/20",
        ACCENT,
      )}
    />
  </>
);

/** A path that fades out gets an end that can be checked. */
const done = (accepted: boolean) => (
  <>
    <path d="M46 38H142" className={FAINT} strokeDasharray="3 5" />
    <path
      d="M46 38H142"
      pathLength={1}
      strokeDasharray="1"
      className={shape(accepted, "[stroke-dashoffset:1]", "[stroke-dashoffset:0]", ACCENT)}
    />
    <circle cx="46" cy="38" r="3" stroke="none" className="fill-foreground/40" />
    <circle
      cx="158"
      cy="38"
      r="15"
      strokeDasharray="3 5"
      className={shape(accepted, "opacity-60 blur-[1.5px]", "scale-90 opacity-0", FAINT)}
    />
    <circle
      cx="158"
      cy="38"
      r="15"
      style={delay(3)}
      className={shape(accepted, "scale-75 opacity-0", "opacity-100", "fill-primary/20", ACCENT)}
    />
    <path
      d="m151.500 38.500 4.500 4.500 9-9.500"
      pathLength={1}
      strokeDasharray="1"
      strokeWidth="2"
      style={delay(6)}
      className={shape(
        accepted,
        "[stroke-dashoffset:1] opacity-0",
        "[stroke-dashoffset:0]",
        ACCENT,
      )}
    />
  </>
);

/** One idea becomes three that differ, and one is picked. */
const pick = (accepted: boolean) => (
  <>
    <circle
      cx="110"
      cy="38"
      r="14"
      className={shape(accepted, "opacity-0", "-translate-x-12 opacity-100", FAINT)}
    />
    <path
      d="M110 24 125 51H95Z"
      className={shape(accepted, "opacity-0", "translate-x-12 opacity-100", FAINT)}
    />
    <rect
      x="96"
      y="24"
      width="28"
      height="28"
      rx="7"
      className={shape(
        accepted,
        "fill-foreground/5 stroke-foreground/25",
        "scale-110 fill-primary/20 stroke-primary",
      )}
    />
  </>
);

/** Rows that fall away are caught in a list first. */
const keep = (accepted: boolean) => (
  <>
    <rect
      x="68"
      y="10"
      width="84"
      height="56"
      rx="8"
      className={shape(accepted, "scale-95 opacity-0", "opacity-100", "fill-primary/10", ACCENT)}
    />
    {[0, 1, 2].map((row) => (
      <g
        key={row}
        style={delay(row)}
        className={shape(
          accepted,
          [
            "opacity-80",
            "translate-y-2 rotate-6 opacity-50",
            "translate-y-4 -rotate-12 opacity-25",
          ][row]!,
          "opacity-100",
        )}
      >
        <circle
          cx="82"
          cy={24 + row * 14}
          r="2.500"
          stroke="none"
          className={accepted ? "fill-primary" : "fill-foreground/40"}
        />
        <path d={`M92 ${24 + row * 14}h${[46, 34, 40][row]}`} className={FAINT} strokeWidth="3" />
      </g>
    ))}
  </>
);

/** Equal options, until one stands out. */
const choose = (accepted: boolean) => (
  <>
    <path d="M58 62H162" className={FAINT} />
    {[0, 1, 2].map((column) => (
      <rect
        key={column}
        x={70 + column * 30}
        y="14"
        width="20"
        height="48"
        rx="5"
        style={delay(column)}
        className={shape(
          accepted,
          "scale-y-60 fill-foreground/5 stroke-foreground/25",
          column === 1
            ? "scale-y-100 fill-primary/20 stroke-primary"
            : "scale-y-35 fill-foreground/5 stroke-foreground/25",
          "origin-bottom",
        )}
      />
    ))}
  </>
);

/** One jump becomes steps that can be stood on. */
const poteto = (accepted: boolean) => (
  <>
    <path
      d="M52 58C70 4 140 -4 166 20"
      strokeDasharray="3 5"
      className={shape(accepted, "opacity-100", "opacity-0", FAINT)}
    />
    {[0, 1, 2, 3].map((step) => (
      <rect
        key={step}
        x={46 + step * 33}
        y={52 - step * 11}
        width="28"
        height="8"
        rx="3"
        style={delay(step)}
        className={shape(
          accepted,
          step === 0 || step === 3
            ? "fill-foreground/5 stroke-foreground/25"
            : "translate-y-2 opacity-0",
          "fill-primary/20 stroke-primary opacity-100",
        )}
      />
    ))}
  </>
);

const FIGURES: Readonly<Record<string, (accepted: boolean) => ReactNode>> = {
  ASK: ask,
  DONE: done,
  PICK: pick,
  KEEP: keep,
  CHOOSE: choose,
  POTETO: poteto,
};

/** Draws the problem a lesson is about, and solves it once the edit is accepted. */
export function CoachFigure(props: { readonly kind: string; readonly accepted: boolean }) {
  const figure = FIGURES[props.kind];
  if (!figure) return null;
  return (
    <div data-coach-stage data-accepted={props.accepted || undefined} className="relative">
      <svg
        viewBox="0 0 220 84"
        fill="none"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        data-coach-figure
        className="relative block w-full"
      >
        <g transform="translate(0 4)">{figure(props.accepted)}</g>
      </svg>
    </div>
  );
}

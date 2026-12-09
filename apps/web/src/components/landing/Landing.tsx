import { NewBoardButton } from "./NewBoardButton";
import { Prewarm } from "./Prewarm";

export const GITHUB_URL = "https://github.com/hyperspacedan/whiplash";

const FEATURES = [
  "Live multiplayer canvas, with everyone's cursors",
  "Custom components you draw yourself",
  "An AI and rules critic with one-click fixes",
  "Boards are saved, so a link always comes back",
];

/** `prewarmWsUrl`: a ws-server that sleeps when idle, woken on load; null when it doesn't sleep. */
export function Landing({ prewarmWsUrl }: { prewarmWsUrl: string | null }) {
  return (
    <main className="flex flex-1 justify-center overflow-y-auto bg-canvas px-6 py-10">
      {prewarmWsUrl && <Prewarm wsUrl={prewarmWsUrl} />}
      {/* my-auto centers vertically but, unlike items-center, never clips the top on a short viewport. */}
      <div className="my-auto w-full max-w-xl">
        <p className="font-mono text-sm font-medium text-muted">Whiplash</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight text-foreground sm:text-5xl">
          Sketch architecture together, with a critic in the room.
        </h1>
        <p className="mt-4 text-lg text-muted">
          A real-time canvas for system diagrams that reviews your design as you draw.
        </p>
        <ul className="mt-8 space-y-2 text-foreground">
          {FEATURES.map((f) => (
            <li key={f} className="flex gap-3">
              <span aria-hidden className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
              {f}
            </li>
          ))}
        </ul>
        <div className="mt-10 flex items-center gap-6">
          <NewBoardButton />
          <a
            href={GITHUB_URL}
            className="text-sm font-medium text-muted underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            View on GitHub
          </a>
        </div>
      </div>
    </main>
  );
}

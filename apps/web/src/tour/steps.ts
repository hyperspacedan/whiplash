export type TourStep = {
  id: string;
  title: string;
  body: string;
  /** data-tour ids, tried in order. */
  targets: readonly string[];
  /** When true, highlight the box covering every visible target. */
  union?: boolean;
};

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: "welcome",
    title: "Welcome to Whiplash",
    body: "This is a shared canvas for sketching system designs. Here is a quick look around, and you can skip it at any time.",
    targets: [],
  },
  {
    id: "palette",
    title: "System components",
    body: "Drag components such as databases, queues and services from here onto the board. Use the search box to find one quickly.",
    targets: ["palette"],
  },
  {
    id: "custom",
    title: "Your own components",
    body: "Need something that is not in the list? Create a custom component and it will appear under This board.",
    targets: ["custom-section", "custom-button"],
  },
  {
    id: "canvas",
    title: "The canvas",
    body: "Place, move and connect components here. Everyone on the board sees changes as they happen.",
    targets: ["canvas"],
  },
  {
    id: "inspector",
    title: "Inspector",
    body: "Select something on the board to rename it, change its details or adjust how it looks.",
    targets: ["inspector"],
  },
  {
    id: "run-critique",
    title: "Run critique",
    body: "Ask the AI critic to review your design for weak spots, such as single points of failure and missing pieces.",
    targets: ["run-critique"],
  },
  {
    id: "critique-panel",
    title: "Critique results",
    body: "Findings show up here. Pick one to see which parts of the board it is about.",
    targets: ["critique-panel"],
  },
  {
    id: "settings",
    title: "Critic settings",
    body: "Choose your AI provider and model here. Your API key stays in this browser and is never saved to the board.",
    targets: ["settings"],
  },
  {
    id: "share",
    title: "Share and collaborate",
    body: "See who else is on the board and watch their live cursors. The status pill shows whether you are connected, and Share gives you a link to invite others.",
    targets: ["presence", "connection", "share"],
    union: true,
  },
];

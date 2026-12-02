import { createLucideIcon } from "lucide-react";

/**
 * Lucide's Presentation board with a rising line chart on it, for Visualization (the user asked for a presentation chart
 * line). It's drawn here in Lucide's style, so it matches the other icons without another icon set.
 */
export const PresentationChartLine = createLucideIcon("presentation-chart-line", [
  ["path", { d: "M2 3h20", key: "board-top" }],
  ["path", { d: "M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3", key: "board" }],
  ["path", { d: "m7 21 5-5 5 5", key: "stand" }],
  ["path", { d: "m7 12 3-3 3 2 4-4", key: "chart" }],
]);

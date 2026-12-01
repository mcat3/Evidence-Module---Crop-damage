import { todayIso } from "../dates";
import { shiftYears } from "./format";

export const MAX_KM2 = 150;
export const S2_START = "2017-03-28";

/** The pipeline can use an image from up to this many days before or after each date. */
export const WINDOW_DAYS = 15;

const DAY = 24 * 60 * 60 * 1000;

/**
 * Dates to suggest for analysing a saved AOI: the start and end of its date range. If they're so close that both could
 * use the same image, the baseline is a year before the end instead.
 */
export function suggestDates(start: string, end: string) {
  const today = todayIso();
  const target = end < S2_START || end > today ? today : end;
  const first = start < S2_START ? S2_START : start;
  const apart = (Date.parse(target) - Date.parse(first)) / DAY;
  return { target, baseline: apart > 2 * WINDOW_DAYS ? first : shiftYears(target, -1) };
}

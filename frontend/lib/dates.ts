import { format } from "date-fns";

/** Calendars use local dates. Going through the year, month and day avoids moving to another day by time zone. */
export function toDate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export const toIso = (date: Date) => format(date, "yyyy-MM-dd");

/** "YYYY-MM-DD" as "30 Nov 2026". */
export const showDate = (iso: string) => format(toDate(iso), "d MMM yyyy");

/** Today in UTC, like the dates of satellite images. */
export const todayIso = () => new Date().toISOString().slice(0, 10);

/** "YYYY-MM-DD", or a full time, as "30 Nov 2026". Dates are UTC. */
export const showDay = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso)
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** When something was started, in UTC like every other date. The time tells apart runs from the same day. */
export const showStarted = (iso: string) => `${showDay(iso)}, ${new Date(iso).toISOString().slice(11, 16)}`;

import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * False in the page's ready-made HTML, then true. Use it before showing anything based on today's date: pages are built
 * ahead of time, so from the next day the date in the HTML is wrong, and React reports an error and rebuilds the page.
 */
export const useInBrowser = () => useSyncExternalStore(never, () => true, () => false);

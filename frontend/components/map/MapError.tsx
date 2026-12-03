"use client";

import { useToast } from "@/lib/notify";

/** A problem with the map itself, as an error toast that isn't kept in the notifications log. It closes once the problem goes. */
export default function MapError({ message }: { message: string | null }) {
  useToast(message);
  return null;
}

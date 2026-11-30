/** A problem with the map itself, shown over it. */
export default function MapError({ message }: { message: string | null }) {
  return message && (
    <div role="alert" className="absolute inset-x-0 top-14 z-[930] mx-auto w-fit max-w-[min(360px,80%)] rounded-sm bg-popover px-3 py-2 text-xs text-popover-foreground shadow-(--shadow-control)">
      {message}
    </div>
  );
}

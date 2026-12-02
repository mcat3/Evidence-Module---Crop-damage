"use client";

import { Pause, Play } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { Spinner } from "@/components/common";
import { showDay, type Frame } from "@/lib/mining/aois";

/** How long Play spends on each image, not counting the time it takes to load. */
const FRAME_MS = 1800;
/** With more images than this, only the first and last dates fit under the bars. */
const MAX_LABELS = 6;
const DAY_MS = 86_400_000;

const gapBetween = (count: number) => (count <= 24 ? 4 : count <= 120 ? 1 : 0);
const number = (index: number) => String(index + 1).padStart(2, "0");

function sinceFirst(first: Frame, frame: Frame): string {
  const days = Math.round((Date.parse(frame.date.slice(0, 10)) - Date.parse(first.date.slice(0, 10))) / DAY_MS);
  if (frame === first) return "First image";
  if (days === 0) return "Same day as the first image";
  return `${days.toLocaleString()} ${days === 1 ? "day" : "days"} after the first image`;
}

/**
 * Moves through an AOI's images by date. There is one bar per image, oldest first. They are all the same width, so
 * images close together in time can still be chosen. Hover to preview a date, then click, drag, use the arrow keys or
 * press Play. The heading always describes the image on the map, even while the chosen one is still loading.
 */
export default function Timeline({ frames, index, onIndex, shownKey, covered }: {
  frames: Frame[];
  /** The chosen image. */
  index: number;
  onIndex: (index: number) => void;
  /** The image on the map. Null until the first one loads. */
  shownKey: string | null;
  /** Width in pixels that a panel covers on the right. */
  covered: number;
}) {
  const count = frames.length;
  const [stored, setStored] = useState(index + 0.5);
  const [playing, setPlaying] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The image can also be chosen elsewhere, such as in Scenes.
  const position = Math.min(Math.floor(stored), count - 1) === index ? stored : index + 0.5;
  const handle = reduced ? index + 0.5 : position;
  const shownIndex = frames.findIndex(({ key }) => key === shownKey);
  const loading = shownIndex !== index;
  const shown = frames[shownIndex];

  const moveTo = useCallback((next: number) => {
    const place = Math.min(Math.max(next, 0), count);
    setStored(place);
    onIndex(Math.min(Math.floor(place), count - 1));
  }, [count, onIndex]);
  const choose = (next: number) => {
    setPlaying(false);
    moveTo(next);
  };

  const latest = useRef({ position, loading, moveTo });
  useEffect(() => {
    latest.current = { position, loading, moveTo };
  });
  useEffect(() => {
    if (!playing) return;
    let request = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const elapsed = Math.min(now - last, 100);
      last = now;
      const state = latest.current;
      if (!state.loading) {
        const next = state.position + elapsed / FRAME_MS;
        state.moveTo(next);
        if (next >= count) return setPlaying(false);
      }
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [playing, count]);

  const togglePlay = () => {
    if (!playing && position >= count) moveTo(0);
    setPlaying(!playing);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const next = {
      ArrowRight: index + 1, ArrowUp: index + 1, PageUp: index + 1,
      ArrowLeft: index - 1, ArrowDown: index - 1, PageDown: index - 1,
      Home: 0, End: count - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    choose(Math.min(Math.max(next, 0), count - 1) + 0.5);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const { left, width } = e.currentTarget.getBoundingClientRect();
    setPreview(Math.min(Math.max((e.clientX - left) / width, 0), 1));
  };
  const previewed = preview === null ? null : frames[Math.min(Math.floor(preview * count), count - 1)];

  return (
    <section className="timeline" aria-label="Timeline" style={{ right: covered || 56 }}>
      <div className="timeline-head">
        <div key={shown?.key} className="timeline-title">
          <span className="timeline-number" aria-hidden>{shown ? number(shownIndex) : "–"}</span>
          <div>
            <h3>{shown ? showDay(shown.date) : "Loading…"}</h3>
            <p>{shown?.detail}</p>
          </div>
        </div>
        <button type="button" className="timeline-play" aria-label={playing ? "Pause" : "Play"} onClick={togglePlay}>
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </button>
      </div>

      <div className="timeline-track" onPointerMove={onPointerMove} onPointerLeave={() => setPreview(null)}>
        {previewed && (
          <span className="timeline-preview" style={{ left: `clamp(70px, ${preview! * 100}%, calc(100% - 70px))` }}>
            {showDay(previewed.date)} · {number(frames.indexOf(previewed))}
          </span>
        )}
        <div className="timeline-bars" style={{ gap: gapBetween(count) }} aria-hidden>
          {frames.map(({ key }, i) => <span key={key} data-active={i === index} />)}
        </div>
        <span className="timeline-handle" style={{ left: `${(handle / count) * 100}%` }} aria-hidden />
        <input type="range" min={0} max={count} step="any" value={position} aria-label="Image date"
          aria-valuetext={`${showDay(frames[index].date)}, image ${index + 1} of ${count}`}
          onChange={(e) => choose(Number(e.target.value))} onKeyDown={onKeyDown} />
      </div>

      {count <= MAX_LABELS ? (
        <div className="timeline-labels">
          {frames.map((frame, i) => (
            <button key={frame.key} type="button" aria-current={i === index || undefined} onClick={() => choose(i + 0.5)}>
              <span>{number(i)}</span> {showDay(frame.date)}
            </button>
          ))}
        </div>
      ) : (
        <div className="timeline-ends"><span>{showDay(frames[0].date)}</span><span>{showDay(frames[count - 1].date)}</span></div>
      )}

      <div className="timeline-foot">
        <span>{shown ? `${number(shownIndex)} / ${number(count - 1)}` : ""}</span>
        <span role="status">
          {loading ? <><Spinner /> Loading {showDay(frames[index].date)}…</> : shown && sinceFirst(frames[0], shown)}
        </span>
      </div>
    </section>
  );
}

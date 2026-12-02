"use client";

import { CaretLeft, CaretRight, DotsSixVertical } from "@phosphor-icons/react";
import { useRef } from "react";

import { showDay } from "@/lib/mining/aois";

interface Props {
  ratio: number;
  onChange: (ratio: number) => void;
  /** The image on each side, and its date as YYYY-MM-DD. */
  left: { role: string; date: string };
  right: { role: string; date: string };
}

/** Draggable divider over the map; the map itself stays fully interactive on both sides. */
export default function SwipeHandle({ ratio, onChange, left, right }: Props) {
  const root = useRef<HTMLDivElement>(null);

  const setFromClientX = (clientX: number) => {
    const box = root.current?.getBoundingClientRect();
    if (!box) return;
    onChange(Math.min(0.98, Math.max(0.02, (clientX - box.left) / box.width)));
  };

  return (
    <div className="swipe" ref={root} aria-hidden={false}>
      <div className="swipe-label swipe-label-left" style={{ right: `calc(${(1 - ratio) * 100}% + 18px)` }}>
        <CaretLeft aria-hidden /><strong>{left.role}</strong><span>{showDay(left.date)}</span>
      </div>
      <div className="swipe-label swipe-label-right" style={{ left: `calc(${ratio * 100}% + 18px)` }}>
        <strong>{right.role}</strong><span>{showDay(right.date)}</span><CaretRight aria-hidden />
      </div>
      <div
        className="swipe-bar"
        style={{ left: `${ratio * 100}%` }}
        role="slider"
        tabIndex={0}
        aria-label="Before/after comparison divider"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setFromClientX(e.clientX);
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02;
          if (e.key === "ArrowLeft") onChange(Math.max(0.02, ratio - step));
          if (e.key === "ArrowRight") onChange(Math.min(0.98, ratio + step));
        }}
      >
        <div className="swipe-grip">
          <DotsSixVertical aria-hidden />
        </div>
      </div>
    </div>
  );
}

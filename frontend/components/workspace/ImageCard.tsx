"use client";

import { useState, type ComponentProps, type ReactNode } from "react";

/**
 * A button with a picture and rows of details beside it. Used for Explore's images, an AOI's analyses, scenes and indices. `children` are
 * the rows, usually `Fact`s. Put it in an `image-row` list item, which can also hold buttons that go on top.
 */
export default function ImageCard({ picture, art, placeholder, badge, children, ...rest }: {
  /** The picture's address. Null shows `placeholder` instead. */
  picture: string | null;
  /** Drawn in place of the picture, such as a part of a sprite. */
  art?: ReactNode;
  placeholder?: ReactNode;
  /** Goes on top of the picture. */
  badge?: ReactNode;
} & Omit<ComponentProps<"button">, "type" | "className">) {
  const [failed, setFailed] = useState(false);
  return (
    <button {...rest} type="button" className="image-item">
      <span className="job-thumb">
        {art ?? (picture && !failed ? (
          // eslint-disable-next-line @next/next/no-img-element -- from the API, or drawn on request by the image service
          <img src={picture} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
        ) : <span className="image-failed">{picture ? "No preview" : placeholder}</span>)}
        {badge}
      </span>
      <span className="job-text">{children}</span>
    </button>
  );
}

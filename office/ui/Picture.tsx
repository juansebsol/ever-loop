import { useEffect, useRef, useState, type CSSProperties } from "react";
import { background, drawDesktop, partsIn, sheetIn } from "../scene/desktop.ts";
import { arrange, type Part } from "../world/sheet.ts";
import { useSize } from "./bits.tsx";

/** How many dots a desktop has from left to right. */
const DOTS = { desktop: 960, thumb: 480 };

/** A small picture of what someone looked at: on their desktop, or only itself. Many screenshots on one sheet are always shown as windows, without the sheet, or only one of them. */
export function Picture({ src, alt, as, nth }: { src: string; alt: string; as: keyof typeof DOTS; nth?: number }) {
  const [image, setImage] = useState<HTMLImageElement | "none" | null>(null);
  const one = image && image !== "none" && nth !== undefined ? sheetIn(image)[nth] : undefined;
  if (image && image !== "none" && one) return <Cut image={image} part={one} alt={alt} />;
  if (image && image !== "none" && (as === "desktop" || sheetIn(image).length)) return <Desktop image={image} dots={DOTS[as]} alt={alt} />;
  return (
    <img
      src={src}
      alt={alt}
      loading={as === "thumb" ? "lazy" : undefined}
      decoding="async"
      draggable={false}
      data-known={image !== null}
      onLoad={({ currentTarget }) => setImage(currentTarget)}
      onError={() => setImage("none")}
    />
  );
}

function Desktop({ image, dots, alt }: { image: HTMLImageElement; dots: number; alt: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let current = true;
    void background().then((photo) => current && drawDesktop(canvas.current!.getContext("2d")!, photo, { image, parts: partsIn(image) }));
    return () => void (current = false);
  }, [image]);
  return <canvas ref={canvas} width={dots} height={dots / 1.6} className="desktop" role="img" aria-label={alt} aria-hidden={!alt} />;
}

export interface Taken {
  /** Missing for a whole sheet. */
  size?: { w: number; h: number };
  /** Which one on a sheet. */
  nth?: number;
}

/**
 * A picture in its window. A long page scrolls. The pictures on a sheet lie next to each other,
 * and each of them can be taken out. `nth` shows only that one.
 */
export function Viewer({ src, alt, nth, onKnown, onTake }: { src: string; alt: string; nth?: number; onKnown?(size: Taken["size"], many: number): void; onTake?(taken: Taken, from: Element): void }) {
  const [image, setImage] = useState<HTMLImageElement | "none" | null>(null);
  const [table, setTable] = useState<HTMLDivElement | null>(null);
  const size = useSize(table);
  const parts = image && image !== "none" ? sheetIn(image) : [];
  const part = nth === undefined ? undefined : parts[nth];
  if (image && image !== "none" && part) {
    return (
      <div className="page">
        <Cut image={image} part={part} alt={alt} style={{ width: `min(100%, ${part.w}px)` }} />
      </div>
    );
  }
  if (image && image !== "none" && parts.length) {
    return (
      <div className="table" ref={setTable}>
        {size &&
          arrange(parts, size.w / size.h).map((p, i) => (
            <button
              type="button"
              key={i}
              aria-label={`Open picture ${i + 1} of ${parts.length}`}
              style={{ left: `${p.left * 100}%`, top: `${p.top * 100}%`, width: `${p.wide * 100}%`, height: `${p.high * 100}%` }}
              onClick={(e) => onTake?.({ size: { w: parts[i]!.w, h: parts[i]!.h }, nth: i }, e.currentTarget)}
            >
              <Cut image={image} part={p} alt="" />
            </button>
          ))}
      </div>
    );
  }
  return (
    <div className="page">
      <img
        src={src}
        alt={alt}
        draggable={false}
        data-known={image !== null}
        onLoad={({ currentTarget: loaded }) => {
          setImage(loaded);
          const many = sheetIn(loaded).length;
          onKnown?.(many ? undefined : { w: loaded.naturalWidth, h: loaded.naturalHeight }, many);
        }}
        onError={() => setImage("none")}
      />
    </div>
  );
}

/** One picture of a sheet. */
function Cut({ image: { src, naturalWidth, naturalHeight }, part: { x, y, w, h }, alt, style }: { image: HTMLImageElement; part: Part; alt: string; style?: CSSProperties }) {
  const at = (from: number, free: number) => `${free > 0 ? (from / free) * 100 : 0}%`;
  return (
    <span
      className="cut"
      role="img"
      aria-label={alt}
      aria-hidden={!alt}
      style={{ ...style, aspectRatio: `${w} / ${h}`, backgroundImage: `url("${src}")`, backgroundSize: `${(naturalWidth / w) * 100}% ${(naturalHeight / h) * 100}%`, backgroundPosition: `${at(x, naturalWidth - w)} ${at(y, naturalHeight - h)}` }}
    />
  );
}

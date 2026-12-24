import { useEffect, useRef, useState } from "react";
import { background, drawDesktop, partsIn, sheetIn } from "../scene/desktop.ts";

/** How many dots a desktop has from left to right. */
const DOTS = { page: 1800, desktop: 960, thumb: 480 };

/**
 * A picture someone looked at, on their desktop. Many screenshots on one sheet get a window
 * each, without the sheet. A single one is a page to scroll in, a small desktop or only itself.
 */
export function Picture({ src, alt, as }: { src: string; alt: string; as: keyof typeof DOTS }) {
  const [image, setImage] = useState<HTMLImageElement | "none" | null>(null);
  if (image && image !== "none" && (as === "desktop" || sheetIn(image).length)) return <Desktop image={image} dots={DOTS[as]} alt={alt} />;
  const shown = (
    <img
      src={src}
      alt={alt}
      loading={as === "thumb" ? "lazy" : undefined}
      decoding="async"
      data-known={image !== null}
      onLoad={({ currentTarget }) => setImage(currentTarget)}
      onError={() => setImage("none")}
    />
  );
  if (as !== "page") return shown;
  return (
    <div className="desk">
      <div className="window">
        <div>{shown}</div>
      </div>
    </div>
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

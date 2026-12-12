import { useRef, useState } from "react";
import { cn } from "../utils/cn";
import { mediaVariant } from "../utils/propertyImages";

const SWIPE_THRESHOLD_PX = 48;

export default function CardImageCarousel({ images, emptyLabel = "No photo", fit = "cover" }) {
  const list = (Array.isArray(images) ? images : []).filter(Boolean);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(() => new Set());
  const touchStart = useRef({ x: 0, y: 0 });
  const pointerStart = useRef({ x: 0, y: 0, active: false });
  const working = list.filter((url) => !failed.has(url));
  const safeIndex = working.length ? Math.min(index, working.length - 1) % working.length : 0;
  const current = working[safeIndex];

  function shift(delta, e) {
    e?.stopPropagation();
    e?.preventDefault();
    if (working.length <= 1) return;
    setIndex((i) => (i + delta + working.length) % working.length);
  }

  function goTo(i, e) {
    e?.stopPropagation();
    e?.preventDefault();
    setIndex(i);
  }

  function handleSwipe(dx, dy, e) {
    if (working.length <= 1) return;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy)) return;
    e?.stopPropagation();
    shift(dx < 0 ? 1 : -1, e);
  }

  function markFailed(url) {
    setFailed((prev) => {
      if (prev.has(url)) return prev;
      return new Set(prev).add(url);
    });
    setIndex(0);
  }

  function onTouchStart(e) {
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
  }

  function onTouchEnd(e) {
    const t = e.changedTouches[0];
    handleSwipe(t.clientX - touchStart.current.x, t.clientY - touchStart.current.y, e);
  }

  function onPointerDown(e) {
    if (e.pointerType === "touch") return;
    pointerStart.current = { x: e.clientX, y: e.clientY, active: true };
  }

  function onPointerUp(e) {
    if (!pointerStart.current.active || e.pointerType === "touch") return;
    pointerStart.current.active = false;
    handleSwipe(e.clientX - pointerStart.current.x, e.clientY - pointerStart.current.y, e);
  }

  function onPointerLeave(e) {
    if (pointerStart.current.active) onPointerUp(e);
  }

  if (!current) {
    return (
      <div className="flex h-full w-full items-center justify-center text-sm text-muted" aria-hidden>
        <span>{emptyLabel}</span>
      </div>
    );
  }

  return (
    <div
      className="group/carousel relative h-full w-full touch-pan-y"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
    >
      <img
        key={current}
        src={mediaVariant(current, "sm")}
        alt=""
        width={720}
        height={540}
        loading="lazy"
        decoding="async"
        draggable={false}
        referrerPolicy="no-referrer"
        className={cn(
          "h-full w-full",
          fit === "contain" ? "object-contain p-1" : "object-cover transition-transform duration-300 group-hover/carousel:scale-105"
        )}
        onError={() => markFailed(current)}
      />
      {working.length > 1 ? (
        <>
          <button
            type="button"
            className="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white shadow-soft backdrop-blur-sm transition-opacity hover:bg-black/60"
            aria-label="Previous image"
            onClick={(e) => shift(-1, e)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
              <path d="M14.5 6 9 12l5.5 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white shadow-soft backdrop-blur-sm transition-opacity hover:bg-black/60"
            aria-label="Next image"
            onClick={(e) => shift(1, e)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
              <path d="M9.5 6 15 12l-5.5 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1" aria-hidden>
            {working.map((_, i) => (
              <button
                key={i}
                type="button"
                className={cn(
                  "h-1.5 rounded-full transition-all",
                  i === safeIndex ? "w-4 bg-white" : "w-1.5 bg-white/60"
                )}
                aria-label={`Image ${i + 1}`}
                onClick={(e) => goTo(i, e)}
              />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

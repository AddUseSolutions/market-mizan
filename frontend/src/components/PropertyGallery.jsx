import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../utils/cn";
import { mediaVariant, parsePropertyImages } from "../utils/propertyImages";

function IconDocument({ className = "", size = 16 }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M8 4h8l4 4v12a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
      <path d="M16 4v4h4M10 12h6M10 16h6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

function IconHome({ className = "", size = 36 }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function GalleryPlaceholder({ label = "No photo" }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-line/35 text-muted">
      <IconHome className="opacity-45" size={40} />
      <span className="text-sm">{label}</span>
    </div>
  );
}

const SWIPE_THRESHOLD_PX = 40;

function Chevron({ dir = "left" }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d={dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"}
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PropertyGallery({
  propertyId,
  images = [],
  statusLabel,
  sourceLabel,
  sourcePrefix = "Source:",
  sourceUrl = null,
  emptyLabel = "No photo",
}) {
  const list = useMemo(() => parsePropertyImages(images), [images]);
  const [failed, setFailed] = useState(() => new Set());
  const [activeUrl, setActiveUrl] = useState(() => list[0] || null);

  useEffect(() => {
    setFailed(new Set());
    setActiveUrl(list[0] || null);
  }, [propertyId, list]);

  const working = useMemo(() => list.filter((url) => !failed.has(url)), [list, failed]);

  // Never show "No photo" while another URL in the gallery still might load.
  useEffect(() => {
    if (!working.length) {
      if (activeUrl != null) setActiveUrl(null);
      return;
    }
    if (!activeUrl || failed.has(activeUrl)) {
      setActiveUrl(working[0]);
    }
  }, [working, activeUrl, failed]);

  const showMain = Boolean(activeUrl && !failed.has(activeUrl));
  const thumbCols = working.length <= 1 ? 1 : working.length === 2 ? 2 : 3;

  const activeIndex = Math.max(0, working.indexOf(activeUrl));
  const canCycle = working.length > 1;
  const touchStart = useRef(null);
  const pointerStart = useRef(null);
  const thumbsRef = useRef(null);
  const swipedRef = useRef(false);
  const [viewerOpen, setViewerOpen] = useState(false);

  function step(delta) {
    if (!canCycle) return;
    const next = (activeIndex + delta + working.length) % working.length;
    setActiveUrl(working[next]);
  }

  function handleSwipe(dx, dy) {
    if (!canCycle) return false;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy) * 1.2) return false;
    step(dx < 0 ? 1 : -1);
    swipedRef.current = true;
    return true;
  }

  function onTouchStart(e) {
    if (e.touches.length !== 1) {
      touchStart.current = null;
      return;
    }
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY };
    swipedRef.current = false;
  }

  function onTouchEnd(e) {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    handleSwipe(t.clientX - start.x, t.clientY - start.y);
  }

  function onPointerDown(e) {
    if (e.pointerType === "touch" || e.button !== 0) return;
    pointerStart.current = { x: e.clientX, y: e.clientY };
    swipedRef.current = false;
  }

  function onPointerUp(e) {
    const start = pointerStart.current;
    pointerStart.current = null;
    if (!start || e.pointerType === "touch") return;
    handleSwipe(e.clientX - start.x, e.clientY - start.y);
  }

  function openViewer(e) {
    if (swipedRef.current) {
      swipedRef.current = false;
      return;
    }
    if (e?.target?.closest?.("button")) return;
    if (showMain) setViewerOpen(true);
  }

  // Full-screen viewer: lock page scroll, Esc closes, arrows step.
  useEffect(() => {
    if (!viewerOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") setViewerOpen(false);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  });

  function onKeyDown(e) {
    if (e.key === "Enter" || e.key === " ") {
      if (e.target === e.currentTarget) {
        e.preventDefault();
        setViewerOpen(true);
      }
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      step(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      step(1);
    }
  }

  // Keep the active thumbnail visible in the scrolling strip.
  useEffect(() => {
    const strip = thumbsRef.current;
    if (!strip || !activeUrl) return;
    const btn = strip.querySelector('[aria-current="true"]');
    if (!btn || strip.scrollWidth <= strip.clientWidth) return;
    const left = btn.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2;
    strip.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
  }, [activeUrl]);

  // Warm the cache for the neighbours so a swipe shows the next photo at once.
  useEffect(() => {
    if (!canCycle || typeof Image === "undefined") return;
    [1, -1].forEach((d) => {
      const url = working[(activeIndex + d + working.length) % working.length];
      if (url) {
        const img = new Image();
        img.referrerPolicy = "no-referrer";
        img.src = url;
      }
    });
  }, [activeIndex, canCycle, working]);

  function markFailed(url) {
    if (!url) return;
    setFailed((prev) => {
      if (prev.has(url)) return prev;
      return new Set(prev).add(url);
    });
  }

  return (
    <div className="space-y-3">
      <div
        className={cn(
          "relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-line/30",
          showMain && "cursor-zoom-in focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          canCycle && "touch-pan-y select-none"
        )}
        onTouchStart={canCycle ? onTouchStart : undefined}
        onTouchEnd={canCycle ? onTouchEnd : undefined}
        onTouchCancel={canCycle ? () => (touchStart.current = null) : undefined}
        onPointerDown={canCycle ? onPointerDown : undefined}
        onPointerUp={canCycle ? onPointerUp : undefined}
        onPointerLeave={canCycle ? () => (pointerStart.current = null) : undefined}
        onKeyDown={showMain ? onKeyDown : undefined}
        onClick={showMain ? openViewer : undefined}
        tabIndex={showMain ? 0 : undefined}
        role={canCycle ? "group" : undefined}
        aria-roledescription={canCycle ? "carousel" : undefined}
        aria-label={
          canCycle
            ? `Photo ${activeIndex + 1} of ${working.length}. Open full screen`
            : showMain
              ? "Open photo full screen"
              : undefined
        }
      >
        {showMain ? (
          <img
            key={`${propertyId}-${activeUrl}`}
            className="h-full w-full object-cover"
            src={activeUrl}
            alt="Listing photo"
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => markFailed(activeUrl)}
          />
        ) : working.length ? (
          <div className="h-full w-full animate-pulse bg-line/40" aria-hidden />
        ) : (
          <GalleryPlaceholder label={emptyLabel} />
        )}

        {statusLabel ? (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-brand-deep px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-white shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
            {statusLabel}
          </span>
        ) : null}

        {canCycle && showMain ? (
          <>
            <button
              type="button"
              onClick={() => step(-1)}
              aria-label="Previous photo"
              className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white shadow-sm backdrop-blur-sm transition hover:bg-black/65 sm:left-3"
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              onClick={() => step(1)}
              aria-label="Next photo"
              className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white shadow-sm backdrop-blur-sm transition hover:bg-black/65 sm:right-3"
            >
              <Chevron dir="right" />
            </button>
            <span
              className="absolute bottom-3 right-3 rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold tabular-nums text-white"
              aria-hidden
            >
              {activeIndex + 1} / {working.length}
            </span>
          </>
        ) : null}
      </div>

      {viewerOpen && showMain && typeof document !== "undefined" ? createPortal(
        <div
          className="fixed inset-0 z-[1000] flex h-[100dvh] flex-col bg-black"
          role="dialog"
          aria-modal="true"
          aria-label="Photos"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewerOpen(false);
          }}
        >
          <div className="flex items-center justify-between px-4 py-3 text-white">
            <span className="text-sm font-semibold tabular-nums">
              {canCycle ? `${activeIndex + 1} / ${working.length}` : ""}
            </span>
            <button
              type="button"
              autoFocus
              onClick={() => setViewerOpen(false)}
              aria-label="Close photos"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-2xl leading-none hover:bg-white/20"
            >
              ×
            </button>
          </div>
          <div
            className="relative flex min-h-0 flex-1 touch-pan-y select-none items-center justify-center"
            onTouchStart={canCycle ? onTouchStart : undefined}
            onTouchEnd={canCycle ? onTouchEnd : undefined}
            onPointerDown={canCycle ? onPointerDown : undefined}
            onPointerUp={canCycle ? onPointerUp : undefined}
            onClick={(e) => {
              if (swipedRef.current) {
                swipedRef.current = false;
                return;
              }
              if (e.target === e.currentTarget) setViewerOpen(false);
            }}
          >
            <img
              key={`viewer-${activeUrl}`}
              src={activeUrl}
              alt="Listing photo"
              draggable={false}
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
              onError={() => markFailed(activeUrl)}
            />
            {canCycle ? (
              <>
                <button
                  type="button"
                  onClick={() => step(-1)}
                  aria-label="Previous photo"
                  className="absolute left-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 sm:left-4"
                >
                  <Chevron dir="left" />
                </button>
                <button
                  type="button"
                  onClick={() => step(1)}
                  aria-label="Next photo"
                  className="absolute right-2 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 sm:right-4"
                >
                  <Chevron dir="right" />
                </button>
              </>
            ) : null}
          </div>
        </div>,
        document.body
      ) : null}

      {working.length > 1 ? (
        <div
          ref={thumbsRef}
          className={cn(
            "gap-2",
            working.length <= 4 ? "grid" : "flex overflow-x-auto pb-1",
            working.length <= 4 && thumbCols === 1 && "grid-cols-1",
            working.length <= 4 && thumbCols === 2 && "grid-cols-2",
            working.length <= 4 && thumbCols === 3 && "grid-cols-3"
          )}
        >
          {working.map((img, idx) => (
            <button
              key={img}
              type="button"
              onClick={() => setActiveUrl(img)}
              aria-label={`View image ${idx + 1}`}
              aria-current={activeUrl === img ? "true" : undefined}
              className={cn(
                "h-20 shrink-0 overflow-hidden rounded-xl transition-all sm:h-24",
                working.length > 4 && "w-28 sm:w-32",
                activeUrl === img ? "ring-2 ring-primary ring-offset-1" : "opacity-75 hover:opacity-100"
              )}
            >
              <img
                src={mediaVariant(img, "sm")}
                alt=""
                loading={activeUrl === img ? "eager" : "lazy"}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
                onError={() => markFailed(img)}
              />
            </button>
          ))}
        </div>
      ) : null}

      {sourceLabel ? (
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <IconDocument className="shrink-0 text-primary" />
          <span>
            {sourcePrefix}{" "}
            {sourceUrl ? (
              <a href={sourceUrl} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
                {sourceLabel}
              </a>
            ) : (
              <span className="font-medium text-text">{sourceLabel}</span>
            )}
          </span>
        </p>
      ) : null}
    </div>
  );
}

export default PropertyGallery;

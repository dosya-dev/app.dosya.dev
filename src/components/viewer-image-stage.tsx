import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { FilePreviewImage } from '@/components/file-preview-image';
import { fileRawUrl } from '@/lib/file-url';
import { fileIconSrc, isHeic } from '@/lib/helpers';

/** Longest edge of the viewer's preview (`/thumb?w=1600`). */
export const PREVIEW_EDGE = 1600;
/**
 * How far "fit" may enlarge an image past its own size. A photo smaller than
 * the stage fills it; an icon stops at 3x instead of turning into blocks.
 */
export const MAX_UPSCALE = 3;
/** Zoom range in percent of fit, shared with the viewer's -/+ buttons. */
export const MIN_ZOOM = 25;
export const MAX_ZOOM = 300;
/** Inset around the image at fit, matching the stage's old p-6. */
const STAGE_PAD = 24;

/** Scale that fits a natW x natH image into a boxW x boxH area, enlarging up to `maxUpscale`. */
export function fitScale(natW: number, natH: number, boxW: number, boxH: number, maxUpscale = MAX_UPSCALE): number {
  if (natW <= 0 || natH <= 0 || boxW <= 0 || boxH <= 0) return 1;
  return Math.min(boxW / natW, boxH / natH, maxUpscale);
}

/**
 * Zoom after one wheel event. Exponential, so a notch feels the same at 50%
 * and at 250%; a trackpad pinch (ctrlKey wheel, small deltas) gets a stronger
 * factor so it tracks the fingers. Line-mode deltas (Firefox mice) count as 16px.
 */
export function wheelZoom(zoom: number, deltaY: number, opts: { pinch?: boolean; lineMode?: boolean } = {}): number {
  const px = opts.lineMode ? deltaY * 16 : deltaY;
  const next = zoom * Math.exp(-px * (opts.pinch ? 0.01 : 0.002));
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next)));
}

/**
 * Whether the original is worth fetching: the preview was capped at
 * PREVIEW_EDGE (so the original is bigger) and the screen is drawing more
 * device pixels than the preview has.
 */
export function needsOriginal(previewLongest: number, displayLongestCss: number, dpr: number): boolean {
  if (previewLongest < PREVIEW_EDGE - 1) return false;
  return displayLongestCss * dpr > previewLongest * 1.1;
}

interface Props {
  fileId: string;
  fileName: string;
  version?: number;
  /** Extra query params, e.g. `ut=<unlock token>`. */
  query?: string;
  /** Percent of fit: 100 = the whole image in view. */
  zoom: number;
  /** Fullscreen: no inset, the image runs to the screen's edges. */
  immersive?: boolean;
  /** Wheel or pinch over the image asks for a new zoom; omitted = the wheel scrolls. */
  onZoomChange?: (zoom: number) => void;
}

/**
 * The viewer's image stage. Sizes the image by layout (not a CSS scale), so
 * fit can enlarge it and a zoomed image scrolls to every edge; drag pans it, the wheel (or a
 * pinch) over it zooms around the cursor.
 * Starts on the 1600px preview and swaps in the original once the displayed
 * size needs more pixels than the preview has.
 */
export function ViewerImageStage({ fileId, fileName, version, query, zoom, immersive, onZoomChange }: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  // Natural size of what is on screen: the preview first, the original once loaded.
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [previewLongest, setPreviewLongest] = useState(0);
  const [original, setOriginal] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // offsetWidth/Height include the scrollbars. With clientWidth, a zoom just
    // past fit (101%) loops: the image overflows, scrollbars appear and
    // shrink the box, fit shrinks the image back, the scrollbars go, the box
    // grows... Measured outside the scrollbars, their coming and going cannot
    // move the fit. Same size = same object, so React skips the re-render.
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // `load` does not bubble, but it does pass through ancestors in the
  // capture phase: read the preview's size without reaching into it.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onLoad = (e: Event) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || img.dataset.original) return;
      if (!img.naturalWidth || !img.naturalHeight) return;
      setNat({ w: img.naturalWidth, h: img.naturalHeight });
      setPreviewLongest(Math.max(img.naturalWidth, img.naturalHeight));
    };
    el.addEventListener('load', onLoad, true);
    return () => el.removeEventListener('load', onLoad, true);
  }, []);

  const pad = immersive ? 0 : STAGE_PAD;
  const fit = nat ? fitScale(nat.w, nat.h, box.w - pad * 2, box.h - pad * 2) : 1;
  const scale = fit * (zoom / 100);
  const size = nat ? { w: Math.max(1, Math.round(nat.w * scale)), h: Math.max(1, Math.round(nat.h * scale)) } : null;

  // Fetch the original when the screen outgrows the preview. HEIC stays on
  // the preview: most browsers cannot draw the original.
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const wantOriginal = !!size && !original && !isHeic(fileName)
    && needsOriginal(previewLongest, Math.max(size.w, size.h), dpr);
  useEffect(() => {
    if (!wantOriginal) return;
    const src = fileRawUrl({ fileId, version, query });
    const img = new Image();
    let live = true;
    img.onload = () => {
      if (!live || !img.naturalWidth) return;
      // Same picture, more pixels: keep the on-screen size, lift the upscale cap.
      setNat({ w: img.naturalWidth, h: img.naturalHeight });
      setOriginal(src);
    };
    img.src = src;
    return () => { live = false; };
  }, [wantOriginal, fileId, version, query]);

  // Zoom about the middle of the view: remember where the centre was, put it
  // back after the new size lays out.
  const centre = useRef({ x: 0.5, y: 0.5 });
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || !el.scrollWidth || !el.scrollHeight) return;
    centre.current = {
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    };
  };
  // A wheel zoom keeps the point under the cursor under the cursor instead:
  // fx/fy are where on the IMAGE it was (0..1), px/py where in the view.
  const anchor = useRef<{ fx: number; fy: number; px: number; py: number } | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const a = anchor.current;
    anchor.current = null;
    const img = boxRef.current;
    if (a && img && size) {
      // offsetLeft/Top: the image's place in the scroller's content (the scroller is its offsetParent).
      el.scrollLeft = img.offsetLeft + a.fx * size.w - a.px; // rtl-ok: physical geometry of an ltr scroller
      el.scrollTop = img.offsetTop + a.fy * size.h - a.py;
    } else {
      el.scrollLeft = centre.current.x * el.scrollWidth - el.clientWidth / 2;
      el.scrollTop = centre.current.y * el.scrollHeight - el.clientHeight / 2;
    }
    onScroll();
  }, [size?.w, size?.h]);

  // Wheel over the image zooms. A native listener: React's onWheel is
  // passive, and only a non-passive one may stop the page from scrolling or
  // (for ctrl+wheel and a trackpad pinch) the browser from zooming the page.
  const zoomRef = useRef(zoom);
  const onZoomRef = useRef(onZoomChange);
  useEffect(() => { zoomRef.current = zoom; onZoomRef.current = onZoomChange; });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const change = onZoomRef.current;
      if (!change || e.deltaY === 0) return;
      e.preventDefault();
      const next = wheelZoom(zoomRef.current, e.deltaY, { pinch: e.ctrlKey, lineMode: e.deltaMode === 1 });
      if (next === zoomRef.current) return;
      const view = el.getBoundingClientRect();
      const img = boxRef.current?.getBoundingClientRect();
      if (img && img.width && img.height) {
        const clamp = (v: number) => Math.min(1, Math.max(0, v));
        anchor.current = {
          fx: clamp((e.clientX - img.left) / img.width), // rtl-ok: pointer coordinates
          fy: clamp((e.clientY - img.top) / img.height),
          px: e.clientX - view.left, // rtl-ok: pointer coordinates
          py: e.clientY - view.top,
        };
      }
      zoomRef.current = next;
      change(next);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Drag to pan when the image is bigger than the view.
  const overflows = !!size && (size.w + pad * 2 > box.w + 1 || size.h + pad * 2 > box.h + 1);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!overflows || !el || e.button !== 0 || e.pointerType !== 'mouse') return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }; // rtl-ok: pointer coordinates (and scroll offsets of an ltr scroller)
    el.setPointerCapture?.(e.pointerId);
    setDragging(true);
    e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    const d = drag.current;
    if (!el || !d) return;
    el.scrollLeft = d.left - (e.clientX - d.x);
    el.scrollTop = d.top - (e.clientY - d.y);
  };
  const endDrag = () => { drag.current = null; setDragging(false); };

  // The size goes on a box the image fills: FilePreviewImage takes no style.
  const boxStyle = size ? { width: size.w, height: size.h } : undefined;
  const imgClass = size
    ? `block w-full h-full object-contain select-none ${immersive ? '' : 'rounded-md'}`
    : 'max-w-full max-h-full object-contain rounded-md';

  return (
    <div
      ref={scrollRef}
      data-testid="viewer-image-scroll"
      // A picture has no reading direction, and an rtl scroller counts
      // scrollLeft from the other side; ltr keeps the zoom-centre maths one way.
      dir="ltr"
      className={`absolute inset-0 overflow-auto ${overflows ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
      onScroll={onScroll}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      // The browser's own image drag would steal the pan.
      onDragStart={(e) => e.preventDefault()}
    >
      {/* w-max + min-w-full: the box grows with the image, so the scroll
          range covers all of it; centred while it is smaller than the view. */}
      <div className="grid place-items-center min-w-full min-h-full w-max h-max" style={{ padding: pad }}>
        <div ref={boxRef} data-testid="viewer-image-box" className={size ? 'shrink-0' : 'contents'} style={boxStyle}>
          {original ? (
            <img
              src={original}
              data-original="1"
              alt={fileName}
              draggable={false}
              className={imgClass}
            />
          ) : (
            <FilePreviewImage
              fileId={fileId}
              fileName={fileName}
              version={version}
              query={query}
              size={PREVIEW_EDGE}
              className={imgClass}
              alt={fileName}
              fallback={<img src={fileIconSrc(fileName)} alt={fileName} className="size-24" />}
            />
          )}
        </div>
      </div>
    </div>
  );
}

import { cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

/** Keep this much space between the bubble and the edge of the viewport. */
export const TOOLTIP_MARGIN = 8;
/** Gap between the trigger and the bubble. */
const TOOLTIP_GAP = 6;

/**
 * Where the bubble goes, given the trigger, the bubble and the viewport.
 *
 * Exported so the clamping can be tested without a browser: jsdom has no layout
 * engine, but this is pure arithmetic on rectangles, and the arithmetic is the
 * part that decides whether a tooltip can push the page sideways.
 *
 * Two properties matter and neither is obvious:
 *
 * **It is clamped into the viewport.** A bubble anchored to a trigger near the
 * left edge would otherwise start off-screen and be unreadable; near the right
 * edge it would extend the document and cause horizontal scrolling. The latter
 * is a real regression risk here — the responsive suite asserts that no route is
 * wider than its viewport at 320px, and an absolutely positioned bubble would
 * count towards that even while invisible.
 *
 * **It flips rather than overflowing.** If there is no room below the trigger it
 * goes above, and vice versa, before it is clamped. Clamping alone would leave a
 * bubble overlapping the thing it describes.
 */
export function placeTooltip(triggerRect, bubbleRect, placement, viewport) {
  const fits = (top, height) => top >= TOOLTIP_MARGIN
    && top + height <= viewport.height - TOOLTIP_MARGIN;

  let side = placement;
  if (placement === 'bottom' && !fits(triggerRect.bottom + TOOLTIP_GAP, bubbleRect.height)) {
    side = 'top';
  } else if (placement === 'top' && !fits(triggerRect.top - TOOLTIP_GAP - bubbleRect.height, bubbleRect.height)) {
    side = 'bottom';
  }

  let top;
  if (side === 'top') top = triggerRect.top - TOOLTIP_GAP - bubbleRect.height;
  else if (side === 'bottom') top = triggerRect.bottom + TOOLTIP_GAP;
  else top = triggerRect.top;

  let left;
  if (side === 'left') left = triggerRect.left - TOOLTIP_GAP - bubbleRect.width;
  else if (side === 'right') left = triggerRect.right + TOOLTIP_GAP;
  else left = triggerRect.left;

  // Clamp. `Math.max` first so a bubble wider than the viewport still gets a
  // sane left edge rather than a negative one.
  left = Math.min(
    Math.max(TOOLTIP_MARGIN, left),
    Math.max(TOOLTIP_MARGIN, viewport.width - bubbleRect.width - TOOLTIP_MARGIN),
  );
  top = Math.min(
    Math.max(TOOLTIP_MARGIN, top),
    Math.max(TOOLTIP_MARGIN, viewport.height - bubbleRect.height - TOOLTIP_MARGIN),
  );

  return { left, top, side };
}

/**
 * A short explanation attached to a control.
 *
 * Every tooltip in this app was a native `title` attribute, which is the wrong
 * tool for the job: it never appears on a touch device, arrives after roughly a
 * second on a pointer, and cannot be triggered by a keyboard at all. A control
 * whose explanation lives only in a `title` is unexplained for anyone who is not
 * using a mouse.
 *
 * This renders a real tooltip that opens on hover *and* on focus, closes on
 * Escape, and is wired to its trigger with `aria-describedby` so a screen reader
 * announces it as a description rather than as the control's name.
 *
 * **Why `position: fixed` and not `absolute`.** The places that need a tooltip
 * here — a truncated dataset name, a long column header — sit inside containers
 * with `overflow: hidden` (`.dataset-panel` clips to its rounded corners). An
 * absolutely positioned bubble would be cut off by that ancestor and never
 * become visible. Fixed positioning takes it out of the clipping context, and
 * `placeTooltip` then keeps it inside the viewport.
 *
 * **Why the bubble mounts only while open.** `aria-describedby` is set at the
 * same moment, so the association and the element it points at cannot disagree.
 * This is the pattern Radix and Floating UI use; a permanently-mounted bubble
 * would need to stay in the accessibility tree while invisible, which no CSS
 * hiding technique manages to do reliably.
 */
export default function Tooltip({
  /** The explanation. Kept short — this is a label, not a paragraph. */
  label,
  children,
  /** Preferred side; the bubble flips if there is no room. */
  placement = 'bottom',
  /**
   * Wrap a block-level element — a truncated heading or filename.
   *
   * The default `inline-flex` would turn a block child into a flex item, which
   * shrink-wraps it and takes away the definite width that `text-overflow:
   * ellipsis` needs. The block variant keeps the child's own box, so the
   * truncation behaves exactly as it did before the wrapper existed.
   */
  block = false,
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const wrapRef = useRef(null);
  const bubbleRef = useRef(null);
  const bubbleId = useId();

  const show = useCallback(() => setOpen(true), []);
  const hide = useCallback(() => setOpen(false), []);

  // Escape closes it. The listener is only attached while open, so a tooltip
  // cannot swallow the Escape that a dialog behind it owns.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Position after the bubble is in the DOM, so its real size is measurable.
  // `useLayoutEffect` rather than `useEffect`: this runs before paint, so the
  // bubble never appears at the wrong offset for a frame.
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return undefined;
    }
    const wrap = wrapRef.current;
    const bubble = bubbleRef.current;
    if (!wrap || !bubble) return undefined;

    const place = () => {
      setPosition(placeTooltip(
        wrap.getBoundingClientRect(),
        bubble.getBoundingClientRect(),
        placement,
        { width: window.innerWidth, height: window.innerHeight },
      ));
    };
    place();

    // Re-place on scroll and resize: the trigger moves and a fixed-position
    // bubble that did not follow would point at nothing.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, placement]);

  const trigger = children;
  const canDescribe = trigger && typeof trigger === 'object' && trigger.props;
  const described = canDescribe
    ? cloneElement(trigger, {
      // Only associated while open, so the idref always resolves.
      'aria-describedby': open
        ? [trigger.props['aria-describedby'], bubbleId].filter(Boolean).join(' ')
        : trigger.props['aria-describedby'],
    })
    : trigger;

  return (
    <span
      ref={wrapRef}
      className={`tooltip-wrap${block ? ' tooltip-wrap-block' : ''} ${className}`.trim()}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {described}
      {open ? (
        <span
          ref={bubbleRef}
          id={bubbleId}
          role="tooltip"
          className="tooltip-bubble"
          style={position ? { left: position.left, top: position.top } : undefined}
        >
          {label}
        </span>
      ) : null}
    </span>
  );
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import Tooltip, { placeTooltip, TOOLTIP_MARGIN } from './Tooltip.jsx';

afterEach(cleanup);

const VIEWPORT = { width: 1280, height: 800 };
const rect = (over = {}) => ({
  left: 100, top: 100, right: 200, bottom: 120, width: 100, height: 20, ...over,
});
const bubble = (over = {}) => ({ left: 0, top: 0, width: 160, height: 28, ...over });

describe('placeTooltip', () => {
  it('sits below the trigger by default', () => {
    const p = placeTooltip(rect(), bubble(), 'bottom', VIEWPORT);
    expect(p.side).toBe('bottom');
    expect(p.top).toBe(126); // trigger bottom 120 + gap 6
    expect(p.left).toBe(100); // aligned to the trigger's left edge
  });

  it('flips above when there is no room below', () => {
    // Trigger near the bottom of the viewport.
    const trigger = rect({ top: 780, bottom: 800 });
    const p = placeTooltip(trigger, bubble(), 'bottom', VIEWPORT);
    expect(p.side).toBe('top');
    expect(p.top).toBe(780 - 6 - 28);
  });

  it('flips below when there is no room above', () => {
    const trigger = rect({ top: 0, bottom: 20 });
    const p = placeTooltip(trigger, bubble(), 'top', VIEWPORT);
    expect(p.side).toBe('bottom');
  });

  it('never lets the bubble start off the left edge', () => {
    const p = placeTooltip(rect({ left: 2 }), bubble(), 'bottom', VIEWPORT);
    expect(p.left).toBe(TOOLTIP_MARGIN);
  });

  it('never lets the bubble run past the right edge', () => {
    // A trigger at the far right with a wide bubble would widen the document.
    const p = placeTooltip(rect({ left: 1200, right: 1270 }), bubble({ width: 200 }), 'bottom', VIEWPORT);
    expect(p.left + 200).toBeLessThanOrEqual(VIEWPORT.width - TOOLTIP_MARGIN);
  });

  it('never lets the bubble run past the bottom edge', () => {
    const p = placeTooltip(rect({ top: 790, bottom: 800 }), bubble({ height: 40 }), 'bottom', VIEWPORT);
    expect(p.top + 40).toBeLessThanOrEqual(VIEWPORT.height - TOOLTIP_MARGIN);
  });

  it('stays inside a 320px viewport, which is the floor the product supports', () => {
    const narrow = { width: 320, height: 568 };
    const trigger = rect({ left: 250, right: 300, top: 400, bottom: 420 });
    const b = bubble({ width: 280, height: 60 });
    const p = placeTooltip(trigger, b, 'bottom', narrow);
    expect(p.left).toBeGreaterThanOrEqual(TOOLTIP_MARGIN);
    expect(p.left + b.width).toBeLessThanOrEqual(narrow.width - TOOLTIP_MARGIN);
    expect(p.top + b.height).toBeLessThanOrEqual(narrow.height - TOOLTIP_MARGIN);
  });

  it('still returns a sane left edge for a bubble wider than the viewport', () => {
    const p = placeTooltip(rect({ left: 10 }), bubble({ width: 900 }), 'bottom', { width: 320, height: 568 });
    expect(Number.isFinite(p.left)).toBe(true);
    expect(p.left).toBeGreaterThanOrEqual(TOOLTIP_MARGIN);
  });
});

function renderTooltip(props = {}) {
  return render(
    <Tooltip label="Quarterly revenue by region" {...props}>
      <button type="button">Trigger</button>
    </Tooltip>,
  );
}

describe('Tooltip', () => {
  it('renders the trigger and no bubble while closed', () => {
    renderTooltip();
    expect(screen.getByRole('button', { name: 'Trigger' })).toBeTruthy();
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('opens on hover and labels the bubble as a tooltip', () => {
    renderTooltip();
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Trigger' }).parentElement);
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toBe('Quarterly revenue by region');
  });

  it('opens on focus, because a keyboard user has no hover', () => {
    renderTooltip();
    fireEvent.focus(screen.getByRole('button', { name: 'Trigger' }));
    expect(screen.getByRole('tooltip')).toBeTruthy();
  });

  it('associates the bubble with the trigger only while open', () => {
    renderTooltip();
    const trigger = screen.getByRole('button', { name: 'Trigger' });
    // A dangling idref would be read as nothing, so the attribute must not be
    // present when the element it points at is not.
    expect(trigger.getAttribute('aria-describedby')).toBeNull();

    fireEvent.focus(trigger);
    const tip = screen.getByRole('tooltip');
    expect(trigger.getAttribute('aria-describedby')).toBe(tip.id);
  });

  it('preserves a description the trigger already had', () => {
    render(
      <Tooltip label="Extra">
        <button type="button" aria-describedby="existing">Trigger</button>
      </Tooltip>,
    );
    fireEvent.focus(screen.getByRole('button', { name: 'Trigger' }));
    const value = screen.getByRole('button', { name: 'Trigger' }).getAttribute('aria-describedby');
    expect(value.split(' ')).toContain('existing');
  });

  it('closes on Escape, and only while it is open', () => {
    renderTooltip();
    fireEvent.focus(screen.getByRole('button', { name: 'Trigger' }));
    expect(screen.getByRole('tooltip')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('leaves Escape alone when closed, so a dialog behind it still owns the key', () => {
    renderTooltip();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('closes when the pointer leaves', () => {
    renderTooltip();
    const wrap = screen.getByRole('button', { name: 'Trigger' }).parentElement;
    fireEvent.mouseEnter(wrap);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    fireEvent.mouseLeave(wrap);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('adds the block class only when asked, so truncated text keeps its ellipsis', () => {
    const { unmount } = renderTooltip({ block: true });
    expect(screen.getByRole('button', { name: 'Trigger' }).parentElement.className)
      .toContain('tooltip-wrap-block');
    unmount();

    renderTooltip();
    expect(screen.getByRole('button', { name: 'Trigger' }).parentElement.className)
      .not.toContain('tooltip-wrap-block');
  });

  it('positions the bubble once it has been measured', async () => {
    // jsdom returns all-zero rects; what matters is that positioning runs and
    // produces finite offsets rather than leaving the bubble at 0,0.
    renderTooltip();
    fireEvent.focus(screen.getByRole('button', { name: 'Trigger' }));
    await waitFor(() => {
      const tip = screen.getByRole('tooltip');
      expect(Number.isFinite(parseFloat(tip.style.left))).toBe(true);
      expect(Number.isFinite(parseFloat(tip.style.top))).toBe(true);
    });
  });

  it('re-places when the viewport changes, so the bubble cannot drift off screen', () => {
    const spy = vi.spyOn(window, 'addEventListener');
    renderTooltip();
    fireEvent.focus(screen.getByRole('button', { name: 'Trigger' }));
    const events = spy.mock.calls.map((c) => c[0]);
    expect(events).toContain('resize');
    expect(events).toContain('scroll');
    spy.mockRestore();
  });
});

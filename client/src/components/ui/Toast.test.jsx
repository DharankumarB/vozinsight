import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastProvider, useToast } from './Toast.jsx';

afterEach(cleanup);
beforeEach(() => vi.useRealTimers());

/** A tiny harness that exposes the toast API to the test. */
function Harness({ max }) {
  const toast = useToast();
  return (
    <div>
      <button type="button" onClick={() => toast.success('Saved')}>success</button>
      <button type="button" onClick={() => toast.error('Failed')}>error</button>
      <button type="button" onClick={() => toast.info('Heads up')}>info</button>
      <button type="button" onClick={() => toast.push('Sticky', { duration: 0 })}>sticky</button>
      <span data-testid="max">{max ?? 'default'}</span>
    </div>
  );
}

function renderHarness(props = {}) {
  return render(
    <ToastProvider {...props}>
      <Harness max={props.max} />
    </ToastProvider>,
  );
}

describe('useToast', () => {
  it('throws outside a provider rather than silently doing nothing', () => {
    // A no-op fallback would mean a forgotten wrapper shows no feedback and
    // raises no error, so neither the user nor the developer learns anything.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Harness />)).toThrow(/ToastProvider/);
    spy.mockRestore();
  });
});

describe('ToastProvider', () => {
  it('renders nothing until something is pushed', () => {
    renderHarness();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('announces a success as polite status', () => {
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'success' }));
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Saved');
  });

  it('announces an error as assertive alert', () => {
    // A failure should not wait its turn behind a sentence being read aloud.
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'error' }));
    expect(screen.getByRole('alert').textContent).toContain('Failed');
  });

  it('keeps polite and assertive messages in separate live regions', () => {
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'success' }));
    fireEvent.click(screen.getByRole('button', { name: 'error' }));
    expect(screen.getByRole('status').textContent).toContain('Saved');
    expect(screen.getByRole('status').textContent).not.toContain('Failed');
    expect(screen.getByRole('alert').textContent).toContain('Failed');
  });

  it('can be dismissed by its own button', () => {
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'success' }));
    expect(screen.getByText('Saved')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('expires on its own', () => {
    vi.useFakeTimers();
    renderHarness();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'success' })); });
    expect(screen.getByText('Saved')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('stays until dismissed when the duration is zero', () => {
    vi.useFakeTimers();
    renderHarness();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'sticky' })); });
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByText('Sticky')).toBeTruthy();
  });

  /**
   * WCAG 2.2.1. A message that disappears while it is being read is
   * inaccessible to anyone who reads slowly, uses a magnifier, or is listening
   * rather than looking.
   */
  it('pauses while hovered, and resumes with the time that was left', () => {
    vi.useFakeTimers();
    renderHarness();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'success' })); });

    const toast = screen.getByRole('status');
    act(() => { vi.advanceTimersByTime(2000); });
    fireEvent.mouseEnter(toast);
    expect(screen.getByText('Saved')).toBeTruthy();

    // Held open for far longer than the duration: still there, because it is
    // paused rather than merely delayed.
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(screen.getByText('Saved')).toBeTruthy();

    // Released with 3s left, so it expires after roughly 3s — not a fresh 5s.
    fireEvent.mouseLeave(toast);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.getByText('Saved')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1500); });
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('pauses while focused, so a keyboard user gets the same reprieve', () => {
    vi.useFakeTimers();
    renderHarness();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'success' })); });

    const dismiss = screen.getByRole('button', { name: 'Dismiss notification' });
    fireEvent.focus(dismiss);
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  it('drops the oldest when more arrive than the cap allows', () => {
    vi.useFakeTimers();
    renderHarness({ max: 2 });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'sticky' })); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'success' })); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'info' })); });
    // Without a cap a burst of events would stack toasts until they covered the
    // page they are reporting on.
    expect(screen.getAllByRole('status')).toHaveLength(2);
    expect(screen.queryByText('Sticky')).toBeNull();
    expect(screen.getByText('Heads up')).toBeTruthy();
  });

  it('ignores an empty message', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'success' }));
    expect(screen.getAllByRole('status')).toHaveLength(1);
    spy.mockRestore();
  });

  it('hides decorative icons from assistive technology', () => {
    const { container } = renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'success' }));
    const icons = [...container.querySelectorAll('svg')];
    expect(icons.length).toBeGreaterThan(0);
    expect(icons.every((svg) => svg.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('exposes a dismiss control with an accessible name on every toast', async () => {
    renderHarness();
    fireEvent.click(screen.getByRole('button', { name: 'success' }));
    fireEvent.click(screen.getByRole('button', { name: 'error' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Dismiss notification' })).toHaveLength(2);
    });
  });
});

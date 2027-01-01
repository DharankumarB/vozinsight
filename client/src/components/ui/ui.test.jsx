import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Button from './Button.jsx';
import Badge from './Badge.jsx';
import { Skeleton, SkeletonText, Spinner, EmptyState, InlineError } from './Feedback.jsx';

// vitest globals are not enabled in this project, so Testing Library cannot
// register its own auto-cleanup. Without this, every render accumulates in the
// document and role queries start matching several elements at once.
afterEach(cleanup);

describe('Button', () => {
  it('defaults to type="button" so it cannot submit a surrounding form by accident', () => {
    // A <button> with no type inside a form submits it. That is how a "Cancel"
    // control ends up saving a record, so the safe default has to be explicit.
    render(<button type="submit" data-testid="real">x</button>);
    render(<Button data-testid="b">Cancel</Button>);

    expect(screen.getByTestId('b').getAttribute('type')).toBe('button');
    expect(screen.getByTestId('real').getAttribute('type')).toBe('submit');
  });

  it('lets a caller opt into submit', () => {
    render(<Button type="submit" data-testid="b">Save</Button>);
    expect(screen.getByTestId('b').getAttribute('type')).toBe('submit');
  });

  it('maps each variant onto its skin class', () => {
    const cases = [
      ['primary', 'btn-primary'],
      ['secondary', 'btn-secondary'],
      ['ghost', 'btn-ghost'],
      ['danger', 'btn-danger'],
    ];
    for (const [variant, expected] of cases) {
      const { unmount } = render(<Button variant={variant} data-testid="b">x</Button>);
      expect(screen.getByTestId('b').className).toContain(expected);
      unmount();
    }
  });

  it('falls back to the secondary skin for an unknown variant', () => {
    // An unrecognised variant must not render an unstyled button.
    render(<Button variant="nonsense" data-testid="b">x</Button>);
    expect(screen.getByTestId('b').className).toContain('btn-secondary');
  });

  it('applies size, icon-only and block modifiers', () => {
    render(<Button size="sm" iconOnly block data-testid="b">x</Button>);
    const cls = screen.getByTestId('b').className;
    expect(cls).toContain('btn-sm');
    expect(cls).toContain('btn-icon');
    expect(cls).toContain('btn-block');
  });

  it('always carries the base btn class and appends caller classes', () => {
    render(<Button className="filter-apply" data-testid="b">x</Button>);
    const cls = screen.getByTestId('b').className;
    expect(cls).toContain('btn');
    expect(cls).toContain('filter-apply');
  });

  it('fires onClick and does not fire when disabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    const { rerender } = render(<Button onClick={onClick} data-testid="b">Go</Button>);
    await user.click(screen.getByTestId('b'));
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<Button onClick={onClick} disabled data-testid="b">Go</Button>);
    await user.click(screen.getByTestId('b'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('forwards a ref so callers can move focus', () => {
    const ref = { current: null };
    render(<Button ref={ref} data-testid="b">x</Button>);
    expect(ref.current).toBe(screen.getByTestId('b'));
  });
});

describe('Badge', () => {
  it('defaults to the neutral tone', () => {
    render(<Badge data-testid="b">Active</Badge>);
    expect(screen.getByTestId('b').className).toContain('badge-neutral');
  });

  it('maps semantic tones onto their classes', () => {
    for (const tone of ['primary', 'brand', 'analytics', 'success', 'warning', 'error']) {
      const { unmount } = render(<Badge tone={tone} data-testid="b">x</Badge>);
      expect(screen.getByTestId('b').className).toContain(`badge-${tone}`);
      unmount();
    }
  });

  it('renders its content', () => {
    render(<Badge tone="success">Ready</Badge>);
    expect(screen.getByText('Ready')).toBeTruthy();
  });
});

describe('Skeleton', () => {
  it('is hidden from assistive technology', () => {
    // A shimmering block conveys nothing; announcing it would be noise.
    render(<Skeleton data-testid="s" />);
    expect(screen.getByTestId('s').getAttribute('aria-hidden')).toBe('true');
  });

  it('applies the requested width, height and radius inline', () => {
    render(<Skeleton width="120px" height={20} radius={4} data-testid="s" />);
    const el = screen.getByTestId('s');
    expect(el.style.width).toBe('120px');
    expect(el.style.height).toBe('20px');
    expect(el.style.borderRadius).toBe('4px');
  });

  it('defaults to a full-width 14px block', () => {
    render(<Skeleton data-testid="s" />);
    const el = screen.getByTestId('s');
    expect(el.style.width).toBe('100%');
    expect(el.style.height).toBe('14px');
  });
});

describe('SkeletonText', () => {
  it('renders the requested number of lines', () => {
    const { container } = render(<SkeletonText lines={4} />);
    expect(container.querySelectorAll('.skeleton')).toHaveLength(4);
  });

  it('shortens the last line so the block reads as text', () => {
    const { container } = render(<SkeletonText lines={3} />);
    const blocks = container.querySelectorAll('.skeleton');
    expect(blocks[blocks.length - 1].style.width).toBe('62%');
    expect(blocks[0].style.width).toBe('100%');
  });
});

describe('Spinner', () => {
  it('exposes an accessible name rather than an anonymous animation', () => {
    render(<Spinner label="Profiling dataset" />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Profiling dataset');
  });

  it('defaults to a generic loading label', () => {
    render(<Spinner />);
    expect(screen.getByRole('status').textContent).toContain('Loading');
  });
});

describe('EmptyState', () => {
  it('renders title, description and action', () => {
    render(
      <EmptyState
        title="No datasets yet"
        description="Upload a CSV or workbook to begin."
        action={<button type="button">Upload</button>}
      />,
    );
    expect(screen.getByRole('heading', { name: 'No datasets yet' })).toBeTruthy();
    expect(screen.getByText('Upload a CSV or workbook to begin.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeTruthy();
  });

  it('omits optional parts rather than rendering empty boxes', () => {
    const { container } = render(<EmptyState title="Nothing here" />);
    expect(container.querySelector('.empty-state-description')).toBeNull();
    expect(container.querySelector('.empty-state-action')).toBeNull();
    expect(container.querySelector('.empty-state-icon')).toBeNull();
  });

  it('marks a decorative icon as hidden', () => {
    const { container } = render(<EmptyState icon={<span>chart</span>} title="Empty" />);
    expect(container.querySelector('.empty-state-icon').getAttribute('aria-hidden')).toBe('true');
  });
});

describe('InlineError', () => {
  it('announces itself as an alert', () => {
    render(<InlineError message="Could not load the profile." />);
    expect(screen.getByRole('alert').textContent).toContain('Could not load the profile.');
  });

  it('offers a retry only when a handler is supplied', () => {
    const { rerender } = render(<InlineError message="Failed." />);
    expect(screen.queryByRole('button')).toBeNull();

    const onRetry = vi.fn();
    rerender(<InlineError message="Failed." onRetry={onRetry} />);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('calls the retry handler', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<InlineError message="Failed." onRetry={onRetry} />);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

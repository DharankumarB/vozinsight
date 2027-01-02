import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DatasetCard, { fileTypeOf } from './DatasetCard.jsx';

afterEach(cleanup);

const base = {
  id: 'dataset-1',
  name: 'Quarterly report',
  originalFileName: 'quarterly_revenue_2026.xlsx',
  rowCount: 12480,
  columns: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
  healthScore: 98.5,
  profiledAt: '2027-01-01T00:00:00.000Z',
  status: 'ready',
  createdAt: '2027-01-02T00:00:00.000Z',
};

function renderCard(dataset = base, props = {}) {
  return render(
    <MemoryRouter>
      <DatasetCard dataset={dataset} onDelete={vi.fn()} {...props} />
    </MemoryRouter>,
  );
}

describe('fileTypeOf', () => {
  it('derives the type from the real filename', () => {
    expect(fileTypeOf({ originalFileName: 'sales.xlsx' })).toBe('XLSX');
    expect(fileTypeOf({ originalFileName: 'sales.csv' })).toBe('CSV');
    expect(fileTypeOf({ originalFileName: 'sales.xls' })).toBe('XLS');
  });

  /**
   * The defect this function exists to fix. Every card rendered the literal
   * string "CSV", so an `.xlsx` dataset announced itself as a CSV — wrong in the
   * one place a user checks before opening a file, and wrong silently because
   * nothing asserted on the text.
   */
  it('does not report every file as CSV', () => {
    expect(fileTypeOf({ originalFileName: 'quarterly.xlsx' })).not.toBe('CSV');
  });

  it('is case-insensitive', () => {
    expect(fileTypeOf({ originalFileName: 'SALES.CSV' })).toBe('CSV');
  });

  it('falls back rather than rendering an empty badge', () => {
    expect(fileTypeOf({ originalFileName: 'noextension' })).toBe('DATA');
    expect(fileTypeOf({})).toBe('DATA');
    expect(fileTypeOf(null)).toBe('DATA');
  });

  it('refuses a pathological extension that would not fit the badge', () => {
    expect(fileTypeOf({ originalFileName: 'x.verylongextension' })).toBe('DATA');
  });
});

describe('DatasetCard', () => {
  it('shows the dataset name and the file it came from', () => {
    renderCard();
    expect(screen.getByText('Quarterly report')).toBeTruthy();
    expect(screen.getByText('quarterly_revenue_2026.xlsx')).toBeTruthy();
  });

  it('shows the real file type, not a hardcoded one', () => {
    renderCard();
    expect(screen.getByText('XLSX')).toBeTruthy();
  });

  it('shows row and column counts', () => {
    renderCard();
    expect(screen.getByText('12,480')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('keeps the health score wording used across the product', () => {
    renderCard();
    expect(screen.getByText(/Health 98\.5\/100/)).toBeTruthy();
  });

  it('shows Pending when the backend has not scored the dataset yet', () => {
    renderCard({ ...base, healthScore: undefined, profiledAt: null });
    expect(screen.getByText('Pending')).toBeTruthy();
    // The "Health" label is always present — it names the fact. What must be
    // absent is a score, so assert on the score pattern, not the word.
    expect(screen.queryByText(/Health \d/)).toBeNull();
    expect(screen.queryByText(/\/100/)).toBeNull();
  });

  it('treats a non-finite score as unscored rather than rendering NaN', () => {
    renderCard({ ...base, healthScore: NaN });
    expect(screen.getByText('Pending')).toBeTruthy();
  });

  it('shows the upload date', () => {
    renderCard();
    expect(screen.getByText('Jan 2, 2027')).toBeTruthy();
  });

  it('reports an unparseable date as unavailable rather than "Invalid Date"', () => {
    renderCard({ ...base, createdAt: 'not-a-date' });
    expect(screen.getByText('Date unavailable')).toBeTruthy();
    expect(screen.queryByText(/Invalid Date/)).toBeNull();
  });

  it('links to all four working module destinations', () => {
    renderCard();
    const expected = [
      ['DataCore', '/datasets/dataset-1'],
      ['VisualIQ', '/datasets/dataset-1/dashboard'],
      ['InsightAI', '/datasets/dataset-1/ask'],
      ['VozGrid', '/datasets/dataset-1/spreadsheet'],
    ];
    for (const [label, href] of expected) {
      // Named "<module> — <dataset>", so the query is unambiguous even though
      // the dataset name is itself the DataCore link.
      const link = screen.getByRole('link', { name: `${label} — Quarterly report` });
      expect(link.getAttribute('href')).toBe(href);
    }
  });

  it('makes the dataset name the DataCore link, and keeps it distinguishable', () => {
    // A card title being its primary destination is the card convention. But
    // that makes two links point at /datasets/:id, so their names must differ:
    // a screen reader user navigating by link would otherwise meet "DataCore"
    // twice with no way to tell them apart.
    const { container } = renderCard();
    const nameLink = container.querySelector('.dataset-card-name-link');
    expect(nameLink.getAttribute('href')).toBe('/datasets/dataset-1');
    expect(nameLink.textContent).toBe('Quarterly report');
    expect(screen.getByRole('link', { name: 'Quarterly report' })).toBe(nameLink);
    expect(screen.getByRole('link', { name: 'DataCore — Quarterly report' })).not.toBe(nameLink);
  });

  it('names the module navigation after the dataset it opens', () => {
    renderCard();
    expect(screen.getByRole('navigation', { name: 'Open Quarterly report in' })).toBeTruthy();
  });

  it('labels the delete control with the dataset name', () => {
    renderCard();
    expect(screen.getByRole('button', { name: 'Delete Quarterly report' })).toBeTruthy();
  });

  it('calls onDelete with the dataset, not with an event', () => {
    const onDelete = vi.fn();
    renderCard(base, { onDelete });
    screen.getByRole('button', { name: 'Delete Quarterly report' }).click();
    expect(onDelete).toHaveBeenCalledWith(base);
  });

  it('disables and relabels the delete control while a deletion is in flight', () => {
    renderCard(base, { deleting: true });
    const button = screen.getByRole('button', { name: 'Delete Quarterly report' });
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('Deleting…');
  });

  it('hides decorative icons from assistive technology', () => {
    const { container } = renderCard();
    const svgs = [...container.querySelectorAll('svg')];
    expect(svgs.length).toBeGreaterThan(0);
    expect(svgs.every((svg) => svg.getAttribute('aria-hidden') === 'true')).toBe(true);
  });

  it('associates the card with its own heading', () => {
    renderCard();
    const heading = screen.getByRole('heading', { name: 'Quarterly report' });
    const card = screen.getByRole('article');
    expect(card.getAttribute('aria-labelledby')).toBe(heading.id);
  });

  it('exposes the score meter as decoration only', () => {
    // The number beside it already says the score; announcing a bar as well
    // would make a screen reader repeat the same fact twice.
    const { container } = renderCard();
    const meter = container.querySelector('.dataset-card-meter');
    expect(meter.getAttribute('aria-hidden')).toBe('true');
  });

  it('scales the meter to the score', () => {
    const { container } = renderCard();
    expect(container.querySelector('.dataset-card-meter-fill').style.width).toBe('98.5%');
  });

  it('clamps an out-of-range score into the meter', () => {
    const { container } = renderCard({ ...base, healthScore: 250 });
    expect(container.querySelector('.dataset-card-meter-fill').style.width).toBe('100%');
  });

  it('tones the score by band', () => {
    const { container, unmount } = renderCard({ ...base, healthScore: 95 });
    expect(container.querySelector('.dataset-card-score').className).toContain('-good');
    unmount();

    const second = renderCard({ ...base, healthScore: 70 });
    expect(second.container.querySelector('.dataset-card-score').className).toContain('-fair');
    second.unmount();

    const third = renderCard({ ...base, healthScore: 40 });
    expect(third.container.querySelector('.dataset-card-score').className).toContain('-poor');
  });
});

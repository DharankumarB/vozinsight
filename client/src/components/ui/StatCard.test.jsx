import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import StatCard from './StatCard.jsx';

afterEach(cleanup);

describe('StatCard', () => {
  it('renders the label and the value', () => {
    render(<StatCard label="Total records" value="1,204" />);
    const card = screen.getByText('1,204').closest('.stat-card');
    expect(card).toBeTruthy();
    expect(card.textContent).toContain('Total records');
  });

  it('defaults to the neutral tone', () => {
    render(<StatCard label="Total columns" value="12" />);
    expect(screen.getByText('12').closest('.stat-card').className).toContain('stat-card-neutral');
  });

  it('applies the accent tone when asked', () => {
    render(<StatCard label="Data Health Score" value="87" tone="accent" />);
    expect(screen.getByText('87').closest('.stat-card').className).toContain('stat-card-accent');
  });

  it('renders a suffix inside the value rather than beside it', () => {
    render(<StatCard label="Data Health Score" value="87" suffix=" / 100" />);
    const value = screen.getByText('87').closest('.stat-card-value');
    expect(value.querySelector('small').textContent).toBe(' / 100');
  });

  it('omits the suffix element when there is none', () => {
    render(<StatCard label="Total rows" value="40" />);
    expect(screen.getByText('40').closest('.stat-card-value').querySelector('small')).toBeNull();
  });

  it('marks a date value so it is not truncated like a number', () => {
    render(<StatCard label="Created" value="01/01/2027" variant="date" />);
    expect(screen.getByText('01/01/2027').className).toContain('stat-card-value-date');
  });

  it('marks a category value so it is not tracked like a number', () => {
    render(<StatCard label="Top category" value="Active" variant="category" />);
    expect(screen.getByText('Active').className).toContain('stat-card-value-category');
  });

  it('accepts extra class names without dropping its own', () => {
    render(<StatCard label="Rows" value="5" className="report-stat" />);
    const card = screen.getByText('5').closest('.stat-card');
    expect(card.className).toContain('report-stat');
    expect(card.className).toContain('stat-card-neutral');
  });

  it('renders a non-string value', () => {
    render(<StatCard label="Count" value={0} />);
    expect(screen.getByText('0')).toBeTruthy();
  });

  it('exposes the card as an article with a heading-free structure', () => {
    // A stat is not a heading; giving it one would pollute the document outline.
    const { container } = render(<StatCard label="Rows" value="5" />);
    expect(container.querySelector('article.stat-card')).toBeTruthy();
    expect(container.querySelector('h1, h2, h3')).toBeNull();
  });
});

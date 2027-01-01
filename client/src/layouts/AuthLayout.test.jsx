import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import AuthLayout from './AuthLayout.jsx';

afterEach(cleanup);

function renderLayout() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <AuthLayout />
    </MemoryRouter>,
  );
}

describe('AuthLayout', () => {
  it('renders the official VozInsight mark with an accessible name', () => {
    renderLayout();
    const logo = screen.getByAltText('VOZINSIGHT');
    expect(logo.getAttribute('src')).toBe('/vozinsight-logo.png');
  });

  it('renders the official VozLook Studios mark', () => {
    const { container } = renderLayout();
    const logos = [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));
    expect(logos).toContain('/vozlook-studios-logo.png');
  });

  it('states the parent-company relationship', () => {
    renderLayout();
    // The brand hierarchy the spec requires: VozInsight is the product,
    // VozLook Studios is the company behind it.
    expect(screen.getAllByText(/VozLook Studios/).length).toBeGreaterThan(0);
  });

  it('carries the product tagline', () => {
    renderLayout();
    expect(screen.getAllByText('Turn Data Into Decisions.').length).toBeGreaterThan(0);
  });

  it('does not add a second h1 — the form owns the document heading', () => {
    // Login and Register each render their own <h1>. A decorative headline in
    // the identity panel must not compete with it, or assistive technology gets
    // two top-level titles for one page.
    const { container } = renderLayout();
    expect(container.querySelectorAll('h1')).toHaveLength(0);
    const headline = container.querySelector('.auth-visual-headline');
    expect(headline.tagName).toBe('P');
  });

  it('hides the analytics motif from assistive technology', () => {
    // The motif is decoration with no data behind it. Announcing it would
    // invite a reader to interpret a shape that represents nothing.
    const { container } = renderLayout();
    const motif = container.querySelector('.auth-motif');
    expect(motif.getAttribute('aria-hidden')).toBe('true');
    expect(motif.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
  });

  it('does not present fabricated figures in the motif', () => {
    // A decorative panel must not look like a chart of real numbers: no axis
    // labels, no series names, no values.
    const { container } = renderLayout();
    const motif = container.querySelector('.auth-motif');
    expect(motif.textContent.trim()).toBe('');
    expect(motif.querySelectorAll('text')).toHaveLength(0);
  });

  it('renders the routed form inside the shell', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthLayout />
      </MemoryRouter>,
    );
    // The shell must not swallow the outlet: the card is the form's container.
    expect(document.querySelector('.auth-card')).toBeTruthy();
    expect(document.querySelector('.auth-panel')).toBeTruthy();
  });
});

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import About from './About.jsx';

afterEach(cleanup);

function renderAbout() {
  return render(
    <MemoryRouter initialEntries={['/about']}>
      <Routes>
        <Route path="/about" element={<About />} />
        <Route path="/" element={<h1>Workspace home</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('About page', () => {
  it('states the product, the tagline and the introduction', () => {
    renderAbout();

    expect(screen.getByRole('heading', { level: 1, name: 'About VozInsight' })).toBeTruthy();
    expect(screen.getByText('Turn Data Into Decisions.')).toBeTruthy();
    expect(
      screen.getByText(/VozInsight is an intelligent data analytics platform that transforms raw datasets into meaningful insights/i),
    ).toBeTruthy();
    expect(
      screen.getByText(/Upload your data, understand its quality, explore interactive visualisations and discover answers/i),
    ).toBeTruthy();
  });

  it('describes exactly the four products that exist', () => {
    renderAbout();

    // Four, not six. The previous page listed generic marketing labels
    // ("Smart Data Analysis", "AI-Powered Insights", ...) that named no product
    // a user could open. These are the modules that actually exist.
    //
    // Scoped to the capabilities section: the page also has h3s inside the
    // "How it works" steps, and a query over the whole document would mix them
    // together and stop testing what this test is about.
    const capabilities = screen.getByRole('region', { name: 'Core capabilities' });
    const headings = within(capabilities)
      .getAllByRole('heading', { level: 3 })
      .map((node) => node.textContent);
    expect(headings).toEqual(['DataCore', 'VisualIQ', 'InsightAI', 'VozGrid']);

    expect(document.querySelectorAll('.about-feature-card')).toHaveLength(4);

    expect(screen.getByText(/Understand dataset quality, statistics, missing values, duplicates and patterns/i)).toBeTruthy();
    expect(screen.getByText(/Explore interactive dashboards, KPIs and data visualisations/i)).toBeTruthy();
    expect(
      screen.getByText(/Ask natural-language questions about your datasets and receive computed, verifiable answers/i),
    ).toBeTruthy();
    expect(
      screen.getByText(/advanced spreadsheet workspace featuring formulas, formatting, filtering, charts and multi-sheet management/i),
    ).toBeTruthy();
  });

  it('explains the four stages of a session in order', () => {
    renderAbout();

    const steps = screen.getAllByRole('listitem').map((node) => node.textContent);
    expect(steps).toHaveLength(4);
    expect(steps[0]).toMatch(/Upload/);
    expect(steps[1]).toMatch(/Analyse/);
    expect(steps[2]).toMatch(/Explore/);
    expect(steps[3]).toMatch(/Discover/);

    // The stage order is the whole point of the list: it must not silently drift.
    expect(steps.join(' ')).toMatch(/Upload[\s\S]*Analyse[\s\S]*Explore[\s\S]*Discover/);
  });

  it('states the product purpose and the brand credit', () => {
    renderAbout();

    expect(screen.getByRole('heading', { name: 'Product purpose' })).toBeTruthy();
    expect(
      screen.getByText(/Make data analysis more accessible, understandable and actionable/i),
    ).toBeTruthy();

    const credit = screen.getByText(/A Product by/);
    expect(credit).toBeTruthy();
    expect(within(credit).getByText('VozLook Studios')).toBeTruthy();
    expect(screen.getByText('© 2026 VozLook Studios. All Rights Reserved.')).toBeTruthy();
  });

  it('presents VozLook Studios as the parent company with the official logo', () => {
    renderAbout();

    const company = screen.getByRole('region', { name: 'VozLook Studios' });

    // "A PRODUCT BY" sits above the mark, in that order.
    expect(within(company).getByText('A PRODUCT BY')).toBeTruthy();

    // The official studio asset — not a re-created wordmark, not a placeholder.
    // Scoped to the company section because the footer repeats the same mark.
    const logo = within(company).getByRole('img', { name: 'VozLook Studios' });
    expect(logo.getAttribute('src')).toBe('/vozlook-studios-logo.png');
    // The intrinsic size is declared so the browser reserves the correct box and
    // the 512:565 ratio is preserved rather than stretched to fit.
    expect(logo.getAttribute('width')).toBe('512');
    expect(logo.getAttribute('height')).toBe('565');

    expect(within(company).getByRole('heading', { level: 2, name: 'VozLook Studios' })).toBeTruthy();
    expect(
      within(company).getByText(/VozLook Studios is the creative technology studio behind VozInsight/i),
    ).toBeTruthy();
  });

  it('does not invent a studio website link', () => {
    renderAbout();

    // No verified VozLook Studios URL exists anywhere in this repository, so the
    // company section offers none. If a real URL is ever added, update this test
    // alongside it rather than deleting it.
    const company = screen.getByRole('region', { name: 'VozLook Studios' });
    expect(company.querySelector('a')).toBeNull();
  });

  it('keeps the Explore action on the existing workspace route', () => {
    renderAbout();

    fireEvent.click(screen.getByRole('link', { name: /Explore VozInsight/ }));
    expect(screen.getByRole('heading', { name: 'Workspace home' })).toBeTruthy();
  });

  it('makes no claim the application cannot support', () => {
    renderAbout();

    // No customer counts, no awards, no enterprise guarantees, no invented
    // integrations. The previous page avoided these too; this keeps it that way.
    for (const pattern of [
      /million users/i,
      /trusted by thousands/i,
      /award/i,
      /guarantee/i,
      /SLA/i,
      /SOC ?2/i,
      /ISO ?27001/i,
      /enterprise-grade/i,
    ]) {
      expect(screen.queryByText(pattern)).toBeNull();
    }
  });

  it('keeps the removed sections gone and confines the studio tagline to its own section', () => {
    renderAbout();

    // These were the page's bulk: vision/mission statements, an abstract "why
    // VozInsight" essay, a studio focus-areas list about VozLook rather than the
    // product, and a philosophy quotation. They are gone on purpose, and this
    // test is what stops them quietly coming back.
    for (const heading of [
      'Our Vision',
      'Our Mission',
      'Making Data Intelligence Accessible.',
      'Everything You Need to Understand Your Data.',
      'More Than Data. A Clearer Perspective.',
      'Building Technology That Creates Impact.',
      'Your Data Has More to Tell.',
    ]) {
      expect(screen.queryByRole('heading', { name: heading })).toBeNull();
    }

    // The studio tagline is the parent company's own brand line, so it is
    // required — but only inside the dedicated company section. It must not
    // reappear as product-page filler.
    const studioTagline = screen.getAllByText(/Imagine\. Design\. Build\. Impact\./i);
    expect(studioTagline).toHaveLength(1);
    expect(studioTagline[0].closest('.about-company')).toBeTruthy();

    expect(screen.queryByText(/Artificial Intelligence & Machine Learning/i)).toBeNull();
    expect(screen.queryByText(/Creative & Graphic Design/i)).toBeNull();
    expect(screen.queryByText(/Don.t just build projects to show what you can create/i)).toBeNull();

    // The repeated tagline appeared three times; it must not reappear as filler.
    expect(screen.queryAllByText(/AI × DESIGN × INNOVATION/i)).toHaveLength(0);
  });

  it('keeps a single top-level heading and labelled sections', () => {
    renderAbout();

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);

    // Every section is reachable by a heading, so screen-reader users can
    // navigate the page by its structure.
    for (const label of [
      'Core capabilities',
      'How it works',
      'Product purpose',
      'VozLook Studios',
    ]) {
      expect(screen.getByRole('heading', { name: label })).toBeTruthy();
    }

    for (const id of [
      'about-capabilities',
      'about-how-it-works',
      'about-purpose',
      'about-company',
    ]) {
      expect(document.getElementById(id)).toBeTruthy();
    }
  });
});

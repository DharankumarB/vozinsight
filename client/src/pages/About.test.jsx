import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
  it('explains VozInsight, its capabilities, and the VozLook Studios brand', () => {
    renderAbout();

    expect(screen.getByText('ABOUT VOZINSIGHT')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Turn Your Data Into Decisions.' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Making Data Intelligence Accessible.' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Everything You Need to Understand Your Data.' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Our Vision' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Our Mission' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'More Than Data. A Clearer Perspective.' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Building Technology That Creates Impact.' })).toBeTruthy();
    expect(screen.getByRole('heading', {
      name: /Don.t just build projects to show what you can create/,
    })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Your Data Has More to Tell.' })).toBeTruthy();
    expect(screen.getByText(/valuable insights shouldn.t be hidden behind complex spreadsheets/)).toBeTruthy();
    expect(screen.getByText(/Transform raw datasets into meaningful insights, interactive dashboards and confident decisions/)).toBeTruthy();

    for (const title of [
      'Smart Data Analysis',
      'Interactive Dashboards',
      'AI-Powered Insights',
      'Natural Language Analytics',
      'Transparent Results',
      'Data Management',
    ]) {
      expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    }
    expect(document.querySelectorAll('.about-feature-card')).toHaveLength(6);
    for (const focusArea of [
      'Artificial Intelligence & Machine Learning',
      'SaaS Product Development',
      'Creative & Graphic Design',
      'Web Experiences & Digital Solutions',
      'Emerging Technologies & Innovation',
    ]) {
      expect(screen.getByText(focusArea)).toBeTruthy();
    }
    expect(screen.getByRole('img', { name: 'VozLook Studios' }).getAttribute('src'))
      .toBe('/vozlook-studios-logo.png');
    expect(screen.getByText('© 2026 VozLook Studios. All Rights Reserved.')).toBeTruthy();
    expect(screen.queryByText(/million users|trusted by thousands/i)).toBeNull();
  });

  it('uses the existing workspace route for Explore and Home actions', () => {
    renderAbout();

    fireEvent.click(screen.getAllByRole('link', { name: /Explore VozInsight/ })[0]);
    expect(screen.getByRole('heading', { name: 'Workspace home' })).toBeTruthy();
  });

  it('returns to the existing home route from the closing call to action', () => {
    renderAbout();

    fireEvent.click(screen.getByRole('link', { name: 'Back to Home' }));
    expect(screen.getByRole('heading', { name: 'Workspace home' })).toBeTruthy();
  });
});

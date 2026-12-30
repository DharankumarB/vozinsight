import {
  ArrowRight,
  Database,
  LayoutDashboard,
  MessageSquareText,
  Table2,
} from 'lucide-react';
import { Link } from 'react-router-dom';

/**
 * The four products that make up VozInsight.
 *
 * Each description states only what the corresponding module actually does, and
 * every claim here was checked against the implementation and its tests rather
 * than against an earlier draft of this page:
 *
 * - `DataCore`  -> `server/src/services/profiling.service.js` computes type
 *   detection, a health score, missing-value counts, duplicate rows and numeric
 *   statistics (min/max/median/outliers).
 * - `VisualIQ`  -> `server/src/services/visualiq.service.js` builds the KPI set
 *   (total, record count, average, top category) that `VisualIqDashboard.jsx`
 *   draws as bar, line, pie and scatter charts.
 * - `InsightAI` -> `server/src/services/questionMatcher.js` matches supported
 *   questions and `analysisService.js` returns a result carrying a `calculation`
 *   block (`totalRowsScanned`, `filteredOutCount`) so the answer can be checked.
 * - `VozGrid`   -> `client/src/components/spreadsheet/` provides formulas,
 *   formatting, filtering, charts and multi-sheet management.
 *
 * Nothing on this page claims customer numbers, awards, integrations or
 * enterprise guarantees, because none of those are substantiated.
 */
const capabilities = [
  {
    icon: Database,
    title: 'DataCore',
    description:
      'Understand dataset quality, statistics, missing values, duplicates and patterns.',
  },
  {
    icon: LayoutDashboard,
    title: 'VisualIQ',
    description: 'Explore interactive dashboards, KPIs and data visualisations.',
  },
  {
    icon: MessageSquareText,
    title: 'InsightAI',
    description:
      'Ask natural-language questions about your datasets and receive computed, verifiable answers.',
  },
  {
    icon: Table2,
    title: 'VozGrid',
    description:
      'Work with your data in an advanced spreadsheet workspace featuring formulas, formatting, filtering, charts and multi-sheet management.',
  },
];

/**
 * The four stages of a VozInsight session, in the order a user meets them.
 *
 * Each stage names the product that does the work, so the page tells a user where
 * to go rather than just describing a mood.
 */
const stages = [
  {
    title: 'Upload',
    description: 'Add a CSV, XLS or XLSX file to create a dataset.',
  },
  {
    title: 'Analyse',
    description: 'DataCore profiles quality, statistics and patterns.',
  },
  {
    title: 'Explore',
    description: 'VisualIQ dashboards and VozGrid give you the detail.',
  },
  {
    title: 'Discover',
    description: 'InsightAI answers questions with computed results.',
  },
];

export default function About() {
  return (
    <div className="about-page">
      <header className="about-hero">
        <div className="about-hero-copy">
          <p className="about-eyebrow">ABOUT VOZINSIGHT</p>
          <h1 id="about-page-title">About VozInsight</h1>
          <p className="about-tagline">Turn Data Into Decisions.</p>
          <p className="about-hero-description">
            VozInsight is an intelligent data analytics platform that transforms raw datasets into
            meaningful insights.
          </p>
          <p className="about-hero-supporting">
            Upload your data, understand its quality, explore interactive visualisations and discover
            answers through a unified analytics workspace.
          </p>
          <div className="about-hero-actions">
            <Link className="about-button about-button-primary" to="/">
              Explore VozInsight <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <section
        className="about-capabilities about-section"
        id="about-capabilities"
        aria-labelledby="about-capabilities-title"
      >
        <div className="about-section-heading">
          <h2 id="about-capabilities-title">Core capabilities</h2>
        </div>
        <div className="about-feature-grid">
          {capabilities.map(({ icon: Icon, title, description }, index) => (
            <article className="about-feature-card" key={title}>
              <div className="about-feature-card-top">
                <span className="about-feature-icon">
                  <Icon size={21} strokeWidth={1.7} aria-hidden="true" />
                </span>
                <span className="about-feature-index">0{index + 1}</span>
              </div>
              <h3>{title}</h3>
              <p>{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section
        className="about-how about-section"
        id="about-how-it-works"
        aria-labelledby="about-how-title"
      >
        <h2 id="about-how-title">How it works</h2>
        <ol className="about-steps">
          {stages.map((stage, index) => (
            <li className="about-step" key={stage.title}>
              <span className="about-step-number" aria-hidden="true">
                {index + 1}
              </span>
              <div className="about-step-body">
                <h3>{stage.title}</h3>
                <p>{stage.description}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section
        className="about-purpose about-section"
        id="about-purpose"
        aria-labelledby="about-purpose-title"
      >
        <h2 id="about-purpose-title">Product purpose</h2>
        <p className="about-purpose-copy">
          Make data analysis more accessible, understandable and actionable without requiring users
          to manually perform every analytical operation.
        </p>
      </section>

      <footer className="about-footer">
        <p className="about-footer-credit">
          VozInsight is a product by <strong>VozLook Studios</strong>.
        </p>
        <small className="about-footer-legal">© 2026 VozLook Studios. All Rights Reserved.</small>
      </footer>
    </div>
  );
}

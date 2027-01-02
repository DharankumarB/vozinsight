import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api.js';
import AskDataset from './AskDataset.jsx';

vi.mock('../services/api.js', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

const dataset = {
  id: 'dataset-1',
  name: 'Quarterly sales',
  rowCount: 3,
  columnMetadata: [
    { name: 'Region', type: 'string', uniqueCount: 2 },
    { name: 'Revenue', type: 'number', uniqueCount: 3 },
    { name: 'Order Date', type: 'date', uniqueCount: 3 },
  ],
  suggestedQuestions: [
    'What is the total Revenue?',
    'Which month had the lowest Revenue?',
  ],
};

const totalResult = {
  question: 'What is the total Revenue?',
  answer: 'The total Revenue is 175.',
  operation: 'Metric total',
  columnsUsed: ['Revenue'],
  rowCount: 3,
  calculation: {
    description: 'Sum all valid numeric values in Revenue.',
    operation: 'total',
    groupingColumn: null,
    metricColumn: 'Revenue',
    dateColumn: null,
    period: null,
    rowsConsidered: 3,
    rowsIncluded: 3,
    validMetricValues: 3,
    missingMetricValuesExcluded: 0,
    invalidMetricValuesExcluded: 0,
    missingCategoryValuesExcluded: 0,
    missingDateValuesExcluded: 0,
    invalidDateValuesExcluded: 0,
  },
  result: 175,
};

const rankingResult = {
  question: 'What are the top 5 Region by Revenue?',
  answer: 'Top 2 Region by total Revenue: North (120), South (55).',
  operation: 'Top five category totals',
  columnsUsed: ['Region', 'Revenue'],
  rowCount: 3,
  calculation: {
    description: 'Group by Region, sum valid Revenue values, and return up to five groups in descending order.',
    operation: 'topCategories',
    groupingColumn: 'Region',
    metricColumn: 'Revenue',
    dateColumn: null,
    period: null,
    rowsConsidered: 3,
    rowsIncluded: 3,
    validMetricValues: 3,
    missingMetricValuesExcluded: 0,
    invalidMetricValuesExcluded: 0,
    missingCategoryValuesExcluded: 0,
    missingDateValuesExcluded: 0,
    invalidDateValuesExcluded: 0,
  },
  result: [{ category: 'North', total: 120 }, { category: 'South', total: 55 }],
};

function renderAskPage() {
  return render(
    <MemoryRouter initialEntries={['/datasets/dataset-1/ask']}>
      <Routes>
        <Route path="/datasets/:datasetId/ask" element={<AskDataset />} />
      </Routes>
    </MemoryRouter>,
  );
}

function mockDatasetGet(overrides = {}) {
  api.get.mockImplementation((path) => {
    if (path.endsWith('/columns')) return Promise.resolve({ data: { columns: [] } });
    return Promise.resolve({ data: { dataset: { ...dataset, ...overrides } } });
  });
}

describe('AskDataset', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mockDatasetGet();
    api.post.mockResolvedValue({ data: { success: true, data: totalResult } });
  });

  it('renders dataset suggestions and submits one immediately, showing the answer and its result card', async () => {
    renderAskPage();
    expect(await screen.findByText('Quarterly sales')).toBeTruthy();

    const suggestion = screen.getByRole('button', { name: 'What is the total Revenue?' });
    fireEvent.click(suggestion);

    expect(await screen.findByText('The total Revenue is 175.', { selector: '.ask-answer-copy p' })).toBeTruthy();
    // The scalar result is the compact card's headline, visible without opening evidence.
    expect(screen.getByText('175')).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith(
      '/datasets/dataset-1/ask',
      { question: 'What is the total Revenue?' },
      { timeout: 60000 },
    );
    // A suggestion asks immediately, so the composer is cleared for the next question.
    expect(screen.getByLabelText('Your question').value).toBe('');
  });

  it('keeps calculation evidence collapsed until the reader opens it', async () => {
    renderAskPage();
    await screen.findByText('Quarterly sales');
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'What is the total Revenue?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask question' }));

    await screen.findByText('The total Revenue is 175.', { selector: '.ask-answer-copy p' });

    // Collapsed by default: the audit trail is not in the DOM, so a query for it fails.
    expect(screen.queryByText('Sum all valid numeric values in Revenue.')).toBeNull();
    const toggle = screen.getByRole('button', { name: 'How it was calculated' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(toggle);
    expect(screen.getByText('Sum all valid numeric values in Revenue.')).toBeTruthy();
    expect(screen.getByText('3 rows scanned')).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Hide calculation' }));
    expect(screen.queryByText('Sum all valid numeric values in Revenue.')).toBeNull();
  });

  it('copies the verified answer to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderAskPage();
    await screen.findByText('Quarterly sales');
    fireEvent.click(screen.getByRole('button', { name: 'What is the total Revenue?' }));
    await screen.findByText('The total Revenue is 175.', { selector: '.ask-answer-copy p' });

    fireEvent.click(screen.getByRole('button', { name: 'Copy answer to clipboard' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('The total Revenue is 175.'));
    expect(screen.getByRole('button', { name: 'Answer copied to clipboard' })).toBeTruthy();
  });

  it('renders a ranking result as a ranked list, not a table', async () => {
    api.post.mockResolvedValue({ data: { success: true, data: rankingResult } });
    renderAskPage();
    await screen.findByText('Quarterly sales');
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: rankingResult.question } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask question' }));

    expect(await screen.findByText(rankingResult.answer, { selector: '.ask-answer-copy p' })).toBeTruthy();
    expect(screen.getByText('North')).toBeTruthy();
    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.getByText('South')).toBeTruthy();
    // A ranking is not a record set, so no table is drawn.
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('shows the supported grammar when the backend rejects a question', async () => {
    api.post.mockRejectedValue({
      response: {
        data: {
          message: 'Unsupported question.',
          details: { supportedPatterns: ['What is the total {metric}?'] },
        },
      },
    });
    renderAskPage();
    await screen.findByText('Quarterly sales');
    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'Show me everything' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask question' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('What is the total {metric}?')).toBeTruthy();
  });

  it('does not suggest analytics for types that are absent', async () => {
    mockDatasetGet({
      columnMetadata: [{ name: 'Notes', type: 'string', uniqueCount: 4 }],
      suggestedQuestions: [],
    });
    renderAskPage();
    expect(await screen.findByText(/Ask a question about this dataset/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /total/ })).toBeNull();
  });

  it('discards a stale response so a slow earlier question cannot overwrite a newer answer', async () => {
    let resolveFirst;
    let resolveSecond;
    api.post
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    const firstAnswer = { ...totalResult, question: 'first', answer: 'FIRST ANSWER' };
    const secondAnswer = { ...totalResult, question: 'second', answer: 'SECOND ANSWER' };

    renderAskPage();
    await screen.findByText('Quarterly sales');

    // Enter sends without waiting for the button to settle, which is exactly how
    // two requests end up in flight at once.
    const textarea = screen.getByLabelText('Your question');
    fireEvent.change(textarea, { target: { value: 'first question' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    // The second ask supersedes the first before it resolves.
    fireEvent.change(textarea, { target: { value: 'second question' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    // The newer request resolves first.
    await act(async () => { resolveSecond({ data: { success: true, data: secondAnswer } }); });
    expect(screen.getByText('SECOND ANSWER', { selector: '.ask-answer-copy p' })).toBeTruthy();

    // The older, slower request resolves last and must be dropped. The resolve is
    // wrapped in act() so the resulting state update actually flushes — without
    // it the assertion would pass against a DOM that never re-rendered.
    await act(async () => { resolveFirst({ data: { success: true, data: firstAnswer } }); });
    expect(screen.queryByText('FIRST ANSWER', { selector: '.ask-answer-copy p' })).toBeNull();
    expect(screen.getByText('SECOND ANSWER', { selector: '.ask-answer-copy p' })).toBeTruthy();
  });

  it('accumulates turns oldest-first and clears the whole conversation', async () => {
    // The engine echoes the question it answered, so the mock returns a distinct
    // echo per call to prove the thread orders turns by when they were asked.
    api.post
      .mockResolvedValueOnce({ data: { success: true, data: { ...totalResult, question: 'first question', answer: 'A1' } } })
      .mockResolvedValue({ data: { success: true, data: { ...totalResult, question: 'second question', answer: 'A2' } } });
    const { container } = renderAskPage();
    await screen.findByText('Quarterly sales');

    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'first question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask question' }));
    await screen.findByText('A1', { selector: '.ask-answer-copy p' });

    fireEvent.change(screen.getByLabelText('Your question'), { target: { value: 'second question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask question' }));
    await screen.findByText('A2', { selector: '.ask-answer-copy p' });

    // Oldest first: the first question appears above the second in the thread.
    const questions = [...container.querySelectorAll('.ask-message-question p')].map((node) => node.textContent);
    expect(questions).toEqual(['first question', 'second question']);

    fireEvent.click(screen.getByRole('button', { name: 'Clear conversation' }));
    await waitFor(() => expect(screen.queryByText('A1', { selector: '.ask-answer-copy p' })).toBeNull());
    expect(screen.getByText(/Ask a question about this dataset/)).toBeTruthy();
  });
});

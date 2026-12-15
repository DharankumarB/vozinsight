import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const result = {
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

function renderAskPage() {
  return render(
    <MemoryRouter initialEntries={['/datasets/dataset-1/ask']}>
      <Routes>
        <Route path="/datasets/:datasetId/ask" element={<AskDataset />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AskDataset', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockResolvedValue({ data: { dataset } });
    api.post.mockResolvedValue({ data: { success: true, data: result } });
  });

  it('builds suggestions from available columns and displays answer calculations and session history', async () => {
    renderAskPage();
    expect(await screen.findByText('Quarterly sales')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'What is the total Revenue?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Which month had the lowest Revenue?' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'What is the total Revenue?' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask question' }));

    expect(await screen.findByText('The total Revenue is 175.', { selector: '.ask-answer-copy p' })).toBeTruthy();
    expect(screen.getByText('Sum all valid numeric values in Revenue.')).toBeTruthy();
    expect(screen.getByText('175')).toBeTruthy();
    expect(screen.getByText('3 rows scanned')).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith('/datasets/dataset-1/ask', {
      question: 'What is the total Revenue?',
    }, { timeout: 60000 });
    expect(screen.getByText('Question history')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear history' }).disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Clear history' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clear history' }).disabled).toBe(true));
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
    api.get.mockResolvedValue({
      data: {
        dataset: {
          ...dataset,
          columnMetadata: [{ name: 'Notes', type: 'string', uniqueCount: 4 }],
          suggestedQuestions: [],
        },
      },
    });
    renderAskPage();
    expect(await screen.findByText(/No supported suggestions are available/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /total/ })).toBeNull();
  });
});

import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test, expect } from '@playwright/test';
import { login, observe, EMAIL } from './helpers/ui.js';

const execFileAsync = promisify(execFile);
const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SCRIPT = path.join(SPEC_DIR, '..', '..', 'server', 'scripts', 'seed-realapi-fixture.mjs');

/**
 * Real-browser coverage for the InsightAI conversational workspace.
 *
 * These drive the actual UI against the real API and a real, profiled dataset
 * (the same `seed-realapi-fixture` the responsive and visual-acceptance suites
 * use), so a question is matched and calculated by the real engine — not a mock.
 * The fixture's columns are City / Status / Premium / PolicyDate / Rate, so the
 * questions below are ones the engine genuinely answers.
 */
const TOTAL_Q = 'What is the total Premium?';
const AVERAGE_Q = 'What is the average Premium?';
const RECORDS_Q = 'find records Chennai';

let fixture = null;

test.beforeAll(async () => {
  const { stdout } = await execFileAsync('node', [FIXTURE_SCRIPT, 'seed'], {
    env: { ...process.env, E2E_EMAIL: EMAIL },
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const lines = stdout.trim().split('\n').filter(Boolean);
  try {
    fixture = JSON.parse(lines[lines.length - 1]);
  } catch (error) {
    throw new Error(`The fixture script did not print JSON. stdout was: ${stdout.slice(0, 800)}`, { cause: error });
  }
  expect(fixture.datasetId, 'the fixture script must report a dataset id').toMatch(/^[a-f0-9]{24}$/);
});

test.afterAll(async () => {
  if (!fixture) return;
  await execFileAsync('node', [FIXTURE_SCRIPT, 'purge', fixture.datasetId], {
    env: { ...process.env, E2E_EMAIL: EMAIL },
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
  });
});

async function openAsk(page) {
  await login(page);
  await page.goto(`/datasets/${fixture.datasetId}/ask`);
  await page.waitForSelector('.ask-composer', { timeout: 45_000 });
}

/** The document must never scroll sideways; a result table scrolls inside itself. */
async function horizontalOverflow(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth };
  });
}

test('a suggested question asks immediately and renders the verified answer and result card', async ({ page }) => {
  const problems = [];
  observe(page, problems);
  await openAsk(page);

  await page.getByRole('button', { name: TOTAL_Q }).click();

  // The answer copy is the page's conclusion; the scalar result is its headline.
  await expect(page.locator('.ask-answer-copy p')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.ask-result-headline')).toBeVisible();
  const answerText = await page.locator('.ask-answer-copy p').first().innerText();
  expect(answerText, 'the engine should state a total').toContain('total');
  expect(problems, `Browser problems:\n${problems.join('\n')}`).toEqual([]);
});

test('a typed question is submitted from the composer and answered', async ({ page }) => {
  await openAsk(page);
  await page.getByLabel('Your question').fill(AVERAGE_Q);
  await page.getByRole('button', { name: 'Ask question' }).click();

  await expect(page.locator('.ask-answer-copy p').first()).toBeVisible({ timeout: 30_000 });
  const answerText = await page.locator('.ask-answer-copy p').first().innerText();
  expect(answerText, 'the engine should state an average').toContain('average');
});

test('calculation evidence is collapsed by default and expands to the audit trail', async ({ page }) => {
  await openAsk(page);
  await page.getByLabel('Your question').fill(TOTAL_Q);
  await page.getByRole('button', { name: 'Ask question' }).click();
  await page.waitForSelector('.ask-answer-copy p', { timeout: 30_000 });

  // Locate by class, not by name: the toggle's label changes between "How it was
  // calculated" and "Hide calculation", so a name-based locator cannot follow it
  // across the click.
  const toggle = page.locator('.ask-evidence-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.ask-calculation')).toHaveCount(0);

  await toggle.click();
  await expect(page.locator('.ask-calculation')).toBeVisible();
  await expect(page.locator('.ask-exclusion-grid')).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
});

test('the answer can be copied to the clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openAsk(page);
  await page.getByLabel('Your question').fill(TOTAL_Q);
  await page.getByRole('button', { name: 'Ask question' }).click();
  await page.waitForSelector('.ask-answer-copy p', { timeout: 30_000 });

  // The button only reports "Copied" after navigator.clipboard.writeText
  // resolves, so the state change is the proof the copy succeeded. Reading the
  // clipboard back is avoided: it needs document focus that a headless page does
  // not reliably have, which would make this test flaky for no gain.
  await page.getByRole('button', { name: 'Copy answer to clipboard' }).click();
  await expect(page.getByRole('button', { name: 'Answer copied to clipboard' })).toBeVisible();
});

test('an unsupported question shows an error, and a valid question recovers', async ({ page }) => {
  await openAsk(page);
  // A phrase the matcher genuinely cannot classify, so the engine returns its
  // supported-grammar guidance. ("Show me everything" would be read as a record
  // search and answered, not rejected.)
  await page.getByLabel('Your question').fill('tell me a joke');
  await page.getByRole('button', { name: 'Ask question' }).click();

  await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.ask-error-message li').first()).toBeVisible();

  // Recovery: the composer and filters survive the error, and a real question answers.
  await page.getByLabel('Your question').fill(TOTAL_Q);
  await page.getByRole('button', { name: 'Ask question' }).click();
  await expect(page.locator('.ask-answer-copy p').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the mobile composer stays reachable when the textarea is focused', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openAsk(page);

  const textarea = page.getByLabel('Your question');
  await textarea.click();
  await expect(textarea).toBeFocused();

  // The composer is docked (sticky) to the bottom of the viewport, so the submit
  // button must remain on screen rather than being pushed below the fold.
  const box = await page.getByRole('button', { name: 'Ask question' }).boundingBox();
  expect(box, 'the submit button must have a measurable box').not.toBeNull();
  expect(box.y + box.height, 'the submit button must stay within the viewport').toBeLessThanOrEqual(667 + 1);
});

test('record results render in a table that scrolls inside itself, never the page', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openAsk(page);
  await page.getByLabel('Your question').fill(RECORDS_Q);
  await page.getByRole('button', { name: 'Ask question' }).click();

  await expect(page.locator('.ask-result-table')).toBeVisible({ timeout: 30_000 });
  const measured = await horizontalOverflow(page);
  expect(measured.scrollWidth, 'the page must not scroll sideways on a phone').toBeLessThanOrEqual(measured.clientWidth + 1);
});

test('a slow earlier answer cannot overwrite a newer one', async ({ page }) => {
  // Hold the first /ask POST at the browser so the second genuinely resolves
  // first — the only way to reproduce an out-of-order response deterministically.
  //
  // The client is cross-origin in CI (VITE_API_URL points at the API host), so
  // every POST is preceded by a CORS OPTIONS preflight to the same URL. Counting
  // those too would hold the preflight instead of the request, which is exactly
  // how this test first observed the race it exists to prevent. Only POSTs count.
  // Fulfil the ask responses from the browser so the ordering is fully
  // deterministic: the first question's answer is delayed, the second's is
  // immediate. This exercises the real stale-guard path in AskDataset (the
  // requestSeq check) without depending on API timing or CORS preflight ordering.
  let askCount = 0;
  await page.route('**/datasets/*/ask*', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    askCount += 1;
    const body = {
      success: true,
      data: {
        question: '',
        answer: askCount === 1
          ? 'The total Premium is 14,821,414.68.'
          : 'The average Premium is 1,482,141.47.',
        operation: askCount === 1 ? 'total' : 'average',
        columnsUsed: ['Premium'],
        rowCount: 10,
        calculation: null,
        result: null,
      },
    };
    if (askCount === 1) await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });

  await openAsk(page);
  const textarea = page.getByLabel('Your question');
  // The character counter is rendered from React state, so waiting for it proves
  // the controlled input has committed the typed text. Without this the second
  // submit can read a reverted value and re-ask the first question.
  const counter = page.locator('#ask-character-count');
  await textarea.fill(TOTAL_Q);
  await expect(counter).toHaveText(`${TOTAL_Q.length}/300`);
  await textarea.press('Enter');
  // The second question supersedes the first before it has answered.
  await textarea.fill(AVERAGE_Q);
  await expect(counter).toHaveText(`${AVERAGE_Q.length}/300`);
  await textarea.press('Enter');

  // Prove the interception actually engaged. If the route never matched the ask
  // URL, the first request would not be held and this test would silently observe
  // the race it exists to prevent — so fail loudly here instead.
  expect(askCount).toBeGreaterThanOrEqual(1);

  // The newer (average) answer is what the reader sees.
  await expect(page.locator('.ask-answer-copy p').first()).toContainText('average', { timeout: 30_000 });

  // Once the delayed first response finally lands, it must be discarded: the
  // thread keeps the average answer and never shows the stale total.
  await page.waitForTimeout(3500);
  const answers = await page.locator('.ask-answer-copy p').allInnerTexts();
  expect(answers.some((text) => text.includes('total')), 'a stale total must not appear').toBe(false);
  expect(answers[answers.length - 1]).toContain('average');
});

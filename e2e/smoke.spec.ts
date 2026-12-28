import { expect, test } from '@playwright/test';

test('RL Hop Phase 0 & Phase 1 core flows', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'RL Hop' })).toBeVisible();
  await expect(page.getByText('all links up')).toBeVisible();

  // Switch algorithms head-to-head via Slot A / Slot B selectors
  await page.getByLabel('Algorithm slot A').selectOption('sarsa');
  await page.getByLabel('Algorithm slot B').selectOption('backpressure');
  await expect(page.getByText('ON-POLICY RL')).toBeVisible();
  await expect(page.getByText('QUEUE THEORY')).toBeVisible();

  // Switch back to Q-Frozen vs OSPF SPF for failover check
  await page.getByLabel('Algorithm slot A').selectOption('q_frozen');
  await page.getByLabel('Algorithm slot B').selectOption('dijkstra_ospf');

  // Trigger link D–T failover
  await page.getByRole('button', { name: 'Kill Link D–T' }).click();
  await expect(page.getByText('D–T down')).toBeVisible();
  await expect(page.getByText(/SPF RECONVERGING/i).first()).toBeVisible();

  // Open Model drawer and verify presets, dirty-weights warning, Worker re-train, learning curves, and policy diff
  await page.getByRole('button', { name: '? Model' }).click();
  await expect(page.getByRole('dialog', { name: /RL Hop Model Deep-Dive Drawer/i })).toBeVisible();
  await page.getByRole('button', { name: 'Drop-Indifferent' }).click();
  await expect(page.getByText(/Weights changed/i)).toBeVisible();
  await page.getByRole('button', { name: /Re-train/i }).click();
  await expect(page.getByText(/Swapped Q-table/i)).toBeVisible();
  await expect(page.getByText(/Before vs. After Policy Diff/i)).toBeVisible();
  await expect(page.getByText(/Avg Episode Return/i)).toBeVisible();

  // Packet Trace tab
  await page.getByRole('tab', { name: 'Trace' }).click();
  await expect(page.getByText(/Logged Reward Breakdown/i).first()).toBeVisible();

  // Multi-seed Benchmarks tab (runs in Web Worker)
  await page.getByRole('tab', { name: 'Benchmarks' }).click();
  await page.getByLabel('Benchmark seed count').selectOption('3');
  await page.getByRole('button', { name: 'Run Suite' }).click();
  await expect(page.getByText(/Completed 3 seeds/i)).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('HELD-OUT', { exact: true })).toBeVisible();

  // Topology tab: switch preset to Google B4 WAN and confirm SVG renders SEA & TYO
  await page.getByRole('tab', { name: 'Topology' }).click();
  await page.getByRole('button', { name: /Google B4 WAN/i }).click();
  await expect(page.getByText(/Loaded Google B4 WAN/i)).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('svg text', { hasText: 'SEA' })).toBeVisible();
  await expect(page.locator('svg text', { hasText: 'TYO' })).toBeVisible();

  // Toggle Brownout Loss button
  await page.getByRole('button', { name: 'Loss 0%' }).click();
  await expect(page.getByRole('button', { name: 'Loss 15%' })).toBeVisible();

  // Share permalink updates URL hash cleanly
  await page.getByRole('button', { name: 'Share' }).click();
  expect(page.url()).toContain('#s=');

  // Switch to split view to confirm isolated router rendering works cleanly
  await page.getByRole('button', { name: 'split' }).click();
  await expect(page.getByText('Q-LEARNING (ADAPTIVE)')).toBeVisible();
  await expect(page.getByText('DIJKSTRA (STATIC)')).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  escapeHtml,
  escapeAttr,
  safeHttpUrl,
  formatShortDate,
  formatSafeMarkdown,
} from '../js/utils/sanitize.js';

import { formatMoney } from '../js/utils/currency.js';

test('escapeHtml escapes all dangerous HTML characters', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(escapeHtml("O'Reilly & Co"), 'O&#39;Reilly &amp; Co');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
});

test('escapeAttr escapes attribute breaking quotes and tags', () => {
  assert.equal(escapeAttr('" onmouseover="alert(1)'), '&quot; onmouseover=&quot;alert(1)');
});

test('safeHttpUrl permits http/https and rejects unsafe protocols', () => {
  assert.equal(safeHttpUrl('https://stripe.com/jobs/123'), 'https://stripe.com/jobs/123');
  assert.equal(safeHttpUrl('http://example.com/role'), 'http://example.com/role');
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(safeHttpUrl('not a url'), null);
  assert.equal(safeHttpUrl(''), null);
});

test('formatShortDate handles valid and invalid timestamps safely', () => {
  assert.equal(formatShortDate('2026-08-12T10:00:00Z'), 'Aug 12');
  assert.equal(formatShortDate('invalid-date'), '—');
  assert.equal(formatShortDate(null), '—');
});

test('formatSafeMarkdown escapes HTML and renders headings, bold, and bullets', () => {
  const html = formatSafeMarkdown('## Strengths\n- **Clear** <script>alert(1)</script>\nNice job');
  assert.ok(html.includes('<h4>Strengths</h4>'));
  assert.ok(html.includes('<ul><li><strong>Clear</strong> &lt;script&gt;alert(1)&lt;/script&gt;</li></ul>'));
  assert.ok(html.includes('<p>Nice job</p>'));
});

test('formatMoney formats INR with LPA and USD cleanly', () => {
  const inr = formatMoney(1800000, 'INR');
  assert.ok(inr.includes('₹') && inr.includes('18.0 LPA'), inr);
  const usd = formatMoney(150000, 'USD');
  assert.equal(usd, '$150,000');
});

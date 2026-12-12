import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTS } from './texts.mjs';
import { buildSheet, decide, parseCsv, ratingsCsv, scorePairs, scoreRatings, wordCount } from './lib.mjs';

const samples = [
  { voice: 'v1', route: 'A', textId: 'news-1', file: 'v1-A-news-1.mp3' },
  { voice: 'v1', route: 'B', textId: 'news-1', file: 'v1-B-news-1.mp3' },
  { voice: 'v1', route: 'ref', textId: 'news-1', file: 'v1-ref-news-1.wav' },
];

test('there are eight texts in the five categories of the map, with real half-spaces and no vowel marks', () => {
  assert.equal(TEXTS.length, 8);
  const count = (c) => TEXTS.filter((t) => t.category === c).length;
  assert.deepEqual([count('news'), count('education'), count('warm'), count('numbers'), count('names')], [2, 2, 2, 1, 1]);
  for (const t of TEXTS) {
    assert.match(t.text, /\u200c/, t.id);
    assert.doesNotMatch(t.text, /[\u064b-\u0652]/, `${t.id} has vowel marks`);
    assert.ok(wordCount(t.text) >= 30 && wordCount(t.text) <= 70, t.id);
  }
});

test('the blind sheet hides route and voice, is reproducible and gives each listener their own order', () => {
  const a = buildSheet(samples, 3, 7);
  const b = buildSheet(samples, 3, 7);
  assert.deepEqual(a, b);
  assert.equal(a.rows.length, 9);
  assert.equal(Object.keys(a.key).length, 3);
  assert.equal(a.pairs.length, 1);
  assert.doesNotMatch(ratingsCsv(a.rows), /v1|ref|[AB]\b.*news/);
  assert.notDeepEqual(buildSheet(samples, 3, 8).key, a.key);
});

test('scores follow the map thresholds and skip blank or out-of-range cells', () => {
  const key = { S1: { voice: 'v1', route: 'A', textId: 'news-1' }, S2: { voice: 'v1', route: 'B', textId: 'news-1' } };
  const ratings = parseCsv(
    ['listener,code,naturalness,pronunciation,similarity,misread_words', 'L1,S1,4,4.5,4,0', 'L2,S1,4,4,4,1', 'L1,S2,3,3,3,5', 'L2,S2,,,,', 'L3,S2,9,4,4,0'].join('\n'),
  );
  const { rows, skipped } = scoreRatings(ratings, key);
  const a = rows.find((r) => r.route === 'A');
  const b = rows.find((r) => r.route === 'B');
  assert.equal(a.naturalness, 4);
  assert.equal(a.pronunciation, 4.25);
  assert.equal(a.passes, true);
  assert.equal(b.passes, false);
  assert.equal(skipped, 2);
  assert.deepEqual(decide(rows), { v1: { route: 'A', reason: 'only A passes' } });
});

test('when both routes pass, 60% preference decides and a tie goes to the cheaper route B', () => {
  const rows = [
    { voice: 'v', route: 'A', passes: true },
    { voice: 'v', route: 'B', passes: true },
  ];
  assert.equal(decide(rows, { v: { shareA: 0.7, shareB: 0.3 } }).v.route, 'A');
  assert.equal(decide(rows, { v: { shareA: 0.5, shareB: 0.5 } }).v.route, 'B');
  assert.equal(decide([{ voice: 'v', route: 'A', passes: false }, { voice: 'v', route: 'B', passes: false }]).v.route, null);
});

test('pair votes map back to routes through the key', () => {
  const sheet = buildSheet(samples, 1, 3);
  const [pair] = sheet.pairs;
  const votes = [{ listener: 'L1', pair: pair.pair, prefers: 'x' }, { listener: 'L2', pair: pair.pair, prefers: 'Y' }, { listener: 'L3', pair: pair.pair, prefers: '?' }];
  const out = scorePairs(votes, sheet.pairs, sheet.key).v1;
  assert.equal(out.A + out.B, 2);
  assert.equal(out.A, 1);
});

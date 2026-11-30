import test from 'node:test';
import assert from 'node:assert/strict';
import { competitionRank, mentionForAverage } from '../backend/services/results-pilotage.service.js';

test('competitionRank preserves equal ranks for identical averages', () => {
  const ranked = competitionRank([
    { student_id: 1, general_average: 18.75 },
    { student_id: 2, general_average: 18.5 },
    { student_id: 3, general_average: 18.5 },
    { student_id: 4, general_average: 17.9 }
  ]);
  assert.deepEqual(ranked.map((row) => row.rank), [1, 2, 2, 4]);
});

test('competitionRank keeps missing averages unranked', () => {
  const ranked = competitionRank([
    { student_id: 1, general_average: null },
    { student_id: 2, general_average: 12 }
  ]);
  assert.deepEqual(ranked.map((row) => row.rank), [null, 1]);
});

test('mentionForAverage uses the real success thresholds', () => {
  assert.equal(mentionForAverage(17), 'Excellent');
  assert.equal(mentionForAverage(15), 'Très bien');
  assert.equal(mentionForAverage(12), 'Bien');
  assert.equal(mentionForAverage(10), 'Passable');
  assert.equal(mentionForAverage(7), 'À accompagner');
  assert.equal(mentionForAverage(null), 'À compléter');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFilmstripWindow } from './filmstripWindow';

test('returns full range when total items fit within window', () => {
  assert.deepEqual(computeFilmstripWindow(6, 2, 15), { start: 0, end: 5 });
  assert.deepEqual(computeFilmstripWindow(31, 10, 15), { start: 0, end: 30 });
});

test('handles empty list safely', () => {
  assert.deepEqual(computeFilmstripWindow(0, 0, 15), { start: 0, end: -1 });
});

test('centers window around currentIndex on large libraries', () => {
  assert.deepEqual(computeFilmstripWindow(500, 100, 15), { start: 85, end: 115 });
});

test('clamps window cleanly at start and end edges without shrinking count', () => {
  assert.deepEqual(computeFilmstripWindow(500, 3, 15), { start: 0, end: 30 });
  assert.deepEqual(computeFilmstripWindow(500, 498, 15), { start: 469, end: 499 });
});

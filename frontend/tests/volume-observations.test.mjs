import test from 'node:test';
import assert from 'node:assert/strict';
import { volumeBudgetReport, volumeObservations } from '../src/lib/volume-observations.ts';

const hosts = new Map([[1, 'RTX 4090'], [2, 'RTX 3090'], [3, null]]);
const time = '2026-12-13T10:00:00Z';
const quote = { id: 1, machine_id: 1, disk_space: 200, storage_cost: 0.2 };

test('one local quote per machine, including above-cap offers and missing results', () => {
  const rows = volumeObservations(hosts, [quote, {...quote, storage_cost: 0.3},
    {...quote, external: true, storage_cost: 0.01}, {...quote, machine_id: 2, disk_space: 120, storage_cost: 0.05}], time);
  assert.equal(rows[2].usd_per_gb_30d, null);
  const {sizes} = volumeBudgetReport(rows);
  assert.deepEqual(sizes.map(s => s.count), [2,2,1]);
  assert.deepEqual(sizes.map(s => s.withinCap), [1,1,0]);
  assert.equal(sizes[0].average.toFixed(2), '5.17');
  assert.equal(sizes[2].median.toFixed(2), '24.80');
});

test('latest observation wins even when there is no longer an offer', () => {
  const report = volumeBudgetReport([...volumeObservations(hosts, [], time),
    ...volumeObservations(hosts, [quote], '2026-12-12T12:00:00Z')]);
  assert.equal(report.hosts.length, 3);
  assert.equal(report.sizes[0].average, null);
  assert.equal(report.sizes[0].median, null);
});

test('hourly total is a floor and malformed prices reject the snapshot', () => {
  const rows = volumeObservations(hosts, [{...quote, storage_total_cost: 0.02}], time);
  assert.equal(volumeBudgetReport(rows).sizes[0].average.toFixed(2), '14.88');
  assert.throws(() => volumeObservations(hosts, [{...quote, storage_cost: null}], time));
});

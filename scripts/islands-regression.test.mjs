import { test } from 'node:test';
import assert from 'node:assert/strict';
import { islandFrameSize, islandLayout, intersectRects } from '../src/components/islands/layout.js';
import { buildLogActivities } from '../src/lib/logActivities.js';

const cards = [
  { id: 'media', x: 0, y: 0, w: 380, h: 420 },
  { id: 'files', x: 400, y: 0, w: 340, h: 600 },
  { id: 'outside', x: 2400, y: -80, w: 640, h: 800 },
];

test('small desk frames crop large cards without changing their canvas geometry', () => {
  const before = structuredClone(cards);
  const layout = islandLayout({ w: 728, h: 360 }, cards);
  assert.deepEqual(layout.frame, { w: 728, h: 360 });
  assert.deepEqual(cards, before);
  const crop = intersectRects(layout.content, { x: 24, y: 104, w: 380, h: 420 });
  assert.ok(crop.h < cards[0].h);
  assert.equal(crop.y + crop.h, layout.content.y + layout.content.h);
  assert.equal(layout.nodes.find((node) => node.card.id === 'outside').from, null);
});

test('filtering to a distant main card changes the view origin, not the card or frame', () => {
  const card = cards[2];
  const layout = islandLayout({ w: 728, h: 720 }, [card], 1, 'main');
  assert.deepEqual(layout.frame, { w: 728, h: 720 });
  assert.deepEqual(layout.origin, { x: 2400, y: -80 });
  assert.equal(layout.cards[0].x, 0);
  assert.equal(card.x, 2400);
});

test('nodes stay on the frame and leave the resize corner clear across sizes and zooms', () => {
  for (const size of [{ w: 520, h: 360 }, { w: 728, h: 720 }, { w: 1672, h: 1424 }]) {
    for (const scale of [0.08, 0.42, 1, 2.5]) {
      const layout = islandLayout(size, cards, scale);
      layout.nodes.forEach((node, index) => {
        assert.equal(node.y, layout.frame.h);
        assert.ok(node.size > 0);
        assert.ok(node.x - node.size / 2 >= 0);
        assert.ok(node.x + node.size / 2 < layout.frame.w - layout.handle);
        if (node.from) assert.ok(node.from.y < node.y);
        if (index) assert.ok(node.x - layout.nodes[index - 1].x >= node.size);
      });
    }
  }
});

test('crowded and empty rails remain finite and inside the frame', () => {
  const crowded = Array.from({ length: 40 }, (_, index) => ({ ...cards[0], id: String(index) }));
  const layout = islandLayout({ w: 520, h: 360 }, crowded, 0.08);
  assert.ok(layout.nodes.every((node) => Number.isFinite(node.x) && node.size > 0));
  assert.equal(layout.nodes.length + layout.overflow.cards.length, crowded.length);
  assert.deepEqual(islandLayout({ w: 520, h: 360 }, []).nodes, []);
  assert.deepEqual(islandFrameSize({ w: Infinity, h: NaN }), { w: 520, h: 360 });
});

const entry = (id, type, data, extra = {}) => ({ id, type, data, level: 'info', timestamp: '2026-11-09T01:55:00Z', ...extra });

test('legacy preview failures do not absorb snapshot saves or another project', () => {
  const activities = buildLogActivities([
    entry('request', 'island.preview', { project: '/projects/score' }),
    entry('failure', 'island.preview', { project: '/projects/score', problem: 'Unsupported' }, { level: 'error' }),
    entry('picture-a', 'island.preview', { islandId: 'a' }),
    entry('picture-b', 'island.preview', { islandId: 'b' }),
    entry('other', 'island.preview', { project: '/projects/other' }),
  ]);
  assert.equal(activities.length, 4);
  const failed = activities.find((activity) => activity.level === 'error');
  assert.deepEqual(failed.details.map((detail) => detail.id), ['request', 'failure']);
});

test('one launch activity joins renderer and runtime evidence and keeps retries separate', () => {
  const activities = buildLogActivities([
    entry('request', 'island.preview', { project: '/project' }, { activityId: 'attempt-a' }),
    entry('cause', 'island.preview', { problem: 'Unavailable' }, { activityId: 'attempt-a', level: 'error' }),
    entry('card', 'island.card', {}, { activityId: 'attempt-a', level: 'warn' }),
    entry('retry', 'island.preview', {}, { activityId: 'attempt-b' }),
    entry('snapshot', 'island.preview.capture', {}, { activityId: 'capture-a' }),
  ]);
  assert.equal(activities.length, 3);
  assert.equal(activities.find((activity) => activity.activityId === 'attempt-a').details.length, 3);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectDisplayAreaFromGray } from '../src/pikvm/display-area.js';

/** Greyscale frame filled black, with an optional bright rectangle. */
function frame(width: number, height: number, rect?: { x: number; y: number; w: number; h: number }): Buffer {
  const gray = Buffer.alloc(width * height);
  if (rect) {
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      gray.fill(200, y * width + rect.x, y * width + rect.x + rect.w);
    }
  }
  return gray;
}

test('all-black frame is inconclusive', () => {
  assert.equal(detectDisplayAreaFromGray(frame(320, 180), 320, 180), null);
});

test('full-frame content has no bars', () => {
  assert.deepEqual(detectDisplayAreaFromGray(frame(320, 180, { x: 0, y: 0, w: 320, h: 180 }), 320, 180), {
    x: 0, y: 0, width: 320, height: 180,
  });
});

test('16:10 picture pillarboxed in a 16:9 capture', () => {
  // 1280x720 capture, 1152x720 picture (16:10) centred: 64px bars each side
  const area = detectDisplayAreaFromGray(frame(1280, 720, { x: 64, y: 0, w: 1152, h: 720 }), 1280, 720);
  assert.deepEqual(area, { x: 64, y: 0, width: 1152, height: 720 });
});

test('dark frame with a 1px vertical line terminates (regression: used to loop forever)', () => {
  const area = detectDisplayAreaFromGray(frame(320, 180, { x: 160, y: 0, w: 1, h: 180 }), 320, 180);
  assert.equal(area, null);
});

test('dark frame with a short vertical caret terminates', () => {
  const area = detectDisplayAreaFromGray(frame(320, 180, { x: 40, y: 50, w: 1, h: 20 }), 320, 180);
  assert.equal(area, null);
});

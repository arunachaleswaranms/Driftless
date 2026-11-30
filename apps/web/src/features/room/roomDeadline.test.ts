import { describe, expect, it } from 'vitest';
import { RoomDeadline } from './roomDeadline.ts';

describe('browser room deadlines', () => {
  it('uses the largest observed elapsed time through wall advances and rollback', () => {
    const deadline = new RoomDeadline({ monotonic: 0, wall: 1000 }, 1000);
    expect(deadline.remaining({ monotonic: 100, wall: 1500 })).toBe(500);
    expect(deadline.remaining({ monotonic: 150, wall: 900 })).toBe(500);
    expect(deadline.remaining({ monotonic: 999, wall: 900 })).toBe(1);
    expect(deadline.remaining({ monotonic: 1000, wall: 900 })).toBe(0);
  });

  it('clips an authenticated resume to the earlier deadline without retaining old anchors', () => {
    const original = new RoomDeadline({ monotonic: 10, wall: 1000 }, 1000);
    original.clip(new RoomDeadline({ monotonic: 300, wall: 1200 }, 1000));
    expect(original.remaining({ monotonic: 300, wall: 1200 })).toBe(710);
    original.clip(new RoomDeadline({ monotonic: 300, wall: 1200 }, 200));
    expect(original.remaining({ monotonic: 499, wall: 1200 })).toBe(1);
    expect(original.remaining({ monotonic: 500, wall: 1200 })).toBe(0);
  });
});

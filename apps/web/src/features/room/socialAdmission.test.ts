import { describe, expect, it } from 'vitest';
import { SocialAdmission } from './socialAdmission.ts';

describe('Phase 4B fractional social admission', () => {
  const start = 2000.125;

  it('withholds shared credit at fractional time before equality and refills only once at equality', () => {
    const bucket = new SocialAdmission(start);
    expect(bucket.admit('CHAT', start)).toBe(true);
    expect(bucket.admit('CHAT', start)).toBe(true);
    expect(bucket.admit('REACTION', start)).toBe(true);
    expect(bucket.admit('REACTION', start + 499.875)).toBe(false);
    expect(bucket.admit('REACTION', start + 500)).toBe(true);
    expect(bucket.admit('REACTION', start + 500)).toBe(false);
  });

  it('withholds family credit until the fractional clock reaches the exact family boundary', () => {
    const bucket = new SocialAdmission(start);
    expect(bucket.admit('CHAT', start)).toBe(true);
    expect(bucket.admit('CHAT', start)).toBe(true);
    expect(bucket.admit('CHAT', start + 999.875)).toBe(false);
    expect(bucket.admit('CHAT', start + 1000)).toBe(true);
    expect(bucket.admit('CHAT', start + 1000)).toBe(false);
  });

  it('keeps a high-water clock across rollback and fractional catch-up', () => {
    const bucket = new SocialAdmission(start);
    expect(bucket.admit('CHAT', start)).toBe(true);
    expect(bucket.admit('CHAT', start)).toBe(true);
    expect(bucket.admit('REACTION', start)).toBe(true);
    expect(bucket.admit('REACTION', start + 499.875)).toBe(false);
    expect(bucket.admit('REACTION', start + 249.625)).toBe(false);
    expect(bucket.admit('REACTION', start + 499.875)).toBe(false);
    expect(bucket.admit('REACTION', start + 500)).toBe(true);
  });

  it('spends neither bucket when the other is short at a fractional timestamp', () => {
    const bucket = new SocialAdmission(start);
    expect(bucket.admit('CHAT', start)).toBe(true);
    expect(bucket.admit('CHAT', start)).toBe(true);
    expect(bucket.admit('CHAT', start + 0.125)).toBe(false);
    expect(bucket.admit('REACTION', start + 0.125)).toBe(true);
    expect(bucket.admit('REACTION', start + 0.125)).toBe(false);
    expect(bucket.admit('REACTION', start + 500)).toBe(true);
    expect(bucket.admit('CHAT', start + 1000)).toBe(true);
  });
});

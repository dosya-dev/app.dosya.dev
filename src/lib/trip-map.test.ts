import { describe, it, expect } from 'vitest';
import { stopsBounds, MIN_SPAN_DEG } from './trip-map';

const stop = (latitude: number, longitude: number) => ({ key: `${latitude},${longitude}`, name: 'x', count: 1, latitude, longitude });

describe('stopsBounds', () => {
  it('wraps several stops, west-south then east-north', () => {
    expect(stopsBounds([stop(37.04, 27.43), stop(36.62, 29.12), stop(36.89, 30.71)])).toEqual([[27.43, 36.62], [30.71, 37.04]]);
  });

  it('opens a single stop to a box MIN_SPAN_DEG wide, centred on it', () => {
    const [[w, s], [e, n]] = stopsBounds([stop(41.01, 28.98)])!;
    expect(e - w).toBeCloseTo(MIN_SPAN_DEG);
    expect(n - s).toBeCloseTo(MIN_SPAN_DEG);
    expect((w + e) / 2).toBeCloseTo(28.98);
    expect((s + n) / 2).toBeCloseTo(41.01);
  });

  it('widens only the short side of two stops in a line', () => {
    const [[w, s], [e, n]] = stopsBounds([stop(40, 28), stop(40, 31)])!;
    expect([w, e]).toEqual([28, 31]);
    expect(n - s).toBeCloseTo(MIN_SPAN_DEG);
  });

  it('is null for no stops', () => {
    expect(stopsBounds([])).toBeNull();
  });
});

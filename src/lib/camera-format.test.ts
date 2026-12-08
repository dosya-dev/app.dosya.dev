import { describe, expect, it } from 'vitest';
import { cameraModel, dimensionsLine, exposureLine, oneDecimal, type CameraInfo } from './camera-format';

const cam = (p: Partial<CameraInfo> = {}): CameraInfo => ({
  width: null, height: null, make: null, model: null, lens: null,
  focal_length_mm: null, f_number: null, exposure_time: null, iso: null, ...p,
});

describe('camera formats', () => {
  it('oneDecimal drops a trailing .0', () => {
    expect(oneDecimal(6.86)).toBe('6.9');
    expect(oneDecimal(26)).toBe('26');
    expect(oneDecimal(1.78)).toBe('1.8');
    expect(oneDecimal(2)).toBe('2');
  });
  it('words the exposure line exactly', () => {
    expect(exposureLine(cam({ f_number: 1.78, exposure_time: '1/1200', iso: 64, focal_length_mm: 6.86 }))).toBe('ƒ/1.8 · 1/1200 s · ISO 64 · 6.9 mm');
    expect(exposureLine(cam({ f_number: 2, focal_length_mm: 26 }))).toBe('ƒ/2 · 26 mm');
    expect(exposureLine(cam())).toBeNull();
  });
  it('words dimensions with megapixels to one decimal', () => {
    expect(dimensionsLine(cam({ width: 4032, height: 3024 }))).toBe('4032 × 3024 · 12.2 MP');
    expect(dimensionsLine(cam({ width: 4032 }))).toBeNull();
  });
  it('does not repeat the make already in the model', () => {
    expect(cameraModel(cam({ make: 'Apple', model: 'iPhone 15 Pro' }))).toBe('Apple iPhone 15 Pro');
    expect(cameraModel(cam({ make: 'Canon', model: 'Canon EOS R5' }))).toBe('Canon EOS R5');
    expect(cameraModel(cam({ make: 'Sony' }))).toBe('Sony');
    expect(cameraModel(cam())).toBeNull();
  });
});

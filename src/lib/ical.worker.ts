/// <reference lib="webworker" />

import { calendarWindow, expandDates, parseIcal } from './ical.generated';

/**
 * Reads a .ics off the main thread. A Google Takeout calendar can be tens of
 * megabytes with years of repeating events, and expanding it can take a few
 * seconds; the viewer keeps its spinner moving meanwhile. Occurrences point at
 * their events, and structured clone keeps that sharing intact on the way back.
 */
self.onmessage = (e: MessageEvent<{ text: string; now: number }>) => {
  try {
    const cal = parseIcal(e.data.text);
    self.postMessage({ ok: true, cal, ...expandDates(cal, calendarWindow(cal, e.data.now)) });
  } catch {
    self.postMessage({ ok: false });
  }
};

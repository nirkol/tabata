/**
 * TEMPORARY: three alternative looks for the progress graphics of the Run screen (the workout
 * timeline at the top, the bar under the counter and the round / cycle dots in the panel),
 * opened from the "Bars 1 / 2 / 3" buttons in the top bar. The chosen one becomes the Run
 * screen's look and this file is removed.
 */
import type { Phase, Snapshot } from '../timer/engine';
import { formatClock, formatCountdown } from '../timer/format';
import { h } from './dom';

export type BarsStyle = 1 | 2 | 3;

export const BARS_STYLE_NAMES: Record<BarsStyle, string> = {
  1: 'Precision',
  2: 'Instrument',
  3: 'Broadcast',
};

export interface BarsParts {
  el: HTMLElement;
  timeline: HTMLElement;
  progress: HTMLElement;
  phases: readonly Phase[];
  totalMs: number;
}

/** Applies a style to the Run screen; returns the per-frame update of its extra elements. */
export function applyBarsStyle(style: BarsStyle, p: BarsParts): (s: Snapshot) => void {
  p.el.classList.add(`bars-v${style}`);
  const badge = h('span', { class: 'rv-badge', title: 'Temporary design preview' }, `Bars ${style} · ${BARS_STYLE_NAMES[style]}`);
  p.el.querySelector('.run-top-right')?.prepend(badge);

  if (style === 1) {
    // Precision: hairline bars; the period's elapsed and total time at the ends of its bar.
    const elapsed = h('span', { class: 'pb-label' });
    const total = h('span', { class: 'pb-label' });
    p.progress.after(h('div', { class: 'pb-labels' }, elapsed, total));
    return (s) => {
      const dur = s.phase ? s.phase.durationSec * 1000 : 0;
      elapsed.textContent = formatClock(s.status === 'done' ? 0 : Math.floor((dur - s.phaseRemainingMs) / 1000));
      total.textContent = formatClock(s.phase ? s.phase.durationSec : 0);
    };
  }

  if (style === 2) {
    // Instrument: the period as a row of second ticks that light up, like a gym clock.
    const ticks = h('div', { class: 'pb-ticks', 'aria-hidden': 'true' });
    p.progress.after(ticks);
    let builtFor = -2;
    let items: HTMLElement[] = [];
    let stepSec = 1;
    return (s) => {
      if (s.phaseIndex !== builtFor) {
        builtFor = s.phaseIndex;
        const sec = s.phase?.durationSec ?? 0;
        // One tick per second, or per 5 / 10 / 30 s for long periods (at most 60 ticks).
        stepSec = [1, 5, 10, 15, 30, 60].find((st) => sec / st <= 60) ?? 60;
        const n = Math.max(1, Math.ceil(sec / stepSec));
        items = Array.from({ length: n }, (_, i) => h('span', { class: 'pb-tick' + ((n - i) * stepSec <= 5 ? ' pb-tick-final' : '') }));
        ticks.replaceChildren(...items);
      }
      const dur = s.phase ? s.phase.durationSec * 1000 : 1;
      const lit = s.status === 'done' ? items.length : Math.floor(((dur - s.phaseRemainingMs) / 1000) / stepSec + 1e-6);
      items.forEach((t, i) => {
        t.classList.toggle('on', i < lit);
        t.classList.toggle('now', i === lit && s.status !== 'done');
      });
    };
  }

  // Broadcast: a time scale under the workout timeline, and elapsed / remaining under the bar.
  const totalSec = p.totalMs / 1000;
  const step = [30, 60, 120, 300, 600, 900, 1800].find((st) => totalSec / st <= 8) ?? 3600;
  const marks: HTMLElement[] = [];
  for (let t = 0; t <= totalSec + 0.001; t += step) {
    marks.push(h('span', { class: 'pb-scale-mark', style: `left:${(t / totalSec) * 100}%` }, formatClock(t)));
  }
  p.timeline.after(h('div', { class: 'pb-scale', 'aria-hidden': 'true' }, ...marks));
  const elapsed = h('span', { class: 'pb-label' });
  const remaining = h('span', { class: 'pb-label' });
  p.progress.after(h('div', { class: 'pb-labels' }, h('span', {}, h('span', { class: 'pb-cap' }, 'Elapsed '), elapsed), h('span', {}, h('span', { class: 'pb-cap' }, 'Remaining '), remaining)));
  return (s) => {
    const dur = s.phase ? s.phase.durationSec * 1000 : 0;
    elapsed.textContent = formatClock(s.status === 'done' ? 0 : Math.floor((dur - s.phaseRemainingMs) / 1000));
    remaining.textContent = formatCountdown(s.status === 'done' ? 0 : s.phaseRemainingMs);
  };
}

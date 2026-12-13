/**
 * TEMPORARY: three alternative looks for the progress graphics of the Run screen (the workout
 * timeline at the top, the bar under the counter and the round / cycle dots in the panel),
 * opened from the "Bars 1 / 2 / 3" buttons in the top bar. Same sizes as the current bars;
 * rounder ends, shaded and textured fills, and a nicer "now" indicator. The chosen one becomes
 * the Run screen's look and this file is removed.
 */
import { h } from './dom';

export type BarsStyle = 1 | 2 | 3;

export const BARS_STYLE_NAMES: Record<BarsStyle, string> = {
  1: 'Satin',
  2: 'Motion stripes',
  3: 'Glass',
};

/** Applies a style to the Run screen (the look is all in styles.css under .bars-vN). */
export function applyBarsStyle(style: BarsStyle, el: HTMLElement): void {
  el.classList.add(`bars-v${style}`);
  const badge = h('span', { class: 'rv-badge', title: 'Temporary design preview' }, `Bars ${style} · ${BARS_STYLE_NAMES[style]}`);
  el.querySelector('.run-top-right')?.prepend(badge);
}

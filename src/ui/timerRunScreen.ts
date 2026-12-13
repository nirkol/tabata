import { Countdown, countdownBeeps, timerStartCallDue, timerTenCallDue, timerVoiceCueTimes } from '../timers/countdown';
import { sayCue, scheduledVoiceCues } from '../platform/voice';
import { timerTitle, type PresetTimer } from '../timers/model';
import { formatCountdown } from '../timer/format';
import { isNative, setNativeKeepAwake, toggleFullscreen as platformToggleFullscreen } from '../platform/native';
import type { App, ClassContext, Screen } from './app';
import { classAdvance } from './classAdvance';
import { h } from './dom';

/** How often the screen refreshes when the tab is hidden (rAF doesn't run then). */
const BACKGROUND_TICK_MS = 250;
/** In a class, the next item starts this long after a timer ends. */
const CLASS_NEXT_DELAY_SEC = 5;

/** The Timer view (SPEC §5b): a large countdown with the same ring as the Run screen. */
export function timerRunScreen(app: App, timer: PresetTimer, ctx?: ClassContext): Screen {
  const cls = ctx ? classAdvance(ctx, CLASS_NEXT_DELAY_SEC, app.speed) : null;
  const countdown = new Countdown(timer.durationSec, () => performance.now(), app.speed);
  const beeps = countdownBeeps(timer.durationSec);
  // Mac app: "Start!" and "Ten!" play on the audio clock with the beeps (see runScreen).
  const voice = scheduledVoiceCues(app.beeper, timerVoiceCueTimes(timer.durationSec, { start: app.settings.startCall, ten: app.settings.tenCall }));
  const title = timerTitle(timer);

  // --- Elements (same layout and classes as the Run screen) ---
  const phaseLabel = h('div', { class: 'run-phase', 'data-testid': 'run-phase' });
  const digits = h('div', { class: 'run-digits', 'data-testid': 'run-digits' });
  // The counter with the same progress bar under it as the routine Run screen (fills left to right).
  const counter = h('div', { class: 'run-counter' }, digits);
  const progressFill = h('div', { class: 'run-progress-fill', 'data-testid': 'run-progress' });
  const progress = h('div', { class: 'run-progress', 'aria-hidden': 'true' }, progressFill);
  const stage = h('div', { class: 'run-stage' }, phaseLabel, counter, progress, cls?.line);

  const pauseBtn = h('button', { type: 'button', class: 'btn btn-run btn-primary', 'data-testid': 'pause', onclick: () => togglePause() }, 'PAUSE');
  const startOverBtn = h('button', { type: 'button', class: 'btn btn-run btn-primary', 'data-testid': 'start-over', hidden: true, onclick: () => app.startTimer(timer.id) }, '↻ Start over');
  const stopBtn = h('button', { type: 'button', class: 'btn btn-run', 'data-testid': 'stop', onclick: () => requestStop() }, '■ STOP');
  const muteBtn = h('button', { type: 'button', class: 'btn btn-icon', 'data-testid': 'run-mute', onclick: () => toggleMute() });
  const slider = h('input', { type: 'range', class: 'run-volume', min: 0, max: 100, step: 5, 'aria-label': 'Volume', 'data-testid': 'run-volume' });
  slider.value = String(Math.round(app.settings.volume * 100));
  const volumeValue = h('span', { class: 'run-volume-value', 'data-testid': 'run-volume-value' });
  slider.addEventListener('input', () => {
    const v = Number(slider.value) / 100;
    app.updateSettings(v > 0 && app.settings.muted ? { volume: v, muted: false } : { volume: v });
    render();
  });
  const fullscreenBtn = h('button', { type: 'button', class: 'btn btn-icon', title: 'Fullscreen (F)', 'aria-label': 'Toggle fullscreen', onclick: () => toggleFullscreen() }, '⛶');

  const el = h(
    'section',
    { class: 'run-screen timer-run phase-work', 'data-testid': 'timer-run-screen' },
    h(
      'div',
      { class: 'run-top' },
      h('div', { class: 'run-top-left' }, h('div', { class: 'run-name' }, 'Timer: ', h('span', { 'data-testid': 'timer-run-name' }, title))),
      app.speed !== 1 ? h('div', { class: 'speed-badge' }, `×${app.speed} speed (dev)`) : null,
      h('div', { class: 'run-top-right' }, fullscreenBtn),
    ),
    stage,
    h(
      'div',
      { class: 'run-bottom' },
      h('div', { class: 'run-bottom-side' }),
      h('div', { class: 'run-controls' }, pauseBtn, startOverBtn, cls?.nextBtn, stopBtn),
      h(
        'div',
        { class: 'run-bottom-side run-bottom-right' },
        h(
          'div',
          { class: 'run-volume-group', 'data-testid': 'run-volume-group' },
          muteBtn,
          h('div', { class: 'run-volume-stack' }, h('label', { class: 'run-volume-item' }, h('span', { class: 'run-volume-label' }, 'Volume'), slider, volumeValue)),
        ),
      ),
    ),
  );

  // In a class: the class progress band takes the top 10% of the screen.
  if (cls) {
    el.prepend(cls.band);
    el.classList.add('in-class');
  }

  // --- Rendering ---
  let lastDigitsText = '';
  let lastStatus = '';
  let startCalled = false;
  let tenCalled = false;

  function render(): void {
    const status = countdown.getStatus();
    const elapsed = countdown.elapsedMs();
    cls?.setProgress(elapsed / (timer.durationSec * 1000));
    app.beeper.sync(elapsed);
    // Voice cues, as in a workout: "Start!" when the timer starts, "Ten!" 10 s before the end.
    if (timerStartCallDue(countdown, startCalled)) {
      startCalled = true;
      if (app.settings.startCall && !app.settings.muted && !voice.covers.has('start')) sayCue('start', app.settings.volume);
    }
    if (timerTenCallDue(countdown, tenCalled)) {
      tenCalled = true;
      if (app.settings.tenCall && !app.settings.muted && !voice.covers.has('ten')) sayCue('ten', app.settings.volume);
    }
    const done = status === 'done';
    const text = done ? '0:00' : formatCountdown(countdown.remainingMs());
    if (text !== digits.textContent) digits.textContent = text;
    if (text.length !== lastDigitsText.length) {
      lastDigitsText = text;
      fit();
    }
    phaseLabel.textContent = done ? "TIME'S UP" : 'TIMER';
    progressFill.style.width = `${done ? 100 : (1 - countdown.fractionRemaining()) * 100}%`;
    el.classList.toggle('paused', status === 'paused');
    el.classList.toggle('done', done);
    muteBtn.textContent = app.settings.muted ? '🔇' : '🔊';
    muteBtn.setAttribute('aria-label', app.settings.muted ? 'Unmute' : 'Mute');
    volumeValue.textContent = `${Math.round(app.settings.volume * 100)}%`;
    slider.classList.toggle('muted', app.settings.muted);

    if (status !== lastStatus) {
      lastStatus = status;
      if (done) {
        pauseBtn.hidden = true;
        startOverBtn.hidden = !!cls;
        stopBtn.textContent = cls ? '← Back to class' : '← Back to timers';
        cls?.finished();
        if (cls) requestAnimationFrame(() => fit());
        void releaseWakeLock();
        app.setFullWindow(true);
      } else {
        pauseBtn.textContent = status === 'paused' ? '▶ RESUME' : 'PAUSE';
        // Paused: the top bar comes back, so the user can switch to other pages and return later.
        app.setFullWindow(status !== 'paused');
        requestAnimationFrame(() => fit());
      }
    }
    document.title = done ? "TIME'S UP – yFit Workout Timer" : `${text} ${title}${status === 'paused' ? ' (paused)' : ''} – yFit Workout Timer`;
  }

  /** Sizes the digits (setting = % of window height) and caps them to the available space. */
  function fit(): void {
    const target = (app.settings.digitSizePct / 100) * window.innerHeight;
    digits.style.fontSize = `${target}px`;
    const pad = 24;
    const maxW = stage.clientWidth - pad;
    // Everything else in the counter area (label, progress bar, class line) takes room too.
    let others = 0;
    for (const child of stage.children) if (child !== counter) others += (child as HTMLElement).offsetHeight;
    const maxH = stage.clientHeight - pad - others;
    if (maxW > 0 && maxH > 0) {
      const scale = Math.min(1, maxW / digits.scrollWidth, maxH / digits.offsetHeight);
      if (scale < 1) digits.style.fontSize = `${Math.floor(target * scale)}px`;
    }
  }

  // --- Loop: rAF while visible, an interval in the background; only while the screen is shown ---
  let raf = 0;
  let bgTimer: ReturnType<typeof setInterval> | undefined;
  let attached = false;
  const frame = () => {
    if (!attached) return;
    render();
    raf = requestAnimationFrame(frame);
  };
  function attach(): void {
    if (attached) return;
    attached = true;
    bgTimer = setInterval(() => {
      if (document.hidden) render();
    }, BACKGROUND_TICK_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('resize', onResize);
    raf = requestAnimationFrame(() => {
      fit();
      frame();
    });
  }
  function detach(): void {
    if (!attached) return;
    attached = false;
    cancelAnimationFrame(raf);
    clearInterval(bgTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('resize', onResize);
  }
  /** Set by Stop / Back: the timer is over and must not be kept when the screen is left. */
  let ended = false;

  // --- Controls ---
  function togglePause(): void {
    const status = countdown.getStatus();
    if (status === 'running') {
      countdown.pause();
      app.beeper.cancel();
    } else if (status === 'paused') {
      app.beeper.unlock();
      countdown.resume();
      app.beeper.startRun(beeps, countdown.elapsedMs(), countdown.speed, voice.clips);
      void requestWakeLock();
    }
    render();
  }

  /** Stop: no confirmation. */
  function requestStop(): void {
    const status = countdown.getStatus();
    if (status === 'done') return leave();
    if (ctx) {
      // In a class, Stop keeps the timer paused and opens the class page; Continue class resumes it.
      if (status === 'running') togglePause();
      ctx.back();
      return;
    }
    leave();
  }

  function leave(): void {
    ended = true;
    cls?.cancel();
    if (ctx) ctx.back();
    else app.go({ name: 'timers' });
  }

  function toggleMute(): void {
    app.updateSettings({ muted: !app.settings.muted });
    render();
  }

  function toggleFullscreen(): void {
    void platformToggleFullscreen().catch(() => undefined);
  }

  // --- Keep the screen awake while the timer runs ---
  let wakeLock: WakeLockSentinel | null = null;
  let nativeAwake = false;
  async function requestWakeLock(): Promise<void> {
    if (countdown.getStatus() === 'done') return;
    if (isNative()) {
      if (!nativeAwake) nativeAwake = await setNativeKeepAwake(true);
      return;
    }
    try {
      if ('wakeLock' in navigator && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => (wakeLock = null));
      }
    } catch {
      // Not supported or not allowed; the timer still works.
    }
  }
  async function releaseWakeLock(): Promise<void> {
    if (nativeAwake) {
      nativeAwake = false;
      await setNativeKeepAwake(false);
    }
    const lock = wakeLock;
    wakeLock = null;
    await lock?.release().catch(() => undefined);
  }
  const onVisibility = () => {
    render();
    if (!document.hidden) void requestWakeLock();
  };
  const onResize = () => fit();

  // --- Start (inside the Start click, so audio is unlocked) ---
  countdown.start();
  app.beeper.startRun(beeps, 0, countdown.speed, voice.clips);
  void requestWakeLock();
  attach();
  render();

  return {
    el,
    fullWindow: true,
    session: ctx ? 'class' : 'timer',
    play() {
      if (countdown.getStatus() === 'paused') togglePause();
    },
    keepAlive: () => !ended && countdown.getStatus() === 'paused',
    hide() {
      detach();
      void releaseWakeLock();
    },
    show() {
      lastStatus = '';
      render();
      attach();
    },
    onKey(e) {
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        togglePause();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        requestStop();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'Enter' && countdown.getStatus() === 'done') {
        e.preventDefault();
        if (cls && ctx?.next) cls.nextBtn.click();
        else leave();
      }
    },
    destroy() {
      cls?.cancel();
      detach();
      countdown.stop();
      app.beeper.cancel();
      void releaseWakeLock();
      if (document.fullscreenElement) void document.exitFullscreen?.();
    },
  };
}

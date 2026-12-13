import { describe, expect, it } from 'vitest';
import { BEEP_STYLES, Beeper, LATE_SKIP_SEC, SCHEDULE_AHEAD_MS, VISIBLE_AHEAD_MS, type AudioContextLike } from './beeper';
import { beepSchedule, buildPhases } from '../timer/engine';

/** Records every oscillator the beeper starts/stops on a fake audio clock. */
function fakeContext() {
  const started: { freq: number; start: number; stop: number; cancelled: boolean; wave: string }[] = [];
  const ctx = {
    currentTime: 100,
    state: 'running',
    destination: {} as AudioNode,
    resume: async () => undefined,
    createGain() {
      return {
        gain: { value: 1, setValueAtTime(v: number) { this.value = v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        disconnect() {},
      } as unknown as GainNode;
    },
    createOscillator() {
      const rec = { freq: 0, start: NaN, stop: NaN, cancelled: false, wave: '' };
      let startCalled = false;
      return {
        set type(w: string) {
          rec.wave = w;
        },
        frequency: { setValueAtTime: (f: number) => (rec.freq = f), exponentialRampToValueAtTime() {} },
        connect() {},
        disconnect() {},
        onended: null,
        start(t: number) {
          rec.start = t;
          startCalled = true;
          started.push(rec);
        },
        stop(t?: number) {
          if (t === undefined && startCalled) rec.cancelled = true;
          else rec.stop = t!;
        },
      } as unknown as OscillatorNode;
    },
  };
  return { ctx: ctx as AudioContextLike & { currentTime: number }, started };
}

/** Distinct start times, i.e. one entry per beep however many oscillators it uses. */
function uniqueStarts(list: { start: number }[]): number[] {
  return [...new Set(list.map((o) => +o.start.toFixed(6)))].sort((a, b) => a - b);
}

const routine = { workSec: 20, restSec: 10, intervals: 2, sets: 1, setRestSec: 60 }; // G5 W20 R10 W20 = 55 s

/**
 * A beeper on a fixed screen clock with the window hidden, so the whole schedule is handed to the
 * audio clock at once (as in a background tab): offsets can be checked against the fake audio clock.
 */
const farAhead = (ctx: AudioContextLike) => new Beeper(() => ctx, () => 0, () => true);

describe('Beeper', () => {
  it('schedules every beep on the audio clock at the right offsets', () => {
    const { ctx, started } = fakeContext();
    const b = farAhead(ctx);
    const beeps = beepSchedule(buildPhases(routine));
    b.startRun(beeps, 0, 1);
    // 4 phases × (4 short + 1 end) = 20 beeps, but the finish sound is 3 strikes → 22 distinct start times
    // (work tones mix several oscillators that start together).
    const strikes = uniqueStarts(started);
    expect(strikes).toHaveLength(22);
    expect(strikes.slice(0, 5)).toEqual([101, 102, 103, 104, 105]);
    // short vs long: different length
    expect(started[0].stop - started[0].start).toBeCloseTo(0.15);
    expect(started[4].stop - started[4].start).toBeCloseTo(0.6);
    // finish: three long beeps starting at the end of the run (t = 100 + 55)
    expect(strikes.slice(-3)).toEqual([155, 155.85, 156.7]);
  });

  it('cancels scheduled beeps on pause and reschedules from the resume point', () => {
    const { ctx, started } = fakeContext();
    const b = farAhead(ctx);
    const beeps = beepSchedule(buildPhases(routine));
    b.startRun(beeps, 0, 1);
    b.cancel();
    expect(started.every((o) => o.cancelled)).toBe(true);

    // Resume 30 s later on the audio clock, at run time 3.5 s (inside Get Ready).
    ctx.currentTime = 130;
    const before = started.length;
    b.startRun(beeps, 3500, 1);
    const resumed = started.slice(before);
    // Remaining in Get Ready: short at 4 s and the long at 5 s → 0.5 s and 1.5 s after resume.
    expect(resumed[0].start).toBeCloseTo(130.5);
    expect(resumed[1].start).toBeCloseTo(131.5);
    expect(uniqueStarts(resumed)).toHaveLength(22 - 3);
  });

  it('scales offsets with the speed flag', () => {
    const { ctx, started } = fakeContext();
    const b = farAhead(ctx);
    b.startRun(beepSchedule(buildPhases(routine)), 0, 10);
    expect(started[0].start).toBeCloseTo(100.1);
  });

  it('only schedules beeps inside the look-ahead window, and sync() adds the rest', () => {
    const { ctx, started } = fakeContext();
    const b = farAhead(ctx);
    const long = { workSec: 600, restSec: 180, intervals: 20, sets: 10, setRestSec: 300 };
    const beeps = beepSchedule(buildPhases(long));
    b.startRun(beeps, 0, 1);
    const first = started.length;
    expect(first).toBeLessThan(beeps.length);
    expect(Math.max(...started.map((o) => o.start)) - 100).toBeLessThanOrEqual(SCHEDULE_AHEAD_MS / 1000);
    b.sync(SCHEDULE_AHEAD_MS); // 10 min later
    expect(started.length).toBeGreaterThan(first);
    // No beep is scheduled twice.
    const keys = started.map((o) => `${o.start}/${o.freq}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('volume 0 and mute are silent; work and rest volumes are separate', () => {
    const { ctx } = fakeContext();
    const b = farAhead(ctx);
    b.setVolume('work', 0.7);
    b.setVolume('rest', 0.4);
    expect(b.outputGain('work')).toBe(0.7);
    expect(b.outputGain('rest')).toBe(0.4);
    b.setVolume('work', 0);
    expect(b.outputGain('work')).toBe(0);
    expect(b.outputGain('rest')).toBe(0.4);
    b.setVolume('work', 0.5);
    b.setMuted(true);
    expect(b.outputGain('work')).toBe(0);
    expect(b.outputGain('rest')).toBe(0);
    b.setMuted(false);
    expect(b.outputGain('work')).toBe(0.5);
  });

  it('plays the selected style for each of work and rest', () => {
    const firstFreqs = (style: (typeof BEEP_STYLES)[number]) => {
      const { ctx, started } = fakeContext();
      const b = farAhead(ctx);
      b.setStyle('work', style);
      b.setStyle('rest', style);
      b.test('work');
      return started.map((o) => o.freq).join(',');
    };
    // All five styles sound different.
    const all = BEEP_STYLES.map(firstFreqs);
    expect(new Set(all).size).toBe(5);

    const { ctx, started } = fakeContext();
    const b = farAhead(ctx);
    b.setStyle('rest', 'low');
    b.startRun(beepSchedule(buildPhases(routine)), 0, 1);
    // Get Ready now uses the low beep; the work beeps keep the default bell.
    expect(started.filter((o) => o.start === 101)[0].freq).toBe(440);
    expect(started.filter((o) => o.start === 121)[0].freq).toBe(1250);
    expect(b.getStyle('work')).toBe('bell');
  });

  it('plays a four-note rising "ta-da" fanfare on the work volume', () => {
    const { ctx, started } = fakeContext();
    const b = farAhead(ctx);
    const ms = b.fanfare();
    expect(ms).toBeGreaterThan(400);
    const notes = uniqueStarts(started).map((t) => started.find((o) => +o.start.toFixed(6) === t)!.freq);
    expect(notes).toHaveLength(4);
    for (let i = 1; i < notes.length; i++) expect(notes[i]).toBeGreaterThan(notes[i - 1]);
  });

  it('uses a different sound for rest beeps than for work beeps', () => {
    const { ctx, started } = fakeContext();
    const b = farAhead(ctx);
    b.startRun(beepSchedule(buildPhases(routine)), 0, 1);
    // First 5 beeps are Get Ready (rest sound), the next 4 short ones end the first Work.
    const restShort = started.filter((o) => o.start === 101);
    const workShort = started.filter((o) => o.start === 121);
    const workBell = started.filter((o) => o.start === 125);
    expect(restShort).toHaveLength(1);
    expect(restShort[0].wave).toBe('triangle');
    // Work: a two-partial "tock" and a four-partial bell, no square-wave monitor beep.
    expect(workShort).toHaveLength(2);
    expect(workBell).toHaveLength(4);
    expect(started.some((o) => o.wave === 'square')).toBe(false);
    expect(workShort[0].freq).not.toBe(restShort[0].freq);
  });
});

describe('Beeper clips (Mac voice cues)', () => {
  function clipContext(decodeOk: boolean) {
    const sources: { offset: number; started: boolean }[] = [];
    const buffer = { sampleRate: 1000, getChannelData: () => new Float32Array([0, 0.001, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.4]) } as unknown as AudioBuffer;
    const ctx: AudioContextLike = {
      currentTime: 5,
      state: 'running',
      destination: {} as AudioNode,
      resume: async () => undefined,
      createGain: () => ({ gain: { setValueAtTime() {} }, connect() {} }) as unknown as GainNode,
      createOscillator: () => ({}) as OscillatorNode,
      createBufferSource: () => {
        const rec = { offset: NaN, started: false };
        sources.push(rec);
        return { buffer: null, connect() {}, start: (_t: number, offset: number) => Object.assign(rec, { offset, started: true }) } as unknown as AudioBufferSourceNode;
      },
      decodeAudioData: (_d, ok, err) => (decodeOk ? ok(buffer) : err?.(new Error('bad'))),
    };
    return { ctx, sources };
  }

  it('decodes a clip after unlock and plays it, skipping the leading silence', async () => {
    const { ctx, sources } = clipContext(true);
    const b = new Beeper(() => ctx);
    expect(b.playClip('cue-start')).toBe(false); // no such clip yet
    b.addClip('cue-start', new ArrayBuffer(100));
    expect(b.playClip('cue-start')).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(sources).toHaveLength(1);
    expect(sources[0].started).toBe(true);
    expect(sources[0].offset).toBeCloseTo(0.01); // 20 silent samples at 1 kHz, minus 10 ms
  });

  it('calls the fallback when a clip cannot be decoded', async () => {
    const { ctx, sources } = clipContext(false);
    const b = new Beeper(() => ctx);
    b.addClip('cue-ten', new ArrayBuffer(100));
    let fellBack = false;
    expect(b.playClip('cue-ten', () => (fellBack = true))).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(fellBack).toBe(true);
    expect(sources).toHaveLength(0);
  });
});

describe('Beeper timing against the screen clock (Mac app sync)', () => {
  /** A fake context plus a controllable screen clock (ms) and visibility. */
  function rig(extra: Partial<Record<'outputLatency' | 'baseLatency', number>> & { state?: string } = {}) {
    const { ctx, started } = fakeContext();
    const c = ctx as AudioContextLike & { currentTime: number; state: string; outputLatency?: number; baseLatency?: number; getOutputTimestamp?: () => AudioTimestamp };
    if (extra.state) c.state = extra.state;
    if (extra.outputLatency !== undefined) c.outputLatency = extra.outputLatency;
    if (extra.baseLatency !== undefined) c.baseLatency = extra.baseLatency;
    const clock = { now: 5000, hidden: false };
    const b = new Beeper(() => c, () => clock.now, () => clock.hidden);
    return { b, c, clock, started };
  }
  const beeps = beepSchedule(buildPhases(routine)); // first beep at 1 s, Get Ready ends at 5 s

  it('while visible, only the next 1.5 s are scheduled; later beeps are timed when they come up', () => {
    const { b, c, clock, started } = rig();
    b.startRun(beeps, 0, 1);
    expect(uniqueStarts(started)).toEqual([101]); // only the beep at 1 s
    // 2 s later on both clocks, the next ones are added at the right audio times.
    clock.now += 2000;
    c.currentTime += 2;
    b.sync(2000);
    expect(uniqueStarts(started)).toEqual([101, 102, 103]);
    expect(VISIBLE_AHEAD_MS).toBeLessThan(2000);
  });

  it('corrects drift between the audio clock and the screen clock', () => {
    const { b, c, clock, started } = rig();
    b.startRun(beeps, 0, 1);
    // The audio clock ran 80 ms slower than the screen clock over 3 s (or audio started late).
    clock.now += 3000;
    c.currentTime += 2.92;
    b.sync(3000);
    // The beep due at 4 s on screen (1 s from now) is put 1 s from the audio clock's *now*.
    const at4 = uniqueStarts(started).find((t) => t > 103);
    expect(at4).toBeCloseTo(103.92);
  });

  it('waits for audio to start before scheduling, so the start-up delay does not make beeps late', () => {
    const { b, c, clock, started } = rig({ state: 'suspended' });
    b.startRun(beeps, 0, 1);
    expect(started).toHaveLength(0);
    // Audio starts 300 ms later; its clock begins at 100 then.
    clock.now += 300;
    c.state = 'running';
    b.sync(300);
    // The 1 s beep is 0.7 s away on screen, so 0.7 s from the audio clock's now (not 1 s).
    expect(uniqueStarts(started)[0]).toBeCloseTo(100.7);
  });

  it('plays sounds early by the delay to the speakers (reported latency)', () => {
    const { b, started } = rig({ outputLatency: 0.2 });
    b.startRun(beeps, 0, 1);
    expect(uniqueStarts(started)[0]).toBeCloseTo(100.8);
  });

  it('uses the output timestamp (sound reaching the speakers) when the browser gives one', () => {
    const { b, c, started } = rig({ baseLatency: 0.01 });
    // The sample at audio time 100.0 reaches the speakers at screen time 5250 (250 ms output delay).
    c.getOutputTimestamp = () => ({ contextTime: 100, performanceTime: 5250 });
    b.startRun(beeps, 0, 1);
    // Heard at screen time 6000 → audio time 100 + (6000 - 5250) / 1000.
    expect(uniqueStarts(started)[0]).toBeCloseTo(100.75);
  });

  it('skips countdown beeps that are already too late, but still plays the finish', () => {
    const { b, c, clock, started } = rig({ state: 'suspended' });
    const list = [
      { atMs: 1000, kind: 'short' as const, sound: 'rest' as const },
      { atMs: 2000, kind: 'finish' as const, sound: 'work' as const },
    ];
    b.startRun(list, 0, 1);
    // Audio only starts 2.7 s later: the short beep is 1.7 s late (skipped), the finish 0.7 s
    // late (more than LATE_SKIP_SEC, but it still plays, right away).
    expect(LATE_SKIP_SEC).toBeLessThan(0.7);
    clock.now += 2700;
    c.state = 'running';
    b.sync(2700);
    expect(started.filter((o) => o.freq === 587)).toHaveLength(0); // no soft short beep
    expect(uniqueStarts(started)[0]).toBeCloseTo(100); // finish starts now
    expect(uniqueStarts(started)).toHaveLength(3); // three strikes
  });
});

describe('Scheduled voice cues (Mac app)', () => {
  function clipRig() {
    const sources: { when: number; offset: number; stopped: boolean }[] = [];
    const buffer = { sampleRate: 1000, getChannelData: () => new Float32Array([0.5]) } as unknown as AudioBuffer;
    const { ctx } = fakeContext();
    const c = Object.assign(ctx, {
      createBufferSource: () => {
        const rec = { when: NaN, offset: NaN, stopped: false };
        sources.push(rec);
        return {
          buffer: null,
          connect() {},
          disconnect() {},
          onended: null,
          start: (t: number, offset: number) => Object.assign(rec, { when: t, offset }),
          stop: () => (rec.stopped = true),
        } as unknown as AudioBufferSourceNode;
      },
      decodeAudioData: (_d: ArrayBuffer, ok: (b: AudioBuffer) => void) => ok(buffer),
    });
    const b = new Beeper(() => c, () => 0, () => true);
    return { b, c, sources };
  }

  it('plays "Start!" and "Ten!" on the audio clock at their points of the run, like the beeps', async () => {
    const { b, sources } = clipRig();
    b.addClip('cue-start', new ArrayBuffer(10));
    b.addClip('cue-ten', new ArrayBuffer(10));
    b.unlock();
    await new Promise((r) => setTimeout(r, 0));
    expect(b.clipReady('cue-start')).toBe(true);
    b.startRun(beepSchedule(buildPhases(routine)), 0, 1, [
      { atMs: 5000, clip: 'cue-start' },
      { atMs: 15000, clip: 'cue-ten' },
    ]);
    expect(sources.map((x) => x.when)).toEqual([105, 115]);
    // Pause stops them.
    b.cancel();
    expect(sources.every((x) => x.stopped)).toBe(true);
  });

  it('a clip that is not decoded yet is not scheduled', () => {
    const { b } = clipRig();
    b.addClip('cue-start', new ArrayBuffer(10));
    expect(b.clipReady('cue-start')).toBe(false);
  });
});

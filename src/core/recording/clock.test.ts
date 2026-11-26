import { describe, expect, it } from 'vitest';
import { RecordingClock } from './clock';

function fakeClock() {
  let now = 1_000_000;
  const clock = new RecordingClock(() => now);
  return { clock, advance: (us: number) => (now += us) };
}

describe('RecordingClock', () => {
  it('conta o tempo decorrido desde o start', () => {
    const { clock, advance } = fakeClock();
    expect(clock.elapsedUs()).toBe(0);
    clock.start();
    advance(500_000);
    expect(clock.elapsedUs()).toBe(500_000);
  });

  it('congela durante a pausa e desconta o tempo pausado', () => {
    const { clock, advance } = fakeClock();
    clock.start();
    advance(1_000_000);
    clock.pause();
    advance(5_000_000);
    expect(clock.elapsedUs()).toBe(1_000_000);
    clock.resume();
    advance(250_000);
    expect(clock.elapsedUs()).toBe(1_250_000);
  });

  it('acumula várias pausas', () => {
    const { clock, advance } = fakeClock();
    clock.start();
    for (let i = 0; i < 5; i++) {
      advance(1_000_000);
      clock.pause();
      advance(3_000_000);
      clock.resume();
    }
    advance(1_000_000);
    expect(clock.elapsedUs()).toBe(6_000_000);
  });

  it('ignora pause/resume redundantes', () => {
    const { clock, advance } = fakeClock();
    clock.start();
    clock.resume();
    advance(100);
    clock.pause();
    clock.pause();
    advance(100);
    clock.resume();
    expect(clock.elapsedUs()).toBe(100);
  });

  it('congela no stop, inclusive se estava pausado', () => {
    const { clock, advance } = fakeClock();
    clock.start();
    advance(2_000);
    clock.pause();
    advance(9_000);
    clock.stop();
    advance(9_000);
    expect(clock.elapsedUs()).toBe(2_000);
    expect(clock.state).toBe('stopped');
  });

  it('timestamps de chegada anteriores à pausa continuam válidos', () => {
    const { clock, advance } = fakeClock();
    clock.start();
    advance(1_000);
    const arrival = 1_000_000 + 900;
    clock.pause();
    expect(clock.elapsedUs(arrival)).toBe(900);
  });
});

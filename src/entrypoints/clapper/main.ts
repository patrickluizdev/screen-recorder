/**
 * Claquete para o spike S6: a cada 2 s, bipe de 1 kHz (100 ms) + tela branca, alinhados
 * pelo relógio de saída do AudioContext (getOutputTimestamp), não pelo relógio de agendamento.
 */
const PERIOD = 2;
const PULSE = 0.1;
const LOOKAHEAD = 0.5;

const flash = document.getElementById('flash')!;
const hud = document.getElementById('hud')!;
const btn = document.getElementById('start') as HTMLButtonElement;

btn.onclick = () => {
  btn.remove();
  const ctx = new AudioContext();
  const first = ctx.currentTime + 1;
  const beeps: number[] = [];
  let nextBeep = first;

  setInterval(() => {
    while (nextBeep < ctx.currentTime + LOOKAHEAD) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 1000;
      gain.gain.value = 0.5;
      osc.connect(gain).connect(ctx.destination);
      osc.start(nextBeep);
      osc.stop(nextBeep + PULSE);
      beeps.push(nextBeep);
      nextBeep += PERIOD;
    }
  }, 100);

  const frame = (now: number) => {
    const ts = ctx.getOutputTimestamp();
    const audible =
      ts.contextTime !== undefined && ts.performanceTime !== undefined
        ? ts.contextTime + (now - ts.performanceTime) / 1000
        : ctx.currentTime - (ctx.outputLatency || 0);
    const on = beeps.some((b) => audible >= b && audible < b + PULSE);
    flash.style.display = on ? 'block' : 'none';
    const n = Math.max(0, Math.floor((audible - first) / PERIOD) + 1);
    hud.textContent = `bipe #${n} · ${Math.max(0, audible - first).toFixed(1)} s · latência saída ${(ctx.outputLatency * 1000).toFixed(0)} ms`;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};

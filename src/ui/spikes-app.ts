/**
 * UI de spikes (Fase 0), compartilhada entre a extensão e o app web.
 * Gravação, permissões, codecs, biblioteca OPFS (recuperação S4) e análise de sincronismo (S6).
 */
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { analyzeSync } from '@/core/analysis/sync-analyzer';
import type { RecOptions, RecState, RecStats } from '@/core/recording/protocol';
import { deleteRecording, listRecordings } from '@/core/storage/opfs';
import type { RecorderController } from './controllers';
import './spikes.css';

const TEMPLATE = (kind: 'extension' | 'web') => `
<header>
  <h1>Video Play · ${kind === 'web' ? 'App web' : 'Extensão'} <small>Fase 0 — spikes</small></h1>
  <p class="muted">${
    kind === 'web'
      ? 'Rodando como página comum: <b>mantenha esta aba aberta</b> durante a gravação e não grave esta própria aba. Atalhos (Alt+Shift+R/P/S) só funcionam com esta aba em foco.'
      : 'Valide S1–S6 neste Chrome. Atalhos globais: Alt+Shift+R gravar/parar · Alt+Shift+P pausar · Alt+Shift+S trocar fonte (chrome://extensions/shortcuts).'
  }</p>
</header>
<main>
  <section>
    <h2>Gravação <small>S1 · S2 · S5</small></h2>
    <div class="row">
      <label><input type="checkbox" id="opt-mic" checked /> Microfone</label>
      <label title="Reproduz o áudio capturado (use só se a aba gravada ficar muda)"><input type="checkbox" id="opt-monitor" /> Monitorar áudio capturado</label>
    </div>
    <div class="row">
      <button id="btn-start" class="primary">● Gravar</button>
      <button id="btn-pause">❚❚ Pausar</button>
      <button id="btn-resume">▶ Continuar</button>
      <button id="btn-switch">⇄ Trocar fonte</button>
      <button id="btn-stop" class="danger">■ Parar</button>
      <span id="state" class="pill">idle</span>
    </div>
    <table id="stats"></table>
  </section>

  <section>
    <h2>Microfone <small>S2</small></h2>
    <div class="row">
      <button id="btn-mic">Conceder microfone</button>
      <span id="mic-status" class="muted">—</span>
    </div>
  </section>

  <section>
    <h2>Codecs <small>S3</small></h2>
    <button id="btn-codecs">Verificar suporte</button>
    <table id="codecs"></table>
  </section>

  <section>
    <h2>Gravações (armazenamento local) <small>S4 · S6</small></h2>
    <div class="row">
      <button id="btn-refresh">Atualizar lista</button>
      <button id="btn-clapper">Abrir claquete (S6)</button>
      <span id="storage" class="muted"></span>
    </div>
    <table id="recordings"></table>
    <video id="player" controls hidden></video>
    <pre id="analysis" hidden></pre>
  </section>

  <section>
    <h2>Log</h2>
    <button id="btn-clear">Limpar</button>
    <ol id="log"></ol>
  </section>
</main>`;

export function mountSpikesApp(root: HTMLElement, ctl: RecorderController): void {
  root.innerHTML = TEMPLATE(ctl.kind);
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;

  // ---------------- log ----------------
  function log(level: 'info' | 'warn' | 'error', message: string): void {
    const li = document.createElement('li');
    li.className = level;
    li.textContent = `${new Date().toLocaleTimeString()} ${message}`;
    $('log').append(li);
    li.scrollIntoView({ block: 'nearest' });
  }
  $('btn-clear').onclick = () => ($('log').innerHTML = '');

  // ---------------- gravação ----------------
  const opts = (): RecOptions => ({
    mic: $<HTMLInputElement>('opt-mic').checked,
    monitor: $<HTMLInputElement>('opt-monitor').checked,
  });
  let state: RecState = 'idle';
  const actions = {
    start: () => ctl.start(opts()),
    pause: () => ctl.pause(),
    resume: () => ctl.resume(),
    switch: () => ctl.switchSource(),
    stop: () => ctl.stop(),
  };
  $('btn-start').onclick = actions.start;
  $('btn-pause').onclick = actions.pause;
  $('btn-resume').onclick = actions.resume;
  $('btn-switch').onclick = actions.switch;
  $('btn-stop').onclick = actions.stop;

  if (ctl.kind === 'web') {
    // Atalhos locais (a página precisa estar em foco). Teclas contam como gesto do usuário.
    window.addEventListener('keydown', (e) => {
      if (!e.altKey || !e.shiftKey) return;
      const k = e.key.toLowerCase();
      const active = state === 'recording' || state === 'paused';
      if (k === 'r') void (state === 'idle' ? actions.start() : active ? actions.stop() : undefined);
      else if (k === 'p') void (state === 'recording' ? actions.pause() : state === 'paused' ? actions.resume() : undefined);
      else if (k === 's' && active) void actions.switch();
      else return;
      e.preventDefault();
    });
  }

  function renderState(next: RecState, stats?: RecStats): void {
    state = next;
    const pill = $('state');
    pill.textContent = next;
    pill.className = `pill ${next}`;
    const active = next === 'recording' || next === 'paused';
    $<HTMLButtonElement>('btn-start').disabled = next !== 'idle';
    $<HTMLButtonElement>('btn-pause').disabled = next !== 'recording';
    $<HTMLButtonElement>('btn-resume').disabled = next !== 'paused';
    $<HTMLButtonElement>('btn-switch').disabled = !active;
    $<HTMLButtonElement>('btn-stop').disabled = !active;
    if (stats) renderStats(stats);
    if (ctl.kind === 'web') document.title = next === 'recording' ? `● ${fmtTime(stats?.elapsedMs ?? 0)} — Video Play` : 'Video Play';
  }

  function renderStats(s: RecStats): void {
    const rows: [string, string][] = [
      ['Gravação', s.recordingId],
      ['Tempo', fmtTime(s.elapsedMs)],
      ['Gravado em disco', fmtBytes(s.bytesWritten)],
      ['Fonte', `${s.sourceSize} · áudio sistema/aba: ${yes(s.hasSystemAudio)} · mic: ${yes(s.hasMic)}`],
      ['Codecs', `${s.videoCodec} | ${s.audioCodec}`],
      [
        'Frames',
        `${s.videoFrames} codificados (repetidos ${s.repeatedFrames}, encodes lentos ${s.slowEncodes}) · captura ${s.captureFrames}, descartados ${s.captureDiscarded}`,
      ],
      ['Áudio', `${s.audioBlocks} blocos · drift ${s.audioDriftMs} ms (máx ${s.audioMaxDriftMs}) · resyncs ${s.audioResyncs}`],
    ];
    $('stats').innerHTML = rows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('');
  }

  ctl.onEvent((ev) => {
    if (ev.type === 'state') {
      renderState(ev.state, ev.stats);
      if (ev.error) log('error', ev.error);
    } else if (ev.type === 'log') {
      log(ev.level, ev.message);
    } else if (ev.type === 'finished') {
      log('info', `gravação finalizada: ${ev.recordingId} (${fmtTime(ev.stats.elapsedMs)}, ${fmtBytes(ev.stats.bytesWritten)})`);
      void refresh();
    }
  });
  void ctl.getStatus().then((s) => renderState(s.state, s.stats));

  // ---------------- S2: microfone ----------------
  async function micStatus(): Promise<void> {
    try {
      const p = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      $('mic-status').textContent = `permissão: ${p.state}`;
    } catch {
      $('mic-status').textContent = 'permissão: desconhecida';
    }
  }
  $('btn-mic').onclick = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      log('info', `S2: microfone concedido (${s.getAudioTracks()[0]?.label})`);
      s.getTracks().forEach((t) => t.stop());
    } catch (e) {
      log('error', `S2: microfone negado — ${errMsg(e)}`);
    }
    void micStatus();
  };
  void micStatus();

  // ---------------- S3: codecs ----------------
  $('btn-codecs').onclick = async () => {
    const rows: string[] = [];
    const base = { width: 1920, height: 1080, bitrate: 4_000_000, framerate: 30 };
    const video: [string, VideoEncoderConfig][] = [
      ['H.264 High 4.0 · hardware', { ...base, codec: 'avc1.640028', hardwareAcceleration: 'prefer-hardware' }],
      ['H.264 High 4.0 · software', { ...base, codec: 'avc1.640028', hardwareAcceleration: 'prefer-software' }],
      ['H.264 High 4.0 · realtime', { ...base, codec: 'avc1.640028', latencyMode: 'realtime' }],
      ['H.264 Main 4.0 · hardware', { ...base, codec: 'avc1.4d0028', hardwareAcceleration: 'prefer-hardware' }],
      ['H.264 Baseline 3.1 720p · hardware', { ...base, width: 1280, height: 720, codec: 'avc1.42001f', hardwareAcceleration: 'prefer-hardware' }],
      ['VP9 · hardware', { ...base, codec: 'vp09.00.40.08', hardwareAcceleration: 'prefer-hardware' }],
      ['AV1 · hardware', { ...base, codec: 'av01.0.08M.08', hardwareAcceleration: 'prefer-hardware' }],
    ];
    for (const [name, cfg] of video) {
      rows.push(row(`Encode ${name}`, await VideoEncoder.isConfigSupported(cfg).then((r) => !!r.supported, () => false)));
    }
    const audio: [string, AudioEncoderConfig][] = [
      ['AAC-LC 48k estéreo', { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 }],
      ['Opus 48k estéreo', { codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 }],
    ];
    for (const [name, cfg] of audio) {
      rows.push(row(`Encode ${name}`, await AudioEncoder.isConfigSupported(cfg).then((r) => !!r.supported, () => false)));
    }
    rows.push(row('Decode H.264 (export)', await VideoDecoder.isConfigSupported({ codec: 'avc1.640028' }).then((r) => !!r.supported, () => false)));
    rows.push(
      row(
        'Decode AAC (export)',
        await AudioDecoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2 }).then((r) => !!r.supported, () => false),
      ),
    );
    $('codecs').innerHTML = rows.join('');
    log('info', 'S3: verificação de codecs concluída');
  };
  const row = (k: string, ok: boolean) => `<tr><th>${k}</th><td class="${ok ? 'ok' : 'bad'}">${ok ? 'suportado' : 'não suportado'}</td></tr>`;

  // ---------------- S4/S6: gravações ----------------
  async function refresh(): Promise<void> {
    const est = await navigator.storage.estimate();
    const persisted = await navigator.storage.persisted();
    $('storage').textContent = `uso ${fmtBytes(est.usage ?? 0)} de ${fmtBytes(est.quota ?? 0)} · persistente: ${yes(persisted)}`;

    const list = await listRecordings();
    const tbody = $('recordings');
    tbody.innerHTML = '<tr><th>ID</th><th>Estado</th><th>Tamanho</th><th>Duração (meta / arquivo)</th><th></th></tr>';
    for (const r of list) {
      const tr = document.createElement('tr');
      const st = r.meta?.state ?? '?';
      const recoverable = st !== 'done' && r.file;
      tr.innerHTML = `<td>${esc(r.id)}</td><td class="${st === 'done' ? 'ok' : 'bad'}">${esc(st)}${recoverable ? ' (recuperável?)' : ''}</td>
        <td>${r.file ? fmtBytes(r.file.size) : 'bloqueado'}</td><td class="dur">${fmtTime(r.meta?.durationMs ?? 0)} / …</td><td class="act"></td>`;
      const act = tr.querySelector('.act')!;
      if (r.file) {
        const file = r.file;
        act.append(
          button('▶', () => play(file)),
          button('⬇', () => download(file, `${r.id}.mp4`)),
          button('S6', () => analyze(file, r.id)),
        );
        void probe(file).then((d) => (tr.querySelector('.dur')!.textContent = `${fmtTime(r.meta?.durationMs ?? 0)} / ${d}`));
      }
      act.append(
        button('🗑', async () => {
          if (!confirm(`Apagar ${r.id}?`)) return;
          await deleteRecording(r.id);
          void refresh();
        }),
      );
      tbody.append(tr);
    }
  }

  async function probe(file: File): Promise<string> {
    try {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      return fmtTime((await input.computeDuration()) * 1000);
    } catch (e) {
      return `ilegível (${errMsg(e)})`;
    }
  }

  function play(file: File): void {
    const v = $<HTMLVideoElement>('player');
    if (v.src) URL.revokeObjectURL(v.src);
    v.src = URL.createObjectURL(file);
    v.hidden = false;
    void v.play();
  }

  function download(file: File, name: string): void {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  async function analyze(file: File, id: string): Promise<void> {
    const out = $('analysis');
    out.hidden = false;
    out.textContent = `Analisando ${id}…`;
    try {
      const r = await analyzeSync(file, (m) => (out.textContent = `Analisando ${id}… ${m}`));
      const verdict = r.spreadMs <= 33 ? 'OK (variação ≤ 1 frame)' : 'ATENÇÃO (variação > 1 frame)';
      out.textContent = [
        `S6 — ${id}  (${fmtTime(r.durationS * 1000)})`,
        `eventos: vídeo ${r.videoOnsets} · áudio ${r.audioOnsets} · pares ${r.pairs.length} (sem par: v${r.unmatchedVideo}/a${r.unmatchedAudio})`,
        `offset áudio−vídeo: primeiro ${r.firstMs.toFixed(1)} ms · último ${r.lastMs.toFixed(1)} ms · média ${r.meanMs.toFixed(1)} ms`,
        `variação (máx−mín): ${r.spreadMs.toFixed(1)} ms → ${verdict}`,
        `drift: ${r.driftMsPerMin.toFixed(2)} ms/min`,
        '',
        ...r.pairs.map((p) => `${fmtTime(p.videoS * 1000).padStart(8)}  ${p.offsetMs.toFixed(1).padStart(7)} ms`),
      ].join('\n');
      log('info', `S6: ${id} variação ${r.spreadMs.toFixed(1)} ms, drift ${r.driftMsPerMin.toFixed(2)} ms/min`);
    } catch (e) {
      out.textContent = `Falha: ${errMsg(e)}`;
    }
  }

  $('btn-refresh').onclick = () => void refresh();
  $('btn-clapper').onclick = () => ctl.openClapper();
  void navigator.storage.persist().then(() => refresh());
}

// ---------------- util ----------------
function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = onClick;
  return b;
}
function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${String(Math.floor(ms % 1000)).padStart(3, '0').slice(0, 1)}`;
}
function fmtBytes(n: number): string {
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
const yes = (b: boolean) => (b ? 'sim' : 'não');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * RecorderEngine: dono dos MediaStreams de uma gravação. Independe de chrome.* —
 * roda no offscreen document (extensão) ou direto numa página (app web).
 *
 * - Mixa áudio do sistema/aba + microfone num AudioContext (faixa única).
 * - Entrega VideoFrame/AudioData ao worker via MediaStreamTrackProcessor (streams transferíveis).
 * - Troca a fonte de vídeo sem interromper o arquivo; o áudio do sistema é mantido vivo
 *   quando a nova fonte não traz áudio próprio (ex.: janela no Windows).
 */
import {
  AUDIO_SAMPLE_RATE,
  type RecOptions,
  type RecState,
  type RecStats,
  type StatusEvent,
  type WorkerEvent,
  type WorkerRequest,
} from './protocol';

type Waiter<T> = { resolve: (v: T) => void; reject: (e: Error) => void };

export function describeStream(stream: MediaStream): string {
  const s = stream.getVideoTracks()[0]?.getSettings();
  return (
    `vídeo ${s?.width}x${s?.height}@${s?.frameRate ? Math.round(s.frameRate) : '?'}fps ` +
    `(${s?.displaySurface ?? 'surface?'}), áudio: ${stream.getAudioTracks().length ? 'sim' : 'não'}`
  );
}

export class RecorderEngine {
  state: RecState = 'idle';
  lastStats: RecStats | undefined;

  private worker: Worker | null = null;
  private audioCtx: AudioContext | null = null;
  private mixDest: MediaStreamAudioDestinationNode | null = null;
  private monitor = false;

  /** Stream que fornece o vídeo atual. */
  private videoStream: MediaStream | null = null;
  /** Stream que fornece o áudio do sistema/aba (pode ser um stream antigo mantido vivo). */
  private systemAudio: { stream: MediaStream; node: MediaStreamAudioSourceNode; gain: GainNode } | null = null;
  private micStream: MediaStream | null = null;

  /** Processador de vídeo atual + contadores acumulados das fontes anteriores. */
  private videoProcessor: MediaStreamTrackProcessor<VideoFrame> | null = null;
  private prevCapture = { total: 0, discarded: 0 };

  private startWaiter: Waiter<void> | null = null;
  private finalizeWaiter: Waiter<RecStats> | null = null;

  constructor(private readonly emit: (ev: StatusEvent) => void) {}

  // ---------------- API ----------------

  async start(recordingId: string, stream: MediaStream, opts: RecOptions): Promise<void> {
    if (this.state !== 'idle') {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error(`já existe uma gravação (${this.state})`);
    }
    this.setState('starting');
    this.monitor = opts.monitor;
    try {
      this.videoStream = stream;
      this.log('info', `captura OK: ${describeStream(stream)}`);
      this.watchVideoEnded(stream);

      if (opts.mic) {
        try {
          this.micStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
          this.log('info', `microfone OK: ${this.micStream.getAudioTracks()[0]?.label}`);
        } catch (e) {
          this.log('warn', `microfone indisponível (${errMsg(e)}). Conceda a permissão (S2).`);
        }
      }

      const ctx = new AudioContext({ sampleRate: AUDIO_SAMPLE_RATE, latencyHint: 'interactive' });
      this.audioCtx = ctx;
      if (ctx.state !== 'running') await ctx.resume().catch(() => undefined);
      this.log(ctx.state === 'running' ? 'info' : 'warn', `AudioContext: ${ctx.state} ${ctx.sampleRate}Hz`);
      const dest = ctx.createMediaStreamDestination();
      dest.channelCount = 2;
      this.mixDest = dest;
      // Silêncio constante garante uma faixa de áudio contínua mesmo sem fontes.
      const silence = ctx.createConstantSource();
      silence.offset.value = 0;
      silence.connect(dest);
      silence.start();

      this.attachSystemAudio(stream);
      if (this.micStream) ctx.createMediaStreamSource(this.micStream).connect(dest);

      const mixTrack = dest.stream.getAudioTracks()[0] as MediaStreamAudioTrack;
      const audio = new MediaStreamTrackProcessor({ track: mixTrack }).readable;
      const video = this.videoReadable(stream);

      const worker = new Worker(new URL('./recorder.worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onmessage = (ev: MessageEvent<WorkerEvent>) => this.onWorkerEvent(ev.data);
      worker.onerror = (ev) => this.log('error', `worker: ${ev.message}`);

      const started = new Promise<void>((resolve, reject) => (this.startWaiter = { resolve, reject }));
      worker.postMessage(
        {
          type: 'start',
          recordingId,
          video,
          audio,
          sourceSize: sizeOf(stream),
          hasSystemAudio: !!this.systemAudio,
          hasMic: !!this.micStream,
        } satisfies WorkerRequest,
        [video, audio] as unknown as Transferable[],
      );
      await started;
      this.setState('recording');
    } catch (e) {
      this.cleanup();
      this.setState('idle', errMsg(e));
      throw e;
    }
  }

  pause(): void {
    if (this.state !== 'recording') return;
    this.worker?.postMessage({ type: 'pause' } satisfies WorkerRequest);
    this.setState('paused');
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.worker?.postMessage({ type: 'resume' } satisfies WorkerRequest);
    this.setState('recording');
  }

  /** Troca a fonte de vídeo. Chame com a gravação pausada para não gravar a transição. */
  switchTo(next: MediaStream): void {
    const worker = this.worker;
    const prev = this.videoStream;
    if (!worker || !prev) {
      next.getTracks().forEach((t) => t.stop());
      throw new Error('nenhuma gravação ativa');
    }
    this.log('info', `nova fonte: ${describeStream(next)}`);

    if (next.getAudioTracks().length) {
      // Nova fonte traz áudio próprio (aba, ou tela com áudio do sistema): substitui.
      this.detachSystemAudio();
      this.videoStream = next;
      this.attachSystemAudio(next);
    } else {
      this.videoStream = next;
      if (this.systemAudio) this.log('info', 'nova fonte sem áudio — mantendo o áudio do sistema da fonte anterior');
    }

    // Encerra o vídeo da fonte anterior; mantém o stream vivo se ele ainda fornece o áudio.
    prev.getVideoTracks().forEach((t) => t.stop());
    if (this.systemAudio?.stream !== prev) prev.getAudioTracks().forEach((t) => t.stop());

    this.watchVideoEnded(next);
    const video = this.videoReadable(next);
    worker.postMessage(
      { type: 'swap-video', video, sourceSize: sizeOf(next), hasSystemAudio: !!this.systemAudio } satisfies WorkerRequest,
      [video] as unknown as Transferable[],
    );
  }

  async stop(): Promise<RecStats> {
    const worker = this.worker;
    if (!worker) throw new Error('nenhuma gravação ativa');
    this.setState('stopping');
    const done = new Promise<RecStats>((resolve, reject) => (this.finalizeWaiter = { resolve, reject }));
    worker.postMessage({ type: 'stop' } satisfies WorkerRequest);
    try {
      const stats = await done;
      this.emit({ target: 'status', type: 'finished', recordingId: stats.recordingId, stats });
      return stats;
    } finally {
      this.cleanup();
      this.setState('idle');
    }
  }

  // ---------------- internos ----------------

  private log(level: 'info' | 'warn' | 'error', message: string): void {
    console[level === 'info' ? 'log' : level](`[recorder] ${message}`);
    this.emit({ target: 'status', type: 'log', level, message });
  }

  private setState(next: RecState, error?: string): void {
    this.state = next;
    this.emit({ target: 'status', type: 'state', state: next, stats: this.lastStats, error });
  }

  private onWorkerEvent(ev: WorkerEvent): void {
    switch (ev.type) {
      case 'started':
        this.log('info', `encoders: vídeo=${ev.videoCodec} áudio=${ev.audioCodec}`);
        this.startWaiter?.resolve();
        this.startWaiter = null;
        break;
      case 'stats':
        this.lastStats = this.withCaptureCounters(ev.stats);
        this.emit({ target: 'status', type: 'state', state: this.state, stats: this.lastStats });
        break;
      case 'log':
        this.log(ev.level, `[worker] ${ev.message}`);
        break;
      case 'finalized':
        this.lastStats = this.withCaptureCounters(ev.stats);
        this.finalizeWaiter?.resolve(this.lastStats);
        this.finalizeWaiter = null;
        break;
      case 'error':
        this.log('error', `[worker] ${ev.message}`);
        this.startWaiter?.reject(new Error(ev.message));
        this.startWaiter = null;
        this.finalizeWaiter?.reject(new Error(ev.message));
        this.finalizeWaiter = null;
        break;
    }
  }

  private attachSystemAudio(stream: MediaStream): void {
    const track = stream.getAudioTracks()[0];
    if (!track || !this.audioCtx || !this.mixDest) return;
    const node = this.audioCtx.createMediaStreamSource(new MediaStream([track]));
    const gain = this.audioCtx.createGain();
    node.connect(gain).connect(this.mixDest);
    if (this.monitor) gain.connect(this.audioCtx.destination);
    this.systemAudio = { stream, node, gain };
  }

  private detachSystemAudio(): void {
    if (!this.systemAudio) return;
    this.systemAudio.node.disconnect();
    this.systemAudio.gain.disconnect();
    if (this.systemAudio.stream !== this.videoStream) this.systemAudio.stream.getTracks().forEach((t) => t.stop());
    this.systemAudio = null;
  }

  private watchVideoEnded(stream: MediaStream): void {
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (stream !== this.videoStream || this.state === 'idle' || this.state === 'stopping') return;
      this.log('warn', 'a fonte de vídeo foi encerrada (ex.: "Parar compartilhamento"). Gravação pausada — troque a fonte ou pare.');
      this.pause();
    });
  }

  private videoReadable(stream: MediaStream): ReadableStream<VideoFrame> {
    const track = stream.getVideoTracks()[0] as MediaStreamVideoTrack | undefined;
    if (!track) throw new Error('stream sem track de vídeo');
    if (this.videoProcessor) {
      this.prevCapture = {
        total: this.prevCapture.total + (this.videoProcessor.totalFrames ?? 0),
        discarded: this.prevCapture.discarded + (this.videoProcessor.discardedFrames ?? 0),
      };
    }
    this.videoProcessor = new MediaStreamTrackProcessor({ track, maxBufferSize: 2 });
    return this.videoProcessor.readable;
  }

  private withCaptureCounters(stats: RecStats): RecStats {
    return {
      ...stats,
      captureFrames: this.prevCapture.total + (this.videoProcessor?.totalFrames ?? 0),
      captureDiscarded: this.prevCapture.discarded + (this.videoProcessor?.discardedFrames ?? 0),
    };
  }

  private cleanup(): void {
    this.worker?.terminate();
    this.worker = null;
    this.detachSystemAudio();
    this.videoStream?.getTracks().forEach((t) => t.stop());
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.videoStream = null;
    this.micStream = null;
    void this.audioCtx?.close();
    this.audioCtx = null;
    this.mixDest = null;
    this.videoProcessor = null;
    this.prevCapture = { total: 0, discarded: 0 };
  }
}

function sizeOf(stream: MediaStream): string {
  const s = stream.getVideoTracks()[0]?.getSettings();
  return `${s?.width ?? '?'}x${s?.height ?? '?'}`;
}

const errMsg = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

/**
 * Worker de gravação.
 *
 * VideoFrame (fonte trocável) → compositor OffscreenCanvas 1920×1080 (letterbox)
 *   → VideoSampleSource (H.264) ┐
 * AudioData (mix do offscreen) → AudioSampleSource (AAC|Opus) ┴→ Output fMP4 → OPFS (SyncAccessHandle)
 *
 * Pausa: frames/áudio que chegam durante a pausa são descartados; o RecordingClock desconta o tempo
 * pausado. Resume força keyframe e re-ancora o áudio.
 */
import {
  AudioSample,
  AudioSampleSource,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  VideoSample,
  VideoSampleSource,
  canEncodeAudio,
  canEncodeVideo,
  type AudioCodec,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny';
import { AudioTimeline, MonotonicTimestamps } from './audio-timeline';
import { RecordingClock } from './clock';
import {
  AUDIO_BITRATE,
  AUDIO_SAMPLE_RATE,
  OUTPUT_FPS,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  VIDEO_BITRATE,
  type RecStats,
  type WorkerEvent,
  type WorkerRequest,
} from './protocol';
import { META_FILE, SOURCE_FILE, SyncFileWriter, recordingDir, type RecordingFileState, type RecordingMeta } from '../storage/opfs';

const FRAME_INTERVAL_US = 1e6 / OUTPUT_FPS;
const REPEAT_AFTER_US = 1_000_000;

const post = (msg: WorkerEvent) => (self as unknown as { postMessage(m: WorkerEvent): void }).postMessage(msg);
const log = (level: 'info' | 'warn' | 'error', message: string) => post({ type: 'log', level, message });
const nowUs = () => performance.now() * 1000;

/** Serializa operações assíncronas (ex.: encode do pump vs. frame repetido). */
class Lock {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.tail.then(fn);
    this.tail = p.catch(() => undefined);
    return p;
  }
  idle(): Promise<unknown> {
    return this.tail;
  }
}

class Session {
  readonly clock = new RecordingClock(nowUs);
  readonly audioTimeline = new AudioTimeline();
  readonly videoTs = new MonotonicTimestamps(1_000);
  readonly videoLock = new Lock();
  readonly audioLock = new Lock();

  readonly canvas = new OffscreenCanvas(OUTPUT_WIDTH, OUTPUT_HEIGHT);
  readonly ctx = this.canvas.getContext('2d', { alpha: false })!;

  output!: Output;
  videoSource!: VideoSampleSource;
  audioSource!: AudioSampleSource;
  media!: SyncFileWriter;
  meta!: SyncFileWriter;
  createdAt = new Date().toISOString();

  videoReader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  audioReader: ReadableStreamDefaultReader<AudioData> | null = null;
  videoGen = 0;

  hasFrame = false;
  needKeyFrame = true;
  lastEncodedArrivalUs = 0;
  timers: ReturnType<typeof setInterval>[] = [];
  finishing = false;

  stats: RecStats;

  constructor(readonly id: string, init: { sourceSize: string; hasSystemAudio: boolean; hasMic: boolean }) {
    this.stats = {
      recordingId: id,
      elapsedMs: 0,
      bytesWritten: 0,
      videoFrames: 0,
      repeatedFrames: 0,
      slowEncodes: 0,
      captureFrames: 0,
      captureDiscarded: 0,
      audioBlocks: 0,
      audioDriftMs: 0,
      audioMaxDriftMs: 0,
      audioResyncs: 0,
      videoCodec: '',
      audioCodec: '',
      ...init,
    };
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
  }

  async open(): Promise<void> {
    const dir = await recordingDir(this.id, true);
    this.media = await SyncFileWriter.open(dir, SOURCE_FILE);
    this.meta = await SyncFileWriter.open(dir, META_FILE);
    this.writeMeta('recording');

    const videoCodec: VideoCodec = (await canEncodeVideo('avc', {
      width: OUTPUT_WIDTH,
      height: OUTPUT_HEIGHT,
      quality: new Quality({ bitrate: VIDEO_BITRATE }),
    }))
      ? 'avc'
      : 'vp9';
    const audioCodec: AudioCodec = (await canEncodeAudio('aac', {
      numberOfChannels: 2,
      sampleRate: AUDIO_SAMPLE_RATE,
      quality: new Quality({ bitrate: AUDIO_BITRATE }),
    }))
      ? 'aac'
      : 'opus';
    if (videoCodec !== 'avc') log('warn', 'H.264 indisponível neste Chrome — usando VP9 (MP4).');
    if (audioCodec !== 'aac') log('warn', 'AAC indisponível no AudioEncoder — usando Opus (MP4).');

    const media = this.media;
    const writable = new WritableStream<StreamTargetChunk>({
      write(chunk) {
        media.writeAt(chunk.data, chunk.position);
      },
    });

    this.output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 }),
      target: new StreamTarget(writable),
    });

    this.videoSource = new VideoSampleSource({
      codec: videoCodec,
      quality: new Quality({ bitrate: VIDEO_BITRATE }),
      keyFrameInterval: 2,
      latencyMode: 'realtime',
      contentHint: 'detail',
      onEncoderConfig: (c) => {
        this.stats.videoCodec = `${c.codec} ${c.hardwareAcceleration ?? 'no-preference'}`;
      },
    });
    this.audioSource = new AudioSampleSource({
      codec: audioCodec,
      quality: new Quality({ bitrate: AUDIO_BITRATE }),
      onEncoderConfig: (c) => {
        this.stats.audioCodec = `${c.codec} ${c.sampleRate}Hz ${c.numberOfChannels}ch`;
      },
    });

    this.output.addVideoTrack(this.videoSource, { frameRate: OUTPUT_FPS });
    this.output.addAudioTrack(this.audioSource);
    await this.output.start();

    this.stats.videoCodec = videoCodec;
    this.stats.audioCodec = audioCodec;
    post({ type: 'started', videoCodec, audioCodec });
  }

  start(video: ReadableStream<VideoFrame>, audio: ReadableStream<AudioData>): void {
    this.clock.start();
    this.audioTimeline.invalidate();
    void this.pumpVideo(video, this.videoGen);
    void this.pumpAudio(audio);

    // Flush periódico: garante que o que foi gravado está em disco (recuperação após crash).
    this.timers.push(setInterval(() => this.media.flush(), 500));
    // Repete o último frame se a fonte ficar parada (captura de tela é VFR).
    this.timers.push(
      setInterval(() => {
        if (this.clock.state !== 'recording' || !this.hasFrame) return;
        if (nowUs() - this.lastEncodedArrivalUs < REPEAT_AFTER_US) return;
        void this.videoLock.run(() => this.encodeCanvas(nowUs(), true));
      }, 250),
    );
    this.timers.push(setInterval(() => this.publishStats(), 1000));
    this.timers.push(setInterval(() => this.writeMeta(this.clock.state === 'paused' ? 'paused' : 'recording'), 2000));
  }

  // ---------- vídeo ----------

  private async pumpVideo(readable: ReadableStream<VideoFrame>, gen: number): Promise<void> {
    const reader = readable.getReader();
    this.videoReader = reader;
    try {
      for (;;) {
        const { value: frame, done } = await reader.read();
        if (done) break;
        if (gen !== this.videoGen || this.finishing) {
          frame.close();
          break;
        }
        await this.videoLock.run(() => this.onVideoFrame(frame));
      }
    } catch (e) {
      if (gen === this.videoGen && !this.finishing) log('error', `pump de vídeo: ${errMsg(e)}`);
    }
  }

  private async onVideoFrame(frame: VideoFrame): Promise<void> {
    const arrival = nowUs();
    if (this.clock.state === 'paused') {
      // Pausado (inclusive durante troca de fonte): mantém o canvas atualizado sem codificar,
      // para que o resume comece já com a imagem da fonte atual.
      this.compose(frame);
      frame.close();
      return;
    }
    if (this.clock.state !== 'recording' || arrival - this.lastEncodedArrivalUs < FRAME_INTERVAL_US * 0.8) {
      frame.close();
      return;
    }
    this.compose(frame);
    frame.close();
    await this.encodeCanvas(arrival, false);
  }

  private compose(frame: VideoFrame): void {
    const fw = frame.displayWidth;
    const fh = frame.displayHeight;
    const size = `${fw}x${fh}`;
    if (size !== this.stats.sourceSize) {
      this.stats.sourceSize = size;
      log('info', `resolução da fonte: ${size}`);
    }
    const scale = Math.min(OUTPUT_WIDTH / fw, OUTPUT_HEIGHT / fh);
    const dw = Math.round(fw * scale);
    const dh = Math.round(fh * scale);
    const dx = Math.round((OUTPUT_WIDTH - dw) / 2);
    const dy = Math.round((OUTPUT_HEIGHT - dh) / 2);
    if (dw !== OUTPUT_WIDTH || dh !== OUTPUT_HEIGHT) this.ctx.fillRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
    this.ctx.drawImage(frame, dx, dy, dw, dh);
    this.hasFrame = true;
  }

  private async encodeCanvas(arrivalUs: number, repeated: boolean): Promise<void> {
    if (this.clock.state !== 'recording' || !this.hasFrame) return;
    const tsUs = this.videoTs.next(this.clock.elapsedUs(arrivalUs));
    const sample = new VideoSample(this.canvas, { timestamp: tsUs / 1e6, duration: 1 / OUTPUT_FPS });
    const keyFrame = this.needKeyFrame;
    this.needKeyFrame = false;
    const t0 = performance.now();
    try {
      await this.videoSource.add(sample, keyFrame ? { keyFrame: true } : undefined);
    } finally {
      sample.close();
    }
    if ((performance.now() - t0) * 1000 > FRAME_INTERVAL_US) this.stats.slowEncodes++;
    this.lastEncodedArrivalUs = arrivalUs;
    this.stats.videoFrames++;
    if (repeated) this.stats.repeatedFrames++;
  }

  async swapVideo(video: ReadableStream<VideoFrame>): Promise<void> {
    const old = this.videoReader;
    const gen = ++this.videoGen;
    this.needKeyFrame = true;
    void this.pumpVideo(video, gen);
    try {
      await old?.cancel();
    } catch {
      /* fonte antiga já encerrada */
    }
    log('info', 'fonte de vídeo trocada');
  }

  // ---------- áudio ----------

  private async pumpAudio(readable: ReadableStream<AudioData>): Promise<void> {
    const reader = readable.getReader();
    this.audioReader = reader;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (this.finishing) {
          value.close();
          break;
        }
        await this.audioLock.run(() => this.onAudio(value));
      }
    } catch (e) {
      if (!this.finishing) log('error', `pump de áudio: ${errMsg(e)}`);
    }
  }

  private async onAudio(data: AudioData): Promise<void> {
    const arrival = nowUs();
    if (this.clock.state !== 'recording') {
      data.close();
      return;
    }
    const tsUs = this.audioTimeline.next(data.numberOfFrames, data.sampleRate, this.clock.elapsedUs(arrival));
    const sample = new AudioSample(data);
    sample.setTimestamp(tsUs / 1e6);
    try {
      await this.audioSource.add(sample);
    } finally {
      sample.close();
      data.close();
    }
    this.stats.audioBlocks++;
  }

  // ---------- controle ----------

  pause(): void {
    this.clock.pause();
    this.writeMeta('paused');
    this.publishStats();
  }

  resume(): void {
    this.clock.resume();
    this.needKeyFrame = true;
    this.audioTimeline.invalidate();
    // Marca o ponto de retomada com um keyframe mesmo se a fonte estiver parada.
    void this.videoLock.run(() => this.encodeCanvas(nowUs(), true));
    this.writeMeta('recording');
    this.publishStats();
  }

  async stop(): Promise<void> {
    this.finishing = true;
    this.clock.stop();
    this.timers.forEach(clearInterval);
    this.videoGen++;
    await Promise.allSettled([this.videoReader?.cancel(), this.audioReader?.cancel()]);
    await this.videoLock.idle();
    await this.audioLock.idle();
    this.writeMeta('finalizing');
    try {
      await this.output.finalize();
      this.media.close();
      this.updateStats();
      this.writeMeta('done');
    } catch (e) {
      this.writeMeta('failed');
      throw e;
    } finally {
      this.meta.close();
    }
  }

  // ---------- estado ----------

  private updateStats(): void {
    this.stats.elapsedMs = Math.round(this.clock.elapsedUs() / 1000);
    this.stats.bytesWritten = this.media.bytesWritten;
    this.stats.audioDriftMs = round1(this.audioTimeline.driftUs / 1000);
    this.stats.audioMaxDriftMs = round1(this.audioTimeline.maxAbsDriftUs / 1000);
    this.stats.audioResyncs = this.audioTimeline.resyncs;
  }

  publishStats(): void {
    this.updateStats();
    post({ type: 'stats', stats: { ...this.stats } });
  }

  writeMeta(state: RecordingFileState): void {
    const meta: RecordingMeta = {
      id: this.id,
      state,
      createdAt: this.createdAt,
      updatedAt: new Date().toISOString(),
      durationMs: Math.round(this.clock.elapsedUs() / 1000),
      bytes: this.media?.bytesWritten ?? 0,
      videoCodec: this.stats.videoCodec,
      audioCodec: this.stats.audioCodec,
      stats: { ...this.stats },
    };
    try {
      this.meta.replaceAll(new TextEncoder().encode(JSON.stringify(meta, null, 2)));
    } catch (e) {
      log('warn', `falha ao gravar ${META_FILE}: ${errMsg(e)}`);
    }
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const errMsg = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

let session: Session | null = null;

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    switch (msg.type) {
      case 'start': {
        session = new Session(msg.recordingId, {
          sourceSize: msg.sourceSize,
          hasSystemAudio: msg.hasSystemAudio,
          hasMic: msg.hasMic,
        });
        await session.open();
        session.start(msg.video, msg.audio);
        break;
      }
      case 'pause':
        session?.pause();
        break;
      case 'resume':
        session?.resume();
        break;
      case 'swap-video':
        if (session) {
          session.stats.hasSystemAudio = msg.hasSystemAudio;
          await session.swapVideo(msg.video);
        }
        break;
      case 'stop': {
        if (!session) return;
        const s = session;
        session = null;
        await s.stop();
        post({ type: 'finalized', stats: { ...s.stats } });
        break;
      }
    }
  } catch (e) {
    post({ type: 'error', message: errMsg(e) });
  }
};

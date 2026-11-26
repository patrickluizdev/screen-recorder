/**
 * S6 — mede o sincronismo A/V de uma gravação da "claquete" (flash branco + bipe a cada 2 s).
 * Decodifica vídeo (luminância média em 32×18) e áudio (RMS em janelas de 5 ms) com Mediabunny.
 */
import { ALL_FORMATS, AudioSampleSink, BlobSource, CanvasSink, Input } from 'mediabunny';
import { detectOnsets, pairOnsets, type Series, type SyncSummary } from './onsets';

export interface SyncReport extends SyncSummary {
  durationS: number;
  videoOnsets: number;
  audioOnsets: number;
}

export async function analyzeSync(file: Blob, onProgress?: (msg: string) => void): Promise<SyncReport> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const vt = await input.getPrimaryVideoTrack();
  const at = await input.getPrimaryAudioTrack();
  if (!vt || !at) throw new Error('o arquivo precisa ter vídeo e áudio');
  const durationS = await input.computeDuration();

  // ---- vídeo: luminância média por frame
  const luma: Series = { t: [], v: [] };
  const sink = new CanvasSink(vt, { width: 32, height: 18, fit: 'fill' });
  let n = 0;
  for await (const { canvas, timestamp } of sink.canvases()) {
    const ctx = (canvas as OffscreenCanvas).getContext('2d') as OffscreenCanvasRenderingContext2D;
    const d = ctx.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    luma.t.push(timestamp);
    luma.v.push(sum / (d.length / 4));
    if (++n % 300 === 0) onProgress?.(`vídeo: ${timestamp.toFixed(0)}s / ${durationS.toFixed(0)}s`);
  }

  // ---- áudio: RMS em janelas de 5 ms (canal 0)
  const rms: Series = { t: [], v: [] };
  const audioSink = new AudioSampleSink(at);
  let m = 0;
  for await (const sample of audioSink.samples()) {
    const frames = sample.numberOfFrames;
    const buf = new Float32Array(frames);
    sample.copyTo(buf, { planeIndex: 0, format: 'f32-planar' });
    const win = Math.max(1, Math.round(sample.sampleRate * 0.005));
    for (let i = 0; i + win <= frames; i += win) {
      let acc = 0;
      for (let j = i; j < i + win; j++) acc += buf[j]! * buf[j]!;
      rms.t.push(sample.timestamp + i / sample.sampleRate);
      rms.v.push(Math.sqrt(acc / win));
    }
    sample.close();
    if (++m % 500 === 0) onProgress?.(`áudio: ${sample.timestamp.toFixed(0)}s / ${durationS.toFixed(0)}s`);
  }

  const videoOn = detectOnsets(luma, 0.5, 1.0, 40);
  const audioOn = detectOnsets(rms, 0.3, 1.0, 0.02);
  return { ...pairOnsets(videoOn, audioOn), durationS, videoOnsets: videoOn.length, audioOnsets: audioOn.length };
}

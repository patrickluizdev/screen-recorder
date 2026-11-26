/** Layout no OPFS: recordings/{id}/source.mp4 + recording.json */

export type RecordingFileState = 'recording' | 'paused' | 'finalizing' | 'done' | 'failed';

export interface RecordingMeta {
  id: string;
  state: RecordingFileState;
  createdAt: string;
  updatedAt: string;
  durationMs: number;
  bytes: number;
  videoCodec?: string;
  audioCodec?: string;
  stats?: Record<string, unknown>;
}

export const SOURCE_FILE = 'source.mp4';
export const META_FILE = 'recording.json';

export async function recordingsDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('recordings', { create: true });
}

export async function recordingDir(id: string, create = false): Promise<FileSystemDirectoryHandle> {
  return (await recordingsDir()).getDirectoryHandle(id, { create });
}

export function newRecordingId(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${stamp}-${Math.random().toString(36).slice(2, 6)}`;
}

export async function readMeta(id: string): Promise<RecordingMeta | null> {
  try {
    const dir = await recordingDir(id);
    const file = await (await dir.getFileHandle(META_FILE)).getFile();
    return JSON.parse(await file.text()) as RecordingMeta;
  } catch {
    return null;
  }
}

export interface RecordingEntry {
  id: string;
  meta: RecordingMeta | null;
  /** null se o arquivo estiver bloqueado (gravação em andamento) ou ausente */
  file: File | null;
}

export async function listRecordings(): Promise<RecordingEntry[]> {
  const dir = await recordingsDir();
  const out: RecordingEntry[] = [];
  // @ts-expect-error: entries() existe em FileSystemDirectoryHandle no Chrome
  for await (const [name, handle] of dir.entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (handle.kind !== 'directory') continue;
    let file: File | null = null;
    try {
      file = await (await (handle as FileSystemDirectoryHandle).getFileHandle(SOURCE_FILE)).getFile();
    } catch {
      file = null;
    }
    out.push({ id: name, meta: await readMeta(name), file });
  }
  return out.sort((a, b) => b.id.localeCompare(a.id));
}

export async function deleteRecording(id: string): Promise<void> {
  await (await recordingsDir()).removeEntry(id, { recursive: true });
}

/** Escrita síncrona (só em Dedicated Worker). Mantém os bytes em disco a cada flush. */
export class SyncFileWriter {
  bytesWritten = 0;
  private constructor(private readonly handle: FileSystemSyncAccessHandle) {}

  static async open(dir: FileSystemDirectoryHandle, name: string): Promise<SyncFileWriter> {
    const fh = await dir.getFileHandle(name, { create: true });
    const handle = await fh.createSyncAccessHandle();
    handle.truncate(0);
    return new SyncFileWriter(handle);
  }

  writeAt(data: Uint8Array, position: number): void {
    let written = 0;
    while (written < data.byteLength) {
      written += this.handle.write(data.subarray(written), { at: position + written });
    }
    this.bytesWritten = Math.max(this.bytesWritten, position + data.byteLength);
  }

  replaceAll(data: Uint8Array): void {
    this.handle.truncate(0);
    this.writeAt(data, 0);
    this.handle.flush();
  }

  flush(): void {
    this.handle.flush();
  }

  close(): void {
    this.handle.flush();
    this.handle.close();
  }
}

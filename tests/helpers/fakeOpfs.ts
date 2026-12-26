import { vi } from 'vitest';

interface StoredFile {
  bytes: Uint8Array;
  lastModified: number;
}

const missing = () => new DOMException('No existe', 'NotFoundError');

/** OPFS en memoria, con lo que usan `pcmStore` y `exportStore`. `capacity` simula un disco lleno. */
export function stubOpfs({ capacity = Infinity } = {}): Map<string, StoredFile> {
  const files = new Map<string, StoredFile>();

  const fileHandle = (name: string) => ({
    kind: 'file',
    name,
    getFile: async () => {
      const file = files.get(name)!;
      return new File([file.bytes.slice()], name, { lastModified: file.lastModified });
    },
    createSyncAccessHandle: async () => ({
      write(data: Int16Array, { at }: { at: number }) {
        const file = files.get(name)!;
        const incoming = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).subarray(0, Math.max(0, capacity - at));
        const bytes = new Uint8Array(Math.max(file.bytes.length, at + incoming.length));
        bytes.set(file.bytes);
        bytes.set(incoming, at);
        file.bytes = bytes;
        return incoming.length;
      },
      truncate(size: number) {
        files.get(name)!.bytes = files.get(name)!.bytes.slice(0, size);
      },
      flush() {},
      close() {},
    }),
  });

  const directory = {
    async getFileHandle(name: string, { create = false } = {}) {
      if (!files.has(name)) {
        if (!create) throw missing();
        files.set(name, { bytes: new Uint8Array(), lastModified: Date.now() });
      }
      return fileHandle(name);
    },
    async removeEntry(name: string) {
      if (!files.delete(name)) throw missing();
    },
    async *keys() {
      yield* files.keys();
    },
    async *values() {
      for (const name of files.keys()) yield fileHandle(name);
    },
  };

  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => directory }) } });
  return files;
}

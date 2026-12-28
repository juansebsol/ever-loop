/** Archives, made without any program: .tar.gz for the team, .zip for the owner. Nothing is made smaller, only put together. */

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function crc32(data: Uint8Array, before = 0): number {
  let c = ~before >>> 0;
  for (const b of data) c = TABLE[(c ^ b) & 255]! ^ (c >>> 8);
  return ~c >>> 0;
}

const utf8 = (text: string) => new TextEncoder().encode(text);

function together(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

export interface Packed {
  /** Relative, with slashes. */
  path: string;
  data: Uint8Array;
  mode?: number;
}

/** One entry of a tar file, with the older form of the header that every tar reads. */
function entry(name: Uint8Array, data: Uint8Array, kind: string, mode: number, at: number): Uint8Array[] {
  const head = new Uint8Array(512);
  const octal = (n: number, from: number, length: number) => head.set(utf8(n.toString(8).padStart(length - 1, "0")), from);
  head.set(name.subarray(0, 100), 0);
  octal(mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(data.length, 124, 12);
  octal(at, 136, 12);
  head.set(utf8("        "), 148);
  head.set(utf8(kind), 156);
  head.set(utf8("ustar\u000000"), 257);
  octal(head.reduce((n, b) => n + b, 0), 148, 7);
  return [head, data, new Uint8Array((512 - (data.length % 512)) % 512)];
}

/** A long name, or one with other letters than English, needs an entry of its own before the file. */
function record(path: string): Uint8Array {
  const rest = utf8(` path=${path}\n`).length;
  let length = rest;
  while (String(length).length + rest !== length) length = String(length).length + rest;
  return utf8(`${length} path=${path}\n`);
}

export function tar(files: Packed[], at = Math.floor(Date.now() / 1000)): Uint8Array<ArrayBuffer> {
  const parts = files.flatMap(({ path, data, mode = 0o644 }) => {
    const name = utf8(path);
    const plain = name.length <= 100 && name.length === path.length;
    return [...(plain ? [] : entry(utf8("long-name"), record(path), "x", 0o644, at)), ...entry(name, data, "0", mode, at)];
  });
  return together([...parts, new Uint8Array(1024)]);
}

export function gzip(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [Uint8Array.of(0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255)];
  for (let at = 0; at === 0 || at < data.length; at += 65_535) {
    const block = data.subarray(at, at + 65_535);
    const n = block.length;
    parts.push(Uint8Array.of(at + 65_535 >= data.length ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255), block);
  }
  const end = new DataView(new ArrayBuffer(8));
  end.setUint32(0, crc32(data), true);
  end.setUint32(4, data.length >>> 0, true);
  return together([...parts, new Uint8Array(end.buffer)]);
}

export function zip(files: Packed[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  let at = 0;
  for (const { path, data } of files) {
    const name = utf8(path);
    const about = new DataView(new ArrayBuffer(26));
    about.setUint16(0, 20, true);
    about.setUint16(2, 0x0800, true); // names are UTF-8
    about.setUint16(8, 0x21, true); // no time, the first day there is
    about.setUint32(10, crc32(data), true);
    about.setUint32(14, data.length, true);
    about.setUint32(18, data.length, true);
    about.setUint16(22, name.length, true);
    const both = new Uint8Array(about.buffer);
    const where = new DataView(new ArrayBuffer(14));
    where.setUint32(10, at, true);
    list.push(utf8("PK\u0001\u0002"), Uint8Array.of(20, 0), both, new Uint8Array(where.buffer).subarray(0, 14), name);
    const local = [utf8("PK\u0003\u0004"), both, name, data];
    parts.push(...local);
    at += local.reduce((n, p) => n + p.length, 0);
  }
  const middle = together(list);
  const end = new DataView(new ArrayBuffer(18));
  end.setUint16(4, files.length, true);
  end.setUint16(6, files.length, true);
  end.setUint32(8, middle.length, true);
  end.setUint32(12, at, true);
  return together([...parts, middle, utf8("PK\u0005\u0006"), new Uint8Array(end.buffer)]);
}

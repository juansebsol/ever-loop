import { gcm } from "@noble/ciphers/aes.js";
import { sha1 } from "@noble/hashes/legacy.js";
import { scrypt } from "@noble/hashes/scrypt.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Buffer } from "./buffer.ts";

/** What EverLoop uses of `node:crypto`: hashes, chance, and the lock of the key file. The browser's own functions answer later, and the code needs the answer at once. */

type Data = string | Uint8Array;
const bytes = (data: Data): Uint8Array => (typeof data === "string" ? Buffer.from(data, "utf8") : new Uint8Array(data.buffer, data.byteOffset, data.byteLength));

export function createHash(kind: "sha256" | "sha1") {
  const h = { sha256, sha1 }[kind].create();
  const hash = {
    update(data: Data) {
      h.update(bytes(data));
      return hash;
    },
    digest(encoding?: BufferEncoding): any {
      const b = Buffer.from(h.digest());
      return encoding ? b.toString(encoding) : b;
    },
  };
  return hash;
}

export const randomBytes = (n: number): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
export const randomUUID = (): string => crypto.randomUUID();

export const scryptSync = (password: string, salt: Uint8Array, length: number, { N, r, p, maxmem }: { N: number; r: number; p: number; maxmem: number }): Buffer =>
  Buffer.from(scrypt(bytes(password), bytes(salt), { N, r, p, dkLen: length, maxmem: maxmem + 2 ** 20 }));

const TAG = 16;
const only = (kind: string) => {
  if (kind !== "aes-256-gcm") throw new Error(`${kind} is not there in a browser`);
};

export function createCipheriv(kind: string, key: Uint8Array, iv: Uint8Array) {
  only(kind);
  const parts: Uint8Array[] = [];
  let tag: Buffer | null = null;
  return {
    update(data: Data, _encoding?: string): Buffer {
      parts.push(bytes(data));
      return Buffer.alloc(0);
    },
    final(): Buffer {
      const all = Buffer.from(gcm(bytes(key), bytes(iv)).encrypt(bytes(Buffer.concat(parts))));
      tag = all.subarray(all.length - TAG);
      return all.subarray(0, all.length - TAG);
    },
    getAuthTag: () => tag!,
  };
}

export function createDecipheriv(kind: string, key: Uint8Array, iv: Uint8Array, _o?: object) {
  only(kind);
  const parts: Uint8Array[] = [];
  let tag: Uint8Array = new Uint8Array();
  return {
    setAuthTag(t: Uint8Array): void {
      if (t.length !== TAG) throw new Error("Invalid authentication tag length");
      tag = t;
    },
    update(data: Uint8Array): Buffer {
      parts.push(data);
      return Buffer.alloc(0);
    },
    final: (): Buffer => Buffer.from(gcm(bytes(key), bytes(iv)).decrypt(bytes(Buffer.concat([...parts, tag])))),
  };
}

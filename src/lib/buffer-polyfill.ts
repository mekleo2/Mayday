import { Buffer } from "buffer";

type PolyfilledGlobal = typeof globalThis & {
  Buffer?: typeof Buffer;
  global?: typeof globalThis;
};

/** `@solana/web3.js` calls bare `Buffer` in the browser. Assign it before that import. */
export function installBrowserBuffer() {
  const target = globalThis as PolyfilledGlobal;
  if (typeof target.Buffer === "undefined") target.Buffer = Buffer;
  if (typeof target.global === "undefined") target.global = globalThis;
}

installBrowserBuffer();

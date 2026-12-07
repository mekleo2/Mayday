import { Buffer } from "buffer";

const target = globalThis as typeof globalThis & { Buffer?: typeof Buffer };
if (typeof target.Buffer === "undefined") target.Buffer = Buffer;

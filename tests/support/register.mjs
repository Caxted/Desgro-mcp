// Loaded with `node --import`. Lets tests import real app modules that use the "@/…" alias and
// extension-less relative imports, and swaps the three modules that talk to Google or Sheets for stubs.
import { register } from "node:module";

register("./hooks.mjs", import.meta.url);

// Tests never touch the .data folder or a real storage service: everything is kept in memory.
process.env.DG_STORE = "memory";
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

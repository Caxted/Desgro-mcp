import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, "..", "..", "src");

// App modules that would hit the network are replaced with in-memory stubs.
const STUBS = {
  "@/lib/google": "google-stub.mjs",
  "@/lib/domain": "domain-stub.mjs",
  "@/lib/calendar": "calendar-stub.mjs",
};

function withExtension(base) {
  for (const candidate of [`${base}.ts`, path.join(base, "index.ts")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (STUBS[specifier]) {
    return nextResolve(pathToFileURL(path.join(here, STUBS[specifier])).href, context);
  }

  let base = null;
  if (specifier.startsWith("@/")) {
    base = path.join(srcDir, specifier.slice(2));
  } else if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL?.startsWith("file:") &&
    fileURLToPath(context.parentURL).startsWith(srcDir)
  ) {
    base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
  }

  const file = base && withExtension(base);
  if (file) return nextResolve(pathToFileURL(file).href, context);
  return nextResolve(specifier, context);
}

/** Writes dist/sw.js from worker.js once the build is complete. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** What the phone never needs: the worker itself, the Mac's DB viewer, dotfiles. */
const isLeftOut = name =>
  name === "sw.js" || name === "db-viewer.html" || name.startsWith("assets/dbViewer-")
  || name.split("/").some(part => part.startsWith("."));

/** The worker for the build in `dist`: the template with its file list and version. */
export function buildWorker(dist, template) {
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(dist, join(entry.parentPath ?? entry.path, entry.name))
      .split(sep).join("/"))
    .filter(name => !isLeftOut(name))
    // index.html is stored as "/", the address it is opened at.
    .map(name => ({ url: name === "index.html" ? "/" : `/${name}`, name }))
    .sort((a, b) => (a.url < b.url ? -1 : 1));

  const hash = createHash("sha256").update(template);
  for (const { url, name } of files) {
    const content = readFileSync(join(dist, name));
    hash.update(`\0${url}\0${content.length}\0`).update(content);
  }

  return template
    .replace('"__VERSION__"', () => JSON.stringify(hash.digest("hex").slice(0, 12)))
    .replace("__PRECACHE__", () => JSON.stringify(files.map(file => file.url), null, 2));
}

export default function phoneWorker() {
  return {
    name: "phone-worker",
    apply: "build",
    // By now the files of public/ are in the build folder too.
    writeBundle({ dir }) {
      const template = join(dirname(fileURLToPath(import.meta.url)), "worker.js");
      writeFileSync(join(dir, "sw.js"), buildWorker(dir, readFileSync(template, "utf8")));
    },
  };
}

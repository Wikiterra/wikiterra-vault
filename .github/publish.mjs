// Writes notes marked `dg-publish: true` into the Digital Garden site, the way the Obsidian
// plugin does it. It only touches the notes listed in <changed-file> (one vault path per
// line), so what the plugin published stays as it is. Without that file it writes them all.
// Usage: node .github/publish.mjs <vault-dir> <site-dir> [changed-file]
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';

const [vault, site, changedFile] = process.argv.slice(2);
if (!vault || !site) throw new Error('usage: node publish.mjs <vault-dir> <site-dir>');
const notesDir = join(site, 'src', 'site', 'notes');

const markdown = (root) => readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith('.md'))
  .map((e) => relative(root, join(e.parentPath, e.name)).replace(/\\/g, '/'))
  .filter((path) => !path.split('/').some((part) => part.startsWith('.')));

function read(path) {
  const text = readFileSync(join(vault, path), 'utf8').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  const flag = (name) => new RegExp(`^${name}:\\s*true\\s*$`, 'm').test(match?.[1] ?? '');
  return { body: match ? text.slice(match[0].length) : text, publish: flag('dg-publish'), home: flag('dg-home') };
}

const all = markdown(vault);
const published = all.map((path) => [path, read(path)]).filter(([, note]) => note.publish);
const changed = changedFile ? new Set(readFileSync(changedFile, 'utf8').split('\n').filter(Boolean)) : null;
const wanted = published.filter(([path]) => !changed || changed.has(path));

/** `[[name]]` -> `[[folder/name\|name]]`, so the link works from any page. */
function fullLinks(body, self) {
  return body.replace(/(?<!!)\[\[([^\]|#]*)(#[^\]|]*)?(?:\\?\|([^\]]*))?\]\]/g, (link, target, anchor = '', alias) => {
    const name = target.trim().toLowerCase();
    if (!name && !anchor) return link;
    const found = !name ? self : all.find((path) => path.slice(0, -3).toLowerCase() === name)
      ?? all.find((path) => basename(path, '.md').toLowerCase() === name);
    const full = found ? found.slice(0, -3) : target.trim();
    return `[[${full}${anchor}\\|${alias?.replace(/\|$/, '') ?? (target || anchor)}]]`;
  });
}

const blockAnchors = (body) => body.replace(/[ \t]+\^([\w-]+)$/gm, '\n{ #$1}\n');

// Attachments, embeds and Dataview are the plugin's job: leave its copy alone.
const needsPlugin = (body) => /!\[\[|```dataview|!\[[^\]]*\]\((?!https?:)/.test(body);

let written = 0;
for (const [path, note] of wanted) {
  if (needsPlugin(note.body)) {
    console.log(`::warning file=${path}::embed, local image or Dataview: publish this one with the Obsidian plugin`);
    continue;
  }
  const meta = {
    'dg-publish': true,
    permalink: `/${path.slice(0, -3)}/`,
    ...(note.home && { tags: ['gardenEntry'] }),
    'dg-note-properties': {},
  };
  mkdirSync(dirname(join(notesDir, path)), { recursive: true });
  writeFileSync(join(notesDir, path), `---\n${JSON.stringify(meta)}\n---\n\n${blockAnchors(fullLinks(note.body, path))}`);
  written++;
}

// A note deleted, renamed or unflagged in this push comes off the site.
const live = new Set(published.map(([path]) => path));
for (const path of changed ?? []) {
  if (path.endsWith('.md') && !path.startsWith('.') && !live.has(path)) rmSync(join(notesDir, path), { force: true });
}
console.log(`published ${written} notes`);

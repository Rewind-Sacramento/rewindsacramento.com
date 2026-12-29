// Checked public transcripts for rewindsacramento.com, read from
// transcripts/<id>.txt at the repo root (populated at build time from
// rewind-catalog, kept outside src/_data/ so Eleventy never imports it).
// Never reads home-video (h####) IDs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_ID = /^((?:[tcb]|vc)\d{4})\.txt$/;
const LINE_RE = /^(\d{1,2}:\d{2}(?::\d{2})?)\s+(.+)$/;

function toSeconds(ts) {
  const parts = String(ts).split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function parseTranscript(text) {
  const lines = [];
  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const m = LINE_RE.exec(trimmed);
    if (m) {
      lines.push({ time: m[1], seconds: toSeconds(m[1]), text: m[2].trim() });
    } else if (lines.length) {
      lines[lines.length - 1].text += ' ' + trimmed;
    } else {
      lines.push({ time: '', seconds: 0, text: trimmed });
    }
  }
  return { lineCount: lines.length, lines };
}

export default function transcriptsData() {
  const dir = fileURLToPath(new URL('../../transcripts/', import.meta.url));
  if (!fs.existsSync(dir)) return {};
  const out = {};
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!ent.isFile()) continue;
    const m = PUBLIC_ID.exec(ent.name);
    if (!m) continue;
    const parsed = parseTranscript(fs.readFileSync(path.join(dir, ent.name), 'utf8'));
    if (parsed.lineCount > 0) out[m[1]] = parsed;
  }
  return out;
}

// For tests only (a named export would confuse Eleventy's data loader).
transcriptsData._test = { parseTranscript };

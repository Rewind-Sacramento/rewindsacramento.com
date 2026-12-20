// The channel schedule written to /channel/schedule.json (see
// scripts/schedule.mjs for the rules). The workflow downloads the schedule
// that is live now to PREV_SCHEDULE first, so each build extends it instead
// of starting over. With no previous schedule (first build, local builds) it
// starts fresh from the build time.

import fs from 'node:fs';
import { buildSchedule, readPrevious } from '../../scripts/schedule.mjs';

export default function () {
  const catalog = JSON.parse(fs.readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'));
  let previous = null;
  const prevFile = process.env.PREV_SCHEDULE;
  if (prevFile && fs.existsSync(prevFile)) {
    try { previous = JSON.parse(fs.readFileSync(prevFile, 'utf8')); } catch { previous = null; }
    if (!readPrevious(previous)) {
      console.warn('channel: the published schedule could not be read; starting a new one');
      previous = null;
    }
  }
  const schedule = buildSchedule(previous, catalog.tapes, Date.now() / 1000);
  console.log(`channel: ${schedule.entries.length} entries, pass ${schedule.pass}`);
  return { json: JSON.stringify(schedule) };
}

// Rewind TV's schedule, written to /channel/schedule.json (see
// scripts/schedule.mjs for the rules). The workflow downloads the schedule
// that is live now to PREV_SCHEDULE first, so each build extends it instead
// of starting over. PREV_SCHEDULE unset or empty means start fresh (the first
// build, a deliberate reset, local builds). If it names a file, that file
// must be a readable schedule, or the build fails: starting over by accident
// would make every viewer's channel jump.

import fs from 'node:fs';
import { buildSchedule, readPrevious } from '../../scripts/schedule.mjs';

export default function () {
  const catalog = JSON.parse(fs.readFileSync(new URL('./catalog.json', import.meta.url), 'utf8'));
  let previous = null;
  const prevFile = process.env.PREV_SCHEDULE;
  if (prevFile) {
    try { previous = JSON.parse(fs.readFileSync(prevFile, 'utf8')); } catch (e) {
      throw new Error(`channel: can't read the published schedule (${e.message})`);
    }
    if (!readPrevious(previous)) throw new Error('channel: the published schedule is not one this build can extend');
  } else {
    console.log('channel: starting a new schedule');
  }
  const schedule = buildSchedule(previous, catalog.tapes, Date.now() / 1000);
  console.log(`channel: ${schedule.entries.length} entries, pass ${schedule.pass}`);
  return { json: JSON.stringify(schedule) };
}

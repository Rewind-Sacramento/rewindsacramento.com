// Tests for the date, station, market and cue-sheet rules in src/_data/browse.js
// and eleventy.config.js. Run with: npm test
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import f from '../src/_data/browse.js';
import trData from '../src/_data/transcripts.js';
import { parseCueBlock, hasTimestamps, renderDescription, xmlEscape } from '../eleventy.config.js';
const { tapeDate, displayDate, stationList, slug } = f._test;
const { parseTranscript } = trData._test;
const M=["","Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const w=b=>b.year?(b.month?M[b.month]+" ":"")+b.year:(b.decade?b.decade+"s":"undated");
let bad=0;
const assert = (desc, ok, detail = '') => {
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'FAIL', desc.padEnd(36), detail);
};
const check=(desc, t, wantFiled, wantShown) => {
  const tt={stations:[],type:'off-air',content_date:'',content_year:null,content_month:null,date_confidence:'unknown',ia_identifier:'x',...t};
  const d=tapeDate(tt), shown=displayDate(tt,d), filed=w(d);
  const ok=filed===wantFiled && (wantShown===undefined || shown===wantShown);
  assert(desc, ok, `| filed ${filed.padEnd(9)} | shown ${JSON.stringify(shown)}`);
};
check('Y2K special', {title:'Countdown to 2000 — December 1999'}, 'Dec 1999', 'December 1999');
check('channel number', {title:'Channel 1990 Special — 1994'}, '1994', '1994');
check('number in name', {title:'Tape 2001: KCRA — 1987'}, '1987', '1987');
check('future tape id, no date', {title:'rewind-sacramento-multi-sacramento-t1995', ia_identifier:'rewind-sacramento-multi-sacramento-t1995'}, 'undated', 'Date not known');
check('identifier with year', {title:'rewind-sacramento-x-1988-c0054', ia_identifier:'rewind-sacramento-x-1988-c0054', type:'commercial'}, '1988', '1988');
check('decade revisited', {title:'The 1960s Revisited — aired 2004'}, 'undated', 'Date not known');
check("1990's apostrophe", {title:"Station — 1990's"}, '1990s', "1990's");
check('day range across months', {title:'KOVR — October 29 – November 1, 2009'}, 'Oct 2009', 'October 29 – November 1, 2009');
check('March for Life', {title:'March for Life rally — 1994'}, '1994', '1994');
check('title month vs tracker month', {title:'KCRA — May 2003', content_date:'November 2003'}, 'May 2003', 'May 2003');
check('commercial bracket wins', {title:'Your Wonderful Year 1950 (1991) — Commercial VHS', type:'commercial'}, '1991', '1991');
check('post-1983', {title:'Sacramento Television — Post-1983 — KCRA 3 (NBC)'}, '1983', 'Post-1983');
check('no title date, tracker', {title:'KVIE — Nature', content_date:'2003', date_confidence:'estimated'}, '2003', '2003 (estimated)');
check('tracker typo ignored', {title:'X — February–May 2005', content_date:'February 2, 2025'}, 'Feb 2005', 'February–May 2005');
check('decade title, tracker year', {title:'X — 1990s', content_date:'March 1994'}, 'Mar 1994', '1990s');
check('years past 2049 ignored', {title:'X — 2051'}, 'undated');

const s1=stationList({stations:['KCRA','kcra','KTXL; KCRA','日本テレビ']});
assert('stations de-dupe + no-slug name', JSON.stringify(s1.map(x=>x.name))==='["KCRA","KTXL","日本テレビ"]' && s1[2].slug==='');
assert('market slug', slug('Sacramento, CA') === 'sacramento-ca' && slug('International, North America') === 'international-north-america');

// Cue sheet parser tests
const sampleCue = `Program start times:
0:00:03 KCRA 3: NBC Nightly News
0:08:01 Decision 2004
1:09:19 Ask This Old House:
sticking closet doors`;
const parsed = parseCueBlock(sampleCue);
assert('cue block parses heading & 3 rows', parsed && parsed.heading === 'Program start times' && parsed.entries.length === 3);
assert('cue seconds & soft-wrap join', parsed && parsed.entries[2].seconds === 4159 && parsed.entries[2].text.includes('sticking closet doors'));

const rangeCue = `Contents:
00:00–00:10 — Tracking bumper
00:11–00:17 — Distributor slide
00:22–07:23 — "The Magnetic Telescope"`;
const parsedRange = parseCueBlock(rangeCue);
assert('cue range parses start/end times', parsedRange && parsedRange.entries[2].seconds === 22 && parsedRange.entries[2].endTime === '07:23');

assert('plain prose not mistaken for cues', !hasTimestamps('Recorded around 5:30 PM on KCRA.\n\nAnother paragraph at 6:00 PM.'));
assert('clock-time TV schedule rejected', !hasTimestamps('5:00 PM KCRA 3 News\n6:00 PM NBC Nightly News\n7:00 PM Wheel of Fortune'));
assert('clock-time range rejected', parseCueBlock('5:00–6:00 PM News\n6:00–7:00 PM Sports\n7:00–8:00 PM Weather') === null);
assert('xmlEscape strips control chars', xmlEscape('A & B\x07\x0B <c>') === 'A &amp; B &lt;c&gt;');
assert('hasTimestamps detects cue block', hasTimestamps(`Intro.\n\n${sampleCue}`));

const xssHtml = renderDescription(`Contents:\n0:00 — <script>alert(1)</script>\n0:10 — Safe\n0:20 — End`, 'good-ia-id');
assert('renderDescription escapes HTML', xssHtml.includes('&lt;script&gt;') && !xssHtml.includes('<script>') && xssHtml.includes('https://archive.org/details/good-ia-id?start=10'));

const badIaHtml = renderDescription(rangeCue, 'bad/id?x=1');
assert('renderDescription rejects bad IA id', !badIaHtml.includes('archive.org/details/bad') && badIaHtml.includes('<span class="cue-time">'));

// Transcript parser tests
const parsedTr = parseTranscript(`0:00:03 Welcome back to KCRA 3 news\n0:01:05 Coming up after the break\nwrapped continuation\n1:02:03 Good evening Sacramento`);
assert('parseTranscript parses timestamps & wraps',
  parsedTr.lineCount === 3 &&
  parsedTr.lines[0].seconds === 3 &&
  parsedTr.lines[1].seconds === 65 &&
  parsedTr.lines[1].text.includes('wrapped continuation') &&
  parsedTr.lines[2].seconds === 3723);

// check-catalog.js: the show and ad list
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-catalog-'));
  fs.mkdirSync(path.join(dir, 'tr'));
  fs.writeFileSync(path.join(dir, 'tr', 't0001.txt'), '0:00:03 Hello\n');
  const run = extra => {
    const one = { all: 1, published: 1 };
    fs.writeFileSync(path.join(dir, 'c.json'), JSON.stringify({ schema: 1,
      totals: { ...one, by_type: { 'off-air': one }, by_format: { VHS: one }, by_stage: {} },
      tapes: [{ id: 't0001', type: 'off-air', format: 'VHS', title: 'x', description: '', stations: [], network: '', market: '',
        market_city: '', market_state: '', national: false, content_date: '', content_year: null, content_month: null,
        date_confidence: 'unknown', duration_minutes: null, recording_speed: 'SP', digitized: '', ia_identifier: 'x', youtube: [],
        has_transcript: true, ...extra }] }));
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('./check-catalog.js', import.meta.url)), path.join(dir, 'c.json'), path.join(dir, 'tr')], { encoding: 'utf8' });
    return r.status === 0 ? 'ok' : r.stderr;
  };
  const show = { t: 6, kind: 'show', text: 'Channel 3 Reports' };
  const ads = { t: 300, end: 420, kind: 'ads', text: "Breuners, McDonald's (Big Mac)" };
  assert('show and ad list accepted', run({ contents: [show, ads] }) === 'ok');
  assert('no list accepted', run({}) === 'ok');
  fs.writeFileSync(path.join(dir, 'tr', 'vc0001.txt'), '0:00:03 Hello\n');
  fs.renameSync(path.join(dir, 'tr', 't0001.txt'), path.join(dir, 't0001.txt'));
  assert('VHS-C tape with a transcript accepted', run({ id: 'vc0001', format: 'VHS-C' }) === 'ok');
  assert('VHS-C home video transcript refused', /home-video tape cannot/.test(run({ id: 'vc0001', format: 'VHS-C', type: 'home-video' })));
  assert('home video refused', /home video can't be in/.test(run({ id: 'vc0001', format: 'VHS-C', type: 'home-video', has_transcript: false })));
  assert('unknown ID prefix refused', /bad tape ID/.test(run({ id: 'vx0001', format: 'VHS-C' })));
  fs.rmSync(path.join(dir, 'tr', 'vc0001.txt'));
  fs.renameSync(path.join(dir, 't0001.txt'), path.join(dir, 'tr', 't0001.txt'));
  for (const [desc, contents] of Object.entries({
    'guess refused': [{ ...show, text: 'Maybe (check)' }],
    'spaced guess refused': [{ ...show, text: 'Maybe ( check)' }],
    'unidentified ad refused': [{ ...ads, text: 'unidentified ad: a phone line' }],
    'unknown list key refused': [{ ...show, note: 'x' }],
    'times out of order refused': [ads, show],
    'ads without an end refused': [{ ...ads, end: undefined }],
    'empty list refused': []
  })) assert(desc, /t0001: /.test(run({ contents })));
  assert('list without a transcript refused', /contents without/.test(run({ contents: [show], has_transcript: false })));
  fs.rmSync(dir, { recursive: true });
}

console.log(bad ? bad + ' FAILED' : 'all passed');
if (bad) process.exit(1);

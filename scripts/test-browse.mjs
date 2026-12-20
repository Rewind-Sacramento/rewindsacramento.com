// Tests for the date and station rules in src/_data/browse.js (cases from the
// Dec 20, 2026 review). Run with: npm test
import f from '../src/_data/browse.js';
const { tapeDate, displayDate, stationList } = f._test;
const M=["","Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const w=b=>b.year?(b.month?M[b.month]+" ":"")+b.year:(b.decade?b.decade+"s":"undated");
let bad=0;
const check=(desc, t, wantFiled, wantShown) => {
  const tt={stations:[],type:'off-air',content_date:'',content_year:null,content_month:null,date_confidence:'unknown',ia_identifier:'x',...t};
  const d=tapeDate(tt), shown=displayDate(tt,d), filed=w(d);
  const ok=filed===wantFiled && (wantShown===undefined || shown===wantShown);
  if(!ok) bad++;
  console.log(ok?'ok  ':'FAIL', desc.padEnd(34), '| filed', filed.padEnd(9), '| shown', JSON.stringify(shown));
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
const sok=JSON.stringify(s1.map(x=>x.name))==='["KCRA","KTXL","日本テレビ"]' && s1[2].slug==='';
if(!sok) bad++;
console.log(sok?'ok  ':'FAIL', 'stations de-dupe + no-slug name   |', JSON.stringify(s1));
console.log(bad ? bad + ' FAILED' : 'all passed');
if (bad) process.exit(1);

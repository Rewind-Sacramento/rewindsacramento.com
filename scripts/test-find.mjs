// Tests for the matching rules in src/js/find-lines.js. Run with: npm test
import {
  straightQuotes, parseTerms, otherForms, makeRow, onOneLine, phraseAcrossLines, wordsNearby, closestLines, hasEveryWord, shownQuery,
} from '../src/js/find-lines.js';

let bad = 0;
const is = (desc, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'FAIL', desc, ok ? '' : `| got ${JSON.stringify(got)} | want ${JSON.stringify(want)}`);
};
const rows = [
  'They married simultaneously.',          // 0
  'David Eisenhower was there, of course.', // 1
  "It's called the City of Joy.",          // 2
  'A new day in the city.',                // 3
  'York, Pennsylvania',                    // 4
  'The Giants won again.',                 // 5
  'NBC promo (In-Laws)',                   // 6
  'Toys "R" Us and C++ <b>',               // 7
  'the end',                               // 8
  'nothing here',                          // 9
  'in the middle of the road',             // 10
].map(makeRow);
const marked = hits => [...hits].map(([i, r]) => [i, ...r.map(([s, e]) => rows[i].raw.slice(s, e))]);
const texts = q => parseTerms(q).map(t => t.text);

is('plain words', texts(' new  york '), ['new', 'york']);
is('quoted phrase', texts('"City of  Joy" film'), ['City of Joy', 'film']);
is('curly quotes', texts('“City of Joy”'), ['City of Joy']);
is('unpaired quote', texts('"City of'), ['City', 'of']);
is('only quotes', [texts('"'), texts('""'), texts('“ ”')], [[], [], []]);
is('curly to straight', straightQuotes('“City of Joy”'), '"City of Joy"');
is('only quotes match nothing', onOneLine(rows, parseTerms('"')).size, 0);

is('one line, phrase', marked(onOneLine(rows, parseTerms('"city of joy"'))), [[2, 'City of Joy']]);
is('one line, words', marked(onOneLine(rows, parseTerms('joy city'))), [[2, 'City', 'Joy']]);
is('part of a word', marked(onOneLine(rows, parseTerms('eisen'))), [[1, 'Eisen']]);
is('curly apostrophe', marked(onOneLine(rows, parseTerms('it’s'))), [[2, "It's"]]);
is('regex characters', marked(onOneLine(rows, parseTerms('c++ <b>'))), [[7, 'C++', '<b>']]);
is('overlapping terms', marked(onOneLine(rows, parseTerms('eisenhower eisen'))), [[1, 'Eisenhower']]);

is('phrase over two lines', marked(phraseAcrossLines(rows, parseTerms('"simultaneously David Eisenhower"'))),
  [[0, 'simultaneously'], [1, 'David', 'Eisenhower']]);
is('phrase past punctuation', marked(phraseAcrossLines(rows, parseTerms('"there of course"'))), [[1, 'there', 'of', 'course']]);
is('phrase needs its order', phraseAcrossLines(rows, parseTerms('"Eisenhower David"')).size, 0);
is('unquoted is not a phrase', phraseAcrossLines(rows, parseTerms('simultaneously David')).size, 0);

is('words within three lines', marked(wordsNearby(rows, parseTerms('new york giants'))), [[3, 'new'], [4, 'York'], [5, 'Giants']]);
is('words too far apart', wordsNearby(rows, parseTerms('joy giants')).size, 0);
is('closest line, rare word wins', marked(closestLines(rows, parseTerms('the promo'))), [[6, 'promo']]);
is('closest line, none', closestLines(rows, parseTerms('zzqqx')).size, 0);

is('other forms kept', otherForms('promos running', ['promo', 'Promo,', 'runs.', 'LoanGiant', 'promos']), ['promo', 'runs']);
is('other forms, short words', otherForms('toys r us', ['Recording', 'used', 'Toyota']), ['toyota']);
is('other form found', marked(wordsNearby(rows, parseTerms('promos'), ['promo'])), [[6, 'promo']]);
is('other form not assumed', wordsNearby(rows, parseTerms('promos')).size, 0);
is('unrelated form ignored', wordsNearby(rows, parseTerms('promos'), ['giants']).size, 0);

is('title has every word', hasEveryWord('Detroit Television, 2000', parseTerms('"2000 detroit"')), true);
is('title lacks a word', hasEveryWord('Detroit Television', parseTerms('detroit giants')), false);
is('shown: whole phrase', [shownQuery('"new york"'), shownQuery('“new york”')], ['new york', 'new york']);
is('shown: part phrase', shownQuery('"new york" giants'), '"new york" giants');
is('shown: two phrases', shownQuery('"a" "b"'), '"a" "b"');

if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log('All search matching tests passed.');

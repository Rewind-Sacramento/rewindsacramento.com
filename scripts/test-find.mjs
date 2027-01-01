// Tests for the matching rules in src/js/find-lines.js. Run with: npm test
import {
  straightQuotes, parseTerms, otherForms, makeRow, onOneLine, phraseHits, wordsNearby, closestLines, landing, shownQuery, statusText,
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

is('phrase over two lines', marked(phraseHits(rows, parseTerms('"simultaneously David Eisenhower"'))),
  [[0, 'simultaneously'], [1, 'David', 'Eisenhower']]);
is('phrase past punctuation', marked(phraseHits(rows, parseTerms('"there of course"'))), [[1, 'there', 'of', 'course']]);
is('phrase needs its order', phraseHits(rows, parseTerms('"Eisenhower David"')).size, 0);
is('unquoted is not a phrase', phraseHits(rows, parseTerms('simultaneously David')).size, 0);

is('words within three lines', marked(wordsNearby(rows, parseTerms('new york giants'))), [[3, 'new'], [4, 'York'], [5, 'Giants']]);
is('words too far apart', wordsNearby(rows, parseTerms('joy giants')).size, 0);
is('closest line, rare word wins', marked(closestLines(rows, parseTerms('the promo'))), [[6, 'promo']]);
is('closest line, none', closestLines(rows, parseTerms('zzqqx')).size, 0);

is('other forms kept', otherForms('promos running', ['promo', 'Promo,', 'runs.', 'LoanGiant', 'promos']), ['promo', 'runs']);
is('other forms, short words', otherForms('toys r us', ['Recording', 'used', 'Toyota']), ['toyota']);
is('other form found', marked(wordsNearby(rows, parseTerms('promos'), ['promo'])), [[6, 'promo']]);
is('other form not assumed', wordsNearby(rows, parseTerms('promos')).size, 0);
is('unrelated form ignored', wordsNearby(rows, parseTerms('promos'), ['giants']).size, 0);

for (const pair of ['cooking/cooked', 'walking/walked', 'denying/denied', 'celebrated/celebrating', 'believed/believing',
  'including/includes', 'flies/fly', 'skies/sky', 'running/runs', 'stories/story', 'promos/promo']) {
  const [a, b] = pair.split('/');
  is(`forms: ${pair}`, [otherForms(a, [a, b]), otherForms(b, [a, b])], [[b], [a]]);
}
is('forms: not pokemon/poked', otherForms('pokemon', ['pokemon', 'poked']), []);
is('forms: not new/news', otherForms('new', ['new', 'news']), []);
is('similar words only when nothing better', otherForms('digging', ['digitized']), ['digitized']);

is('phrase does not join two entries', phraseHits(rows, parseTerms('"simultaneously David"'), { acrossLines: false }).size, 0);
is('phrase inside an entry, past punctuation', marked(phraseHits(rows, parseTerms('"there of course"'), { acrossLines: false })), [[1, 'there', 'of', 'course']]);

// Landing: [kind or place, show list lines, transcript lines]
const land = (q, { list = [], transcript = [], about = [], forms } = {}) => {
  const r = landing({ list: list.map(makeRow), transcript: transcript.map(makeRow), about, terms: parseTerms(q), forms });
  return r.at === 'lines' ? [r.kind, [...r.list.keys()], [...r.transcript.keys()]] : r.at;
};
const ice = { list: ['Leicester Square', 'GEICO'], transcript: ['offices', 'Great ice fairs', 'an iceberg'] };
is('land: whole word beats letters inside one', land('ice', ice), ['match', [], [1]]);
is('land: start of a word beats the middle', land('ice', { ...ice, transcript: ['offices', 'an iceberg'] }), ['match', [], [1]]);
is('land: middle of a word as a fallback', land('ice', { list: ['GEICO', 'Venice'] }), ['inside', [1], []]);
is('land: similar word beats the middle of one', land('city', { transcript: ['electricity', 'citizens'], forms: ['citizens'] }), ['similar', [], [1]]);
is('land: other form', land('skies', { transcript: ['a', 'clear sky'], forms: ['sky'] }), ['forms', [], [1]]);
is('land: both forms', land('promo', { list: ['NBC promos', 'a promo'], forms: ['promos'] }), ['forms', [0, 1], []]);
is('land: unused form not mentioned', land('promo', { list: ['a promo'], forms: ['promos'] }), ['match', [0], []]);
const pbs = ['Next on Detroit Public Television.'];
is('land: phrase in the title stays at the top', land('"Detroit Television"', { transcript: pbs, about: ['Detroit Television, 2000'] }), 'top');
is('land: phrase not claimed', land('"Detroit Television"', { transcript: pbs }), ['close', [], [0]]);
is('land: phrase out of order not claimed', land('"Square Buckingham"', { transcript: ['Buckingham Palace to the Square'] }), ['close', [], [0]]);
is('land: part phrase not claimed', land('"new york" giants', { transcript: ['york giants are new'] }), ['close', [], [0]]);
is('land: phrase over lines', land('"married there"', { transcript: ['they married', 'there'] }), ['match', [], [0, 1]]);
is('land: words near', land('married there', { transcript: ['they married', 'there'] }), ['near', [], [0, 1]]);
is('land: unrelated form not claimed', land('pokemon', { transcript: ['he poked it'], forms: ['poked'] }), ['similar', [], [0]]);
is('land: symbols', land('c++', { transcript: ['vitamin C', 'C++ class'] }), ['match', [], [1]]);
is('land: words over title and facts', land('detroit wxyz', { about: ['Detroit Television', 'WXYZ 7'] }), 'top');
is('land: nowhere', land('zzqqx', { transcript: ['a'] }), 'nowhere');
is('status: closest', statusText('close', 2, 9, 'lines', '"a b"'), 'No lines match all of “a b”. Showing the closest 2 of 9.');
is('shown: whole phrase', [shownQuery('"new york"'), shownQuery('“new york”')], ['new york', 'new york']);
is('shown: part phrase', shownQuery('"new york" giants'), '"new york" giants');
is('shown: two phrases', shownQuery('"a" "b"'), '"a" "b"');

if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log('All search matching tests passed.');

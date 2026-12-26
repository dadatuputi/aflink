// The matching rules the page and the autocomplete worker share.
// If a case here has to change, the page's behavior is changing with it —
// which means the worker's suggestions change too. That is the point.
import test from 'node:test'
import assert from 'node:assert/strict'

import '../src/includes/js/search-match.js'
const { normalize, parseQuery, matchLink, prepareLink, matchPrepared, matchRanges, speller } = globalThis.AflinkSearch

const match = (link, query) => matchLink(link, parseQuery(query))
const LINK = { title: 'Office 365 Webmail / OWA / E-mail', url: 'https://portal.office.com', category: 'AIR FORCE INFORMATION' }

test('normalize folds case, accents and punctuation', () => {
  assert.equal(normalize('Café / E-Mail!').norm, 'cafeemail')
  assert.equal(normalize('').norm, '')
  // the map points every normalized character back at the original string
  const n = normalize('E-Mail')
  assert.equal(n.map[n.norm.indexOf('m')], 2)
})

test('a query word matches across punctuation', () => {
  assert.ok(match(LINK, 'email').matched)
  assert.ok(match(LINK, 'e-mail').matched)
  assert.ok(match(LINK, 'E-MAIL').matched)
})

test('every word must match', () => {
  assert.ok(match(LINK, 'webmail owa').matched)
  assert.ok(!match(LINK, 'webmail travel').matched)
})

test('a prepared link matches the same, query after query', () => {
  const link = { ...LINK, summary: 'Read mail', description: 'Calendar and contacts', milOnly: true }
  const prepared = prepareLink(link)
  for (const q of ['e-mail', 'owa webmail', 'portal.office', 'calendar', 'mil only', 'information', 'travel', '', 'e-mail']) {
    assert.deepEqual(matchPrepared(prepared, parseQuery(q)), match(link, q), q)
  }
})

test('single-character parts never match on their own', () => {
  // "e-mail" splits into "e" and "mail"; "e" is dropped, so a title with
  // "mail" still matches, but a title with only a stray "e" does not
  assert.ok(match({ title: 'Mail', url: '', category: '' }, 'e-mail').matched)
  assert.ok(!match({ title: 'Everest', url: '', category: '' }, 'e-mail').matched)
})

test('URL and category match too, without producing title highlights', () => {
  const byUrl = match(LINK, 'office.com')
  assert.ok(byUrl.matched)
  const byCategory = match(LINK, 'air force information')
  assert.ok(byCategory.matched)
  assert.deepEqual(match({ title: 'Weather', url: 'https://a.mil', category: 'OTHER' }, 'a.mil').ranges, [])
})

test('unofficial rows match on the word "unofficial"', () => {
  const link = { title: 'MilitaryCAC', url: 'https://militarycac.com/', category: 'UNOFFICIAL' }
  assert.ok(match(link, 'unofficial').matched)
  assert.ok(match(link, 'militarycac').matched)
})

test('ranges cover the matched text in the original title', () => {
  const { ranges } = match(LINK, 'owa')
  const [start, end] = ranges[0]
  assert.equal(LINK.title.slice(start, end + 1), 'OWA')
})

test('an empty query matches everything, as the unfiltered page does', () => {
  assert.ok(match(LINK, '').matched)
  assert.ok(match(LINK, '   ').matched)
})

test('summary and description match, without title highlights, and say so', () => {
  const link = { title: 'LOGMOD - Logistics Module', url: 'https://logmod.cce.af.mil', category: 'LOGISTICS READINESS',
    summary: 'Plans and tracks cargo and personnel moves for deployments', description: 'Schedules movement of cargo in support of contingency operations.' }
  const bySummary = match(link, 'deployments')
  assert.ok(bySummary.matched)
  assert.deepEqual(bySummary.ranges, [])
  assert.equal(bySummary.inText, true)
  assert.equal(match(link, 'contingency').inText, true)
  // a title match is not reported as a text match, even when the text has the word too
  const byTitle = match({ ...link, summary: 'logistics' }, 'logistics')
  assert.equal(byTitle.ranges.length, 1)
  assert.equal(byTitle.inText, false)
  assert.ok(!match(link, 'nothing').matched)
  // a link without either still matches the old way
  assert.ok(match(LINK, 'webmail').matched)
  assert.equal(match(LINK, 'webmail').inText, false)
})

test('snippet excerpts the text around the first matching word', () => {
  const { snippet } = globalThis.AflinkSearch
  const text = 'LOGMOD schedules, monitors and controls movement of cargo and personnel in support of contingency operations across the force.'
  const s = snippet(text, parseQuery('contingency'), 20)
  assert.ok(s.text.startsWith('…') && s.text.endsWith('…'), s.text)
  assert.ok(s.text.includes('contingency'))
  const [start, end] = s.ranges[0]
  assert.equal(s.text.slice(start, end + 1), 'contingency')
  assert.equal(snippet(text, parseQuery('absent')), null)
  assert.equal(snippet('', parseQuery('x')), null)
})

test('matchRanges highlights whichever words appear', () => {
  assert.equal(matchRanges('WEATHER & TIME', parseQuery('weather')).length, 1)
  assert.equal(matchRanges('SAFETY', parseQuery('weather')).length, 0)
})

test('summary and description matches start at a word', () => {
  // "about: appointment" normalizes to "aboutappointment"
  const link = { title: 'MyBiz+', url: 'https://mybiz.af.mil', category: 'PERSONNEL',
    summary: '', description: 'Use My Biz to view information about: appointment, position, salary' }
  assert.ok(!match(link, 'utap').matched)
  assert.ok(match(link, 'appoint').matched)
  assert.ok(match(link, 'salary').matched)
  // titles, URLs and categories still match anywhere
  assert.ok(match(link, 'biz').matched)
  assert.ok(match({ title: 'Webmail', url: '', category: '' }, 'mail').matched)
})

test('score ranks whole title > title start > word start (or a capital inside one, myPay) > inside a word > elsewhere', () => {
  const score = (title, query, extra = {}) => match({ title, url: '', category: '', ...extra }, query).score
  assert.equal(score('myPay', 'mypay'), 100)
  assert.equal(score('UTAPS (Unit Training Assembly Processing System)', 'utap'), 90)
  assert.equal(score('Military Pay Tables', 'pay'), 70)
  assert.equal(score('myPay | Leave and Earnings Statements', 'pay'), 70)
  assert.equal(score('Prepay | Leave and Earnings Statements', 'pay'), 40)
  assert.equal(score('Something', 'pay', { url: 'https://pay.mil' }), 25)
  assert.equal(score('Something', 'pay', { description: 'Pay statements' }), 15)
  assert.equal(score('Something', 'pay'), 0)
  // each word adds; a multi-word phrase in the title adds a bonus
  assert.ok(score('virtual Finance Page on AF Portal', 'af portal') > score('AFDS (Air Force Directory Services) portal', 'af portal'))
  // a word found only in pieces ranks below finding it whole
  assert.ok(score('E-mail', 'e-mail') > score('Mail and E things', 'e-mail'))
})

test('filler typed before a word counts when the name holds it', () => {
  const score = (title, query, extra = {}) => match({ title, url: '', category: '', ...extra }, query).score
  assert.ok(score('MyVector', 'my vector') > score('Red Vector Program', 'my vector'))
  assert.ok(score('My Training', 'go to my training') > score('Training and Force Development', 'go to my training'))
  assert.ok(score('Legal', 'power of attorney', { terms: 'power of attorney' }) > score('Attorney power', 'power of attorney'))
  assert.equal(score('LeaveWeb', 'my leave'), score('LeaveWeb', 'leave'))
  assert.equal(score('My', 'my'), 100)
})

test('the reported case: exact and prefix title matches beat a description match', () => {
  const words = parseQuery('utap')
  const links = [
    { title: 'MyBiz+ [.mil]', url: 'https://mybiz.af.mil', category: 'PERSONNEL', description: 'access the utap report' },
    { title: 'UTAPS (Unit Training Assembly Processing System)', url: 'https://utaps.af.mil', category: 'PERSONNEL' },
    { title: 'UTAPSWeb - Reserve Unit Training Assembly Participation System', url: 'https://utapsweb.afrc.af.mil', category: 'OTHER' },
  ]
  const ranked = links.map((l, i) => ({ l, i, s: matchLink(l, words).score }))
    .sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.l.title.split(' ')[0])
  assert.deepEqual(ranked, ['UTAPS', 'UTAPSWeb', 'MyBiz+'])
})

const spell = (...links) => speller(links.map(link => prepareLink(link)))

test('a query that finds nothing is respelled with the words the links use', () => {
  const fix = spell(LINK, { title: 'myPay', summary: 'Pay statements' }, { title: 'DTS', summary: 'Travel vouchers and orders' }, { title: 'Travel Card' })
  for (const [typed, fixed] of [
    ['mypya', 'mypay'],                          // swapped
    ['myppay', 'mypay'],                         // one too many
    ['webmil', 'webmail'],                       // one missing
    ['Trabel', 'travel'],                        // one wrong
    ['statmenst', 'statements'],                 // two slips in a long word
    ['travel vuochers', 'travel vouchers'],      // the right word stays as typed
    ['trvel vochers', 'travel vouchers'],
  ]) assert.equal(fix(typed), fixed, typed)
})

test('a query is not respelled on a weak guess', () => {
  const fix = spell({ title: 'Help Desk' }, { title: 'myPay' }, { title: 'DTS' })
  for (const typed of [
    'hello',                    // two slips from "help", in a short word
    'dst',                      // three letters fit too many acronyms
    'mypya zzzzz',              // a word nothing is close to
    'mypya desk',               // no link has both
    'mypay', 'mypay desk',      // nothing is misspelled
    'hepl dekx mypya',          // too many wrong words
    '', '  ', 'x'.repeat(200),
  ]) assert.equal(fix(typed), null, typed)
})

test('between equally close words, the one more links use wins', () => {
  assert.equal(spell({ title: 'Trail' }, { title: 'Train' }, { title: 'Train yard' })('traix'), 'train')
})

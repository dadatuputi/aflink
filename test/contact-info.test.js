// Contact info is stripped from portal descriptions and never served.
// All names, numbers and addresses here are made up (555, example.mil).
import test from 'node:test'
import assert from 'node:assert/strict'

import { stripContactInfo, hasContactInfo } from '../search_worker/src/contact-info.js'
import { sanitize } from '../search_worker/src/submit.js'
import { applySource } from '../scripts/af-merge.js'
import { readLinkFiles, assembleLinks } from '../scripts/assemble-links.js'

const BODY = 'Widget lists formal courses run by MAJCOMs. It is open to anyone with a CAC on a .mil or .gov network.'
const WIDGET = `${BODY} If you require the ability to edit courses, please contact: HQ XYZ/A1, Widget Inbox, widget.inbox@example.mil.`

test('a lower-case "please contact" and its inbox are cut', () => {
  assert.equal(stripContactInfo(WIDGET), BODY)
})

test('numbers and addresses go wherever they sit in the description', () => {
  const cases = [
    // labelled POC block, no lead phrase
    ['Widget tracks tests. Point of Contact: Jane Doe, XYZ/A5, DSN 555-0100, jane.doe@example.mil', 'Widget tracks tests.'],
    // run-on with no period before the lead
    ['Widget tracks ideas For questions regarding the program, contact Jane or (555) 555-0100.', 'Widget tracks ideas'],
    // the whole lead sentence goes, not just from "please contact"
    ['Learn SharePoint here. For account actions, please contact us at (555) 555-0100 or DSN 555-0100.', 'Learn SharePoint here.'],
    // a dotted address is not a sentence break
    ['Borrow eBooks at a library. Contact XYZ.ABC.library@example.mil for questions', 'Borrow eBooks at a library.'],
    // a lower-case lead that leads to a contact verb
    ['Widget tracks tests, for assistance call Jane Doe in Bldg 5', 'Widget tracks tests'],
    ['Widget tracks tests; for assistance see Jane Doe in Bldg 5, Room 12.', 'Widget tracks tests'],
    ['Widget tracks tests, for support reach out to MSgt Jane Doe.', 'Widget tracks tests'],
    ['Widget tracks tests, for questions ask Jane Doe', 'Widget tracks tests'],
    ['Widget tracks tests, for support call or email Jane Doe', 'Widget tracks tests'],
    ['Widget tracks tests, for technical issues submit a help desk ticket', 'Widget tracks tests'],
    ['Widget tracks tests, for assistance contact details: MSgt Doe, Bldg 5', 'Widget tracks tests'],
    ['Widget tracks tests, for access submit DD Form 2875 to Jane Doe', 'Widget tracks tests'],
    ['Widget tracks tests, for assistance please email jdoe', 'Widget tracks tests'],
    ['Widget tracks tests, for assistance email jane.doe@example.mil', 'Widget tracks tests'],
    ['Widget tracks tests, for questions feel free to call Jane Doe', 'Widget tracks tests'],
    ['Widget tracks tests, for technical support users to call Jane Doe in Bldg 5', 'Widget tracks tests'],
    ['Widget tracks tests, for assistance see your program manager, Jane Doe', 'Widget tracks tests'],
    ['Widget tracks tests, for support: Jane Doe, Bldg 5', 'Widget tracks tests'],
    ['Widget tracks tests, for support: DSN 555-0100', 'Widget tracks tests'],
    ['Widget tracks tests, for technical support the POC is MSgt Jane Doe', 'Widget tracks tests'],
    ['Widget tracks tests; for access to widget.example.mil contact Jane Doe', 'Widget tracks tests'],
    ['Widget tracks tests, for assistance see 1st Lt Jane Doe', 'Widget tracks tests'],
    ['Widget tracks tests, for support dial 5-0100', 'Widget tracks tests'],
    ['Widget tracks tests, for assistance speak with Doe in Bldg 5', 'Widget tracks tests'],
    ['Widget tracks tests, for technical data dial 5-0100', 'Widget tracks tests'],
    ['Widget tracks tests, for technical training go through Doe', 'Widget tracks tests'],
    ['Widget tracks tests.Phone: 555 0100', 'Widget tracks tests.'],
    // two paragraphs joined without a space
    ['Widget tracks testsFor questions contact Jane Doe in Bldg 5', 'Widget tracks tests'],
    // any capitalization
    ['Widget tracks tests. For Technical Support contact John Doe in Bldg 5.', 'Widget tracks tests.'],
    ['Widget tracks tests. FOR SUPPORT CONTACT John Doe.', 'Widget tracks tests.'],
    ['Widget tracks tests, for assistance Contact Jane Doe', 'Widget tracks tests'],
    // a number with no lead phrase
    ['Widget supports HR. To reach the office, call DSN 555-0100 or Comm (555) 555-0100.', 'Widget supports HR.'],
    ['Call 1-800-555-HELP for help', ''],
  ]
  for (const [input, expected] of cases) {
    const out = stripContactInfo(input)
    assert.equal(out, expected, input)
    assert.ok(!hasContactInfo(out), input)
  }
})

test('descriptions without contact info are left alone', () => {
  for (const text of [
    'The Hazard Communication Standard (29 CFR 1910.1200) requires the data be readily accessible.',
    'Update contact information in DEERS, view ID cards and manage TRICARE enrollments.',
    'Shows data feeds D002A, D035T and Q310 for FY 2024-2025.',
    'Air Force website for technical orders and publications. Search by number.',
    'Compare Hotels.com 2025 rates.',
    'A central portal for quick access to training records.',
    'Effective 01 July 2011, the new website replaced the old one.',
  ]) assert.equal(stripContactInfo(text), text)
})

const SOURCE = 'index:manageApplications'
const link = extra => ({ contentId: `c${'1'.padEnd(32, '0')}`, title: 'Widget', link: 'https://widget.example.mil', ...extra })

test('the worker strips contact info from a submission', () => {
  const clean = sanitize({ source: SOURCE, afpCategorizedLinksDto: { links: { TRAINING: [link({ description: WIDGET })] } } })
  assert.equal(clean.pages[0].links.TRAINING[0].description, BODY)
  const only = sanitize({ source: SOURCE, afpCategorizedLinksDto: { links: { TRAINING: [link({ description: 'Help desk: DSN 555-0100' })] } } })
  assert.equal(only.pages[0].links.TRAINING[0].description, undefined)
})

test('the sync stores no contact info, and drops a contact-only description', () => {
  const file = links => ({ afpCategorizedLinksDto: { links } })
  const description = d => Object.values(d.afpCategorizedLinksDto.links).flat()[0].description
  let d = applySource(file({}), SOURCE, { TRAINING: [link({ description: WIDGET })] }, '2026-11-16')
  assert.equal(description(d), BODY)
  d = applySource(d, SOURCE, { TRAINING: [link({ description: 'Email widget@example.mil for access' })] }, '2026-11-17')
  assert.equal(description(d), undefined)
})

test('no served description or summary holds an email address or phone number', () => {
  const { links, unofficial } = assembleLinks(readLinkFiles('src/links'), { today: new Date().toISOString().slice(0, 10) })
  const leaks = [...Object.values(links).flat(), ...unofficial]
    .flatMap(l => ['description', 'summary']
      .filter(f => typeof l[f] === 'string' && hasContactInfo(l[f]))
      .map(f => `${l.contentId} ${f}`))
  assert.deepEqual(leaks, [])
})

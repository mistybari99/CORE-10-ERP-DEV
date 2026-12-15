// Q08 UI-13 projects a nullable account count. Exercise the actual Books picker in each workspace profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLanguage, PROFILE_IDS } from '../web/language.js';
import { setImmediate as next } from 'node:timers/promises';
import { SCREENS, mountWorkspace } from '../web/workspace.js';

const bundle = JSON.parse(readFileSync(new URL('../web/workspace-locales.json', import.meta.url), 'utf8'));
const company = SCREENS.find(s => s.id === 'b04_ledger').extraLists.find(s => s.heading === 'ws.companies');
const request = company.rowActions.find(a => a.op === 'b04_request_chart_approval');
const picker = request.fields.find(f => f.name === 'account_definition_ref').source;

for (const profile of PROFILE_IDS) {
  test(`Books chart picker distinguishes unknown, zero and measured counts in ${profile}`, () => {
    const lang = createLanguage(bundle, profile);
    const unknown = lang.resolve('ws.value.UNKNOWN');
    assert.equal(unknown.missing || unknown.fallback, false);
    const chart = { kind: 'CHART', id: 'chart-id', label: 'synthetic-shop-chart/1', state: 'CURRENT' };
    for (const accounts of [null, undefined, 0, 4]) {
      const row = { ...chart, accounts };
      assert.equal(picker.label(row, lang.t), chart.label + ' · ' + (accounts ?? unknown.text));
      assert.equal(picker.value(row), chart.id);
      assert.equal(picker.disabled(row), false);
      assert.equal(picker.disabled({ ...row, state: 'EXPIRED' }), true);
    }
  });
}

// A small in-memory document exercises the real list rendering, offline.
class Element {
  constructor(tag) {this.tag=tag;this.children=[];this.dataset={};this.ownerDocument=doc;this.className='';}
  append(...children) {this.children.push(...children);}
  replaceChildren(...children) {this.children=children;}
  setAttribute(name,value){ this[name]=value; }
  querySelector(){return null;}
  querySelectorAll(){return [];}
  addEventListener(){}
  set textContent(v){this.replaceChildren(String(v));}
  get textContent(){return this.children.map(e=>typeof e==='string'?e:e.textContent).join('');}
  all(name) {return [ ...(name==null||this.tag===name?[this]:[]), ...this.children.filter(ch=>ch instanceof Element).flatMap(v=>v.all(name)) ];}
}
const doc={createElement:tag=>new Element(tag)};

for (const profile of PROFILE_IDS) {
  test(`Books lists show unknown counts and a test-only notice in ${profile}`, async t => {
    const lang = createLanguage(bundle, profile);
    const unknown = lang.t('ws.value.UNKNOWN');
    const charts = [{}, { accounts: null }, { accounts: 0 }, { accounts: 4 }].map((fields, i) =>
      ({ kind: 'CHART', state: 'CURRENT', id: 'id-' + i, label: 'chart-' + i, ...fields }));
    const catalog = { screens: { b04_ledger: { ops: ['b04_request_chart_approval'], authority: [] } },
      ops: { b04_books: { kind: 'read' }, b04_request_chart_approval: { outcome: 'SUPPORTED', action: 'PublishChartOfAccounts' } },
      visibility: 'RELEASED_ONLY' };
    t.mock.method(globalThis, 'fetch', async url => {
      assert.equal(url, '/workspace-locales.json');
      return { json: async () => bundle };
    });
    const root = new Element('section');
    const ws = mountWorkspace(root);
    await ws.setProfile(profile);
    ws.connect({ workspaces: [{ tenant_id: 'test', scope_id: 'test' }], post: async op => ({
      status: 200, body: op === 'catalog' ? catalog : { rows: op === 'b04_books' ? charts : [] }
    }) });
    await next();
    ws.show('b04_ledger');
    await next();
    const cards = root.all('article');
    for (const [i, expected] of [unknown, unknown, '0', '4'].entries()) {
      const card = cards.find(c => c.all('h4')[0]?.textContent === charts[i].label);
      const terms = card.all('dt').map(node => node.textContent);
      assert.ok(terms.includes(lang.t('ws.field.accounts')));
      assert.equal(card.all('dd')[terms.indexOf(lang.t('ws.field.accounts'))].textContent, expected);
      assert.ok(!terms.includes(lang.t('ws.field.valid_to')));
    }
    const note = root.all('p').find(n => n.className === 'ws-provisional');
    assert.ok(note.textContent.includes(lang.t('ws.provisionalMark')));
    assert.match(note.textContent, { BN: /শুধু পরীক্ষার/, EN: /test data only/i, ENG_BNG: /শুধু Test Data/ }[profile]);
  });
}

'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {latest,validate}=require('../catalog.cjs');
const {compare,captureGroups,draft,run}=require('./report.cjs');
const {createCollector,price,listing}=require('./sources.cjs');
const menus=latest();
const get=id=>menus.find(m=>m.id===id);
const today='2026-12-30';

test('change, conflict, new listing, missing row and failure stay separate',()=>{
  const m=get('jollibee');
  const group={status:'read',source:m.sources.main,rows:[
    {name:'1 miếng Gà Giòn Vui Vẻ',price:34000},
    {name:'Cơm Gà Giòn Vui Vẻ',price:48000},
    {name:'Cơm Gà Giòn Vui Vẻ',price:49000},
    {name:'Món thử',price:55000}
  ]};
  const results=compare(m,[group,{status:'unavailable',source:m.sources.drink}]);
  assert.deepEqual(results.changes.map(x=>[x.offerId,x.previous,x.price]),[['chicken',33000,34000]]);
  assert.deepEqual(results.other.map(x=>x.status),['unmatched','conflict']);
  assert.ok(results.notSeen.every(o=>m.offers.find(x=>x.id===o.offerId).source==='main'));
  const pending=draft(m,results,today);
  assert.equal(pending.offers.length,m.offers.length);
  assert.equal(pending.offers.find(x=>x.id==='chicken').price,34000);
  assert.equal(pending.offers.find(x=>x.id==='rice').price,48000);
  assert.throws(()=>validate(pending),/pendingReview/);
  assert.equal(m.offers.find(x=>x.id==='chicken').price,33000);
});

test('VND parsing requires a single unambiguous price',()=>{
  assert.equal(price('33,000 ₫'),33000);
  assert.equal(price('1.020.000 đ'),1020000);
  assert.equal(price('69.000 đ 89.000 đ'),null);
  assert.ok(listing({name:'Combo',amount:'38.000 ₫',declared:38000}).price);
  assert.ok(!listing({name:'Combo',amount:'38.000 ₫',declared:49000}).price);
});

test('different location, unknown source or future date fails capture validation',()=>{
  const m=get('popeyes');
  const input={menuId:m.id,scope:m.scope,channel:m.channel,observed:today,
    pages:[{source:m.sources.main,rows:[{offerId:'p1102',name:'1 miếng gà giòn',price:39000}]}]};
  assert.equal(captureGroups(m,input,today)[0].rows[0].price,39000);
  assert.throws(()=>captureGroups(m,{...input,scope:'HN-preview'},today),/scope/);
  assert.throws(()=>captureGroups(m,{...input,observed:'2027-01-01'},today),/date/);
  assert.throws(()=>captureGroups(m,{...input,pages:[{...input.pages[0],source:'https://example.org'}]},today),/source/);
});

test('robots denial skips every page and restricted sources use captures',async()=>{
  const urls=[];
  const collector=createCollector({
    fetcher:async url=>{urls.push(url.href);return new Response('User-agent: *\nDisallow: /')},
    launch:()=>{throw Error('Browser should not launch')}
  });
  const blocked=await collector.collect(get('jollibee'));
  const capture=await collector.collect(get('kfc'));
  assert.equal(urls.length,1);
  assert.equal(blocked.length,7);
  assert.ok(blocked.every(s=>s.status==='unavailable'&&s.reason.includes('Robots')));
  assert.equal(capture[0].status,'capture-needed');
});

test('eight brands and 18 separate price scopes go through the same report',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'goigon-review-'));
  const input=path.join(tmp,'input'),output=path.join(tmp,'out');
  fs.mkdirSync(input);
  const kfc=get('kfc');
  fs.writeFileSync(path.join(input,'kfc.json'),JSON.stringify({
    menuId:kfc.id,scope:kfc.scope,channel:kfc.channel,observed:today,
    pages:[{source:kfc.sources.chicken,rows:[{name:'Test listing',price:106000}]}]
  }));
  const report=await run(output,{input,today,offline:true});
  assert.equal(report.menus.length,18);
  assert.equal(new Set(report.menus.map(m=>m.brand)).size,8);
  assert.equal(report.menus.find(m=>m.id==='kfc').other.length,1);
  assert.ok(report.menus.filter(m=>m.context).every(m=>m.sources[0].status==='capture-needed'));
  assert.deepEqual(fs.readdirSync(output).sort(),['report.json','report.md']);
  fs.rmSync(tmp,{recursive:true,force:true});
});

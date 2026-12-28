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
  const popeyes=get('popeyes');
  fs.writeFileSync(path.join(input,'popeyes.json'),JSON.stringify({
    menuId:popeyes.id,scope:popeyes.scope,channel:popeyes.channel,observed:today,
    pages:[{source:popeyes.sources.main,rows:[{offerId:'p1102',name:'1 miếng gà giòn',price:39000}]}]
  }));
  const report=await run(output,{input,today,offline:true});
  assert.equal(report.menus.length,18);
  assert.equal(new Set(report.menus.map(m=>m.brand)).size,8);
  assert.equal(report.menus.find(m=>m.id==='kfc').other.length,1);
  assert.ok(report.menus.filter(m=>m.context).every(m=>m.sources[0].status==='capture-needed'));
  assert.deepEqual(fs.readdirSync(output).sort(),['popeyes.draft.json','report.json','report.md']);
  const proposal=JSON.parse(fs.readFileSync(path.join(output,'popeyes.draft.json')));
  assert.equal(proposal.offers.find(x=>x.id==='p1102').price,39000);
  assert.throws(()=>validate(proposal),/pendingReview/);
  assert.equal(get('popeyes').offers.find(x=>x.id==='p1102').price,38000);
  fs.rmSync(tmp,{recursive:true,force:true});
});

test('official McDonald’s capture keeps four Big Mac prices separate',async()=>{
  const {mcdonaldsGroups}=require('./report.cjs');
  const rows=['Burger Big Mac Dine in: 76,000 VNĐ Dine in Tan Son Nhat: 86,000 VNĐ Delivery: 79,000 VNĐ Tourist Stores: 79,000 VNĐ'];
  const source=get('mcdonalds').sources.main;
  const {build}=require('../import-mcdonalds.cjs');
  const parsed=build({observed:today,categories:{chinh_banh_burger:{url:source,rows}}});
  for(const suffix of ['','-airport','-delivery','-tourist']){
    const menu=get('mcdonalds'+suffix);
    const result=compare(menu,mcdonaldsGroups(menu,parsed,today));
    assert.equal(result.matched,1);
    assert.deepEqual(result.changes.map(x=>x.price),suffix==='-airport'?[86000]:[]);
  }
});

test('the browser extractors preserve identifiers, delivery scope and promotion ambiguity',{
  skip:process.env.MENU_REVIEW_BROWSER_TEST!=='1'
},async()=>{
  const {extractJollibee,extractPopeyes}=require('./sources.cjs');
  const browser=await require('playwright').chromium.launch();
  try{
    const page=await browser.newPage();
    await page.setContent('<html lang="vi"><ul><li class="product-item">'
      +'<strong class="product-item-name-text">1 miếng Gà Giòn Vui Vẻ</strong>'
      +'<div class="product-item-description">1 Gà + 1 Tương</div>'
      +'<span data-price-type="finalPrice" data-price-amount="33000"><span class="price">33,000 ₫</span></span>'
      +'</li></ul></html>');
    const jollibee=(await page.evaluate(extractJollibee)).map(listing);
    assert.equal(jollibee[0].price,33000);
    assert.equal(jollibee[0].details,'1 Gà + 1 Tương');
    await page.setContent('<main><div role="tab" aria-selected="true">Giao hàng tận nơi</div>'
      +'<div role="tabpanel"><input></div>'
      +'<div class="product-card"><img alt="Crispy Chicken-1102"><div class="product-name">1 miếng gà giòn</div><p>38.000 <span>đ</span></p></div>'
      +'<div class="product-card"><img alt="Promotion-777"><div class="product-name">Deal 39K</div><p>65.000 <span>đ</span></p></div></main>');
    const popeyes=(await page.evaluate(extractPopeyes)).map(listing);
    assert.equal(popeyes[0].offerId,'p1102');
    assert.equal(popeyes[0].price,38000);
    assert.equal(popeyes[1].note,'Promotion or ambiguous displayed price');
    await page.locator('input').fill('Address-selected test');
    await assert.rejects(page.evaluate(extractPopeyes),/before selecting an address/);
  }finally{await browser.close()}
});

test('one configured feed covers every scope and produces a draft only after a real price change',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'goigon-feed-'));
  const endpoint='https://menus.example.org/authorized';
  const menuIds=menus.map(menu=>menu.id);
  const payload={schema:1,menus:menus.map(menu=>{
    const {id:menuId,scope,channel,context}=menu;
    const {name,id,price,source}=menu.offers[0];
    return {menuId,scope,channel,context,observed:today,pages:[
      {source:menu.sources[source],rows:[{name,offerId:id,price}]}
    ]};
  })};
  try{
    const feedConfig=JSON.stringify([{url:endpoint,bearer:'test-only-secret',menuIds}]);
    let requests=0;
    const feedFetcher=async(url,options)=>{
      requests++;
      assert.equal(url.href,endpoint);
      assert.equal(options.headers.authorization,'Bearer test-only-secret');
      assert.equal(options.redirect,'error');
      return Response.json(payload);
    };
    const staleCollector={
      collect:async()=>{throw Error('The direct website should not be used for a configured feed')},
      close:async()=>{}
    };
    const opts={today,collector:staleCollector,input:tmp,feedConfig,feedFetcher};
    const unchanged=path.join(tmp,'unchanged');
    const first=await run(unchanged,opts);
    assert.equal(requests,1);
    assert.equal(first.menus.length,18);
    assert.ok(first.menus.every(menu=>menu.matched===1&&menu.changes.length===0&&menu.sources[0].origin==='authorized feed'));
    assert.deepEqual(fs.readdirSync(unchanged).sort(),['report.json','report.md']);
    assert.ok(!JSON.stringify(first).includes('test-only-secret'));
    payload.menus.find(m=>m.menuId==='kfc').pages[0].rows[0].price+=1000;
    const changed=path.join(tmp,'changed');
    const second=await run(changed,opts);
    assert.equal(requests,2);
    assert.equal(second.menus.flatMap(menu=>menu.changes).length,1);
    assert.deepEqual(fs.readdirSync(changed).sort(),['kfc.draft.json','report.json','report.md']);
    const pending=JSON.parse(fs.readFileSync(path.join(changed,'kfc.draft.json')));
    assert.throws(()=>validate(pending),/pendingReview/);

    const failed=await run(path.join(tmp,'failed'),{...opts,
      feedFetcher:async()=>new Response(null,{status:403})});
    assert.ok(failed.menus.every(menu=>menu.sources[0].reason==='Authorized feed HTTP 403'&&menu.changes.length===0));
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
});

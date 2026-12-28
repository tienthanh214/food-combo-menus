'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {isDeepStrictEqual}=require('node:util');
const {latest,validate,order}=require('../catalog.cjs');
const {build:buildMcDonalds}=require('../import-mcdonalds.cjs');
const {createCollector}=require('./sources.cjs');
const {configuredFeeds,loadFeeds}=require('./feeds.cjs');

const normalize=name=>name.normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\d]+/gu,' ').trim();
const aliases={jollibee:{'1 miếng gà giòn vui vẻ':'chicken'}};
const properDay=date=>typeof date==='string'&&/^\d{4}-\d\d-\d\d$/.test(date)&&
  Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date;
const clean=text=>String(text).replace(/[\r\n|<>]/g,' ').trim();

function compare(menu,groups){
  const offers=menu.offers;
  const sightings=new Map();
  const uncovered=new Set();
  const other=[];
  for(const group of groups){
    if(group.status!=='read')continue;
    for(const o of offers){
      const seeAll=group.source===menu.sources.main&&menu.id==='popeyes';
      if(seeAll||menu.sources[o.source]===group.source)uncovered.add(o.id);
    }
    for(const row of group.rows){
      const title=normalize(row.name);
      const matches=row.offerId
        ?offers.filter(offer=>offer.id===row.offerId)
        :offers.filter(offer=>menu.sources[offer.source]===group.source&&
          (normalize(offer.name)===title||aliases[menu.id]?.[title]===offer.id));
      if(matches.length!==1||!row.price){
        other.push({...row,source:group.source,status:row.note?'unpriced':matches.length?'ambiguous':'unmatched'});
        if(matches.length===1)uncovered.delete(matches[0].id);
        continue;
      }
      const prior=matches[0];
      uncovered.delete(prior.id);
      const hits=sightings.get(prior.id)||[];
      hits.push({...row,source:group.source});
      sightings.set(prior.id,hits);
    }
  }
  const changes=[];
  let matched=0;
  for(const [id,hits] of sightings){
    const offer=offers.find(o=>o.id===id);
    const conflicting=new Set(hits.map(r=>JSON.stringify([r.price,normalize(r.name),normalize(r.details||'')]))).size>1;
    if(conflicting){
      other.push({name:offer.name,status:'conflict',evidence:hits});
      continue;
    }
    matched++;
    if(offer.price!==hits[0].price)changes.push({
      offerId:id,name:offer.name,previous:offer.price,price:hits[0].price,
      scope:menu.scope,channel:menu.channel,variantReview:!!offer.variants,evidence:hits
    });
  }
  return {
    id:menu.id,brand:menu.brand,baseVersion:menu.version,reviewBy:menu.reviewBy,scope:menu.scope,channel:menu.channel,context:menu.context,
    sources:groups.map(({rows,...group})=>({...group,...(rows?{listings:rows.length}:{})})),
    matched,changes,other,notSeen:[...uncovered].map(id=>({offerId:id,name:offers.find(o=>o.id===id).name}))
  };
}

function captureGroups(menu,input,today,origin='supplied capture'){
  assert(input.menuId===menu.id&&input.scope===menu.scope&&input.channel===menu.channel,'Capture menu scope differs');
  assert(isDeepStrictEqual(input.context,menu.context),'Capture price group differs');
  assert(properDay(input.observed)&&input.observed>=menu.observed&&input.observed<=today,'Capture date is outside the review window');
  assert(Array.isArray(input.pages)&&input.pages.length,'Missing capture pages');
  return input.pages.map(({source,rows})=>{
    assert(Object.values(menu.sources).includes(source),'Unknown capture source');
    assert(Array.isArray(rows)&&rows.length,'No capture listings');
    const listings=rows.map(({name,price,offerId,details})=>{
      assert(typeof name==='string'&&name.trim()&&Number.isSafeInteger(price)&&price>0&&price<=1e9,'Invalid captured listing');
      assert(details===undefined||typeof details==='string','Invalid listing details');
      if(offerId!==undefined){
        assert(menu.offers.some(o=>o.id===offerId&&menu.sources[o.source]===source),'Offer does not belong to this page');
      }
      return {name,price,offerId,details};
    });
    return {status:'read',origin,observed:input.observed,source,rows:listings};
  });
}

function mcdonaldsGroups(menu,parsed,today){
  if(!parsed)return null;
  const candidate=parsed.menus.find(m=>m.id===menu.id);
  if(!candidate)return [{status:'capture-needed',source:menu.sources.main,reason:'No matching price group in the category capture'}];
  assert(candidate.scope===menu.scope&&candidate.channel===menu.channel&&isDeepStrictEqual(candidate.context,menu.context),'McDonald’s price scope differs');
  assert(candidate.observed>=menu.observed&&candidate.observed<=today,'Category capture predates the catalog or is dated in the future');
  const bySource=Map.groupBy(candidate.offers,o=>candidate.sources[o.source]);
  return [...bySource].map(([source,offers])=>({
    status:'read',origin:'supplied category capture',observed:candidate.observed,source,
    rows:offers.map(o=>({offerId:o.id,name:o.name,price:o.price}))
  }));
}

function draft(menu,result,today){
  // The existing catalog validator refuses drafts with any pending review.
  const next=structuredClone(menu);
  const changes=new Map(result.changes.map(change=>[change.offerId,change]));
  next.version=today+'.'+(today===menu.observed?Number(menu.version.split('.')[1])+1:1);
  next.observed=today;
  next.reviewBy=new Date(Date.parse(today)+7*86400000).toISOString().slice(0,10);
  assert(order(next,menu)>0,'Draft date must follow published version');
  for(const offer of next.offers){
    const change=changes.get(offer.id);
    if(change&&!change.variantReview)offer.price=change.price;
    offer.pendingReview=true;
  }
  return next;
}

function summary(report){
  const out=[
    '# Menu review · '+report.today,'',
    'Review proposed changes against the source. An absent listing can mean a partial capture, a page change or a location difference.',
    '',
    '| Menu | Status | Source pages read | Matched | Price changes | Unmatched or ambiguous | Not seen |', '|---|---|---:|---:|---:|---:|---:|'
  ];
  for(const m of report.menus){
    const read=m.sources.filter(p=>p.status==='read').length;
    const status=(read===m.sources.length?'Captured':read?'Partial':m.sources.some(p=>p.status==='unavailable')?'Source unavailable':'Capture needed')+
      (m.reviewBy<report.today?' · Verification overdue':'');
    out.push('| '+m.id+' | '+status+' | '+read+'/'+m.sources.length+' | '+m.matched+' | '+m.changes.length+' | '+m.other.length+' | '+m.notSeen.length+' |');
  }
  for(const m of report.menus){
    const issues=m.sources.filter(s=>s.status!=='read');
    if(!issues.length&&!m.changes.length)continue;
    out.push('','## '+m.id,'');
    for(const s of issues)out.push('- '+clean(s.reason)+' '+s.source);
    for(const x of m.changes)out.push('- '+clean(x.name)+' · '+x.previous.toLocaleString('vi-VN')+' → '+x.price.toLocaleString('vi-VN')+' ₫'+(x.variantReview?' · Check each option':'')+' · '+x.evidence[0].source);
  }
  out.push('','See the menu-review artifact for evidence and drafts. GitHub Pages receives approved snapshots through the separate publishing workflow.','');
  return out.join('\n');
}

async function run(output,{input='review-inputs',offline=false,collector,menus=latest(),feedConfig,feedFetcher,
  today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date())}={}){
  assert(properDay(today),'Invalid review date');
  fs.mkdirSync(output);
  const mcFile=path.join(input,'mcdonalds-categories.json');
  let mc,mcError;
  if(fs.existsSync(mcFile)){
    try{mc=buildMcDonalds(JSON.parse(fs.readFileSync(mcFile,'utf8')))}
    catch(error){mcError=error.message}
  }
  const feeds=configuredFeeds(feedConfig,menus);
  const {captures,errors}=await loadFeeds(offline?[]:feeds,feedFetcher);
  const report={today,menus:[],unassignedMcDonalds:mc?.unknown||[]};
  try{
    for(const menu of menus){
      const file=path.join(input,menu.id+'.json');
      let groups;
      try{
        if(captures.has(menu.id))groups=captureGroups(menu,captures.get(menu.id),today,'authorized feed');
        else if(errors.has(menu.id))throw Error(errors.get(menu.id));
        else if(fs.existsSync(file))groups=captureGroups(menu,JSON.parse(fs.readFileSync(file,'utf8')),today);
        else if(menu.context?.family==='mcdonalds'&&mcError)throw Error(mcError);
        else if(menu.context?.family==='mcdonalds'&&mc)groups=mcdonaldsGroups(menu,mc,today);
        else if(offline)groups=[{status:'capture-needed',source:menu.sources.main,reason:'Source collection disabled for this run'}];
        else{
          collector??=createCollector();
          groups=await collector.collect(menu);
        }
      }catch(error){
        groups=[{status:'unavailable',source:menu.sources.main,reason:error.message}];
      }
      const result=compare(menu,groups);
      report.menus.push(result);
      if(result.changes.some(change=>!change.variantReview)){
        const candidate=draft(menu,result,today);
        const unchecked=structuredClone(candidate);
        for(const offer of unchecked.offers)delete offer.pendingReview;
        validate(unchecked);
        fs.writeFileSync(path.join(output,menu.id+'.draft.json'),JSON.stringify(candidate,null,2)+'\n');
      }
    }
  }finally{await collector?.close()}
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
  fs.writeFileSync(path.join(output,'report.md'),summary(report));
  return report;
}

if(require.main===module){
  const [output,input]=process.argv.slice(2).filter(arg=>arg!=='--offline');
  if(!output)throw Error('Usage: node review/report.cjs NEW_OUTPUT_DIRECTORY [CAPTURE_DIRECTORY] [--offline]');
  const feedConfig=process.env.MENU_REVIEW_FEEDS;
  delete process.env.MENU_REVIEW_FEEDS;
  run(output,{input,feedConfig,offline:process.argv.includes('--offline')}).then(result=>{
    console.log('Reviewed '+result.menus.length+' menu scopes. See '+output+'/report.md.');
  }).catch(error=>{console.error(error);process.exitCode=1});
}
module.exports={compare,captureGroups,mcdonaldsGroups,draft,run};

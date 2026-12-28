'use strict';
const assert=require('node:assert/strict');
const {validId}=require('../app/menu-schema.js');
const maxBytes=2*1024*1024;

function configuredFeeds(value,menus){
  if(!value)return [];
  let entries;
  try{entries=JSON.parse(value)}
  catch{throw Error('MENU_REVIEW_FEEDS must be a JSON array')}
  assert(Array.isArray(entries),'MENU_REVIEW_FEEDS must be a JSON array');
  const seen=new Set(),known=new Set(menus.map(menu=>menu.id));
  return entries.map(entry=>{
    let url;
    try{url=new URL(entry.url)}
    catch{throw Error('Invalid configured feed URL')}
    assert(url.protocol==='https:'&&!url.username&&!url.password&&!url.hash,'Feed URL must use HTTPS without embedded credentials');
    assert(entry.bearer===undefined||(typeof entry.bearer==='string'&&entry.bearer.trim()&&!/[\r\n]/.test(entry.bearer)),
      'Invalid feed credentials');
    assert(Array.isArray(entry.menuIds)&&entry.menuIds.length,'A feed needs at least one assigned menu');
    for(const id of entry.menuIds){
      assert(validId(id)&&known.has(id)&&!seen.has(id),'Feed menu IDs must exist and be assigned once');
      seen.add(id);
    }
    return {url,bearer:entry.bearer,menuIds:entry.menuIds};
  });
}

async function readFeed(res){
  if(!/\bapplication\/(?:json|[a-z0-9.+-]+\+json)\b/i.test(res.headers.get('content-type')||'')){
    throw Error('Authorized feed did not return JSON');
  }
  const reader=res.body?.getReader();
  if(!reader)throw Error('Authorized feed has an empty body');
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let length=0,text='';
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      length+=value.byteLength;
      if(length>maxBytes)throw Error('Authorized feed exceeded the response size limit');
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  }finally{await reader.cancel().catch(()=>{})}
}

async function loadFeeds(feeds,fetcher=fetch){
  const captures=new Map(),errors=new Map();
  for(const {url,bearer,menuIds} of feeds){
    let result;
    try{
      const headers={accept:'application/json'};
      if(bearer)headers.authorization='Bearer '+bearer;
      const response=await fetcher(url,{
        headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)
      });
      if(!response.ok){
        for(const id of menuIds)errors.set(id,'Authorized feed HTTP '+response.status);
        continue;
      }
      result=await readFeed(response);
    }catch{
      // Do not emit an upstream body, URL, credentials or request error.
      for(const id of menuIds)errors.set(id,'Could not read the authorized feed');
      continue;
    }
    if(result?.schema!==1||!Array.isArray(result.menus)){
      for(const id of menuIds)errors.set(id,'Authorized feed returned an unsupported schema');
      continue;
    }
    for(const id of menuIds){
      const matching=result.menus.filter(menu=>menu?.menuId===id);
      if(matching.length===1)captures.set(id,matching[0]);
      else errors.set(id,matching.length?'Authorized feed returned duplicate captures':'Authorized feed omitted this menu scope');
    }
  }
  return {captures,errors};
}
module.exports={configuredFeeds,loadFeeds};

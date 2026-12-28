'use strict';
const robotsParser=require('robots-parser');
const {setTimeout:pause}=require('node:timers/promises');
const userAgent='GoigonMenuReview/1.0 (+https://github.com/tienthanh214/food-combo-menus)';

const captureOnly={
  'burger-king':'Use a capture of the published web prices and the exact combo option list.',
  bonchon:'Use a capture of Bonchon AEON Tân Phú dine-in prices and portion counts.',
  'texas-chicken':'Use a capture or authorized feed for the Trần Thủ Độ beFood branch.',
  dominos:'Use a capture of the public web menu, with exact store options for family bundles.',
  kfc:'Site terms restrict automated access. Use an authorized feed or a reviewer capture.',
  lotteria:'Use a reviewer capture or an authorized feed for the exact product and channel.',
  'pizza-company':'Site terms restrict automated access. Use an authorized feed or a reviewer capture.',
  'pizza-hut':'Site terms restrict automated access. Use an authorized feed or a reviewer capture.',
  manwah:'The current public page did not confirm the saved Hà Nội buffet price scope. Use a scoped capture.',
  mcdonalds:'The robots request was blocked during source verification. Use the tiered category capture or an authorized feed.'
};

function price(text){
  const match=text?.trim().match(/^([1-9]\d{0,2}(?:[.,]\d{3}){1,2})\s*(?:đ|₫|VNĐ)$/iu);
  if(!match)return null;
  return Number(match[1].replaceAll(/[,.]/g,''));
}

function extractJollibee(){
  if(!document.querySelector('html[lang^=vi]')&&!document.querySelector('html[lang^=vn]')){
    throw Error('Expected Vietnamese menu');
  }
  return [...document.querySelectorAll('li.product-item')].flatMap(card=>{
    const title=card.querySelector('.product-item-name-text')?.textContent.trim();
    const finalPrices=[...card.querySelectorAll('[data-price-type=finalPrice]')];
    if(!title||finalPrices.length!==1)return [];
    const value=finalPrices[0];
    return [{
      name:title,amount:value.querySelector('.price')?.textContent,declared:Number(value.dataset.priceAmount),
      details:card.querySelector('.product-item-description')?.textContent.trim()
    }];
  });
}

function extractPopeyes(){
  const delivery=document.querySelector('main [role=tab][aria-selected=true]');
  const address=document.querySelector('main [role=tabpanel] input');
  if(delivery?.textContent.trim()!=='Giao hàng tận nơi'||!address||address.value){
    throw Error('Expected the delivery menu before selecting an address');
  }
  return [...document.querySelectorAll('main .product-card')].flatMap(card=>{
    const id=card.querySelector('img[alt]')?.alt.match(/-(\d+)$/)?.[1];
    const name=card.querySelector('.product-name')?.textContent.trim();
    const amounts=[...card.querySelectorAll('p')].map(p=>p.textContent.trim()).filter(Boolean);
    if(!id||!name)return [];
    if(amounts.length!==1||/\d\s*k\b|chỉ\s*\d|\bdeal\b|\bbogo\b|\bfreeship\b|\bưu đãi\b/i.test(name)){
      return [{name,unpriced:'Promotion or ambiguous displayed price'}];
    }
    return [{offerId:'p'+id,name,amount:amounts[0]}];
  });
}

function listing(raw){
  const value=price(raw.amount);
  if(raw.unpriced||!value||(raw.declared!==undefined&&raw.declared!==value)){
    return {name:raw.name,note:raw.unpriced||'Price markup disagrees with displayed amount'};
  }
  const {name,details,offerId}=raw;
  return {name,details,offerId,price:value};
}

function createCollector({launch,fetcher=fetch}={}){
  const policies=new Map();
  let browser;
  async function rules(url){
    if(!policies.has(url.origin)){
      const readPolicy=async()=>{
        const address=new URL('/robots.txt',url);
        const response=await fetcher(address,{
          headers:{'user-agent':userAgent},redirect:'manual',signal:AbortSignal.timeout(12000)
        });
        if(!response.ok&&![404,410].includes(response.status))throw Error('Robots HTTP '+response.status);
        const body=response.ok?await response.text():'';
        if(/<html\b/i.test(body))throw Error('Unexpected robots response');
        return robotsParser(address.href,body);
      };
      policies.set(url.origin,readPolicy());
    }
    const policy=await policies.get(url.origin);
    if(policy.isAllowed(url.href,userAgent)===false)throw Error('Robots rules disallow the menu URL');
    return policy.getCrawlDelay(userAgent)||0;
  }

  async function collect(menu){
    const brand=menu.context?.family||menu.id;
    if(captureOnly[brand])return [{status:'capture-needed',source:menu.sources.main,reason:captureOnly[brand]}];
    if(!['jollibee','popeyes'].includes(brand))return [{status:'capture-needed',source:menu.sources.main,reason:'No public adapter configured'}];
    const jollibee=brand==='jollibee';
    const urls=jollibee?[...new Set(Object.values(menu.sources))]:[menu.sources.main];
    const approvedOrigin=jollibee?'https://jollibee.com.vn':'https://popeyes.vn';
    const groups=[];
    let stop;
    for(const source of urls){
      try{
        if(stop)throw Error(stop);
        const url=new URL(source);
        if(url.origin!==approvedOrigin)throw Error('Unexpected menu origin');
        const delay=await rules(url);
        if(delay>20)throw Error('Crawl delay exceeds this check window');
        if(groups.length)await pause(Math.max(1500,delay*1000));
        browser??=await (launch?launch():require('playwright').chromium.launch());
        const context=await browser.newContext({userAgent,locale:'vi-VN',javaScriptEnabled:!jollibee,serviceWorkers:'block'});
        try{
          await context.route('**/*',route=>{
            const req=route.request();
            const target=new URL(req.url());
            if(req.method()!=='GET'||['image','font','media'].includes(req.resourceType()))return route.abort();
            if(req.isNavigationRequest()&&target.href!==url.href)return route.abort();
            if(jollibee&&target.href!==url.href)return route.abort();
            if(target.origin!==url.origin&&target.hostname!=='api.popeyes.vn')return route.abort();
            return route.continue();
          });
          const page=await context.newPage();
          const response=await page.goto(source,{waitUntil:'domcontentloaded',timeout:18000});
          if(!response?.ok()){
            if([401,403,429].includes(response?.status()))stop='The site refused the request';
            throw Error('Menu HTTP '+(response?.status()||'unknown'));
          }
          if(!jollibee)await page.locator('main .product-card .product-name').first().waitFor({state:'attached',timeout:12000});
          const rows=(await page.evaluate(jollibee?extractJollibee:extractPopeyes)).map(listing);
          if(!rows.some(row=>row.price))throw Error('No verified price markup in this response');
          groups.push({status:'read',source,rows});
        }finally{
          await context.close();
        }
      }catch(error){
        groups.push({status:'unavailable',source,reason:error.message.split('\n')[0]});
      }
    }
    return groups;
  }

  return {collect,async close(){await browser?.close()}};
}

module.exports={createCollector,price,listing,extractJollibee,extractPopeyes};

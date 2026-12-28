// Import dated visible listings from official Vietnamese category pages.
// The cli writes review drafts by default. Production snapshots go through catalog.cjs.
const {validate}=require('./catalog.cjs');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const tiers={regular:'Tại quán',airport:'Tân Sơn Nhất',tourist:'Cửa hàng du lịch',delivery:'Giao hàng'};
const periods={chinh:'Menu chính',diem_tam:'Điểm tâm',mccafe:'McCafé'};
const label=/\b(Dine in Tan S[oa]n Nhat|Dine in|Delivery|Tourist Stores?)\s*:\s*(\d{1,3}(?:[,\.]\d{3})+)\s*VNĐ/giu;
const money=s=>Number(s.replace(/[,.]/g,''));
function parse(row){
  const text=row.normalize('NFC').trim().replace(/\s+/gu,' ');
  const matches=Array.from(text.matchAll(label));
  if(!matches.length){
    const m=text.match(/^(.+?)(\d{1,3}(?:[,\.]\d{3})+)\s*VNĐ$/u);
    assert(m&&!m[1].includes(':'),'Unknown price format: '+text);
    return {name:m[1].trim(),prices:{unassigned:money(m[2])}};
  }
  const name=text.slice(0,matches[0].index).trim(), prices={};
  assert(name&&!name.includes(':')&&!text.slice(name.length).replace(label,'').trim(),text);
  for(const [,raw,value] of matches){
    const k=raw.toLowerCase();
    const tier=k==='dine in'?'regular':k.startsWith('dine in tan')?'airport':k==='delivery'?'delivery':'tourist';
    assert(!prices[tier],'Duplicate price tier: '+text);
    prices[tier]=money(value);
  }
  return {name,prices};
}
const slug=name=>'mc_'+name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/gu,'').replaceAll('đ','d').replace(/[^a-z0-9]+/g,'_').replace(/_$/,'');
function product(name,source){
  const id=slug(name);
  if(source.startsWith('chinh_combo')||/^Happy Meal/i.test(name)||source.endsWith('_evm'))
    return {id,kind:'unresolved',qty:{}};
  const simple=name.replace(/\s*- \d+ Kcal$/,'').replace(/[™®]/gu,'').trim();
  const pack=simple.match(/^(\d+) miếng (Gà Viên Vui Vẻ|Cánh Gà McWings|gà rán)$/iu);
  const macaron=simple.match(/^Bánh Macaron Dừa (\d+) cái$/iu);
  if(pack){
    const label=pack[2].toLowerCase();
    const [key,title]=label==='gà rán'?['chicken','Gà rán']:label.startsWith('cánh')?['wings','Cánh gà McWings']:['nuggets','Gà viên Vui Vẻ'];
    return {id,kind:'fixed',qty:{[key]:+pack[1]},title:title+' (miếng)'};
  }
  if(macaron)return {id,kind:'fixed',qty:{macaron:+macaron[1]},title:'Bánh Macaron Dừa (cái)'};
  return {id,kind:'fixed',qty:{[id]:1},title:simple};
}
function build(input){
  const {observed,categories}=input;
  const reviewBy=new Date(Date.parse(observed)+7*86400000).toISOString().slice(0,10);
  const menus=new Map(),unknown=new Map();
  let count=0;
  for(const [source,{url,rows}] of Object.entries(categories)){
    const period=Object.keys(periods).find(p=>source.startsWith(p+'_'));
    const address=new URL(url);
    assert(period&&address.origin==='https://mcdonalds.vn'&&address.pathname.startsWith(period==='mccafe'?'/mccafe/':'/thuc-don/'));
    assert(rows.length,'No prices at '+url);
    for(const row of rows){
      count++;
      const {name,prices}=parse(row);
      const {id,kind,qty,title}=product(name,source);
      for(const [tier,price] of Object.entries(prices)){
        if(tier==='unassigned'){
          const key=period+':'+id;
          if(unknown.has(key))assert.equal(unknown.get(key).price,price);
          else unknown.set(key,{name,period,price,url});
          continue;
        }
        const key='mcdonalds'+(period==='chinh'?'':'-'+period)+(tier==='regular'?'':'-'+tier);
        if(!menus.has(key)){
          menus.set(key,{
            schema:1,id:key,version:observed+'.1',observed,reviewBy,currency:'VND',brand:'McDonald’s',
            scope:'VN-'+tier,channel:tier==='delivery'?'delivery':'dine-in',
            context:{family:'mcdonalds',period:periods[period],tier:tiers[tier]},
            note:'Giá công bố cho '+periods[period]+' · '+tiers[tier]+'. Chỉ tính món lẻ và gói có định lượng rõ. Combo chưa đủ thông tin chỉ hiện trong bảng giá.',
            sources:{main:url,stores:'https://mcdonalds.vn/cua-hang.html'},items:{},offers:[]
          });
        }
        const menu=menus.get(key);
        const old=menu.offers.find(o=>o.id===id);
        if(old){
          assert.deepEqual([old.name,old.price,old.kind,old.qty],[name,price,kind,qty],'Conflicting listings for '+id);
          continue;
        }
        menu.sources[source]=url;
        menu.offers.push({id,name,price,kind,qty,source});
        if(title)menu.items[Object.keys(qty)[0]]=title;
      }
    }
  }
  for(const m of menus.values()){
    const key=({'Menu chính':'mc_burger_big_mac','Điểm tâm':'mc_muffin_ga','McCafé':'mc_americano'})[m.context.period];
    if(m.items[key])m.example={[key]:1};
    validate(m);
  }
  return {menus:[...menus.values()],unknown:[...unknown.values()],count};
}
if(require.main===module){
  const [input,out]=process.argv.slice(2);
  if(!out)throw Error('Usage: node import-mcdonalds.cjs CAPTURE.json NEW_DRAFT_DIR');
  const result=build(JSON.parse(fs.readFileSync(input,'utf8')));
  fs.mkdirSync(out);
  for(const m of result.menus){
    for(const o of m.offers)o.pendingReview=true;
    fs.writeFileSync(path.join(out,m.id+'.draft.json'),JSON.stringify(m,null,2)+'\n',{flag:'wx'});
    console.log(m.id,m.offers.length);
  }
  fs.writeFileSync(path.join(out,'unassigned.json'),JSON.stringify(result.unknown,null,2)+'\n');
  console.log(result.count,'source rows,',result.unknown.length,'without a published tier.');
}
module.exports={parse,build};

'use strict';
const MenuSchema=(()=>{
  function assert(value,message='Invalid menu snapshot'){
    if(!value)throw new TypeError(message);
  }
  const id=/^[a-z][a-z0-9_-]*$/;
  const validId=s=>typeof s==='string'&&id.test(s)&&!Object.hasOwn(Object.prototype,s);
  const version=/^\d{4}-\d\d-\d\d\.[1-9]\d{0,5}$/;
  function day(s){
    return typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
      Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
  }
  function validate(d){
    assert(d.schema===1 && d.currency==='VND' && validId(d.id));
    for(const k of ['brand','scope','channel','note']) assert(typeof d[k]==='string' && d[k].trim());
    if(d.scopeLabel!==undefined)assert(typeof d.scopeLabel==='string'&&d.scopeLabel.trim());
    if(d.context!==undefined){
      assert(typeof d.context?.family==='string'&&validId(d.context.family));
      for(const k of ['period','tier'])assert(typeof d.context[k]==='string'&&d.context[k].trim());
    }
    assert(day(d.observed)&&day(d.reviewBy)&&d.observed<=d.reviewBy);
    assert(typeof d.version==='string'&&version.test(d.version) && d.version.split('.')[0]===d.observed);
    assert(d.sources && !Array.isArray(d.sources) && Object.hasOwn(d.sources,'main'));
    assert(Object.values(d.sources).every(url=>typeof url==='string'&&new URL(url).protocol==='https:'));
    assert(d.items && !Array.isArray(d.items) && typeof d.items==='object');
    for(const [k,v] of Object.entries(d.items)) assert(validId(k)&&typeof v==='string'&&v.trim());
    const seen=new Set();
    const validQty=q=>q && typeof q==='object' && !Array.isArray(q) && Object.entries(q).every(([k,v])=>
      Object.hasOwn(d.items,k)&&Number.isSafeInteger(v)&&v>0&&v<=100);
    assert(Array.isArray(d.offers)&&d.offers.length);
    for(const o of d.offers){
      assert(!Object.hasOwn(o,'pendingReview'),'Check each row and remove pendingReview before publication');
      assert(typeof o.id==='string'&&validId(o.id)&&!seen.has(o.id),o.id);
      seen.add(o.id);
      assert(typeof o.name==='string'&&o.name.trim()&&Object.hasOwn(d.sources,o.source),o.id);
      assert(Number.isSafeInteger(o.price)&&o.price>0&&o.price<=1e9,o.id);
      assert(['promo','fixed','from','unresolved','per-person'].includes(o.kind),o.id);
      assert(validQty(o.qty),o.id);
      if(!Object.keys(o.qty).length) assert(['unresolved','per-person'].includes(o.kind));
      if(o.starts!==undefined) assert(day(o.starts));
      if(o.ends!==undefined) assert(day(o.ends));
      if(o.starts && o.ends) assert(o.starts<=o.ends);
      if(o.kind==='fixed') assert(!o.condition,'Conditional offers require review');
      if(o.maxPerOrder!==undefined)
        assert(Number.isSafeInteger(o.maxPerOrder)&&o.maxPerOrder>0&&o.maxPerOrder<=100,o.id);
      if(o.variants!==undefined){
        assert(['fixed','promo'].includes(o.kind)&&Array.isArray(o.variants)&&o.variants.length,o.id);
        const limitedSingles=new Set();
        for(const v of [o,...o.variants]){
          if(v!==o)assert(Object.keys(v).sort().join(',')==='name,price,qty');
          assert(typeof v.name==='string'&&v.name.trim()&&validQty(v.qty)&&Object.keys(v.qty).length,o.id);
          assert(Number.isSafeInteger(v.price)&&v.price>0&&v.price<=1e9,o.id);
          if(o.kind==='fixed'&&o.maxPerOrder&&Object.keys(v.qty).length===1)
            limitedSingles.add(Object.keys(v.qty)[0]);
        }
        assert(limitedSingles.size<=1,'Separate-item prices cannot share a cap across different items');
      }
    }
    if(d.example) assert(validQty(d.example)&&Object.keys(d.example).length);
    return d;
  }
  function order(a,b){
    return a.observed.localeCompare(b.observed)||Number(a.version.split('.')[1])-Number(b.version.split('.')[1]);
  }
  return {validate,validId,version,order};
})();
if(typeof module!=='undefined')module.exports=MenuSchema;

'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {latest}=require('./catalog.cjs');

function exportMenus(output, menus=latest()){
  // Require a new directory so a Pages artifact cannot contain stray files.
  fs.mkdirSync(output);
  const entries=[];
  for(const menu of menus){
    const directory=path.join(output,menu.id);
    fs.mkdirSync(directory);
    const file=menu.version+'.json';
    fs.writeFileSync(path.join(directory,file),JSON.stringify(menu)+'\n');
    entries.push({id:menu.id,version:menu.version});
  }
  fs.writeFileSync(path.join(output,'manifest.json'),JSON.stringify({schema:1,menus:entries})+'\n');
  fs.writeFileSync(path.join(output,'.nojekyll'),'');
  return entries;
}

if(require.main===module){
  if(!process.argv[2])throw Error('Usage: node export-menus.cjs NEW_OUTPUT_DIRECTORY');
  const count=exportMenus(process.argv[2]).length;
  console.log('Exported '+count+' menu snapshots to '+process.argv[2]);
}
module.exports={exportMenus};

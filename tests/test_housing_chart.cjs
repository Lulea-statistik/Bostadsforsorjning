'use strict';
const assert=require('node:assert/strict');
const {yearOptions,selectedStart,loadSeries,localColor}=require('../docs/housing-pilot.js');
for(const latest of [2026,2027,2028,2029,2034]){
  const option=yearOptions(2007,latest).find(o=>o.value==='last10');
  assert.equal(option.label,(latest-9)+' (10 år)');
  assert.equal(option.start,latest-9);
  const years=Array.from({length:latest-2007+1},(_,i)=>2007+i);
  assert.equal(years.filter(y=>y>=selectedStart('last10',latest)).length,10);
}
assert.equal(yearOptions(2020,2026).some(o=>o.value==='last10'),false);
assert.equal(selectedStart('2020',2027),2020);
assert.equal(yearOptions(2007,2029).filter(o=>o.start===2020).length,2);
assert.equal(new Set(yearOptions(2007,2029).map(o=>o.value)).size,yearOptions(2007,2029).length);
console.log('Housing chart: rolling 10-year option passed');

const data=require('../docs/data/housing_construction.json');
const series=loadSeries(data);
const specialKeys=['special_other','special_student','special_elderly'];
assert.equal(Object.keys(series).length,7);
for(const key of specialKeys){
  assert.equal(series[key].length,series.total.length);
  for(let i=0;i<series[key].length;i++){
    assert.equal(series[key][i].completed,series.special[i].components[key].completed);
    assert.equal(series[key][i].national_completed,series.special[i].components[key].national_completed);
  }
}
assert.deepEqual(['total','multi','small'].map(localColor),['#8b0820','#d97706','#4d7c0f']);
assert.deepEqual(specialKeys.map(localColor),['#b63d51','#6d5493','#d99b26']);
assert.equal(new Set(['total','multi','small',...specialKeys].map(localColor)).size,6);
assert.ok(!['total','multi','small',...specialKeys].map(localColor).includes('#316c80'));
const bad=structuredClone(data);
bad.series.special_student[0].completed+=1;
assert.throws(()=>loadSeries(bad),/delserie/);
const old=structuredClone(data);
delete old.series.special;
for(const key of specialKeys)delete old.series[key];
assert.deepEqual(Object.keys(loadSeries(old)).sort(),['multi','small','total']);
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../docs/index.html'),'utf8');
assert.deepEqual([...html.matchAll(/data-housing-type="([^"]+)"/g)].map(m=>m[1]),['total','multi','small','special',...specialKeys]);
assert.match(html,/data-housing-type="total"[^>]*>Samtliga<\/button>/);
console.log('Housing chart: seven controls, component series and colors passed');

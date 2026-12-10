'use strict';
const assert=require('node:assert/strict');
const {yearOptions,selectedStart}=require('../docs/housing-pilot.js');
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

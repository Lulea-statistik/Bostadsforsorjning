'use strict';
(() => {
  const tbody = document.getElementById('indicators');
  const detail = document.getElementById('housing-detail');
  if (!tbody || !detail) return;
  const close = document.getElementById('housing-close');
  const status = document.getElementById('housing-status');
  const chart = document.getElementById('housing-chart');
  const yearSelect = document.getElementById('housing-start-year');
  const format = new Intl.NumberFormat('sv-SE');
  const colors = { local: '#b63d51', national: '#316c80' };
  let rows = [];
  let activeType = 'total';
  let series = {};
  const typeNames = {multi:'Flerbostadshus exklusive specialbostäder',small:'Småhus',total:'Samtliga hustyper'};
  const typeButtons = [...detail.querySelectorAll('[data-housing-type]')];
  let opener = null;
  const indicatorName = 'Färdigställda lägenheter';
  const svgNS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs = {}, text) {
    const item = document.createElementNS(svgNS, tag);
    for (const [name, value] of Object.entries(attrs)) item.setAttribute(name, String(value));
    if (text !== undefined) item.textContent = text;
    return item;
  }
  function label(row) {
    return row.partial ? row.year + ' (hittills i år, K1–K' + row.through_quarter + ')' : String(row.year);
  }
  function latestText() {
    const last = rows.at(-1);
    if (!last) return 'Ej inläst';
    return format.format(last.completed) + ' färdigställda · ' + typeNames[activeType]
      + ' (' + last.year + (last.partial ? ', K1–K' + last.through_quarter + ', hittills' : '') + ')';
  }
  function decorate() {
    for (const row of tbody.rows) {
      if (row.cells[0]?.textContent.trim() !== indicatorName) continue;
      if (!row.dataset.indicatorDetail) {
        row.dataset.indicatorDetail = 'housing';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'indicator-open';
        button.textContent = indicatorName;
        button.setAttribute('aria-controls', 'housing-detail');
        row.cells[0].replaceChildren(button);
      }
      if (rows.length) row.cells[2].textContent = latestText();
      row.querySelector('.indicator-open')?.setAttribute('aria-expanded', String(!detail.hidden));
    }
  }
  function draw() {
    const visible = rows.filter(r => r.year >= Number(yearSelect.value));
    chart.replaceChildren();
    if (visible.length === 0) return;
    const W=900,H=340,left=78,right=88,top=43,bottom=52;
    const plotW=W-left-right, plotH=H-top-bottom;
    const hasNational=visible.every(r=>Number.isInteger(r.national_completed));
    // Both axes start at zero. Independent rounded maxima; no normalization.
    const axisBound=(max,minimum)=>{
      const step=Math.pow(10,Math.floor(Math.log10(Math.max(minimum,max)/4)));
      const tick=[1,2,2.5,5,10].map(v=>v*step).find(v=>v*4>=Math.max(minimum,max));
      return tick*4;
    };
    const localMax=axisBound(Math.max(...visible.map(r=>r.completed)),100);
    const nationalMax=hasNational?axisBound(Math.max(...visible.map(r=>r.national_completed)),1000):1;
    const x=i=>left+(i+0.5)*plotW/visible.length;
    const y=(value,max)=>H-bottom-value/max*plotH;
    const width=Math.min(48,plotW/visible.length*0.62);
    chart.append(svgEl('text',{x:left,y:20,'text-anchor':'start','font-weight':'bold'},'Luleå · antal'));
    if(hasNational)chart.append(svgEl('text',{x:W-right,y:20,'text-anchor':'end','font-weight':'bold'},'Riket · antal'));
    for(let k=0;k<=4;k++){
      const yy=y(k/4,1);
      chart.append(svgEl('line',{x1:left,y1:yy,x2:W-right,y2:yy,stroke:'#d7dee6','stroke-dasharray':k===0?'none':'3 5'}));
      chart.append(svgEl('text',{x:left-10,y:yy+4,'text-anchor':'end'},format.format(localMax*k/4)));
      if(hasNational)chart.append(svgEl('text',{x:W-right+10,y:yy+4,'text-anchor':'start'},format.format(nationalMax*k/4)));
    }
    const every=Math.max(1,Math.ceil(visible.length/10));
    visible.forEach((r,k)=>{
      if(k%every===0 || k===visible.length-1)
        chart.append(svgEl('text',{x:x(k),y:H-19,'text-anchor':'middle'},String(r.year)+(r.partial?'*':'')));
      const yy=y(r.completed,localMax);
      const bar=svgEl('rect',{x:x(k)-width/2,y:yy,width,height:H-bottom-yy,fill:colors.local,opacity:r.partial?0.48:1,stroke:colors.local,'stroke-dasharray':r.partial?'4 3':'none'});
      bar.append(svgEl('title',{},label(r)+' · Luleå: '+format.format(r.completed)+' färdigställda lägenheter'));
      chart.append(bar);
    });
    if(hasNational){
      const solid=visible.map((r,k)=>r.partial?null:x(k)+','+y(r.national_completed,nationalMax)).filter(Boolean);
      if(solid.length>1)chart.append(svgEl('polyline',{points:solid.join(' '),fill:'none',stroke:colors.national,'stroke-width':3,'stroke-linejoin':'round','stroke-linecap':'round'}));
      const last=visible.at(-1);
      if(last.partial && visible.length>1){
        const k=visible.length-1,previous=visible[k-1];
        chart.append(svgEl('line',{x1:x(k-1),y1:y(previous.national_completed,nationalMax),x2:x(k),y2:y(last.national_completed,nationalMax),stroke:colors.national,'stroke-width':2.5,'stroke-dasharray':'6 6'}));
      }
      visible.forEach((r,k)=>{
        const marker=svgEl('circle',{cx:x(k),cy:y(r.national_completed,nationalMax),r:r.partial?5.5:3.5,fill:r.partial?'white':colors.national,stroke:colors.national,'stroke-width':r.partial?2.5:1});
        marker.append(svgEl('title',{},label(r)+' · Riket: '+format.format(r.national_completed)+' färdigställda lägenheter'));
        chart.append(marker);
      });
    }
    chart.prepend(svgEl('title',{},'Färdigställda lägenheter i Luleå (staplar) och riket (linje, separat högeraxel) · '+typeNames[activeType]+'. Delår markeras separat.'));
  }
  function updateVisibility() {
    tbody.querySelectorAll('[data-indicator-detail="housing"] .indicator-open')
      .forEach(button => button.setAttribute('aria-expanded',String(!detail.hidden)));
  }
  tbody.addEventListener('click',event=>{
    const tr=event.target.closest('tr[data-indicator-detail="housing"]');
    if(!tr)return;
    const button=tr.querySelector('.indicator-open');
    if(detail.hidden){
      opener=button;
      // Keep one expanded detail in the key-metrics view.
      const other=document.getElementById('population-detail');
      if(other) other.hidden=true;
      detail.hidden=false;
      updateVisibility();
      detail.scrollIntoView({behavior:'smooth',block:'nearest'});
    }else{
      detail.hidden=true;
      updateVisibility();
    }
  });
  close.addEventListener('click',()=>{
    detail.hidden=true;
    updateVisibility();
    if(opener?.isConnected)opener.focus();
  });
  new MutationObserver(decorate).observe(tbody,{childList:true});
  decorate();

  function validRows(values){
    return Array.isArray(values) && values.length>0 && !values.some((r,i)=>
      !Number.isInteger(r.year)||!Number.isInteger(r.completed)||r.completed<0||
      !Number.isInteger(r.national_completed)||r.national_completed<r.completed||
      !Number.isInteger(r.through_quarter)||r.through_quarter<1||r.through_quarter>4||
      r.partial!==(r.through_quarter!==4)||(i>0&&r.year!==values[i-1].year+1)||
      (r.partial&&i!==values.length-1));
  }
  function showType(type){
    if(!series[type])return;
    const previousStart=yearSelect.value;
    activeType=type;
    rows=series[type];
    const latest=rows.at(-1);
    typeButtons.forEach(button=>{
      button.disabled=!series[button.dataset.housingType];
      button.setAttribute('aria-pressed',String(button.dataset.housingType===type));
    });
    document.getElementById('housing-heading').textContent='Färdigställda lägenheter i Luleå – '+typeNames[type].toLocaleLowerCase('sv-SE');
    document.getElementById('housing-type-definition').textContent=typeNames[type];
    chart.setAttribute('aria-label','Färdigställda lägenheter i Luleå och riket – '+typeNames[type]);
    status.textContent='Senaste period: '+label(latest)+'. Luleå: '+format.format(latest.completed)+' färdigställda lägenheter. Riket: '+format.format(latest.national_completed)+'.'+(!series.multi||!series.small?' Uppdelning efter hustyp är ännu inte inläst.':'');
    const note=document.getElementById('housing-partial-note');
    note.textContent=latest.partial
      ? '* '+latest.year+' omfattar bara K1–K'+latest.through_quarter+' (hittills i år), inte ett helår. Transparent stapel och streckad linje markerar delåret. Värdena är inte uppräknade till helår och ska inte jämföras rakt av med föregående helår.'
      : 'Samtliga år är fullständiga kalenderår (K1–K4).';
    const starts=[rows[0].year,2010,2015,2020,2025].filter((y,i,all)=>y<=latest.year&&all.indexOf(y)===i&&y>=rows[0].year);
    yearSelect.replaceChildren();
    starts.forEach(year=>{const option=document.createElement('option');option.value=String(year);option.textContent=String(year);yearSelect.append(option)});
    yearSelect.value=starts.includes(Number(previousStart))?previousStart:String(starts.find(x=>x===2010)??starts[0]);
    const target=document.getElementById('housing-rows');
    target.replaceChildren();
    [...rows].reverse().forEach(r=>{
      const tr=document.createElement('tr');
      [String(r.year),format.format(r.completed),format.format(r.national_completed),r.partial?'Hittills i år (K1–K'+r.through_quarter+')':'Helår (K1–K4)'].forEach(value=>{
        const cell=document.createElement('td');cell.textContent=value;tr.append(cell);
      });
      target.append(tr);
    });
    document.getElementById('housing-data-area').hidden=false;
    draw();
    decorate();
  }
  async function init(){
    try{
      const response=await fetch('data/housing_construction.json',{cache:'no-cache'});
      if(!response.ok)throw Error('SCB-data har ännu inte importerats');
      const json=await response.json();
      if(json.municipality!=='2580'||!validRows(json.data))throw Error('Fel dataformat eller kommun');
      series={total:json.data};
      if(json.series){
        const periods=values=>values.map(r=>r.year+':'+r.through_quarter).join(',');
        for(const type of ['multi','small']){
          const values=json.series[type];
          if(!validRows(values)||periods(values)!==periods(json.data)||json.building_types?.[type]?.label!==typeNames[type])
            throw Error('Ogiltig eller ofullständig hustypsserie: '+type);
          series[type]=values;
        }
      }
      yearSelect.addEventListener('change',draw);
      typeButtons.forEach(button=>button.addEventListener('click',()=>showType(button.dataset.housingType)));
      showType(series.multi?'multi':'total');
    }catch(error){
      status.textContent='Bostadsstatistik kan ännu inte visas: '+error.message+'. Inga obekräftade värden visas.';
    }
  }
  init();
})();

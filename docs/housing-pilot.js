'use strict';
(() => {
  function yearOptions(first, latest){
    const fixed=[...new Set([first,2010,2015,2020,2025])].filter(y=>y>=first&&y<=latest)
      .map(y=>({value:String(y),label:String(y),start:y}));
    if(latest-first>=9)fixed.push({value:'last10',label:(latest-9)+' (10 år)',start:latest-9});
    return fixed.sort((a,b)=>a.start-b.start);
  }
  function selectedStart(value, latest){
    return value==='last10'?latest-9:Number(value);
  }
  const specialTypes=[{key:'special_other',label:'Övriga specialbostäder',color:'#b63d51'},{key:'special_student',label:'Studentbostäder',color:'#6d5493'},{key:'special_elderly',label:'Specialbostäder för äldre och funktionshindrade',color:'#d99b26'}];
  const typeNames={multi:'Flerbostadshus exklusive specialbostäder',small:'Småhus',special:'Specialbostäder',total:'Samtliga hustyper',...Object.fromEntries(specialTypes.map(t=>[t.key,t.label]))};
  const baseTypeColors={total:'#8b0820',multi:'#d97706',small:'#4d7c0f'};
  function localColor(type){
    return specialTypes.find(t=>t.key===type)?.color??baseTypeColors[type]??'#8b0820';
  }
  function validRows(values){
    return Array.isArray(values) && values.length>0 && !values.some((r,i)=>
      !Number.isInteger(r.year)||!Number.isInteger(r.completed)||r.completed<0||
      !Number.isInteger(r.national_completed)||r.national_completed<r.completed||
      !Number.isInteger(r.through_quarter)||r.through_quarter<1||r.through_quarter>4||
      r.partial!==(r.through_quarter!==4)||(i>0&&r.year!==values[i-1].year+1)||
      (r.partial&&i!==values.length-1));
  }
  function loadSeries(json){
    if(json.municipality!=='2580'||!validRows(json.data))throw Error('Fel dataformat eller kommun');
    const result={total:json.data};
    if(!json.series)return result;
    const periods=values=>values.map(r=>r.year+':'+r.through_quarter).join(',');
    const samePeriods=values=>validRows(values)&&periods(values)===periods(json.data);
    for(const type of ['multi','small']){
      const values=json.series[type];
      if(!samePeriods(values)||json.building_types?.[type]?.label!==typeNames[type])
        throw Error('Ogiltig eller ofullständig hustypsserie: '+type);
      result[type]=values;
    }
    const special=json.series.special;
    if(special){
      if(!samePeriods(special)||!specialTypes.every(t=>json.building_types?.[t.key]?.label===t.label)||
         special.some(r=>!specialTypes.every(t=>{
           const c=r.components?.[t.key];
           return c&&Number.isInteger(c.completed)&&c.completed>=0&&Number.isInteger(c.national_completed)&&c.national_completed>=c.completed;
         })||specialTypes.reduce((sum,t)=>sum+r.components[t.key].completed,0)!==r.completed||
         specialTypes.reduce((sum,t)=>sum+r.components[t.key].national_completed,0)!==r.national_completed))
        throw Error('Ogiltig eller ofullständig serie för specialbostäder');
      result.special=special;
      for(const t of specialTypes){
        const values=json.series[t.key];
        if(!samePeriods(values)||values.some((r,i)=>r.completed!==special[i].components[t.key].completed||r.national_completed!==special[i].components[t.key].national_completed))
          throw Error('Ogiltig eller ofullständig delserie för specialbostäder: '+t.key);
        result[t.key]=values;
      }
    }
    return result;
  }
  if(typeof module!=='undefined'&&module.exports){
    module.exports={yearOptions,selectedStart,loadSeries,localColor};
    return;
  }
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
    const visible = rows.filter(r => r.year >= selectedStart(yearSelect.value,rows.at(-1)?.year));
    chart.replaceChildren();
    if (visible.length === 0) return;
    const isSpecial=activeType==='special';
    const W=900,H=isSpecial?384:340,left=78,right=88,top=isSpecial?87:43,bottom=52;
    chart.setAttribute('viewBox','0 0 '+W+' '+H);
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
    // Legend is part of the SVG, above the plotting area, never over the data.
    const legendText=(x,y,text,attrs={})=>chart.append(svgEl('text',{x,y,...attrs},text));
    if(!isSpecial)chart.append(svgEl('rect',{x:left,y:12,width:12,height:12,fill:localColor(activeType)}));
    legendText(isSpecial?left:left+19,22,'Luleå (vänster axel)',{'font-weight':'bold'});
    if(hasNational){
      chart.append(svgEl('line',{x1:W-right-142,y1:18,x2:W-right-122,y2:18,stroke:colors.national,'stroke-width':3}));
      legendText(W-right,22,'Riket (höger axel)',{'text-anchor':'end','font-weight':'bold'});
    }
    if(isSpecial){
      const positions=[[left,43],[left+218,43],[left,63]];
      specialTypes.forEach((t,i)=>{
        const [lx,ly]=positions[i];
        chart.append(svgEl('rect',{x:lx,y:ly-10,width:12,height:12,fill:t.color}));
        legendText(lx+18,ly,t.label);
      });
      if(hasNational)legendText(W-right,43,'Samtliga specialbostäder',{'text-anchor':'end'});
    }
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
      const segments=activeType==='special'
        ? specialTypes.map(t=>({label:t.label,color:t.color,value:r.components[t.key].completed}))
        : [{label:typeNames[activeType],color:localColor(activeType),value:r.completed}];
      let cumulative=0;
      for(const segment of segments){
        const prev=cumulative;
        cumulative+=segment.value;
        if(!segment.value)continue;
        const yy=y(cumulative,localMax);
        const bar=svgEl('rect',{x:x(k)-width/2,y:yy,width,height:y(prev,localMax)-yy,fill:segment.color,opacity:r.partial?0.48:1,stroke:segment.color,'stroke-dasharray':r.partial?'4 3':'none'});
        bar.append(svgEl('title',{},label(r)+' · Luleå: '+segment.label+': '+format.format(segment.value)+' · Totalt: '+format.format(r.completed)));
        chart.append(bar);
      }
      if(r.completed===0){
        const zero=svgEl('line',{x1:x(k)-width/2,x2:x(k)+width/2,y1:H-bottom,y2:H-bottom,stroke:localColor(activeType),'stroke-width':2,opacity:r.partial?0.48:1});
        zero.append(svgEl('title',{},label(r)+' · Luleå: 0 färdigställda lägenheter'));
        chart.append(zero);
      }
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
        const breakdown=activeType==='special'?' · '+specialTypes.map(t=>t.label+': '+format.format(r.components[t.key].national_completed)).join(' · '):'';
        marker.append(svgEl('title',{},label(r)+' · Riket: '+format.format(r.national_completed)+' färdigställda lägenheter'+breakdown));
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

  function updateLegendAndHeaders(type){
    const head=document.getElementById('housing-table-head');
    head.replaceChildren();
    const columns=type==='special'
      ? ['År',...specialTypes.map(t=>'Luleå – '+t.label),'Luleå totalt','Riket totalt','Period']
      : ['År','Luleå','Riket','Period'];
    for(const text of columns){
      const th=document.createElement('th');
      th.scope='col';
      th.textContent=text;
      head.append(th);
    }
  }
  function showType(type){
    if(!series[type])return;
    const previousStart=yearSelect.value;
    activeType=type;
    rows=series[type];
    updateLegendAndHeaders(type);
    const latest=rows.at(-1);
    typeButtons.forEach(button=>{
      button.disabled=!series[button.dataset.housingType];
      button.setAttribute('aria-pressed',String(button.dataset.housingType===type));
    });
    document.getElementById('housing-heading').textContent='Färdigställda lägenheter i Luleå – '+typeNames[type].toLocaleLowerCase('sv-SE');
    document.getElementById('housing-type-definition').textContent=typeNames[type];
    chart.setAttribute('aria-label','Färdigställda lägenheter i Luleå och riket – '+typeNames[type]);
    status.textContent='Senaste period: '+label(latest)+'. Luleå: '+format.format(latest.completed)+' färdigställda lägenheter. Riket: '+format.format(latest.national_completed)+'.'+(!series.multi||!series.small?' Uppdelning efter hustyp är ännu inte inläst.':!series.special?' Specialbostädernas delserier är ännu inte inlästa.':'');
    const note=document.getElementById('housing-partial-note');
    note.textContent=latest.partial
      ? '* '+latest.year+' omfattar bara K1–K'+latest.through_quarter+' (hittills i år), inte ett helår. Transparent stapel och streckad linje markerar delåret. Värdena är inte uppräknade till helår och ska inte jämföras rakt av med föregående helår.'
      : 'Samtliga år är fullständiga kalenderår (K1–K4).';
    const starts=yearOptions(rows[0].year,latest.year);
    yearSelect.replaceChildren();
    starts.forEach(entry=>{const option=document.createElement('option');option.value=entry.value;option.textContent=entry.label;yearSelect.append(option)});
    yearSelect.value=starts.some(entry=>entry.value===previousStart)?previousStart:(starts.find(entry=>entry.value==='2010')??starts[0]).value;
    const target=document.getElementById('housing-rows');
    target.replaceChildren();
    [...rows].reverse().forEach(r=>{
      const tr=document.createElement('tr');
      [String(r.year),...(type==='special'?specialTypes.map(t=>format.format(r.components[t.key].completed)):[]),format.format(r.completed),format.format(r.national_completed),r.partial?'Hittills i år (K1–K'+r.through_quarter+')':'Helår (K1–K4)'].forEach(value=>{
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
      series=loadSeries(json);
      yearSelect.addEventListener('change',draw);
      typeButtons.forEach(button=>button.addEventListener('click',()=>showType(button.dataset.housingType)));
      showType(series.multi?'multi':'total');
    }catch(error){
      status.textContent='Bostadsstatistik kan ännu inte visas: '+error.message+'. Inga obekräftade värden visas.';
    }
  }
  init();
})();

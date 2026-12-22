// ===========================================================================
// app-zone.js — Zone workspace: actions, rooms, KPIs.
//
// index.html fetches these files and concatenates them in this fixed order:
//   core -> tenders -> schedule -> zone -> reports -> mount
// They share one scope, exactly as when everything lived in app.js.
// Function declarations hoist across the whole bundle, so the order only
// matters for the mount, which must come last.
// ===========================================================================

function newRoom(overrides){return Object.assign({id:uuid(),name:"",zone:""},overrides||{});}
// Weeks of a KPI: its planned period, extended to every week with a typed quantity (before the
// start or after the end) and, while the target is not reached, up to the current week — so a late
// KPI can still be filled without moving its end date (which would rewrite the plan and hide the
// delay). The planned curve stays on the KPI's own dates: 0 before, the full target after the end.
var KPI_MAX_WEEKS=600;           // a mistyped year must not build 100 000 weeks
// The plan of a KPI, week by week. planShape: "even" (default), "s" (ramp up / down) or "sched"
// (planWeights {monday: n}, copied from the linked schedule activities). planByWeek {monday: qty}:
// weeks typed by hand, 0 = week off; what is left of the target goes to the other weeks. In a KPI
// split by zone only the weeks off count (each zone keeps its own quantity and period).
var KPI_SHAPES=[["even","Even","The same quantity every week"],["s","Ramp up / down","Slow start and slow end: the first and the last quarter ramp up and down"],
  ["sched","From the schedule","Dates and distribution of the linked activities of the zone schedule"]];
function kpiIsOff(kpi,m){var v=(kpi.planByWeek||{})[m];return v!==undefined&&v!==null&&v!==""&&Number(v)===0;}
function kpiPlanCurve(target,start,end,kpi,zoned){
  if(!isValidDate(start)||!isValidDate(end)||end<start)return function(){return 0;};
  var m0=kpiMonday(start),n=kpiWeekGap(m0,kpiMonday(end))+1;
  if(n>KPI_MAX_WEEKS)return function(){return 0;};
  var pbw=kpi.planByWeek||{},pw=kpi.planWeights||{},shape=kpi.planShape||"even",pin=[],wt=[],pinned=0,sw=0,free=0,i,m;
  for(i=0,m=m0;i<n;i++,m=addCalDays(m,7)){
    var off=kpiIsOff(kpi,m),p=off?0:!zoned&&pbw[m]!==undefined&&pbw[m]!==null&&pbw[m]!==""?Number(pbw[m])||0:null;
    pin.push(p);if(p!==null){pinned+=p;wt.push(0);continue;}
    var t=(i+0.5)/n,w=shape==="s"?Math.min(1,t*4,(1-t)*4):shape==="sched"?Number(pw[m])||0:1;
    wt.push(w);sw+=w;free++;
  }
  if(!(sw>0)){wt=wt.map(function(w,k){return pin[k]===null?1:0;});sw=free;}
  var rest=Math.max(0,target-pinned),cum=[],c=0;
  for(i=0;i<n;i++){c+=pin[i]!==null?pin[i]:rest*wt[i]/sw;cum.push(c);}
  return function(monday){
    if(monday<m0)return 0;
    return cum[Math.min(n-1,kpiWeekGap(m0,monday))];
  };
}
function kpiPlanner(kpi){
  var ps=kpiParts(kpi);
  if(!ps.length)return kpiPlanCurve(Number(kpi.totalTarget)||0,kpi.startDate,kpi.endDate,kpi,false);
  var fs=ps.map(function(p){return kpiPartPlanner(kpi,p);});
  return function(m){return fs.reduce(function(s,f){return s+f(m);},0);};
}
// Original plan (kpi.baseline {start, end, target, cum: {monday: qty}, at, by}): a frozen copy, kept
// the first time the plan changes once quantities were entered, so a new plan never hides a delay.
function kpiMakeBase(kpi){
  if(!isValidDate(kpi.startDate)||!isValidDate(kpi.endDate)||kpi.endDate<kpi.startDate)return null;
  var ps=kpiParts(kpi),s=kpi.startDate,e=kpi.endDate;
  ps.forEach(function(p){if(isValidDate(p.start)&&p.start<s)s=p.start;if(isValidDate(p.end)&&p.end>e)e=p.end;});
  var f=kpiPlanner(kpi),cum={},m=kpiMonday(s),last=kpiMonday(e);
  if(kpiWeekGap(m,last)>=KPI_MAX_WEEKS)return null;
  for(;m<=last;m=addCalDays(m,7))cum[m]=Math.round(f(m)*1000)/1000;
  return{start:kpi.startDate,end:kpi.endDate,target:Number(kpi.totalTarget)||0,cum:cum,at:today(),by:window._currentUser?window._currentUser.name:""};
}
function kpiKeepBase(prev,next){
  if(!prev||prev.baseline||next.baseline)return next;
  var wa=prev.weeklyActuals||{};
  if(!(Number(prev.totalTarget)>0)||!Object.keys(wa).some(function(m){return Number(wa[m])>0;}))return next;
  var b=kpiMakeBase(prev),a=kpiMakeBase(next);
  if(!b||(a&&a.end===b.end&&a.start===b.start&&JSON.stringify(a.cum)===JSON.stringify(b.cum)))return next;
  return Object.assign({},next,{baseline:b});
}
function kpiWeeks(kpi){
  if(!isValidDate(kpi.startDate)||!isValidDate(kpi.endDate)||kpi.endDate<kpi.startDate)return[];
  var m0=kpiMonday(kpi.startDate),mEnd=kpiMonday(kpi.endDate);
  if(kpiWeekGap(m0,mEnd)+1>KPI_MAX_WEEKS)return[];
  var wa=kpi.weeklyActuals||{},target=Number(kpi.totalTarget)||0,todayStr=today(),cur=kpiMonday(todayStr),bc=(kpi.baseline||{}).cum||null;
  var typed=Object.keys(wa).filter(isValidDate).sort(),done=0,first=m0,last=mEnd;
  typed.forEach(function(m){done+=Number(wa[m])||0;if(m<first)first=m;if(m>last)last=m;});
  if(bc)Object.keys(bc).forEach(function(m){if(m<first)first=m;if(m>last)last=m;});
  if(cur>last&&done<target-1e-6)last=cur;
  if(kpiWeekGap(first,last)+1>KPI_MAX_WEEKS){first=m0;last=addCalDays(m0,7*(KPI_MAX_WEEKS-1));}
  // Split by zone: the planned total is the sum of each zone's own theoretical curve
  // (its own start / end, else the KPI's) — the same figure as the charts per zone.
  var plan=kpiPlanner(kpi);
  var dec=target<100?10:1,out=[],cumActual=0,prevPl=0,base=0;          // small targets keep one decimal
  for(var m=first,i=0;m<=last;m=addCalDays(m,7),i++){
    var sunday=addCalDays(m,6),pl=plan(m);
    var actualThis=Number(wa[m])||0,isTyped=wa[m]!==undefined,off=kpiIsOff(kpi,m),isPast=sunday<todayStr;
    // not entered = a past working week without a figure, while the target is not reached
    var missing=isPast&&!isTyped&&!off&&m>=m0&&done<target-1e-6;
    cumActual=Math.round((cumActual+actualThis)*1e6)/1e6;
    if(bc&&bc[m]!==undefined)base=bc[m];
    out.push({monday:m,sunday:sunday,weekIndex:i,plannedCum:Math.round(pl*dec)/dec,planCum:pl,plannedThis:pl-prevPl,actualThis:actualThis,actualCum:cumActual,baseCum:bc?base:null,
      typed:isTyped,missing:missing,off:off,pinned:(kpi.planByWeek||{})[m]!==undefined,inPlan:m>=m0&&m<=mEnd,afterEnd:m>mEnd,isPast:isPast,isCurrent:m<=todayStr&&todayStr<=sunday});
    prevPl=pl;
  }
  return out;
}
// Status, pace and forecast of a KPI, the ONE source for the card, the tiles, the curve and the lists.
// Measured at the end of the last COMPLETED week (ref) — or the one before while only the last week
// is still to be entered, so nobody is "behind" on a Monday morning.
// rate = the current pace: average of the last 4 weeks ENTERED since the first production (weeks off
// and weeks not entered left out); avg = the same since the first production. finish = the week in
// which the target is reached at that pace, weeks off skipped: {monday, delay (weeks after the planned
// end), late, pts: [{monday, cum}]}; never in the past.
function kpiPace(kpi,weeks){
  var target=Number(kpi.totalTarget)||0,ref=null,now=null,firstProd=null,past=weeks.filter(function(w){return w.isPast;});
  weeks.forEach(function(w){
    if(w.isPast||w.isCurrent)now=w;
    if(!firstProd&&w.actualThis>0)firstProd=w;
  });
  if(past.length){
    ref=past[past.length-1];
    var pv=past[past.length-2];
    if(ref.missing&&pv&&(pv.typed||pv.off))ref=pv;
  }
  var used=ref&&firstProd?past.filter(function(w){return w.weekIndex>=firstProd.weekIndex&&w.weekIndex<=ref.weekIndex&&w.typed&&!(w.off&&!w.actualThis);}):[];
  function mean(l){return l.length?l.reduce(function(s,w){return s+w.actualThis;},0)/l.length:0;}
  var recent=used.slice(-4),rate=mean(recent),left=ref?Math.max(0,target-ref.actualCum):target;
  var remaining=now?Math.max(0,target-now.actualCum):target,finish=null;
  if(ref&&rate>0&&remaining>0&&isValidDate(kpi.endDate)){
    var cur=kpiMonday(today()),m=ref.monday,cum=ref.actualCum,pts=[{monday:m,cum:cum}];
    for(var i=0;i<2000&&(cum<target-1e-6||m<cur);i++){
      m=addCalDays(m,7);if(!kpiIsOff(kpi,m))cum=Math.min(target,cum+rate);
      if(now&&m===now.monday)cum=Math.max(cum,now.actualCum);
      pts.push({monday:m,cum:cum});
    }
    if(cum>=target-1e-6){var d=kpiWeekGap(kpiMonday(kpi.endDate),m);finish={monday:m,delay:d,late:d>0,pts:pts};}
  }
  var weeksLeft=weeks.filter(function(w){return w.inPlan&&!w.off&&(ref?w.weekIndex>ref.weekIndex:true)&&(!w.isPast||(ref&&w.weekIndex===ref.weekIndex+1));}).length;
  return{ref:ref,now:now,target:target,remaining:remaining,rate:rate,nRate:recent.length,avg:mean(used),nAll:used.length,finish:finish,
    weeksLeft:weeksLeft,needed:remaining<=0?0:weeksLeft>0?left/weeksLeft:null,
    behind:!!ref&&remaining>0&&ref.actualCum<ref.plannedCum-1e-6};
}
// The same weeks for one zone or a selection of zones: {kpi, weeks} to give to kpiPace and the curve.
// Weeks typed as a total before the split belong to no zone: they are not in it.
function kpiGroupWeeks(kpi,weeks,parts){
  var bp=kpi.weeklyByPart||{},fs=parts.map(function(p){return kpiPartPlanner(kpi,p);}),tgt=kpiPartsTotal(parts),s="",e="";
  parts.forEach(function(p){var a=p.start||kpi.startDate,b=p.end||kpi.endDate;if(!s||a<s)s=a;if(!e||b>e)e=b;});
  var k={id:kpi.id+parts.map(function(p){return p.id;}).join(""),totalTarget:tgt,startDate:s,endDate:e,unit:kpi.unit,planByWeek:kpi.planByWeek};
  var tot=0;Object.keys(bp).forEach(function(m){parts.forEach(function(p){tot+=Number((bp[m]||{})[p.id])||0;});});
  var m0=s?kpiMonday(s):"",mE=e?kpiMonday(e):"",cum=0,prev=0,dec=tgt<100?10:1;
  return{kpi:k,weeks:weeks.map(function(w){
    var wk=bp[w.monday],typed=!!wk&&Object.keys(wk).length>0,v=0;
    if(typed)parts.forEach(function(p){v+=Number(wk[p.id])||0;});
    var pl=fs.reduce(function(a,f){return a+f(w.monday);},0),inPlan=w.monday>=m0&&w.monday<=mE;
    var missing=w.missing&&w.monday>=m0&&tot<tgt-1e-6;
    cum=Math.round((cum+v)*1e6)/1e6;
    var o=Object.assign({},w,{plannedCum:Math.round(pl*dec)/dec,planCum:pl,plannedThis:pl-prev,actualThis:v,actualCum:cum,baseCum:null,typed:typed,missing:missing,inPlan:inPlan,afterEnd:w.monday>mE});
    prev=pl;return o;
  })};
}

// A KPI may be split into zones / areas, each with its own theoretical quantity
// (kpi.parts [{id, name, target}]). The total target is then the sum of the zones,
// and the weekly actuals are typed per zone (kpi.weeklyByPart {monday: {partId: qty}}).
// kpi.weeklyActuals[monday] always holds the week's total, so the curve, the pace
// figures and older KPIs without zones work unchanged. A week typed before the
// breakdown existed keeps its total and shows as "Unallocated".
function kpiParts(kpi){return Array.isArray(kpi&&kpi.parts)?kpi.parts:[];}
function kpiNum(s){
  var t=String(s==null?"":s).trim().replace(/[\s\u00a0\u202f']/g,"");
  if(!t)return NaN;
  // 4,719 / 4.719 / 12,345,678 → thousands separators; but 0.125 / 0,250 are decimals
  if(/^-?[1-9]\d{0,2}([.,]\d{3})+$/.test(t))return Number(t.replace(/[.,]/g,""));
  // both separators (1,234.56 or 1.234,56): the last one is the decimal sign
  var c=t.lastIndexOf(","),p=t.lastIndexOf(".");
  if(c>=0&&p>=0)return Number(c>p?t.replace(/\./g,"").replace(",","."):t.replace(/,/g,""));
  return Number(t.replace(",","."));
}
// "1 ⇥ 802" lines (Excel copy, or "Zone 1; 802", "A: 12,5") → [{name, target}]
function kpiParseParts(text){
  var out=[];
  String(text||"").split(/\r?\n/).forEach(function(line){
    if(!line.trim())return;
    var m=line.split("\t").length>1?line.split("\t"):line.split(/[;:]|\s{2,}/);
    if(m.length<2){var mm=line.trim().match(/^(.*\S)\s+([-\d][\d\s.,']*)$/);m=mm?[mm[1],mm[2]]:[line];}
    var cells=m.map(function(c){return c.trim();}).filter(function(c){return c!=="";});
    if(cells.length<2)return;
    var qty=kpiNum(cells[cells.length-1]);
    var name=cells.slice(0,cells.length-1).join(" ");
    if(!name||isNaN(qty))return;            // header lines ("Zone ⇥ lm") are skipped
    out.push({name:name,target:qty});
  });
  return out;
}
function kpiPartsTotal(parts){return (parts||[]).reduce(function(s,p){return s+(Number(p.target)||0);},0);}
// Done to date per zone, plus what was typed as a week total without zones.
function kpiPartDone(kpi){
  var done={},unalloc=0,byPart=kpi.weeklyByPart||{};
  kpiParts(kpi).forEach(function(p){done[p.id]=0;});
  Object.keys(kpi.weeklyActuals||{}).forEach(function(mon){
    var wk=byPart[mon];
    if(wk&&Object.keys(wk).length){
      Object.keys(wk).forEach(function(pid){if(done[pid]!==undefined)done[pid]+=Number(wk[pid])||0;});
    }else unalloc+=Number(kpi.weeklyActuals[mon])||0;
  });
  return{done:done,unalloc:unalloc};
}
// Recompute every week total from the per-zone figures (zones deleted → their quantities go).
function kpiResync(kpi,parts){
  var ids={};(parts||[]).forEach(function(p){ids[p.id]=1;});
  var byPart={},wa=Object.assign({},kpi.weeklyActuals||{});
  Object.keys(kpi.weeklyByPart||{}).forEach(function(mon){
    var wk={},sum=0,any=false;
    Object.keys(kpi.weeklyByPart[mon]||{}).forEach(function(pid){
      if(!ids[pid])return;wk[pid]=Number(kpi.weeklyByPart[mon][pid])||0;sum+=wk[pid];any=true;
    });
    if(any){byPart[mon]=wk;wa[mon]=sum;}else delete wa[mon];
  });
  return Object.assign({},kpi,{parts:parts,weeklyByPart:byPart,weeklyActuals:wa,
    totalTarget:(parts||[]).length?kpiPartsTotal(parts):kpi.totalTarget});
}
function kpiFmt(v){return (Number(v)||0).toLocaleString(undefined,{maximumFractionDigits:1});}

// Monday (ISO) of the week of an ISO date.
function kpiMonday(iso){
  var d=parseISODate(iso);if(isNaN(d.getTime()))return"";
  var dw=d.getDay();d.setDate(d.getDate()-(dw===0?6:dw-1));return toISO(d);
}
function kpiWeekGap(m0,m1){return Math.round((parseISODate(m1).getTime()-parseISODate(m0).getTime())/(7*864e5));}
// Theoretical cumulative quantity of one zone at the end of the week starting `monday`:
// its target spread over the weeks of its own period (p.start / p.end, else the KPI's), like the KPI's plan.
function kpiPartPlanner(kpi,p){return kpiPlanCurve(Number(p.target)||0,p.start||kpi.startDate,p.end||kpi.endDate,kpi,true);}
var KPI_ZONE_COLORS=["#0f5299","#b3302a","#1e6b3a","#8a5a00","#6a3d9a","#00838f","#c2185b","#5d6b2f","#d2691e","#455a64","#7b1fa2","#2e7d32","#ad1457","#1565c0","#795548","#00695c"];
function kpiZoneColor(i){return KPI_ZONE_COLORS[i%KPI_ZONE_COLORS.length];}
// Curve display choices, per KPI (localStorage pp_kpi_view {kpiId: {...}}).
function kpiViewPrefs(id){try{var o=JSON.parse(localStorage.getItem("pp_kpi_view")||"{}");return (o&&o[id])||{};}catch(e){return{};}}
function kpiSaveViewPrefs(id,v){try{var o=JSON.parse(localStorage.getItem("pp_kpi_view")||"{}")||{};o[id]=v;localStorage.setItem("pp_kpi_view",JSON.stringify(o));}catch(e){}}

// One SVG chart: series = [{vals:[number|null per week], color, dash, w, label, dots}]
function KpiLineChart({weeks,series,maxVal,height,compact,unit,curIdx}){
  var W=compact?340:680,H=height||220,padL=compact?34:50,padR=12,padT=compact?10:14,padB=compact?20:28;
  var cw=W-padL-padR,ch=H-padT-padB;
  var mx=maxVal||1;
  series.forEach(function(sr){sr.vals.forEach(function(v){if(v!=null&&v>mx)mx=v;});});
  function xAt(i){return padL+(weeks.length<=1?cw/2:(cw*i/(weeks.length-1)));}
  function yAt(v){return padT+ch-(ch*v/mx);}
  var step=Math.ceil(weeks.length/(compact?5:8))||1;
  var fs=compact?8.5:8;
  return <svg viewBox={"0 0 "+W+" "+H} style={{width:"100%",height:"auto",background:"#fafaf8",borderRadius:8,border:"1px solid #e8e6df",display:"block"}}>
    {[0,0.25,0.5,0.75,1].map(function(f,i){var v=mx*f,y=yAt(v);return <g key={i}>
      <line x1={padL} y1={y} x2={W-padR} y2={y} stroke="#e8e6df" strokeWidth="1"/>
      <text x={padL-5} y={y+3} fontSize={fs} fill="#aaa" textAnchor="end">{kpiFmt(Math.round(v))}</text>
    </g>;})}
    {weeks.map(function(w,i){if(!(i%step===0||i===weeks.length-1))return null;
      return <text key={w.monday} x={xAt(i)} y={H-(compact?5:8)} fontSize={fs} fill="#aaa" textAnchor="middle">{fmtDate(w.monday).slice(0,5)}</text>;})}
    {curIdx!=null&&curIdx>=0&&<line x1={xAt(curIdx)} y1={padT} x2={xAt(curIdx)} y2={H-padB} stroke="#b3302a" strokeWidth="1" strokeDasharray="2,3" opacity="0.6"/>}
    {series.map(function(sr,si){
      var segs=[],cur=[];
      sr.vals.forEach(function(v,i){if(v==null){if(cur.length)segs.push(cur);cur=[];}else cur.push(xAt(i)+","+yAt(v));});
      if(cur.length)segs.push(cur);
      return <g key={si}>
        {segs.map(function(sg,k){return sg.length===1
          ?<circle key={k} cx={sg[0].split(",")[0]} cy={sg[0].split(",")[1]} r="2.5" fill={sr.color}/>
          :<polyline key={k} points={sg.join(" ")} fill="none" stroke={sr.color} strokeWidth={sr.w||2} strokeDasharray={sr.dash||""} opacity={sr.op||1}>{sr.label&&<title>{sr.label}</title>}</polyline>;})}
        {sr.dots&&sr.vals.map(function(v,i){return v==null?null:<circle key={"d"+i} cx={xAt(i)} cy={yAt(v)} r={compact?2.5:3} fill={sr.color}><title>{fmtDate(weeks[i].monday)+" · "+kpiFmt(v)+" "+(unit||"")}</title></circle>;})}
        {sr.end&&(function(){var li=-1;sr.vals.forEach(function(v,i){if(v!=null)li=i;});if(li<0)return null;
          return <text x={Math.min(xAt(li),W-padR-2)} y={Math.max(yAt(sr.vals[li])-6,(compact?9.5:9)+1)} fontSize={compact?9.5:9} fontWeight="700" fill={sr.color} textAnchor={xAt(li)>W-(compact?30:60)?"end":"middle"}>{kpiFmt(sr.vals[li])}</text>;})()}
      </g>;
    })}
    <line x1={padL} y1={padT} x2={padL} y2={H-padB} stroke="#ccc" strokeWidth="1"/>
    <line x1={padL} y1={H-padB} x2={W-padR} y2={H-padB} stroke="#ccc" strokeWidth="1"/>
  </svg>;
}

// Curves of a KPI split by zone: total (theoretical + real of the selected zones),
// then one chart per zone with its own theoretical and real curves. Filters: zones,
// theoretical / real, cumulative / per week, zones behind only, same scale, zone
// lines on the total chart. Display only — nothing is saved but the view choices.
function KpiZoneCurves({kpi,weeks}){
  const [pref,setPref0]=useState(function(){return kpiViewPrefs(kpi.id);});
  function setPref(patch){var n=Object.assign({},pref,patch);setPref0(n);kpiSaveViewPrefs(kpi.id,n);}
  var parts=kpiParts(kpi),u=kpi.unit||"";
  if(!weeks.length)return <div style={{padding:20,textAlign:"center",color:"#bbb",fontSize:12}}>No date range set.</div>;
  var showTheo=pref.theo!==false,showReal=pref.real!==false,perWeek=pref.mode==="week";
  var bp=kpi.weeklyByPart||{},wa=kpi.weeklyActuals||{};
  var todayStr=today();
  var curIdx=weeks.findIndex(function(w){return w.isCurrent;});
  // last week with real data (completed, or typed: the week in progress only once typed)
  var lastReal=-1;weeks.forEach(function(w,i){if(w.isPast||wa[w.monday]!==undefined)lastReal=i;});
  // status measured at the reference week of kpiPace
  var pace0=kpiPace(kpi,weeks),refIdx=pace0.ref?pace0.ref.weekIndex:-1;
  var refLbl=refIdx>=0?"at "+fmtDate(weeks[refIdx].sunday):"";
  // per-zone series
  var zones=parts.map(function(p,i){
    var g=kpiGroupWeeks(kpi,weeks,[p]),pc=kpiPace(g.kpi,g.weeks),last=-1;
    g.weeks.forEach(function(w,j){if(w.typed)last=j;});
    var r=pc.ref,done=pc.now?pc.now.actualCum:0;
    return{p:p,color:kpiZoneColor(i),pace:pc,theo:g.weeks.map(function(w){return w.planCum;}),real:g.weeks.map(function(w,j){return j<=last?w.actualCum:null;}),
      theoNow:r?r.planCum:0,realNow:r?r.actualCum:0,gap:r?r.actualCum-r.planCum:0,behind:pc.behind,
      pct:(Number(p.target)||0)>0?Math.round(done/Number(p.target)*100):null};
  });
  // unallocated (weeks typed as a total before the split)
  var unal=[],uc=0;
  weeks.forEach(function(w,j){var x=bp[w.monday]&&Object.keys(bp[w.monday]).length?0:(Number(wa[w.monday])||0);uc+=x;unal.push(j<=lastReal?uc:null);});
  var hasUnal=uc>0;
  var sel=Array.isArray(pref.sel)?pref.sel.filter(function(id){return parts.some(function(p){return p.id===id;});}):null;
  if(sel&&!sel.length)sel=null;
  var allSel=!sel;
  var shown=zones.filter(function(z){return (allSel||sel.indexOf(z.p.id)>=0)&&(!pref.behind||z.behind);});
  function toggleZone(id){
    var cur=sel?sel.slice():parts.map(function(p){return p.id;});
    var i=cur.indexOf(id);if(i>=0)cur.splice(i,1);else cur.push(id);
    setPref({sel:cur.length===parts.length||!cur.length?null:cur});
  }
  function only(id){setPref({sel:[id]});}
  function weekly(arr){return arr.map(function(v,i){if(v==null)return null;var pv=i>0?arr[i-1]:0;return v-(pv==null?0:pv);});}
  function view(arr){return perWeek?weekly(arr):arr;}
  var inclUnal=allSel&&!pref.behind&&hasUnal;
  // everything selected = the KPI itself (unallocated weeks included, original plan); else the zones shown
  var whole=allSel&&!pref.behind,grp=whole?{kpi:kpi,weeks:weeks}:kpiGroupWeeks(kpi,weeks,shown.map(function(z){return z.p;}));
  var pace=whole?pace0:kpiPace(grp.kpi,grp.weeks);
  var totTarget=whole?Number(kpi.totalTarget)||0:kpiPartsTotal(shown.map(function(z){return z.p;}));
  var tNow=refIdx>=0?grp.weeks[refIdx].planCum:0,rNow=refIdx>=0?grp.weeks[refIdx].actualCum:0;
  var extra=[];
  if(pref.overlay)shown.forEach(function(z){
    if(showTheo)extra.push({vals:z.theo,color:z.color,dash:"4,3",label:z.p.name+" · theoretical"});
    if(showReal)extra.push({vals:z.real,color:z.color,label:z.p.name+" · real"});
  });
  var zoneMax=0;
  if(pref.same)zones.forEach(function(z){[view(z.theo),view(z.real)].forEach(function(a){a.forEach(function(v){if(v!=null&&v>zoneMax)zoneMax=v;});});});
  function chip(on,label,onClick,title,color){
    return <button className={"fchip"+(on?" on":"")} title={title||""} onClick={onClick} style={{fontSize:11,padding:"2px 9px",display:"inline-flex",alignItems:"center",gap:5}}>
      {color&&<i style={{width:9,height:9,borderRadius:"50%",background:color,display:"inline-block"}}/>}{label}</button>;
  }
  var nBehind=zones.filter(function(z){return z.behind;}).length;
  return <div style={{marginBottom:14}}>
    <div className="sched-noprint" style={{display:"flex",flexWrap:"wrap",gap:6,alignItems:"center",marginBottom:6}}>
      <span style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase"}}>Show</span>
      {chip(showTheo,"Theoretical",function(){if(showTheo&&!showReal)return;setPref({theo:!showTheo});})}
      {chip(showReal,"Real",function(){if(showReal&&!showTheo)return;setPref({real:!showReal});})}
      <span style={{width:8}}/>
      <span style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase"}}>Zone charts</span>
      {chip(!perWeek,"Cumulative",function(){setPref({mode:"cum"});})}
      {chip(perWeek,"Per week",function(){setPref({mode:"week"});})}
      <span style={{width:8}}/>
      {chip(!!pref.overlay,"Zone lines on total",function(){setPref({overlay:!pref.overlay});},"Draw each selected zone on the total chart")}
      {chip(!!pref.same,"Same scale",function(){setPref({same:!pref.same});},"Same vertical scale for every zone chart")}
      {chip(!!pref.behind,"Behind only"+(nBehind?" ("+nBehind+")":""),function(){setPref({behind:!pref.behind});},"Only the zones whose real is below their theoretical at the end of the last completed week")}
    </div>
    <div className="sched-noprint" style={{display:"flex",flexWrap:"wrap",gap:5,alignItems:"center",marginBottom:8}}>
      <span style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase"}}>Zones</span>
      {chip(allSel,"All",function(){setPref({sel:null});})}
      {zones.map(function(z){return <span key={z.p.id} onDoubleClick={function(){only(z.p.id);}}>{chip(!allSel&&sel.indexOf(z.p.id)>=0,z.p.name,function(){toggleZone(z.p.id);},"Click: add / remove · double-click: this zone only",z.color)}</span>;})}
    </div>
    <div style={{display:"flex",alignItems:"baseline",gap:12,flexWrap:"wrap",marginBottom:4}}>
      <b style={{fontSize:12}}>{allSel?"Total":"Total of "+shown.length+" zone"+(shown.length>1?"s":"")}{pref.behind?" behind":""}</b>
      <span style={{fontSize:11,color:"var(--ink-3)"}}>target {kpiFmt(totTarget)} {u}</span>
      {refIdx>=0&&<span style={{fontSize:11}}>{refLbl}: theoretical <b>{kpiFmt(tNow)}</b> · real <b>{kpiFmt(rNow)}</b> · <b style={{color:rNow-tNow<0?"var(--red)":"var(--green)"}}>{(rNow-tNow>0?"+":"")+kpiFmt(rNow-tNow)}</b></span>}
      {inclUnal&&<span style={{fontSize:11,color:"var(--ink-3)"}} title="Weeks typed as a total before the split by zone">incl. {kpiFmt(uc)} unallocated</span>}
      {!allSel&&hasUnal&&<span style={{fontSize:11,color:"var(--amber)"}} title="Weeks typed as a total before the split by zone cannot be counted in a selection of zones">{kpiFmt(uc)} unallocated not counted</span>}
    </div>
    {shown.length>0&&<KpiCurve key={weeks.length?"on":"off"} kpi={grp.kpi} weeks={grp.weeks} pace={pace} base={whole?kpi.baseline:null} unit={u} showTheo={showTheo} showReal={showReal} extra={extra}/>}
    {shown.length>0&&<KpiCurvePrint weeks={grp.weeks} pace={pace} base={whole?kpi.baseline:null} unit={u}/>}
    {shown.length===0
      ?<div style={{fontSize:12,color:"var(--ink-3)",padding:10}}>No zone matches the filters.</div>
      :<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(260px,1fr))",gap:10}}>
        {shown.map(function(z){
          var ser=[];
          if(showTheo)ser.push({vals:view(z.theo),color:z.color,dash:"5,4",w:2,op:0.7,label:"Theoretical",end:!perWeek});
          // forecast of this zone at its own pace, as far as the chart goes
          var fin=z.pace.finish;
          if(showReal&&!perWeek&&fin){var pj={};fin.pts.forEach(function(q){pj[q.monday]=q.cum;});ser.push({vals:weeks.map(function(w){return pj[w.monday]===undefined?null:pj[w.monday];}),color:z.color,dash:"2,3",w:1.4,op:0.8,label:"Forecast"});}
          if(showReal)ser.push({vals:view(z.real),color:z.color,w:2.6,dots:true,label:"Real",end:true});
          var span=(z.p.start||z.p.end)?fmtDate(z.p.start||kpi.startDate)+" → "+fmtDate(z.p.end||kpi.endDate):"";
          return <div key={z.p.id} style={{border:"1px solid #e8e6df",borderRadius:8,padding:"6px 8px",background:"#fff",boxShadow:"inset 3px 0 0 "+z.color}}>
            <div style={{display:"flex",alignItems:"baseline",gap:6,flexWrap:"wrap",marginBottom:3}}>
              <b style={{fontSize:12,color:z.color,cursor:"pointer"}} title="Show this zone only" onClick={function(){only(z.p.id);}}>{z.p.name}</b>
              <span style={{fontSize:10,color:"var(--ink-3)"}}>{kpiFmt(z.p.target)} {u}{span?" · "+span:""}</span>
              <span style={{flex:1}}/>
              {z.pct!=null&&<b style={{fontSize:12}}>{z.pct}%</b>}
            </div>
            <KpiLineChart weeks={weeks} series={ser} compact={true} height={150} unit={u} curIdx={curIdx} maxVal={pref.same?zoneMax:0}/>
            {refIdx>=0&&<div style={{fontSize:10,color:"var(--ink-3)",marginTop:3}}>
              {refLbl}: theo. {kpiFmt(z.theoNow)} · real {kpiFmt(z.realNow)} · <b style={{color:z.gap<0?"var(--red)":"var(--green)"}}>{(z.gap>0?"+":"")+kpiFmt(z.gap)}</b>
              {fin?<span> · finish <b>{fmtDate(fin.monday)}</b> <b style={{color:kpiDelayCol(fin.delay)}}>{kpiDelayTxt(fin.delay)}</b></span>:z.pace.remaining>0&&z.pace.nAll===0?" · no production yet":""}
            </div>}
          </div>;
        })}
      </div>}
  </div>;
}

// Breakdown editor + progress per zone, shown in an open KPI card.
function KpiZonesPanel({kpi,onSave,startPaste}){
  const [paste,setPaste]=useState(startPaste?"":null);       // null = closed, string = textarea open
  const [mode,setMode]=useState("merge");
  var parts=kpiParts(kpi);
  var pd=kpiPartDone(kpi);
  var total=kpiPartsTotal(parts);
  function save(nextParts,byPart){onSave(kpiResync(byPart?Object.assign({},kpi,{weeklyByPart:byPart}):kpi,nextParts));}
  function setPart(id,patch){save(parts.map(function(p){return p.id===id?Object.assign({},p,patch):p;}));}
  function delPart(p){
    if((pd.done[p.id]||0)>0&&!safeConfirm("Delete zone \""+p.name+"\"? Its "+kpiFmt(pd.done[p.id])+" "+(kpi.unit||"")+" of weekly actuals will be removed too."))return;
    save(parts.filter(function(x){return x.id!==p.id;}));
  }
  function addPart(){save(parts.concat([{id:uuid(),name:String(parts.length+1),target:0}]));}
  // Weeks typed as a total before the split: spread over the zones pro rata to their quantity.
  function spreadUnalloc(){
    var tot=kpiPartsTotal(parts);if(!(tot>0))return;
    var bp=Object.assign({},kpi.weeklyByPart||{}),wa=kpi.weeklyActuals||{},n=0;
    Object.keys(wa).forEach(function(mon){
      if(bp[mon]&&Object.keys(bp[mon]).length)return;
      var v=Number(wa[mon])||0;if(!v)return;
      var wk={},acc=0;
      parts.forEach(function(p,i){
        var q=i===parts.length-1?Math.round((v-acc)*100)/100:Math.round(v*(Number(p.target)||0)/tot*100)/100;
        acc+=q;if(q)wk[p.id]=q;
      });
      bp[mon]=wk;n++;
    });
    if(!n)return;
    if(!safeConfirm("Spread "+n+" week(s) typed as a total over the "+parts.length+" zones, pro rata to their theoretical quantity? Each figure can then be corrected in the weekly table."))return;
    save(parts,bp);
  }
  function applyPaste(){
    var rows=kpiParseParts(paste);
    if(!rows.length){alert("Nothing recognised. Paste two columns: zone ⇥ quantity.");return;}
    var next=mode==="replace"?[]:parts.slice();
    rows.forEach(function(r){
      var key=r.name.trim().toLowerCase();
      var ex=(mode==="replace"?parts:next).find(function(p){return String(p.name).trim().toLowerCase()===key;});
      var i=next.findIndex(function(p){return String(p.name).trim().toLowerCase()===key;});
      if(i>=0)next[i]=Object.assign({},next[i],{target:r.target});
      else next.push({id:ex?ex.id:uuid(),name:r.name,target:r.target});
    });
    if(mode==="replace"){
      var lost=parts.filter(function(p){return !next.some(function(n){return n.id===p.id;})&&(pd.done[p.id]||0)>0;});
      if(lost.length&&!safeConfirm("These zones are not in the pasted list and have weekly actuals, which will be removed: "+lost.map(function(p){return p.name;}).join(", ")+". Continue?"))return;
    }
    save(next);setPaste(null);
  }
  var u=kpi.unit||"";
  var doneTot=parts.reduce(function(s,p){return s+(pd.done[p.id]||0);},0)+pd.unalloc;
  return <div style={{marginBottom:14}}>
    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:6}}>
      <div style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase"}}>Quantities per zone</div>
      <span style={{fontSize:11,color:"var(--ink-3)"}}>{parts.length?parts.length+" zones · total "+kpiFmt(total)+" "+u:"Not split: the KPI uses its total target only. Split it by zone to get a theoretical and a real curve per zone."}</span>
      <span style={{flex:1}}/>
      <button className="btn btn-sm sched-noprint" onClick={function(){setPaste(paste===null?"":null);}}>{paste===null?"📋 Paste from Excel":"✕ Close paste"}</button>
      <button className="btn btn-sm sched-noprint" onClick={addPart}>＋ Zone</button>
    </div>
    {paste!==null&&<div className="sched-noprint" style={{padding:"10px 12px",background:"#fafaf8",border:"1px solid #e8e6df",borderRadius:8,marginBottom:8}}>
      <div style={{fontSize:11,color:"var(--ink-3)",marginBottom:6}}>Two columns copied from Excel: zone, then quantity ({u||"unit"}). One line per zone; a header line is ignored.</div>
      <textarea value={paste} autoFocus onChange={function(e){setPaste(e.target.value);}} placeholder={"1\t802\n2\t4719\n3\t2397"} style={{width:"100%",minHeight:120,fontFamily:"monospace",fontSize:12,padding:6,boxSizing:"border-box"}}/>
      {(function(){var rows=kpiParseParts(paste);return <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginTop:6}}>
        <span style={{fontSize:11,color:"var(--ink-3)"}}>{rows.length} zones · {kpiFmt(kpiPartsTotal(rows))} {u}</span>
        {parts.length>0&&<label style={{fontSize:11,display:"flex",gap:4,alignItems:"center"}}><input type="radio" checked={mode==="merge"} onChange={function(){setMode("merge");}}/>Update / add (same name = update)</label>}
        {parts.length>0&&<label style={{fontSize:11,display:"flex",gap:4,alignItems:"center"}}><input type="radio" checked={mode==="replace"} onChange={function(){setMode("replace");}}/>Replace the list</label>}
        <span style={{flex:1}}/>
        <button className="btn btn-sm btn-pri" disabled={!rows.length} onClick={applyPaste}>Apply</button>
      </div>;})()}
    </div>}
    {parts.length>0&&<div style={{overflowX:"auto",border:"1px solid #e8e6df",borderRadius:8}}>
      <table className="tbl" style={{fontSize:11}}>
        <thead><tr><th>Zone</th><th style={{textAlign:"right"}}>Theoretical ({u})</th><th title="Period of the zone's theoretical curve (empty = the KPI's dates)">Start</th><th title="Period of the zone's theoretical curve (empty = the KPI's dates)">End</th><th style={{textAlign:"right"}}>Share</th><th style={{textAlign:"right"}}>Done</th><th style={{width:130}}>Progress</th><th style={{textAlign:"right"}}>Remaining</th><th className="sched-noprint"></th></tr></thead>
        <tbody>
          {parts.map(function(p){
            var d=pd.done[p.id]||0,t=Number(p.target)||0;
            var pct=t>0?Math.min(100,Math.round(d/t*100)):(d>0?100:0);
            return <tr key={p.id}>
              <td><input type="text" defaultValue={p.name} key={p.id+"|"+p.name} onBlur={function(e){var v=e.target.value.trim();if(v&&v!==p.name)setPart(p.id,{name:v});else e.target.value=p.name;}} onKeyDown={function(e){if(e.key==="Enter")e.target.blur();}} style={{width:110,padding:"3px 6px",fontSize:11}}/></td>
              <td style={{textAlign:"right"}}><input type="text" inputMode="decimal" defaultValue={p.target} key={p.id+"|t"+p.target} onBlur={function(e){var v=e.target.value.trim()===""?0:kpiNum(e.target.value);if(isNaN(v)){e.target.value=p.target;return;}if(v!==Number(p.target))setPart(p.id,{target:v});}} onKeyDown={function(e){if(e.key==="Enter")e.target.blur();}} style={{width:80,padding:"3px 6px",fontSize:11,textAlign:"right"}}/></td>
              <td><DraftDateInput value={p.start||""} placeholder={kpi.startDate} title={p.start?"":"Empty = KPI start "+fmtDate(kpi.startDate)} onCommit={function(v){setPart(p.id,{start:v});}} style={{padding:"2px 4px",fontSize:11,width:118,color:p.start?"var(--ink)":"#aaa"}}/></td>
              <td><DraftDateInput value={p.end||""} title={p.end?"":"Empty = KPI end "+fmtDate(kpi.endDate)} onCommit={function(v){setPart(p.id,{end:v});}} style={{padding:"2px 4px",fontSize:11,width:118,color:p.end?"var(--ink)":"#aaa"}}/></td>
              <td style={{textAlign:"right",color:"var(--ink-3)"}}>{total>0?Math.round(t/total*100)+"%":"—"}</td>
              <td style={{textAlign:"right",fontWeight:700}}>{kpiFmt(d)}</td>
              <td><div style={{display:"flex",alignItems:"center",gap:6}}><div className="meter" style={{flex:1}}><i className={pct>=100?"good":""} style={{width:pct+"%"}}/></div><span style={{minWidth:30,textAlign:"right"}}>{pct}%</span></div></td>
              <td style={{textAlign:"right",color:t-d>0?"var(--ink)":"var(--green)"}}>{t-d>0?kpiFmt(t-d):"Done"}</td>
              <td className="sched-noprint"><button className="btn btn-sm" title="Delete this zone" onClick={function(){delPart(p);}} style={{padding:"1px 6px"}}>✕</button></td>
            </tr>;
          })}
          {pd.unalloc>0&&<tr style={{color:"var(--ink-3)"}}>
            <td colSpan={5} title="Weekly totals typed before the breakdown by zone">Unallocated (weeks typed as a total)</td>
            <td style={{textAlign:"right",fontWeight:700}}>{kpiFmt(pd.unalloc)}</td>
            <td colSpan={3} className="sched-noprint"><button className="btn btn-sm" disabled={!(total>0)} onClick={spreadUnalloc} title="Split these weeks over the zones pro rata to their theoretical quantity">⇉ Spread pro rata over the zones</button></td>
          </tr>}
        </tbody>
        <tfoot><tr style={{fontWeight:800,background:"var(--brand-soft)"}}>
          <td>Total</td><td style={{textAlign:"right"}}>{kpiFmt(total)}</td><td></td><td></td><td></td>
          <td style={{textAlign:"right"}}>{kpiFmt(doneTot)}</td>
          <td>{total>0?Math.min(100,Math.round(doneTot/total*100))+"%":""}</td>
          <td style={{textAlign:"right"}}>{kpiFmt(Math.max(0,total-doneTot))}</td><td className="sched-noprint"></td>
        </tr></tfoot>
      </table>
    </div>}
  </div>;
}

function ZoneActionRow({task,rooms,onUpdate,onDelete,onOpenRoomModal,people,tags,tenders,onAdopt}){
  const [editMode,setEditMode]=useState(false);
  var isBlocking=(task.tags||[]).includes("Blocking Point");
  var blockedCount=task.blockedRooms==="all"?"ALL":(task.blockedRooms||[]).length;

  return <div className="ac-item" style={{background:editMode?"#f8f9ff":task.status==="done"?"#fafaf8":"#fff",borderColor:isBlocking?"#ecc3c7":editMode?"#3949ab":"#e8e6df"}}>
    <div className={"ac-check"+(task.status==="done"?" done":"")} onClick={function(){onUpdate({status:task.status==="done"?"pending":"done",completedAt:task.status==="done"?"":today()});}}>
      {task.status==="done"&&<span style={{fontSize:11,color:"#fff",fontWeight:900}}>✓</span>}
    </div>
    <div style={{flex:1,minWidth:0}}>
      {editMode
        ?<div style={{display:"flex",flexDirection:"column",gap:6}}>
          <textarea value={task.text||""} autoFocus onChange={function(e){onUpdate({text:e.target.value});}} style={{width:"100%",padding:"5px 8px",border:"1.5px solid #3949ab",borderRadius:6,fontFamily:"inherit",fontSize:13,resize:"vertical",minHeight:44,boxSizing:"border-box"}}/>
          <div style={{display:"flex",gap:6}}>
            <select value={task.status||"pending"} onChange={function(e){onUpdate({status:e.target.value,completedAt:e.target.value==="done"?today():""});}} style={{flex:1,padding:"4px 6px",fontSize:11,fontFamily:"inherit",borderRadius:5,border:"1px solid #ddd"}}>
              {STATUS_OPTS.map(function(s){return <option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>;})}
            </select>
            <input type="date" min="1990-01-01" max="2200-12-31" value={task.due||""} onChange={function(e){onUpdate({due:e.target.value});}} style={{flex:1,padding:"4px 6px",fontSize:11,borderRadius:5,border:"1px solid #ddd"}}/>
          </div>
          <select value={task.owner||""} onChange={function(e){onUpdate({owner:e.target.value});}} style={{padding:"4px 6px",fontSize:11,fontFamily:"inherit",borderRadius:5,border:"1px solid #ddd"}}>
            <option value="">No owner</option>
            {(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
          </select>
          <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
            {(tags||[]).map(function(tg){var on=(task.tags||[]).includes(tg);var tc=tagColor(tg);return <button key={tg} onClick={function(){var cur=task.tags||[];var nt=on?cur.filter(function(x){return x!==tg;}):[...cur,tg];onUpdate({tags:nt});if(tg==="Blocking Point"&&!on)onOpenRoomModal();}} style={{padding:"5px 9px",borderRadius:12,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#bbb",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{tg}</button>;})}
          </div>
          {isBlocking&&<button className="btn btn-sm" onClick={onOpenRoomModal} style={{alignSelf:"flex-start",background:"#fbe6e8",color:"#b3302a",border:"1px solid #ecc3c7"}}>🚧 Blocked rooms: {blockedCount}</button>}
          <div>
            <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase",display:"block",marginBottom:2}}>🔗 Linked tender</label>
            <select value={task.tenderRef||""} onChange={function(e){onUpdate({tenderRef:e.target.value});}}
              title="Attach this action to a tender — it will then also show in that tender's Linked Actions"
              style={{padding:"4px 6px",fontSize:11,fontFamily:"inherit",borderRadius:5,border:"1px solid "+(task.tenderRef?"#0f5299":"#ddd"),color:task.tenderRef?"#0f5299":"#888",width:"100%"}}>
              <option value="">— no tender —</option>
              {(tenders||[]).slice().sort(function(a,b){return (a.title||"").localeCompare(b.title||"");}).map(function(td){
                return <option key={td.id} value={td.id}>{td.title}{td.package?" ("+td.package+")":""}</option>;
              })}
            </select>
          </div>
          <button className="btn btn-sm btn-pri" onClick={function(){setEditMode(false);}} style={{alignSelf:"flex-start"}}>✓ Done editing</button>
        </div>
        :<div onClick={function(){setEditMode(true);}} style={{cursor:"pointer"}}>
          <div className={"ac-text"+(task.status==="done"?" done":"")} style={{fontWeight:500}}>{task.text||<span style={{color:"#ccc",fontStyle:"italic"}}>No text</span>}</div>
          <div className="ac-meta">
            {task.due
              ?(function(){
                var isLate=task.due<today()&&task.status!=="done";
                var isSoon=!isLate&&task.status!=="done"&&(function(){var d=new Date();d.setDate(d.getDate()+7);return task.due<=toISO(d);})();
                return <span style={{fontSize:11,fontWeight:700,padding:"5px 8px",borderRadius:10,background:isLate?"#fbe6e8":isSoon?"#faf3e0":"#f0ede6",color:isLate?"#b3302a":isSoon?"#b35c00":"#666"}}>
                  📅 {fmtDate(task.due)}{isLate?" · "+workingDaysDiff(task.due,today())+"d late":""}
                </span>;
              })()
              :<span style={{fontSize:11,padding:"5px 8px",borderRadius:10,background:"#f5f4f0",color:"#bbb",fontStyle:"italic"}}>no target date</span>}
            {task.owner&&<OwnerChip owner={task.owner}/>}
            {(task.tags||[]).map(function(tg){return <TagChip key={tg} tag={tg}/>;})}
            {isBlocking&&<span style={{fontSize:10,fontWeight:700,color:"#b3302a"}}>🚧 {blockedCount} room{blockedCount!==1?"s":""}</span>}
            {(task.tags||[]).includes("Prerequisite")&&(function(){
              var ok=task.status==="done"||!!task.dateConfirmed;
              return <button onClick={function(){onUpdate({dateConfirmed:!ok});}}
                title={ok?"Date confirmed — click to put it back to TBC":"Date still to be confirmed"}
                style={{fontSize:11,fontWeight:800,padding:"5px 8px",borderRadius:10,cursor:"pointer",fontFamily:"inherit",
                  border:"1px solid "+(ok?"#cfe3d5":"#e6d9b4"),background:ok?"#e6f2e9":"#faf3e0",color:ok?"#1e6b3a":"#b35c00"}}>
                {ok?"✓ date OK":"date TBC"}</button>;
            })()}
            {task.tenderRef&&(function(){
              var td=(tenders||[]).find(function(x){return x.id===task.tenderRef;});
              return td?<span style={{fontSize:10,fontWeight:700,color:"#0f5299",background:"#e8f0fe",padding:"5px 7px",borderRadius:10}}>🔗 {td.title}</span>:null;
            })()}
          </div>
        </div>}
    </div>
    {!editMode&&<div style={{display:"flex",gap:4,flexShrink:0,alignItems:"flex-start"}}>
      {onAdopt&&<button className="btn btn-sm" onClick={onAdopt} title="Take this procurement action into the zone: it will then count in the zone reports and KPIs" style={{padding:"5px 7px",background:"#faf3e0",color:"#b35c00",border:"1px solid #e6d9b4",fontWeight:700}}>⬇ Adopt</button>}
      <select className="btn btn-sm" value={task.status||"pending"} onChange={function(e){onUpdate({status:e.target.value,completedAt:e.target.value==="done"?today():""});}} style={{width:"auto",padding:"5px 6px",fontSize:10,border:"1px solid #ddd"}}>
        {STATUS_OPTS.map(function(s){return <option key={s} value={s}>{STATUS_ICONS[s]} {s}</option>;})}
      </select>
      <button className="btn btn-sm btn-danger" onClick={onDelete} style={{padding:"5px 7px"}}>🗑</button>
    </div>}
  </div>;
}

function ZoneView({tasks,saveTasks,rooms,saveRooms,zones,people,tags,memory,setMemory,peopleEmails,defaultCC,kpis,saveKpis,meetings,saveMeetings,zoneOwners,schedules,saveSchedules,tenders,saveTenders,pkgOwners,onNavTender,readiness,saveReadiness,conWbs}){
  var mem=memory||{};
  // A "jump here" request left by the tender view takes priority over the remembered state.
  var jumpZone="",jumpTab="",jumpKpi=useRef(null);
  try{
    jumpZone=localStorage.getItem("pp_zone_cur")||"";
    jumpTab=localStorage.getItem("pp_zone_subtab")||"";
    if(localStorage.getItem("pp_zone_kpi")){jumpKpi.current=localStorage.getItem("pp_zone_kpi");localStorage.removeItem("pp_zone_kpi");}
    if(jumpZone||jumpTab){localStorage.removeItem("pp_zone_cur");localStorage.removeItem("pp_zone_subtab");}
  }catch(e){}
  const [curZone,setCurZone]=useState((jumpZone&&(zones||[]).indexOf(jumpZone)>=0?jumpZone:"")||mem.curZone||(zones||[])[0]||"");
  const [subTab,setSubTab]=useState(jumpTab||mem.subTab||"actions");
  const [hideDone,setHideDone]=useState(true);   // done actions are history, not a to-do list
  const [qAct,setQAct]=useState("");
  const [incomingOpen,setIncomingOpen]=useState(true);
  const [collapsedActCats,setCollapsedActCats]=useState({});
  function toggleActCat(c){setCollapsedActCats(function(p){var o=Object.assign({},p);if(o[c])delete o[c];else o[c]=true;return o;});}
  const [fTags,setFTags]=useState(mem.fTags||[]);
  const [newRoomName,setNewRoomName]=useState("");
  const [roomModalTask,setRoomModalTask]=useState(null);
  const [qText,setQText]=useState("");
  const [qDue,setQDue]=useState("");
  const [qOwner,setQOwner]=useState("");
  const [qTags,setQTags]=useState([]);
  const [showEmail,setShowEmail]=useState(false);
  const [expandedWeek,setExpandedWeek]=useState(null);
  const [showKpiForm,setShowKpiForm]=useState(false);
  const [kpiName,setKpiName]=useState("");
  const [kpiUnit,setKpiUnit]=useState("");
  const [kpiTarget,setKpiTarget]=useState("");
  const [kpiStart,setKpiStart]=useState("");
  const [kpiEnd,setKpiEnd]=useState("");
  const [kpiParts0,setKpiParts0]=useState("");
  const [expandedKpi,setExpandedKpi]=useState(jumpKpi.current);
  const [kpiSplit,setKpiSplit]=useState(null);   // KPI whose "split by zone" paste box was opened from its header
  const [showMeetingHistory,setShowMeetingHistory]=useState(false);
  const [showAttendance,setShowAttendance]=useState(false);
  useEffect(function(){if(setMemory)setMemory({curZone:curZone,subTab:subTab,fTags:fTags});},[curZone,subTab,fTags]);

  var zoneTasks=(tasks||[]).filter(function(t){return t.zone===curZone;});
  var zonePossibleDupes=qText.trim().length>6?zoneTasks.filter(function(t){return t.status!=="done"&&!t.isInfo;}).map(function(t){return{t:t,sim:textSimilarity(qText,t.text)};}).filter(function(x){return x.sim>=0.45;}).sort(function(a,b){return b.sim-a.sim;}).slice(0,3):[];

  // Meetings: history kept, most recent first. The latest one for this zone is the "current" session.
  var zoneMeetings=(meetings||[]).filter(function(m){return m.zone===curZone;}).sort(function(a,b){return(b.date||"").localeCompare(a.date||"");});
  var currentMeeting=zoneMeetings.length?zoneMeetings[0]:null;
  function startNewMeeting(){
    if(!saveMeetings)return;
    saveMeetings([newMeeting({zone:curZone}),...(meetings||[])]);
  }
  function setAttendance(personName,state){
    if(!currentMeeting||!saveMeetings)return;
    saveMeetings((meetings||[]).map(function(m){
      if(m.id!==currentMeeting.id)return m;
      var att=Object.assign({},m.attendance||{});
      if(att[personName]===state)delete att[personName];else att[personName]=state;
      return Object.assign({},m,{attendance:att});
    }));
  }
  function setMeetingDate(d){
    if(!currentMeeting||!saveMeetings)return;
    saveMeetings((meetings||[]).map(function(m){return m.id!==currentMeeting.id?m:Object.assign({},m,{date:d});}));
  }
  function delMeeting(id){
    if(!saveMeetings)return;
    if(safeConfirm("Delete this meeting record? Attendance history for this session will be lost."))saveMeetings((meetings||[]).filter(function(m){return m.id!==id;}));
  }
  function attendanceLists(m){
    var att=(m&&m.attendance)||{};
    return{
      present:Object.keys(att).filter(function(p){return att[p]==="present";}).sort(),
      excused:Object.keys(att).filter(function(p){return att[p]==="excused";}).sort(),
      absent:Object.keys(att).filter(function(p){return att[p]==="absent";}).sort()
    };
  }
  var zoneRooms=(rooms||[]).filter(function(r){return r.zone===curZone;});

  // Weekly PPI (Percentage of Promises kept): for each week, promises = tasks due that week; kept = completed on or before their due date
  function computeWeeklyPPI(){
    var withDue=zoneTasks.filter(function(t){return t.due&&!t.isInfo;});
    var todayStr=today();
    var weeks={};
    withDue.forEach(function(t){
      var d=new Date(t.due);
      var dow=d.getDay();
      var monday=new Date(d);monday.setDate(d.getDate()-(dow===0?6:dow-1));
      var mondayStr=toISO(monday);
      if(!weeks[mondayStr])weeks[mondayStr]={monday:mondayStr,tasks:[]};
      weeks[mondayStr].tasks.push(t);
    });
    return Object.keys(weeks).map(function(k){
      var w=weeks[k];
      var sunday=new Date(w.monday);sunday.setDate(sunday.getDate()+6);
      var sundayStr=toISO(sunday);
      var isPast=sundayStr<todayStr;
      var isCurrent=w.monday<=todayStr&&todayStr<=sundayStr;
      var promised=w.tasks.length;
      var kept=w.tasks.filter(function(t){return t.status==="done"&&t.completedAt&&t.completedAt<=t.due;}).length;
      var doneLate=w.tasks.filter(function(t){return t.status==="done"&&(!t.completedAt||t.completedAt>t.due);}).length;
      var notDone=promised-kept-doneLate;
      var ppi=promised>0?Math.round(kept/promised*100):null;
      return{monday:w.monday,sunday:sundayStr,promised:promised,kept:kept,doneLate:doneLate,notDone:notDone,ppi:ppi,isPast:isPast,isCurrent:isCurrent,tasks:w.tasks};
    }).sort(function(a,b){return b.monday.localeCompare(a.monday);});
  }
  var weeklyPPI=computeWeeklyPPI();
  var pastWeeks=weeklyPPI.filter(function(w){return w.isPast&&w.promised>0;});
  var avgPPI=pastWeeks.length>0?Math.round(pastWeeks.reduce(function(s,w){return s+w.ppi;},0)/pastWeeks.length):null;
  function ppiColor(v){if(v===null)return"#bbb";if(v>=80)return"#1e6b3a";if(v>=60)return"#b35c00";return"#b3302a";}

  var zoneKpis=(kpis||[]).filter(function(k){return k.zone===curZone;});
  function addKpi(){
    var parts0=kpiParseParts(kpiParts0).map(function(p){return {id:uuid(),name:p.name,target:p.target};});
    if(!kpiName.trim()||(!kpiTarget&&!parts0.length)||!kpiStart||!kpiEnd)return;
    saveKpis([...(kpis||[]),newKPI({zone:curZone,name:kpiName.trim(),unit:kpiUnit.trim(),totalTarget:parts0.length?kpiPartsTotal(parts0):Number(kpiTarget),startDate:kpiStart,endDate:kpiEnd,parts:parts0,weeklyByPart:{}})]);
    setKpiName("");setKpiUnit("");setKpiTarget("");setKpiStart("");setKpiEnd("");setKpiParts0("");setShowKpiForm(false);
  }
  function delKpi(id){if(safeConfirm("Delete this KPI? All recorded weekly progress will be lost."))saveKpis((kpis||[]).filter(function(k){return k.id!==id;}));}
  function updateKpi(id,field,val){
    saveKpis((kpis||[]).map(function(k){return k.id!==id?k:kpiKeepBase(k,Object.assign({},k,{[field]:val}));}));
  }
  function setKpiWeekActual(kpiId,monday,val){
    saveKpis((kpis||[]).map(function(k){
      if(k.id!==kpiId)return k;
      var wa=Object.assign({},k.weeklyActuals||{});
      if(val===""||val===null)delete wa[monday];else wa[monday]=Number(val);
      return Object.assign({},k,{weeklyActuals:wa});
    }));
  }
  // Per-zone weekly figure; the week total is the sum of its zones.
  function setKpiWeekPart(kpiId,monday,partId,val){
    saveKpis((kpis||[]).map(function(k){
      if(k.id!==kpiId)return k;
      var bp=Object.assign({},k.weeklyByPart||{});
      var wk=Object.assign({},bp[monday]||{});
      var n=String(val).trim()===""?null:kpiNum(val);
      if(n===null||isNaN(n))delete wk[partId];else wk[partId]=n;
      var wa=Object.assign({},k.weeklyActuals||{});
      if(Object.keys(wk).length){bp[monday]=wk;wa[monday]=Object.keys(wk).reduce(function(s,p){return s+wk[p];},0);}
      else{delete bp[monday];delete wa[monday];}
      return Object.assign({},k,{weeklyByPart:bp,weeklyActuals:wa});
    }));
  }
  function replaceKpi(next){saveKpis((kpis||[]).map(function(k){return k.id===next.id?(next.baseline===null?next:kpiKeepBase(k,next)):k;}));}
  // Planned quantity of one week: null = back to the distribution, 0 = week off.
  function setKpiPlanWeek(kpi,monday,v){
    var o=Object.assign({},kpi.planByWeek||{});
    if(v===null)delete o[monday];else o[monday]=v;
    replaceKpi(Object.assign({},kpi,{planByWeek:o}));
  }
  function setKpiZero(kpi,mondays){
    var wa=Object.assign({},kpi.weeklyActuals||{}),bp=Object.assign({},kpi.weeklyByPart||{}),ps=kpiParts(kpi);
    mondays.forEach(function(m){
      if(wa[m]!==undefined)return;
      wa[m]=0;if(ps.length){bp[m]={};ps.forEach(function(p){bp[m][p.id]=0;});}
    });
    replaceKpi(Object.assign({},kpi,{weeklyActuals:wa,weeklyByPart:bp}));
  }

  function addTask(){
    if(!qText.trim())return;
    var td={text:qText.trim(),due:qDue,owner:qOwner||(zoneLeadersOf(zoneOwners,curZone)[0]||""),tags:qTags,zone:curZone,importance:1,urgence:1};
    saveTasks([newTask(td),...(tasks||[])]);
    setQText("");setQDue("");setQOwner("");setQTags([]);
  }
  function toggleQTag(tg){setQTags(function(prev){return prev.includes(tg)?prev.filter(function(x){return x!==tg;}):[...prev,tg];});}

  function updateTask(id,updates){
    saveTasks((tasks||[]).map(function(t){return t.id!==id?t:stampModified(Object.assign({},t,updates));}));
  }
  function deleteTask(id){if(safeConfirm("Delete this action?"))saveTasks((tasks||[]).filter(function(t){return t.id!==id;}));}

  // Rooms and schedule categories are kept 1:1 — creating one creates the other.
  function zoneSchedule(){
    var list=(schedules||[]).filter(function(s){return s.zone===curZone;});
    return list.length?list[0]:null;
  }
  function addRoom(){
    if(!newRoomName.trim())return;
    var nm=newRoomName.trim();
    var rm=newRoom({name:nm,zone:curZone});
    saveRooms([...(rooms||[]),rm]);
    // mirror it as a category in the zone's schedule (create the schedule if there is none yet)
    if(saveSchedules){
      var sch=zoneSchedule();
      var catRow=newScheduleRow("category",nm);
      catRow.roomId=rm.id;
      if(sch){
        saveSchedules((schedules||[]).map(function(s){return s.id!==sch.id?s:Object.assign({},s,{rows:[...(s.rows||[]),catRow],updatedAt:today()});}));
      }else{
        saveSchedules([...(schedules||[]),newSchedule({zone:curZone,title:curZone+" schedule",rows:[catRow]})]);
      }
    }
    setNewRoomName("");
  }
  // Manual repair: create a room for every category of this zone that has no valid linked room
  function syncRoomsFromCategories(){
    var zoneScheds=(schedules||[]).filter(function(s){return s.zone===curZone;});
    if(zoneScheds.length===0){safeAlert("No schedule found for "+curZone+".");return;}
    var allRooms=(rooms||[]).slice();
    var created=0;
    var updatedScheds=(schedules||[]).map(function(s){
      if(s.zone!==curZone)return s;
      var changed=false;
      var rows=(s.rows||[]).map(function(r){
        if(r.kind!=="category")return r;
        var linked=r.roomId&&allRooms.some(function(x){return x.id===r.roomId;});
        if(linked)return r;
        var match=allRooms.find(function(x){return x.zone===curZone&&(x.name||"").trim().toLowerCase()===(r.label||"").trim().toLowerCase();});
        if(!match){
          match=newRoom({name:r.label||"Room",zone:curZone});
          allRooms.push(match);
          created++;
        }
        changed=true;
        return Object.assign({},r,{roomId:match.id});
      });
      return changed?Object.assign({},s,{rows:rows}):s;
    });
    // The schedule is the reference: a linked room takes the category's name, and the rooms
    // of this zone are reordered to follow the schedule. Rooms with no category go last.
    var order={};var seq=0;var renamed=0;
    updatedScheds.filter(function(x){return x.zone===curZone;}).forEach(function(x){
      (x.rows||[]).forEach(function(r){
        if(r.kind!=="category"||!r.roomId||order[r.roomId]!==undefined)return;
        order[r.roomId]=seq++;
      });
    });
    allRooms=allRooms.map(function(rm){
      if(rm.zone!==curZone||order[rm.id]===undefined)return rm;
      var cat=null;
      updatedScheds.forEach(function(x){
        if(x.zone!==curZone)return;
        (x.rows||[]).forEach(function(r){if(r.kind==="category"&&r.roomId===rm.id&&!cat)cat=r;});
      });
      if(cat&&(cat.label||"").trim()&&(cat.label||"").trim()!==(rm.name||"").trim()){renamed++;return Object.assign({},rm,{name:cat.label.trim()});}
      return rm;
    });
    var inSched=allRooms.filter(function(rm){return rm.zone===curZone&&order[rm.id]!==undefined;}).sort(function(a,b){return order[a.id]-order[b.id];});
    var orphans=allRooms.filter(function(rm){return rm.zone===curZone&&order[rm.id]===undefined;});
    var others=allRooms.filter(function(rm){return rm.zone!==curZone;});
    saveRooms(others.concat(inSched,orphans));
    saveSchedules(updatedScheds);
    var msg=[];
    if(created>0)msg.push(created+" room"+(created!==1?"s":"")+" created");
    if(renamed>0)msg.push(renamed+" renamed to match the schedule");
    msg.push(inSched.length+" room"+(inSched.length!==1?"s":"")+" reordered to follow the schedule");
    if(orphans.length>0)msg.push(orphans.length+" room"+(orphans.length!==1?"s":"")+" with no category left at the end");
    safeAlert(msg.join("\n"));
  }
  function renameRoom(id,name){
    saveRooms((rooms||[]).map(function(r){return r.id!==id?r:Object.assign({},r,{name:name});}));
    if(saveSchedules){
      saveSchedules((schedules||[]).map(function(s){
        if(s.zone!==curZone)return s;
        return Object.assign({},s,{rows:(s.rows||[]).map(function(r){return(r.kind==="category"&&r.roomId===id)?Object.assign({},r,{label:name}):r;})});
      }));
    }
  }
  function delRoom(id){
    if(!safeConfirm("Remove this room? Its schedule category and the tasks under it will also be removed."))return;
    saveRooms((rooms||[]).filter(function(r){return r.id!==id;}));
    if(saveSchedules){
      saveSchedules((schedules||[]).map(function(s){
        if(s.zone!==curZone)return s;
        var rows=(s.rows||[]).slice();
        var start=rows.findIndex(function(r){return r.kind==="category"&&r.roomId===id;});
        if(start<0)return s;
        var end=start+1;
        while(end<rows.length&&rows[end].kind!=="category")end++;
        rows.splice(start,end-start);
        return Object.assign({},s,{rows:rows,updatedAt:today()});
      }));
    }
  }

  // Room blocking status: a room is blocked if any non-done Blocking Point task in this zone targets it (or "all")
  // Progress of a room = share of its linked schedule rows that are fully done (actual >= planned)
  function roomProgress(roomId){
    var rows=[];
    (schedules||[]).filter(function(s){return s.zone===curZone;}).forEach(function(s){
      (s.rows||[]).forEach(function(r){if(r.roomId===roomId&&r.kind!=="category")rows.push(r);});
    });
    if(rows.length===0)return null;
    var done=0,pctSum=0;
    rows.forEach(function(r){
      var manual=(r.progress!==undefined&&r.progress!==null&&r.progress!=="");
      var pct;
      if(manual){
        pct=Math.max(0,Math.min(100,Number(r.progress)));
      }else{
        var cells=r.cells||{};var plan=0,act=0;
        Object.keys(cells).forEach(function(w){
          var v=cells[w];
          if(v==="plan"||v==="both")plan++;
          if(v==="actual"||v==="both")act++;
        });
        pct=plan===0?(act>0?100:0):Math.min(100,Math.round(act/plan*100));
      }
      pctSum+=pct;
      if(pct>=100)done++;
    });
    return{pct:Math.round(pctSum/rows.length),doneRows:done,totalRows:rows.length};
  }
  function printSection(which){
    document.body.classList.add("printing-schedule");
    setTimeout(function(){window.print();setTimeout(function(){document.body.classList.remove("printing-schedule");},500);},100);
  }
  function roomBlockers(roomId){
    return zoneTasks.filter(function(t){
      if(t.status==="done")return false;
      if(!(t.tags||[]).includes("Blocking Point"))return false;
      if(t.blockedRooms==="all")return true;
      return Array.isArray(t.blockedRooms)&&t.blockedRooms.includes(roomId);
    });
  }

  var doneCount=zoneTasks.filter(function(t){return t.status==="done";}).length;
  var filteredActions=zoneTasks.filter(function(t){
    if(hideDone&&t.status==="done")return false;
    if(fTags.length>0&&!(t.tags||[]).some(function(tg){return fTags.includes(tg);}))return false;
    if(qAct.trim()){
      var hay=[t.text,t.owner,t.status,t.note,(t.tags||[]).join(" "),t.package].join(" ").toLowerCase();
      if(!qAct.trim().toLowerCase().split(/\s+/).every(function(w){return hay.indexOf(w)>=0;}))return false;
    }
    return true;
  });

  // ---- Incoming from procurement ---------------------------------------
  // An action created in a procurement meeting carries a tenderRef but no zone. It surfaces
  // here when it is a blocking point OR due within 3 weeks, and when its tender's package is
  // actually worked in this zone. It stays out of every count until the zone adopts it.
  var zonePackages=(function(){
    var set={};
    zoneTasks.forEach(function(t){if(t.package)set[t.package]=1;});
    (schedules||[]).filter(function(sc){return sc.zone===curZone;}).forEach(function(sc){
      (sc.rows||[]).forEach(function(r){
        if(!r.tenderRef)return;
        var td=(tenders||[]).find(function(x){return x.id===r.tenderRef;});
        if(td&&td.package)set[td.package]=1;
      });
    });
    return set;
  })();
  var horizon3w=(function(){var d=new Date();d.setDate(d.getDate()+21);return toISO(d);})();
  var incomingActions=(tasks||[]).filter(function(t){
    if(t.zone)return false;                       // already owned by a zone
    if(t.status==="done"||t.isInfo)return false;
    if(!t.tenderRef)return false;
    var td=(tenders||[]).find(function(x){return x.id===t.tenderRef;});
    if(!td||!td.package||!zonePackages[td.package])return false;
    var isBlk=(t.tags||[]).includes("Blocking Point");
    var soon=t.due&&t.due<=horizon3w;
    return isBlk||soon;
  }).sort(function(a,b){return (a.due||"9999-12-31").localeCompare(b.due||"9999-12-31");});
  function adoptIncoming(taskId){
    updateTask(taskId,{zone:curZone});
  }

  // Group by first tag for CR-style sections
  var CATEGORY_ORDER=["Blocking Point","Prerequisite","Top Management",...( tags||[]).filter(function(t){return t!=="Blocking Point"&&t!=="Prerequisite"&&t!=="Top Management";})];
  // One action, one section. Prerequisites keep their own; everything else carrying
  // "Blocking Point" — including the procurement ones raised automatically — is filed with
  // the blocking points rather than under whatever tag happened to come first.
  function sectionOf(t){
    var tg=t.tags||[];
    if(tg.indexOf("Prerequisite")>=0)return "Prerequisite";
    if(tg.indexOf("Blocking Point")>=0)return "Blocking Point";
    return CATEGORY_ORDER.find(function(c){return tg.indexOf(c)>=0;})||"General";
  }
  var groups={};
  filteredActions.forEach(function(t){
    var cat=sectionOf(t);
    if(!groups[cat])groups[cat]=[];
    groups[cat].push(t);
  });
  // Within each category: overdue first, then by target date (no date last), done at the bottom
  Object.keys(groups).forEach(function(cat){
    groups[cat].sort(function(a,b){
      if((a.status==="done")!==(b.status==="done"))return a.status==="done"?1:-1;
      return (a.due||"9999-12-31").localeCompare(b.due||"9999-12-31");
    });
  });
  var orderedCats=[...CATEGORY_ORDER.filter(function(c){return groups[c];}),...(groups["General"]?["General"]:[])];

  function buildZoneReport(){
    var NL=String.fromCharCode(10);
    var now=new Date();
    var dateStr=now.toLocaleDateString("en-GB",{day:"2-digit",month:"long",year:"numeric"});
    var subject=curZone+" — 3 Weeks Lookahead Report — "+dateStr;
    var lines=[];

    lines.push(curZone.toUpperCase()+" — 3 WEEKS LOOKAHEAD REPORT");
    lines.push(now.toLocaleDateString("en-GB",{weekday:"long",day:"2-digit",month:"long",year:"numeric"}));
    lines.push("");

    // Attendance block (from the latest recorded meeting for this zone)
    if(currentMeeting){
      var att=attendanceLists(currentMeeting);
      var recorded=att.present.length+att.excused.length+att.absent.length;
      if(recorded>0){
        lines.push("ATTENDANCE — "+att.present.length+" of "+recorded+" (meeting "+fmtDate(currentMeeting.date)+")");
        lines.push("-".repeat(40));
        if(att.present.length>0)lines.push("Present: "+att.present.map(function(p){return p.split(",")[0];}).join(", "));
        if(att.excused.length>0)lines.push("Excused: "+att.excused.map(function(p){return p.split(",")[0];}).join(", "));
        if(att.absent.length>0)lines.push("Absent: "+att.absent.map(function(p){return p.split(",")[0];}).join(", "));
        lines.push("");
      }
    }

    // Lookahead window: today (including overdue) through the next 21 days. Actions with no due date and Blocking Points are always included regardless of date.
    var lookaheadEnd=(function(){var d=new Date();d.setDate(d.getDate()+21);return toISO(d);})();
    var lookaheadActions=filteredActions.filter(function(t){
      if((t.tags||[]).includes("Blocking Point"))return true;
      if(!t.due)return true;
      return t.due<=lookaheadEnd;
    });

    var pending=lookaheadActions.filter(function(t){return t.status!=="done";}).length;
    var done=lookaheadActions.filter(function(t){return t.status==="done";}).length;
    var lastWeek=pastWeeks.length>0?pastWeeks[0]:null;
    var relStr="";
    if(lastWeek){
      var rangeStr=fmtDate(lastWeek.monday).slice(0,5)+"-"+fmtDate(lastWeek.sunday);
      relStr=" - Last week's reliability: "+lastWeek.ppi+"% ("+rangeStr+")";
    }
    lines.push(lookaheadActions.length+" action"+(lookaheadActions.length!==1?"s":"")+" due within 3 weeks - "+done+" done - "+pending+" pending"+relStr);
    lines.push("");

    var lookaheadGroups={};
    lookaheadActions.forEach(function(t){
      var cat=CATEGORY_ORDER.find(function(c){return(t.tags||[]).includes(c);})||"General";
      if(!lookaheadGroups[cat])lookaheadGroups[cat]=[];
      lookaheadGroups[cat].push(t);
    });
    var lookaheadCats=[...CATEGORY_ORDER.filter(function(c){return lookaheadGroups[c];}),...(lookaheadGroups["General"]?["General"]:[])];

    lookaheadCats.forEach(function(cat){
      var items=lookaheadGroups[cat];
      lines.push(cat.toUpperCase()+" — "+items.length+" item"+(items.length!==1?"s":""));
      lines.push("-".repeat(40));
      items.forEach(function(t){
        var isBlocking=(t.tags||[]).includes("Blocking Point");
        var mark=isBlocking?"[BLOCKING] ":"    ["+(t.status||"pending").toUpperCase()+"] ";
        var owner=t.owner?" — "+t.owner.split(",")[0]:"";
        var due="";
        if(t.due){
          var isLate=t.due<today()&&t.status!=="done";
          due=" — due "+fmtDate(t.due)+(isLate?" (late "+workingDaysDiff(t.due,today())+"d)":"");
        }
        var rooms="";
        if(isBlocking){
          if(t.blockedRooms==="all")rooms=" — ALL rooms";
          else if(Array.isArray(t.blockedRooms)&&t.blockedRooms.length>0)rooms=" — "+t.blockedRooms.length+" room"+(t.blockedRooms.length!==1?"s":"");
        }
        lines.push(mark+t.text+owner+due+rooms);
      });
      lines.push("");
    });

    if(zoneRooms.length>0){
      var blockedRoomsList=zoneRooms.filter(function(r){return roomBlockers(r.id).length>0;});
      lines.push("ROOM STATUS — "+blockedRoomsList.length+" of "+zoneRooms.length+" rooms blocked");
      lines.push("-".repeat(40));
      if(blockedRoomsList.length===0){
        lines.push("    No blocked rooms");
      }else{
        blockedRoomsList.forEach(function(r){
          var blockers=roomBlockers(r.id);
          lines.push("[BLOCKED] "+r.name+" — blocked by: "+blockers.map(function(b){return b.text;}).join("; "));
        });
      }
      lines.push("");
    }

    lines.push("Generated automatically — Riviera Tower Project Pilot");
    var body=lines.join(NL);

    // Resolve recipients: action owners + everyone recorded at the meeting (present, excused AND absent — they all need the MoM), plus defaultCC
    var ownerNames=[...new Set(filteredActions.map(function(t){return t.owner;}).filter(Boolean))];
    var attendeeNames=currentMeeting?Object.keys(currentMeeting.attendance||{}):[];
    var zoneResp=zoneLeadersOf(zoneOwners,curZone);
    var toNames=[...new Set([...ownerNames,...attendeeNames,...zoneResp])];
    var missing=[];
    var to=toNames.map(function(n){var em2=(peopleEmails||{})[n];if(!em2)missing.push(n);return em2;}).filter(Boolean);
    var cc=(defaultCC||[]).map(function(n){var em2=(peopleEmails||{})[n];if(!em2)missing.push(n);return em2;}).filter(Boolean);
    return{subject:subject,body:body,to:to,cc:cc,missing:missing};
  }

  // One-line zone bar: zone, its figures, its tabs and its reports. It used to take a title
  // block, a button row, a zone row and a tab row — the schedule then started half-way down.
  var _open=zoneTasks.filter(function(a){return a.status!=="done";});
  var _blk=_open.filter(function(a){return (a.tags||[]).indexOf("Blocking Point")>=0;}).length;
  var _ovd=_open.filter(function(a){return a.due&&a.due<today();}).length;
  var _leaders=zoneLeadersOf(zoneOwners,curZone);
  return <div>
    <div className="zone-bar">
      <div className="zone-pick" title={_leaders.length?"Led by "+_leaders.map(function(p){return p.split(",")[0];}).join(", "):"No zone leader set"}>
        {(zones||[]).length>1
          ?(zones||[]).map(function(z){return <button key={z} className={"zone-chip"+(curZone===z?" on":"")} onClick={function(){setCurZone(z);}}>{z}</button>;})
          :<b className="zone-name">{curZone||"—"}</b>}
      </div>
      <span className="zone-kpis">
        <span>{_open.length} open</span>
        {_blk>0&&<span style={{color:"var(--red)",fontWeight:700}}>{_blk} blocking</span>}
        {_ovd>0&&<span style={{color:"var(--amber)",fontWeight:700}}>{_ovd} overdue</span>}
        <span>{zoneRooms.length} rooms</span>
      </span>
      <span className="zone-sep"></span>
      <div className="zone-tabs">
      <button className={"fchip"+(subTab==="actions"?" on":"")} onClick={function(){setSubTab("actions");}}>📋 Actions</button>
      <button className={"fchip"+(subTab==="rooms"?" on":"")} onClick={function(){setSubTab("rooms");}}>🚪 Rooms {zoneRooms.filter(function(r){return roomBlockers(r.id).length>0;}).length>0&&<span style={{marginLeft:4,color:"#b3302a",fontWeight:700}}>({zoneRooms.filter(function(r){return roomBlockers(r.id).length>0;}).length} blocked)</span>}</button>
      <button className={"fchip"+(subTab==="ppi"?" on":"")} onClick={function(){setSubTab("ppi");}}>📈 PPI Tracker {avgPPI!==null&&<span style={{marginLeft:4,fontWeight:800,color:ppiColor(avgPPI)}}>{avgPPI}%</span>}</button>
      <button className={"fchip"+(subTab==="kpi"?" on":"")} onClick={function(){setSubTab("kpi");}}>📊 KPI Tracker</button>
      <button className={"fchip"+(subTab==="schedule"?" on":"")} onClick={function(){setSubTab("schedule");}}>📅 Schedule</button>
      <button className={"fchip"+(subTab==="readiness"?" on":"")} onClick={function(){setSubTab("readiness");}} title="Friday meeting: readiness of the tasks starting in the next 3 weeks">✅ Readiness</button>
      </div>
      <div className="page-actions" style={{marginLeft:"auto"}}>
        {subTab==="actions"&&filteredActions.length>0&&<button className="btn btn-sm" onClick={function(){setShowEmail(true);}}>Report</button>}
        <button className="btn btn-sm" title="Friday pack: programme progress, room by room, procurement delays, the readiness questionnaire for the next 3 weeks and the actions"
          onClick={function(){openReport("Weekly Zone Report — "+curZone,buildZoneWeeklyReport(curZone,schedules,rooms,tasks,tenders,{readiness:readiness,kpis:zoneKpis}));}}>🗓 Weekly pack</button>
      </div>
    </div>

    {showEmail&&<EmailModal em={buildZoneReport()} onClose={function(){setShowEmail(false);}}/>}

    {subTab==="actions"&&<div>
      <div className="card" style={{marginBottom:14}}>
        <div onClick={function(){if(currentMeeting)setShowAttendance(!showAttendance);}} style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:(currentMeeting&&showAttendance)?10:0,flexWrap:"wrap",gap:8,cursor:currentMeeting?"pointer":"default"}}>
          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            {currentMeeting&&<span style={{fontSize:11,color:"#aaa"}}>{showAttendance?"▾":"▸"}</span>}
            <div style={{fontWeight:700,fontSize:13}}>👥 Meeting attendance</div>
            {currentMeeting&&(function(){
              var l=attendanceLists(currentMeeting);
              var total=l.present.length+l.excused.length+l.absent.length;
              return <span style={{fontSize:11,color:"#888"}}>
                {fmtDate(currentMeeting.date)} · <strong style={{color:"#1e6b3a"}}>{l.present.length} present</strong>
                {l.excused.length>0&&<span style={{color:"#b35c00"}}> · {l.excused.length} excused</span>}
                {l.absent.length>0&&<span style={{color:"#b3302a"}}> · {l.absent.length} absent</span>}
                {total===0&&<span style={{color:"#bbb"}}> · nothing recorded yet</span>}
              </span>;
            })()}
          </div>
          <div style={{display:"flex",gap:6}} onClick={function(e){e.stopPropagation();}}>
            {zoneMeetings.length>1&&<button className="btn btn-sm" onClick={function(){setShowMeetingHistory(!showMeetingHistory);}}>{showMeetingHistory?"✕ Hide history":"🕘 History ("+zoneMeetings.length+")"}</button>}
            <button className="btn btn-sm btn-gold" onClick={startNewMeeting}>＋ New meeting</button>
          </div>
        </div>

        {!currentMeeting&&<div style={{fontSize:12,color:"#bbb"}}>No meeting started for {curZone}. Click "＋ New meeting" to record attendance — it will appear at the top of the 3 Weeks Lookahead Report.</div>}

        {currentMeeting&&showAttendance&&<div>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
            <span style={{fontSize:10,fontWeight:700,color:"#888",textTransform:"uppercase"}}>Meeting date</span>
            <input type="date" min="1990-01-01" max="2200-12-31" value={currentMeeting.date||""} onChange={function(e){setMeetingDate(e.target.value);}} style={{padding:"5px 7px",fontSize:11,border:"1px solid #e8e6df",borderRadius:5}}/>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(230px,1fr))",gap:4}}>
            {(people||[]).map(function(p){
              var st=(currentMeeting.attendance||{})[p]||"";
              var c=ownerColor(p);
              return <div key={p} style={{display:"flex",alignItems:"center",gap:5,padding:"5px 6px",borderRadius:6,background:st?"#fafaf8":"transparent"}}>
                <span style={{flex:1,fontSize:11,fontWeight:st?600:400,color:st?c.accent:"#bbb",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{p.split(",")[0]}</span>
                {[{k:"present",label:"P",col:"#1e6b3a",bg:"#e6f2e9"},{k:"excused",label:"E",col:"#b35c00",bg:"#faf3e0"},{k:"absent",label:"A",col:"#b3302a",bg:"#fbe6e8"}].map(function(opt){
                  var on=st===opt.k;
                  return <button key={opt.k} onClick={function(){setAttendance(p,opt.k);}} title={opt.k} style={{width:22,height:20,borderRadius:5,border:"1.5px solid "+(on?opt.col:"#ddd"),background:on?opt.bg:"#fff",color:on?opt.col:"#ccc",fontFamily:"inherit",fontSize:10,fontWeight:800,cursor:"pointer",flexShrink:0,padding:0}}>{opt.label}</button>;
                })}
              </div>;
            })}
          </div>
        </div>}

        {showMeetingHistory&&zoneMeetings.length>1&&<div style={{marginTop:12,paddingTop:10,borderTop:"1.5px solid #f0ede6"}}>
          <div style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase",marginBottom:6}}>Past meetings</div>
          {zoneMeetings.slice(1).map(function(m){
            var l=attendanceLists(m);
            return <div key={m.id} style={{padding:"6px 10px",borderRadius:7,background:"#fafaf8",marginBottom:4,display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
              <span style={{fontSize:11,fontWeight:700,minWidth:80}}>{fmtDate(m.date)}</span>
              <span style={{fontSize:10,color:"#1e6b3a"}}>{l.present.length} present</span>
              {l.excused.length>0&&<span style={{fontSize:10,color:"#b35c00"}}>{l.excused.length} excused</span>}
              {l.absent.length>0&&<span style={{fontSize:10,color:"#b3302a"}}>{l.absent.length} absent</span>}
              <span style={{flex:1,fontSize:10,color:"#aaa",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{l.present.map(function(p){return p.split(",")[0];}).join(", ")}</span>
              <button onClick={function(){delMeeting(m.id);}} style={{background:"none",border:"none",cursor:"pointer",color:"#ddd",fontSize:12}} onMouseEnter={function(e){e.currentTarget.style.color="#b3302a";}} onMouseLeave={function(e){e.currentTarget.style.color="#ddd";}}>🗑</button>
            </div>;
          })}
        </div>}
      </div>

      <div className="card" style={{marginBottom:14}}>
        <div style={{fontWeight:700,fontSize:13,marginBottom:8}}>＋ Add action to {curZone}</div>
        <textarea value={qText} onChange={function(e){setQText(e.target.value);}} onKeyDown={function(e){if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();addTask();}}} placeholder="What needs to be done in this zone?" style={{width:"100%",minHeight:44,padding:"6px 8px",fontSize:12,border:"1.5px solid #e8e6df",borderRadius:6,fontFamily:"inherit",resize:"vertical",boxSizing:"border-box",marginBottom:8}}/>
        {zonePossibleDupes.length>0&&<div style={{marginBottom:8,padding:"8px 10px",background:"#faf3e0",border:"1.5px solid #e6d9b4",borderRadius:8}}>
          <div style={{fontSize:11,fontWeight:700,color:"#b45309",marginBottom:4}}>⚠️ Similar action{zonePossibleDupes.length!==1?"s":""} already open in {curZone} — check before adding a duplicate:</div>
          {zonePossibleDupes.map(function(x){return <div key={x.t.id} style={{fontSize:11,color:"#555",padding:"3px 0",borderTop:"1px solid #fed7aa"}}>
            <strong>{x.t.text}</strong>{x.t.owner&&" — "+x.t.owner.split(",")[0]}
          </div>;})}
        </div>}
        <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:8}}>
          <input type="date" min="1990-01-01" max="2200-12-31" value={qDue} onChange={function(e){setQDue(e.target.value);}} style={{padding:"4px 7px",fontSize:11,border:"1px solid #ddd",borderRadius:5}}/>
          <select value={qOwner} onChange={function(e){setQOwner(e.target.value);}} style={{padding:"4px 7px",fontSize:11,border:"1px solid #ddd",borderRadius:5,fontFamily:"inherit"}}>
            <option value="">No owner</option>
            {(people||[]).map(function(p){return <option key={p} value={p}>{p.split(",")[0]}</option>;})}
          </select>
        </div>
        <div style={{display:"flex",gap:4,flexWrap:"wrap",marginBottom:10}}>
          {(tags||[]).map(function(tg){var on=qTags.includes(tg);var tc=tagColor(tg);return <button key={tg} onClick={function(){toggleQTag(tg);}} style={{padding:"5px 9px",borderRadius:12,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#bbb",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{tg}</button>;})}
        </div>
        <button className="btn btn-gold" onClick={addTask} disabled={!qText.trim()}>＋ Add — auto-tagged {curZone}</button>
      </div>

      <div style={{display:"flex",gap:5,flexWrap:"wrap",marginBottom:16,alignItems:"center"}}>
        <span style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px"}}>Filter:</span>
        {(tags||[]).map(function(tg){var on=fTags.includes(tg);var tc=tagColor(tg);return <button key={tg} onClick={function(){setFTags(function(prev){return prev.includes(tg)?prev.filter(function(x){return x!==tg;}):[...prev,tg];});}} style={{padding:"5px 9px",borderRadius:20,border:"1.5px solid "+(on?tc.color:"#ddd"),background:on?tc.bg:"#fff",color:on?tc.color:"#aaa",fontFamily:"inherit",fontSize:11,fontWeight:700,cursor:"pointer"}}>{tg}</button>;})}
        {fTags.length>0&&<button className="btn btn-sm" onClick={function(){setFTags([]);}}>✕ Reset</button>}
        <input type="text" value={qAct} onChange={function(e){setQAct(e.target.value);}}
          placeholder="🔎 Search…" style={{width:180,padding:"5px 9px",fontSize:11,marginLeft:6}}/>
        <label style={{display:"flex",alignItems:"center",gap:4,fontSize:10,textTransform:"none",letterSpacing:"normal",cursor:"pointer",color:"#888",margin:0}}>
          <input type="checkbox" checked={hideDone} onChange={function(e){setHideDone(e.target.checked);}} style={{width:12,height:12}}/>
          Hide done{doneCount>0?" ("+doneCount+")":""}
        </label>
      </div>

      {incomingActions.length>0&&<div style={{marginBottom:18,border:"1.5px solid #e6d9b4",borderRadius:10,background:"#fffdf5",padding:"10px 12px"}}>
        <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
          <span style={{padding:"5px 12px",borderRadius:20,background:"#faf3e0",color:"#b35c00",fontWeight:800,fontSize:12}}>⬇ FROM PROCUREMENT</span>
          <span style={{fontSize:11,color:"#aaa"}}>{incomingActions.length} item{incomingActions.length!==1?"s":""}</span>
          <button className="btn btn-sm" style={{marginLeft:"auto",padding:"3px 10px",fontSize:11}}
            onClick={function(){setIncomingOpen(!incomingOpen);}}>{incomingOpen?"▾ Hide":"▸ Show"}</button>
          <span style={{fontSize:10,color:"#bbb",fontStyle:"italic"}}>blocking points or due within 3 weeks, on a package worked in {curZone} — not counted until adopted</span>
        </div>
        {incomingOpen&&incomingActions.map(function(t){
          return <ZoneActionRow key={t.id} task={t} rooms={zoneRooms} tenders={tenders}
            onUpdate={function(u){updateTask(t.id,u);}}
            onDelete={function(){deleteTask(t.id);}}
            onOpenRoomModal={function(){setRoomModalTask(t);}}
            onAdopt={function(){adoptIncoming(t.id);}}
            people={people} tags={tags}/>;
        })}
      </div>}

      {filteredActions.length===0&&<div className="empty"><div className="empty-ico">📋</div><div className="empty-txt">No actions for {curZone} yet.</div></div>}

      {orderedCats.map(function(cat){
        var items=groups[cat];
        var tc=cat==="General"?{bg:"#f5f4f0",color:"#888"}:tagColor(cat);
        return <div key={cat} style={{marginBottom:18}}>
          <div onClick={function(){toggleActCat(cat);}} title="Click to collapse or expand this section"
            style={{display:"flex",alignItems:"center",gap:8,marginBottom:8,paddingBottom:6,borderBottom:"2px solid "+tc.color,cursor:"pointer",userSelect:"none"}}>
            <span style={{fontSize:11,color:tc.color,width:10}}>{collapsedActCats[cat]?"▸":"▾"}</span>
            <span style={{padding:"5px 12px",borderRadius:20,background:tc.bg,color:tc.color,fontWeight:800,fontSize:12,letterSpacing:".3px"}}>{cat==="Blocking Point"?"🚧 ":cat==="Prerequisite"?"🔒 ":cat==="Warning"?"🟠 ":""}{cat.toUpperCase()}</span>
            <span style={{fontSize:11,color:"#aaa"}}>{items.length} item{items.length!==1?"s":""}</span>
            {(function(){var late=items.filter(function(t){return t.due&&t.due<today()&&t.status!=="done";}).length;return late>0?<span style={{fontSize:11,fontWeight:700,color:"#b3302a"}}>· {late} overdue</span>:null;})()}
          </div>
          {!collapsedActCats[cat]&&items.map(function(t){
            return <ZoneActionRow key={t.id} task={t} rooms={zoneRooms} tenders={tenders}
              onUpdate={function(u){updateTask(t.id,u);}}
              onDelete={function(){deleteTask(t.id);}}
              onOpenRoomModal={function(){setRoomModalTask(t);}}
              people={people} tags={tags}/>;
          })}
        </div>;
      })}
    </div>}

    {subTab==="rooms"&&<div>
      <div className="card sched-noprint" style={{marginBottom:14}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
          <div style={{fontWeight:700,fontSize:13}}>＋ Add room to {curZone}</div>
          <div style={{display:"flex",gap:6}}>
            <button className="btn btn-sm" onClick={syncRoomsFromCategories} title="The schedule is the reference: creates missing rooms, renames them to match their category, and reorders the list to follow the schedule">Sync from schedule</button>
            <button className="btn btn-sm" onClick={function(){printSection("rooms");}}>Print / PDF</button>
          </div>
        </div>
        <div style={{display:"flex",gap:8}}>
          <input type="text" value={newRoomName} onChange={function(e){setNewRoomName(e.target.value);}} onKeyDown={function(e){if(e.key==="Enter")addRoom();}} placeholder="Room name / number…" style={{flex:1,padding:"6px 10px",fontSize:12}}/>
          <button className="btn btn-gold" onClick={addRoom} disabled={!newRoomName.trim()}>＋ Add</button>
        </div>
      </div>

      <div className="sched-print-only">
        <div style={{fontSize:16,fontWeight:800}}>{curZone} — Room status</div>
        <div style={{fontSize:11,color:"#555"}}>Printed {fmtDate(today())}</div>
      </div>

      {zoneRooms.length===0
        ?<div className="empty"><div className="empty-ico">🚪</div><div className="empty-txt">No rooms defined for {curZone} yet.</div></div>
        :<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(210px,1fr))",gap:10}}>
          {zoneRooms.map(function(r){
            var blockers=roomBlockers(r.id);
            var isBlocked=blockers.length>0;
            var prog=roomProgress(r.id);
            return <div key={r.id} className="card" style={{marginBottom:0,padding:"12px 14px",borderColor:isBlocked?"#ecc3c7":"#e8e6df",background:isBlocked?"#fff5f7":"#fff"}}>
              <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
                <span style={{width:12,height:12,borderRadius:"50%",background:isBlocked?"#b3302a":"#4caf50",flexShrink:0,boxShadow:isBlocked?"0 0 0 3px #fbe6e8":"0 0 0 3px #e6f2e9"}}/>
                <input type="text" value={r.name||""} onChange={function(e){renameRoom(r.id,e.target.value);}} style={{flex:1,fontWeight:700,fontSize:13,border:"none",background:"transparent",outline:"none",fontFamily:"inherit",padding:0,minWidth:0}}/>
                <button className="sched-noprint" onClick={function(){delRoom(r.id);}} style={{background:"none",border:"none",cursor:"pointer",color:"#ddd",fontSize:12}} onMouseEnter={function(e){e.currentTarget.style.color="#b3302a";}} onMouseLeave={function(e){e.currentTarget.style.color="#ddd";}}>🗑</button>
              </div>

              {prog!==null&&<div style={{marginBottom:8}}>
                <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:"#888",marginBottom:2}}>
                  <span>Schedule progress</span>
                  <span style={{fontWeight:800,color:prog.pct>=100?"#1e6b3a":prog.pct>0?"#0f5299":"#bbb"}}>{prog.pct}%</span>
                </div>
                <div className="pbar"><div className="pfill" style={{width:prog.pct+"%",background:prog.pct>=100?"#1e6b3a":"#0f5299"}}/></div>
                <div style={{fontSize:11,color:"#aaa",marginTop:2}}>{prog.doneRows}/{prog.totalRows} task{prog.totalRows!==1?"s":""} complete</div>
              </div>}
              {prog===null&&<div style={{fontSize:10,color:"#ccc",marginBottom:8,fontStyle:"italic"}}>No schedule rows linked to this room</div>}

              {isBlocked&&<div style={{display:"flex",flexDirection:"column",gap:3}}>
                {blockers.map(function(b){return <div key={b.id} style={{fontSize:11,color:"#b3302a",background:"#fbe6e8",padding:"5px 8px",borderRadius:5,fontWeight:600}}>🚧 {b.text}</div>;})}
              </div>}
              {!isBlocked&&<div style={{fontSize:11,color:"#1e6b3a",fontWeight:600}}>✅ No blocking points</div>}
            </div>;
          })}
        </div>}
    </div>}

    {subTab==="ppi"&&<div>
      <div className="card" style={{marginBottom:14,padding:"16px 18px"}}>
        <div style={{display:"flex",alignItems:"center",gap:16,flexWrap:"wrap"}}>
          <div>
            <div style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase",letterSpacing:".4px"}}>Average PPI</div>
            <div style={{fontSize:32,fontWeight:900,color:ppiColor(avgPPI)}}>{avgPPI!==null?avgPPI+"%":"—"}</div>
            <div style={{fontSize:10,color:"#888"}}>{pastWeeks.length} week{pastWeeks.length!==1?"s":""} with completed history</div>
          </div>
          <div style={{flex:1,minWidth:200,fontSize:12,color:"#888",lineHeight:1.5}}>
            <strong>PPI (Percentage of Promises kept)</strong> — for each past week, the share of actions due that week that were actually completed on or before their due date. This is the classic Last Planner reliability metric: 🟢 ≥80% reliable · 🟠 60-79% variable · 🔴 &lt;60% at risk.
          </div>
        </div>
      </div>

      {weeklyPPI.length===0
        ?<div className="empty"><div className="empty-ico">📈</div><div className="empty-txt">No actions with due dates in {curZone} yet. PPI needs due dates to track promises.</div></div>
        :<div>
          <div style={{display:"flex",gap:8,overflowX:"auto",paddingBottom:8,marginBottom:16}}>
            {weeklyPPI.slice(0,12).map(function(w){
              var isOpen=expandedWeek===w.monday;
              return <div key={w.monday} onClick={function(){setExpandedWeek(isOpen?null:w.monday);}} style={{flex:"0 0 100px",cursor:"pointer",padding:"10px 8px",borderRadius:10,border:"1.5px solid "+(isOpen?ppiColor(w.ppi):"#e8e6df"),background:w.isCurrent?"#faf3e0":isOpen?"#fafaf8":"#fff",textAlign:"center"}}>
                <div style={{fontSize:11,color:"#aaa",fontWeight:700}}>{fmtDate(w.monday)}</div>
                <div style={{fontSize:20,fontWeight:900,color:w.isCurrent?"#b35c00":ppiColor(w.ppi),marginTop:4}}>{w.ppi!==null?w.ppi+"%":"—"}</div>
                <div style={{fontSize:11,color:"#888",marginTop:2}}>{w.kept}/{w.promised}</div>
                {w.isCurrent&&<div style={{fontSize:11,fontWeight:800,color:"#b35c00",marginTop:2}}>IN PROGRESS</div>}
              </div>;
            })}
          </div>

          {expandedWeek&&(function(){
            var w=weeklyPPI.find(function(x){return x.monday===expandedWeek;});
            if(!w)return null;
            return <div className="card">
              <div style={{fontWeight:700,fontSize:13,marginBottom:10}}>Week of {fmtDate(w.monday)} — {fmtDate(w.sunday)} {w.isCurrent&&<span style={{color:"#b35c00"}}>(in progress)</span>}</div>
              <div style={{display:"flex",gap:16,marginBottom:12,flexWrap:"wrap"}}>
                <div style={{fontSize:12}}><span style={{color:"#1e6b3a",fontWeight:700}}>✓ {w.kept}</span> kept on time</div>
                <div style={{fontSize:12}}><span style={{color:"#b35c00",fontWeight:700}}>⏰ {w.doneLate}</span> done late</div>
                <div style={{fontSize:12}}><span style={{color:"#b3302a",fontWeight:700}}>✗ {w.notDone}</span> not done</div>
              </div>
              {w.tasks.slice().sort(function(a,b){
                function rank(t){if(t.status==="done"&&t.completedAt&&t.completedAt<=t.due)return 0;if(t.status==="done")return 1;return 2;}
                return rank(a)-rank(b);
              }).map(function(t){
                var onTime=t.status==="done"&&t.completedAt&&t.completedAt<=t.due;
                var late=t.status==="done"&&!onTime;
                return <div key={t.id} style={{display:"flex",alignItems:"center",gap:8,padding:"6px 10px",borderRadius:7,background:onTime?"#e6f2e9":late?"#faf3e0":"#fff5f7",marginBottom:4}}>
                  <span style={{fontSize:14}}>{onTime?"✅":late?"⏰":"❌"}</span>
                  <div style={{flex:1,fontSize:12}}>{t.text}</div>
                  {t.owner&&<OwnerChip owner={t.owner}/>}
                  <span style={{fontSize:10,color:"#888"}}>due {fmtDate(t.due)}</span>
                  {t.completedAt&&<span style={{fontSize:10,color:onTime?"#1e6b3a":"#b35c00"}}>done {fmtDate(t.completedAt)}</span>}
                </div>;
              })}
            </div>;
          })()}
        </div>}
    </div>}

        {subTab==="kpi"&&<div>
      <div className="sched-print-only">
        <div style={{fontSize:16,fontWeight:800}}>{curZone} — KPI progress</div>
        <div style={{fontSize:11,color:"#555"}}>Printed {fmtDate(today())}</div>
      </div>
      <div className="card sched-noprint" style={{marginBottom:14}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:showKpiForm?10:0}}>
          <div style={{fontWeight:700,fontSize:13}}>📊 KPI Tracker — {curZone}</div>
          <div style={{display:"flex",gap:6}}>
            <button className="btn btn-sm" onClick={function(){printSection("kpi");}}>Print / PDF</button>
            <button className="btn btn-sm btn-gold" onClick={function(){setShowKpiForm(!showKpiForm);}}>{showKpiForm?"✕ Cancel":"＋ Add KPI"}</button>
          </div>
        </div>
        {showKpiForm&&<div style={{marginTop:10}}>
          <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:8}}>
            <div style={{flex:2,minWidth:160}}>
              <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>KPI name</label>
              <input type="text" value={kpiName} onChange={function(e){setKpiName(e.target.value);}} placeholder="e.g. Concrete, Trench, Plasterboard Storage…" style={{padding:"5px 8px",fontSize:12}}/>
            </div>
            <div style={{flex:1,minWidth:90}}>
              <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>Unit</label>
              <input type="text" value={kpiUnit} onChange={function(e){setKpiUnit(e.target.value);}} placeholder="m3, ml…" style={{padding:"5px 8px",fontSize:12}}/>
            </div>
            <div style={{flex:1,minWidth:100}}>
              <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>Total target</label>
              {kpiParseParts(kpiParts0).length
                ?<input type="text" readOnly value={kpiFmt(kpiPartsTotal(kpiParseParts(kpiParts0)))+" (Σ zones)"} style={{padding:"5px 8px",fontSize:12,background:"#f5f3ee"}}/>
                :<input type="number" value={kpiTarget} onChange={function(e){setKpiTarget(e.target.value);}} placeholder="0" style={{padding:"5px 8px",fontSize:12}}/>}
            </div>
          </div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:10}}>
            <div style={{flex:1,minWidth:130}}>
              <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>Start date</label>
              <input type="date" min="1990-01-01" max="2200-12-31" value={kpiStart} onChange={function(e){setKpiStart(e.target.value);}} style={{padding:"5px 8px",fontSize:12}}/>
            </div>
            <div style={{flex:1,minWidth:130}}>
              <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>End date</label>
              <input type="date" min="1990-01-01" max="2200-12-31" value={kpiEnd} onChange={function(e){setKpiEnd(e.target.value);}} style={{padding:"5px 8px",fontSize:12}}/>
            </div>
          </div>
          <div style={{marginBottom:10}}>
            <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>Quantities per zone (optional)</label>
            <textarea value={kpiParts0} onChange={function(e){setKpiParts0(e.target.value);}} placeholder={"Paste two columns from Excel: zone ⇥ quantity\n1\t802\n2\t4719"} style={{width:"100%",minHeight:70,fontFamily:"monospace",fontSize:12,padding:6,boxSizing:"border-box"}}/>
            {kpiParseParts(kpiParts0).length>0&&<div style={{fontSize:11,color:"var(--ink-3)"}}>{kpiParseParts(kpiParts0).length} zones · total target = {kpiFmt(kpiPartsTotal(kpiParseParts(kpiParts0)))} {kpiUnit}</div>}
          </div>
          <button className="btn btn-pri" onClick={addKpi} disabled={!kpiName.trim()||(!kpiTarget&&!kpiParseParts(kpiParts0).length)||!kpiStart||!kpiEnd}>＋ Create KPI</button>
        </div>}
      </div>

      {zoneKpis.length===0
        ?<div className="empty"><div className="empty-txt">No KPIs tracked for {curZone} yet.</div></div>
        :zoneKpis.map(function(kpi){
          var weeks=kpiWeeks(kpi);
          var pace=kpiPace(kpi,weeks),latestDone=pace.now;
          var pctDone=kpi.totalTarget>0&&latestDone?Math.min(100,Math.round(latestDone.actualCum/kpi.totalTarget*100)):0;
          var isOpen=expandedKpi===kpi.id;
          var behindSchedule=pace.behind,st=kpiStatus(kpi,weeks,pace),nMiss=weeks.filter(function(w){return w.missing;}).length;
          return <div key={kpi.id} className="card" style={{marginBottom:10,padding:0,overflow:"hidden"}}>
            <div onClick={function(){setExpandedKpi(isOpen?null:kpi.id);}} style={{display:"flex",alignItems:"center",gap:16,padding:"12px 16px",cursor:"pointer",background:isOpen?"#fafaf8":"#fff",flexWrap:"wrap",boxShadow:"inset 3px 0 0 "+(pctDone>=100?"var(--green)":behindSchedule?"var(--red)":"var(--ink-4)")}}>
              <span style={{fontSize:11,color:"var(--ink-3)"}}>{isOpen?"▾":"▸"}</span>
              <div style={{flex:1,minWidth:150}}>
                <div style={{fontWeight:600,fontSize:13}}>{kpi.name}</div>
                <div style={{fontSize:11,color:"var(--ink-3)"}}>{fmtDate(kpi.startDate)} → {fmtDate(kpi.endDate)} · target {Number(kpi.totalTarget).toLocaleString()} {kpi.unit}{kpiParts(kpi).length?" · "+kpiParts(kpi).length+" zones":""}</div>
              </div>
              <div className="meter" style={{width:140}}><i className={pctDone>=100?"good":behindSchedule?"bad":""} style={{width:pctDone+"%"}}/></div>
              <div style={{textAlign:"right",minWidth:110}}>
                <div className="num" style={{fontSize:16,fontWeight:500,color:pctDone>=100?"var(--green)":behindSchedule?"var(--red)":"var(--ink)"}}>{pctDone}%</div>
                <div style={{fontSize:11,color:st.col}}>{st.label}</div>
                {pace.finish&&<div style={{fontSize:11,color:kpiDelayCol(pace.finish.delay)}}>finish {fmtDate(pace.finish.monday)} · {kpiDelayTxt(pace.finish.delay)}</div>}
                {nMiss>0&&<div style={{fontSize:11,color:"var(--amber)"}}>{nMiss} week{nMiss>1?"s":""} not entered</div>}
              </div>
            </div>

            {isOpen&&<div style={{padding:"14px 16px",borderTop:"1.5px solid #f0ede6"}}>
              <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"flex-end",marginBottom:12,padding:"10px 12px",background:"#fafaf8",borderRadius:8,border:"1px solid #e8e6df"}}>
                <div style={{flex:2,minWidth:150}}>
                  <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>KPI name</label>
                  <input type="text" value={kpi.name||""} onChange={function(e){updateKpi(kpi.id,"name",e.target.value);}} style={{padding:"4px 8px",fontSize:12}}/>
                </div>
                <div style={{flex:1,minWidth:70}}>
                  <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>Unit</label>
                  <input type="text" value={kpi.unit||""} onChange={function(e){updateKpi(kpi.id,"unit",e.target.value);}} style={{padding:"4px 8px",fontSize:12}}/>
                </div>
                <div style={{flex:1,minWidth:90}}>
                  <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>Total target</label>
                  {kpiParts(kpi).length
                    ?<input type="text" readOnly title="Sum of the quantities per zone" value={kpiFmt(kpi.totalTarget)+" (Σ zones)"} style={{padding:"4px 8px",fontSize:12,background:"#f5f3ee"}}/>
                    :<input type="number" value={kpi.totalTarget||""} onChange={function(e){updateKpi(kpi.id,"totalTarget",Number(e.target.value));}} style={{padding:"4px 8px",fontSize:12}}/>}
                </div>
                <div style={{flex:1,minWidth:120}}>
                  <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>Start</label>
                  <DraftDateInput value={kpi.startDate||""} onCommit={function(v){if(v)updateKpi(kpi.id,"startDate",v);}} style={{padding:"4px 8px",fontSize:12}}/>
                </div>
                <div style={{flex:1,minWidth:120}}>
                  <label style={{fontSize:11,fontWeight:700,color:"#888",textTransform:"uppercase"}}>End</label>
                  <DraftDateInput value={kpi.endDate||""} title="Late? Leave the planned end: weeks after it can still be filled below, and the delay stays visible" onCommit={function(v){if(v)updateKpi(kpi.id,"endDate",v);}} style={{padding:"4px 8px",fontSize:12}}/>
                </div>
                {!kpiParts(kpi).length&&<button className="btn btn-sm" title="Split this KPI into zones with their own theoretical quantity (paste from Excel or add zones one by one)" onClick={function(){setKpiSplit(kpi.id);setTimeout(function(){var el=document.getElementById("kpi-zones-"+kpi.id);if(el)el.scrollIntoView({behavior:"smooth",block:"center"});},60);}}>✂ Split by zone</button>}
                <button className="btn btn-sm btn-danger" onClick={function(){delKpi(kpi.id);}}>Delete</button>
              </div>
              <KpiForecast kpi={kpi} weeks={weeks} pace={pace}/>
              <KpiPourPanel kpi={kpi} conWbs={conWbs} onSave={replaceKpi}/>
              <KpiMissing weeks={weeks} con={kpi._con} onZero={kpi._con?null:function(l){setKpiZero(kpi,l);}}/>
              {kpiParts(kpi).length?<KpiZoneCurves kpi={kpi} weeks={weeks}/>:<React.Fragment>
                <KpiCurve key={weeks.length?"on":"off"} kpi={kpi} weeks={weeks} pace={pace} base={kpi.baseline} unit={kpi.unit||""}/>
                <KpiCurvePrint weeks={weeks} pace={pace} base={kpi.baseline} unit={kpi.unit||""}/></React.Fragment>}
              <KpiPlanPanel kpi={kpi} weeks={weeks} schedules={schedules} onSave={replaceKpi}/>
              <div id={"kpi-zones-"+kpi.id}>
                <KpiZonesPanel key={kpi.id+(kpiSplit===kpi.id?"|s":"")} kpi={kpi} onSave={replaceKpi} startPaste={kpiSplit===kpi.id}/>
              </div>

              <div style={{fontSize:10,fontWeight:800,color:"#aaa",textTransform:"uppercase",marginBottom:6}}>Weekly actuals</div>
              {(function(){var parts=kpiParts(kpi);var bp=kpi.weeklyByPart||{};return <div className="kpi-wk-box" style={{maxHeight:parts.length?360:260,overflow:"auto",border:"1px solid #e8e6df",borderRadius:8}}>
                <table className="tbl" style={{fontSize:11}}>
                  <thead><tr><th>Week</th><th style={{textAlign:"right"}} title="Type a quantity to fix a week: the rest of the target goes to the other weeks. ⏸ = week off.">Planned this week</th><th style={{textAlign:"right"}}>Planned cum.</th>{parts.map(function(p){return <th key={p.id} style={{textAlign:"right",whiteSpace:"nowrap"}} title={"Theoretical "+kpiFmt(p.target)+" "+(kpi.unit||"")}>{p.name}</th>;})}<th style={{textAlign:"right"}}>Actual this week</th><th style={{textAlign:"right"}}>Actual cum.</th><th style={{textAlign:"right"}}>Gap</th></tr></thead>
                  <tbody>
                    {weeks.map(function(w){
                      var hasData=w.isPast||w.typed;
                      var gap=w.actualCum-w.plannedCum;
                      return <tr key={w.monday} style={{background:w.isCurrent?"#faf3e0":w.missing?"#fff9ec":w.off?"#f5f3ee":"#fff"}}>
                        <td style={{whiteSpace:"nowrap"}}>{fmtDate(w.monday)}{w.isCurrent?" (current)":""}{w.afterEnd&&<span style={{fontSize:10,color:"var(--red)",marginLeft:4}}>after planned end</span>}{w.missing&&<span style={{fontSize:10,color:"var(--amber)",marginLeft:4}}>not entered</span>}{w.off&&<span style={{fontSize:10,color:"var(--ink-3)",marginLeft:4}}>week off</span>}</td>
                        <td style={{textAlign:"right",whiteSpace:"nowrap",color:"#888"}}>
                          {parts.length||!w.inPlan?(w.inPlan?kpiFmt(w.plannedThis):"—")
                            :<input type="text" inputMode="decimal" key={w.monday+"|"+w.pinned+"|"+w.plannedThis} defaultValue={kpiFmt(w.plannedThis)} title={w.pinned?"Typed by hand — empty it to go back to the distribution":"From the distribution — type to fix this week"}
                              onKeyDown={function(e){if(e.key==="Enter")e.target.blur();}}
                              onBlur={function(e){var t=e.target.value.trim();if(t===kpiFmt(w.plannedThis))return;if(t===""){if(w.pinned)setKpiPlanWeek(kpi,w.monday,null);else e.target.value=kpiFmt(w.plannedThis);return;}var v=kpiNum(t);if(isNaN(v)||v<0){e.target.value=kpiFmt(w.plannedThis);return;}setKpiPlanWeek(kpi,w.monday,v);}}
                              style={{width:64,padding:"4px 4px",fontSize:11,textAlign:"right",color:w.pinned?"var(--ink)":"#999",fontWeight:w.pinned?700:400,background:w.pinned?"#fffaf0":"#fff"}}/>}
                          {(w.inPlan||w.off||!w.isPast)&&<button className="sched-noprint" title={w.off?"Working week again":"Week off: nothing planned, not counted in the pace"} onClick={function(){setKpiPlanWeek(kpi,w.monday,w.off?null:0);}} style={{background:"none",border:"none",cursor:"pointer",padding:"0 4px",fontSize:12,opacity:w.off?1:.35}}>{w.off?"▶":"⏸"}</button>}
                        </td>
                        <td style={{textAlign:"right",color:"#888"}}>{w.plannedCum.toLocaleString()}</td>
                        {parts.map(function(p){var v=(bp[w.monday]||{})[p.id];return <td key={p.id} style={{textAlign:"right"}}>
                          {kpi._con?<span>{v?kpiFmt(v):""}</span>:<input type="text" inputMode="decimal" defaultValue={v==null?"":v} key={w.monday+p.id+"|"+(v==null?"":v)} onBlur={function(e){var nv=e.target.value.trim();if(nv===(v==null?"":String(v)))return;if(nv!==""&&isNaN(kpiNum(nv))){e.target.value=v==null?"":v;return;}setKpiWeekPart(kpi.id,w.monday,p.id,nv);}} onKeyDown={function(e){if(e.key==="Enter")e.target.blur();}} placeholder="–" style={{width:58,padding:"4px 4px",fontSize:11,textAlign:"right"}}/>}
                        </td>;})}
                        <td style={{textAlign:"right"}}>
                          {kpi._con?<b title="From the concrete pours">{w.typed?kpiFmt(w.actualThis):""}</b>:parts.length&&(bp[w.monday]||(kpi.weeklyActuals||{})[w.monday]===undefined)
                            ?<b>{w.actualThis?kpiFmt(w.actualThis):""}</b>
                            :<input type="number" value={w.typed?kpi.weeklyActuals[w.monday]:""} title={parts.length?"Typed as a total before the breakdown by zone (unallocated)":""} onChange={function(e){setKpiWeekActual(kpi.id,w.monday,e.target.value);}} placeholder="–" style={{width:80,padding:"5px 5px",fontSize:11,textAlign:"right"}}/>}
                        </td>
                        <td style={{textAlign:"right",fontWeight:700,color:!w.isPast?"var(--ink-3)":w.actualCum>=w.plannedCum?"#1e6b3a":"#b3302a"}}>{w.actualCum.toLocaleString()}</td>
                        <td style={{textAlign:"right",fontWeight:700,color:!hasData||w.missing||w.isCurrent?"#bbb":gap>=0?"#1e6b3a":"#b3302a"}}>{w.isCurrent?"in progress":!hasData||w.missing?"—":(gap>0?"+":"")+kpiFmt(gap)}</td>
                      </tr>;
                    })}
                  </tbody>
                </table>
              </div>;})()}
            </div>}
          </div>;
        })}
    </div>}

{subTab==="readiness"&&<ReadinessView zone={curZone} schedules={schedules} tenders={tenders} tasks={tasks} saveTasks={saveTasks}
  readiness={readiness} saveReadiness={saveReadiness} zoneOwners={zoneOwners}/>}

{subTab==="schedule"&&<ScheduleView curZone={curZone} schedules={schedules} saveSchedules={saveSchedules} tasks={tasks} saveTasks={saveTasks} people={people} tags={tags} zones={zones} rooms={rooms} saveRooms={saveRooms} canEdit={canEditZoneSchedule(zoneOwners,curZone,window._currentUser?window._currentUser.name:"")} roomBlockersOf={roomBlockers} tenders={tenders} saveTenders={saveTenders} pkgOwners={pkgOwners} onNavTender={onNavTender}/>}

    {roomModalTask&&<BlockedRoomsModal zone={curZone} rooms={rooms} selected={roomModalTask.blockedRooms||[]}
      onSave={function(sel){updateTask(roomModalTask.id,{blockedRooms:sel});}}
      onClose={function(){setRoomModalTask(null);}}/>}
  </div>;
}

// Zone → ✅ Readiness. Filled on screen during the Friday meeting, subcontractor by
// subcontractor. Helpers (windows, pre-fill, Warning actions) live in app-reports.js.
function ReadinessView({zone,schedules,tenders,tasks,saveTasks,readiness,saveReadiness,zoneOwners}){
  var ro=isReadOnly()||!saveReadiness;
  var owner=zoneLeadersOf(zoneOwners,zone)[0]||"";
  var wins=readinessWindows();
  var byRow={};(readiness||[]).forEach(function(e){if(e.zone===zone)byRow[e.rowId]=e;});
  var w1Ids={};readinessStarting(zone,schedules,wins[0],tenders).forEach(function(x){w1Ids[x.r.id]=true;});

  // A ✗ given while the task was in week +2 or +3 gets its action when the task reaches +1.
  useEffect(function(){
    if(ro)return;
    var miss=readinessMissingActions(zone,schedules,readiness,tasks,owner,undefined,tenders);
    if(miss.length)saveTasks(miss.concat(tasks||[]));
  },[zone,schedules,readiness,tasks]);

  function stamp(e,x){
    return Object.assign({id:"rd:"+x.r.id,zone:zone,rowId:x.r.id},e||{},
      {startWeek:x.r.startWeek,by:window._currentUser?window._currentUser.name:"",at:new Date().toISOString()});
  }
  function putEntry(ne){
    var list=readiness||[];
    var found=list.some(function(e){return e.id===ne.id;});
    saveReadiness(found?list.map(function(e){return e.id===ne.id?ne:e;}):[ne].concat(list));
  }
  function setAnswer(x,q,v){
    if(ro){blockIfReadOnly();return;}
    var ne=stamp(byRow[x.r.id],x);
    if(v)ne[q]=v;else delete ne[q];
    putEntry(ne);
    // The matching Warning action follows the box: created or reopened on ✗ (week +1 only),
    // closed — never deleted — when the ✗ goes away.
    var aid=readinessActionId(x.r.id,q);
    var ex=(tasks||[]).find(function(t){return t.id===aid;});
    if(v==="ko"&&w1Ids[x.r.id]){
      if(!ex)saveTasks([readinessWarning(x,q,zone,owner)].concat(tasks||[]));
      else if(ex.status==="done")saveTasks((tasks||[]).map(function(t){return t.id===aid?Object.assign({},t,{status:"pending",completedAt:""}):t;}));
    } else if(v!=="ko"&&ex&&ex.status!=="done"){
      saveTasks((tasks||[]).map(function(t){return t.id===aid?Object.assign({},t,{status:"done",completedAt:today()}):t;}));
    }
  }
  function setNote(x,note){
    if(ro)return;
    var e=byRow[x.r.id];
    if((e&&e.note||"")===note)return;
    var ne=stamp(e,x);ne.note=note;
    putEntry(ne);
  }
  var NEXT={"":"ok",ok:"ko",ko:"na",na:""};

  return <div>
    <div className="card" style={{marginBottom:14,fontSize:12,color:"#555",lineHeight:1.6}}>
      Tasks starting in the next three weeks, grouped by subcontractor. <b>Materials</b>, <b>WMS</b> and <b>ITP</b> are
      filled by the app (faded — hover for the source); a click answers by hand and overrides it.
      Click again to cycle ✓ → ✗ → n.a. → back to the app's value.
      A ✗ on a task starting next week creates a <b>Warning</b> action{owner?<span> for <b>{owner}</b></span>:null}; it is closed when the ✗ goes away.
      {ro&&<div style={{color:"#b3302a",fontWeight:700,marginTop:4}}>Read only: you can view the answers but not change them.</div>}
    </div>
    {wins.map(function(win){
      var starting=readinessStarting(zone,schedules,win,tenders);
      var groups={};
      starting.forEach(function(x){var g=x.co||"— no subcontractor —";(groups[g]=groups[g]||[]).push(x);});
      return <div key={win.k} style={{marginBottom:20}}>
        <div style={{fontWeight:800,fontSize:14,marginBottom:8}}>Week {win.k} — {fmtDate(win.start)}
          <span style={{fontWeight:500,fontSize:12,color:"#888",marginLeft:8}}>{starting.length} task{starting.length!==1?"s":""} starting</span></div>
        {starting.length===0&&<div style={{fontSize:12,color:"#aaa",marginBottom:8}}>Nothing starting this week.</div>}
        {Object.keys(groups).sort().map(function(g){
          return <div key={g} className="card" style={{marginBottom:10,padding:0,overflowX:"auto"}}>
            <div style={{padding:"8px 12px",fontWeight:700,fontSize:13,borderBottom:"1px solid #f0ede6",background:"#fafaf8"}}>{g}
              <span style={{fontWeight:500,fontSize:11,color:"#888",marginLeft:6}}>{groups[g].length} task{groups[g].length!==1?"s":""}</span></div>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
              <thead><tr style={{color:"#888",fontSize:10,textTransform:"uppercase",letterSpacing:".05em"}}>
                <th style={{textAlign:"left",padding:"6px 10px",width:"22%"}}>Room / task</th>
                {READINESS_Qs.map(function(q){return <th key={q} style={{padding:"6px 4px",textAlign:"center"}}>{q}</th>;})}
                <th style={{textAlign:"left",padding:"6px 10px",width:"24%"}}>Note</th>
              </tr></thead>
              <tbody>{groups[g].map(function(x){
                var e=byRow[x.r.id],pre=readinessPrefill(x.r,tenders);
                return <tr key={x.r.id} style={{borderTop:"1px solid #f0ede6"}}>
                  <td style={{padding:"6px 10px"}}><b>{x.where||"—"}</b><div style={{color:"#555"}}>{x.r.label}</div></td>
                  {READINESS_Qs.map(function(q){
                    var c=readinessCell(e,q,pre),L=READINESS_LOOK[c.v];
                    var manual=e&&e[q]||"";
                    return <td key={q} style={{padding:"4px",textAlign:"center"}}>
                      <button disabled={ro} title={(c.src||"No answer yet")+(ro?"":"\nClick: ✓ → ✗ → n.a. → back to the app's value")}
                        onClick={function(){setAnswer(x,q,NEXT[manual]);}}
                        style={{minWidth:40,padding:"4px 6px",borderRadius:5,cursor:ro?"default":"pointer",fontFamily:"inherit",fontSize:12,
                          fontWeight:c.manual?800:500,fontStyle:c.manual?"normal":"italic",opacity:c.manual||!L?1:.6,
                          color:L?L.color:"#bbb",background:L?L.bg:"#fff",border:(c.manual?"1.5px solid ":"1px dashed ")+(L?L.color:"#ddd")}}>
                        {L?L.sym:"·"}</button>
                    </td>;
                  })}
                  <td style={{padding:"4px 10px"}}>
                    <input key={"n:"+x.r.id} defaultValue={e&&e.note||""} disabled={ro} placeholder="Why / who / when"
                      onBlur={function(ev){setNote(x,ev.target.value.trim());}}
                      style={{width:"100%",fontSize:12,padding:"4px 6px",border:"1px solid #e8e6df",borderRadius:5,fontFamily:"inherit"}}/>
                  </td>
                </tr>;
              })}</tbody>
            </table>
          </div>;
        })}
      </div>;
    })}
  </div>;
}

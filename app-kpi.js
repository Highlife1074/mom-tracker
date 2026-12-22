// ============================================================================
// KPI — the curve, the plan of a KPI, and the view of every KPI
// ============================================================================
// The figures (weeks, plan, pace, forecast) come from app-zone.js: kpiWeeks / kpiPlanner /
// kpiPace. Here: how they are drawn (KpiCurve), how the plan is shaped (KpiPlanPanel: even,
// ramp up / down, from the zone schedule, weeks off, original plan) and the list of all KPIs
// (KpisView), with its table reused by the Dashboard and the weekly zone report.

var KPI_COL_PLAN="#c9a84c",KPI_COL_PLAN_TXT="#7a6120",KPI_COL_REAL="#0f5299",KPI_COL_BASE="#8b8578",KPI_COL_MISS="#b35c00";
var KPI_CURVE_H=[240,320,440],KPI_CURVE_Z=[0,14,22,32,48,72,110];
function kpiCurvePrefs(){try{var o=JSON.parse(localStorage.getItem("pp_kpi_curve")||"{}");return o&&typeof o==="object"?o:{};}catch(e){return{};}}
function kpiDelayTxt(d){return d===null||d===undefined?"—":d>0?"+"+d+" wk late":d<0?(-d)+" wk early":"on time";}
function kpiDelayCol(d){return d===null||d===undefined?"var(--ink-3)":d>0?"var(--red)":"var(--green)";}
// Status of a KPI: one wording everywhere (card, list, dashboard, reports).
function kpiStatus(kpi,weeks,pace){
  if(!weeks.length)return{k:"nodate",label:"No dates",col:"var(--ink-3)",pill:"gry"};
  if(pace.target>0&&pace.remaining<=0)return{k:"done",label:"Done",col:"var(--green)",pill:"grn"};
  if(!pace.now||pace.now.monday<kpiMonday(kpi.startDate))return{k:"wait",label:"Not started",col:"var(--ink-3)",pill:"gry"};
  if(pace.behind)return{k:"behind",label:"Behind schedule",col:"var(--red)",pill:"red"};
  if(pace.finish&&pace.finish.delay>0)return{k:"risk",label:"Will finish late",col:"var(--amber)",pill:"amb"};
  return{k:"ok",label:"On schedule",col:"var(--ink-3)",pill:"grn"};
}

// Weeks drawn: those of the KPI plus the weeks up to the forecast finish (at most a year and a half).
function kpiCurveWeeks(weeks,pace){
  var out=weeks.slice();if(!weeks.length)return out;
  var last=weeks[weeks.length-1],fin=pace&&pace.finish?pace.finish.monday:"";
  for(var m=addCalDays(last.monday,7),i=0;fin&&m<=fin&&i<78;m=addCalDays(m,7),i++)
    out.push({monday:m,sunday:addCalDays(m,6),weekIndex:last.weekIndex+1+i,plannedCum:last.plannedCum,planCum:last.planCum,plannedThis:0,actualThis:0,actualCum:last.actualCum,
      baseCum:last.baseCum,typed:false,inPlan:false,afterEnd:true,isPast:false,isCurrent:false,missing:false,ext:true});
  return out;
}

// The curve: planned (and original plan), real, one forecast; volumes per week in a band below.
// Same layout as the concrete curve (useConCols / ConColFrame): a column per week, sideways
// scroll with the y axis fixed. View settings per viewer: localStorage pp_kpi_curve.
// kpi: {totalTarget,startDate,endDate} (a KPI or a selection of its zones); extra: thin lines
// [{vals, color, dash, label}] (zones on the total).
function KpiCurve({kpi,weeks,pace,base,unit,showTheo,showReal,extra}){
  const [hi,setHi]=useState(null);
  const [pref,setPref]=useState(kpiCurvePrefs);
  function setP(k,v){var o=Object.assign({},pref);o[k]=v;setPref(o);try{localStorage.setItem("pp_kpi_curve",JSON.stringify(o));}catch(e){}}
  showTheo=showTheo!==false;showReal=showReal!==false;extra=extra||[];
  var ws=kpiCurveWeeks(weeks,showReal?pace:null),n=ws.length;
  var nowIdx=ws.findIndex(function(w){return w.isCurrent;});
  var L=58,Rm=14,T=46,B=40;
  var hStep=pref.h>=0&&pref.h<KPI_CURVE_H.length?pref.h:1,H=KPI_CURVE_H[hStep]+T;
  var zStep=pref.z>=0&&pref.z<KPI_CURVE_Z.length?pref.z:0;
  var fit=!!pref.fit,bars=pref.bars!==false,showBase=!!base&&pref.base!==false&&showTheo;
  var lay=useConCols(Math.max(1,n),true,nowIdx,L,Rm,KPI_CURVE_Z[zStep]),slot=lay.slot,Wp=lay.Wp;
  if(!n)return <div style={{padding:20,textAlign:"center",color:"#bbb",fontSize:12}}>No date range set.</div>;
  // the real line stops at the last week entered: a week nobody filled is not drawn as a zero
  var lastTyped=-1;ws.forEach(function(w,i){if(w.typed)lastTyped=i;});
  var plan=ws.map(function(w){return w.planCum;}),real=ws.map(function(w,i){return i<=lastTyped?w.actualCum:null;});
  var bs=ws.map(function(w){return w.baseCum;});
  var proj={};if(showReal&&pace&&pace.finish)pace.finish.pts.forEach(function(p){proj[p.monday]=p.cum;});
  var pj=ws.map(function(w){return proj[w.monday]===undefined?null:proj[w.monday];});
  var lists=[];if(showTheo)lists.push(plan);if(showBase)lists.push(bs);if(showReal){lists.push(real);lists.push(pj);}
  extra.forEach(function(e){lists.push(e.vals);});
  var a0=fit?Math.max(0,lay.i0-1):0,a1=fit?Math.min(n-1,lay.i1):n-1,vals=[];
  lists.forEach(function(a){for(var i=a0;i<=a1;i++)if(a[i]!==null&&a[i]!==undefined)vals.push(a[i]);});
  if(!vals.length)vals=[0,1];
  var vMax=Math.max.apply(null,vals),vMin=Math.min.apply(null,vals),rng;
  if(fit)rng=_conNiceRange(Math.max(0,vMin),vMin+(vMax-vMin)/1.07);
  else{var mx=_conNiceMax(Math.max(vMax,1e-9));rng={lo:0,hi:mx,ticks:[0,.25,.5,.75,1].map(function(g){return mx*g;})};}
  var lo=rng.lo,max=rng.hi;
  var x=function(i){return (i+1)*slot;};
  var y=function(v){return T+(H-T-B)*(1-(v-lo)/(max-lo));};
  var curveBot=H-B,BH=bars?Math.round((H-T)*0.32):0,bandTop=curveBot+(bars?16:0),bandBot=bandTop+BH,Htot=bandBot+B;
  var bMax=0;for(var q=a0;q<=a1;q++)bMax=Math.max(bMax,showTheo?ws[q].plannedThis||0:0,showReal?ws[q].actualThis||0:0);
  bMax=_conNiceMax(bMax||1);
  var yb=function(v){return bandBot-(BH-12)*Math.max(0,Math.min(v,bMax))/bMax;};
  var bw=Math.max(1.5,Math.min(20,slot>8?(slot-8)/2:slot*0.4));
  // values written every k weeks when the columns are narrow, always at the last week entered
  var every=Math.max(1,Math.ceil(38/slot)),anchor=lastTyped>=0?lastTyped:0;
  var fm=function(v){return kpiFmt((Number(kpi.totalTarget)||0)>=100?Math.round(v):v);};
  function pts(arr,from0){
    var segs=[],cur=from0&&arr[0]!=null?["0,"+y(Math.max(lo,0))]:[];
    arr.forEach(function(v,i){if(v===null||v===undefined){if(cur.length)segs.push(cur);cur=[];}else cur.push(x(i)+","+y(v));});
    if(cur.length)segs.push(cur);return segs;
  }
  function line(arr,col,w,dash,op,from0,key){return pts(arr,from0).map(function(s,k){return s.length>1?<polyline key={key+k} points={s.join(" ")} fill="none" stroke={col} strokeWidth={w} strokeDasharray={dash||""} opacity={op||1} strokeLinejoin="round"/>:null;});}
  function lab(v,i,above,col,bold){
    if((i-anchor)%every!==0||v===null||v<lo||v>max)return null;
    var yy=y(v)+(above?-7:14);if(yy>curveBot-2)yy=y(v)-7;if(yy<T-2)yy=y(v)+14;
    var t=fm(v);
    return <text x={Math.max(x(i)-3,t.length*5.6+2)} y={yy} fontSize="9.5" textAnchor="end" fill={col} fontWeight={bold?700:600} stroke="#fff" strokeWidth="3" paintOrder="stroke">{t}</text>;
  }
  // vertical marks: planned end, original end, forecast finish — each on its own text line
  function mark(iso,label,col,row,dash){
    if(!iso)return null;
    var k=ws.findIndex(function(w){return w.monday===kpiMonday(iso);});if(k<0)return null;
    var px=x(k),end=px>label.length*5.6+8;
    return <g><line x1={px} x2={px} y1={14+row*13} y2={curveBot} stroke={col} strokeWidth="1.2" strokeDasharray={dash}/>
      <text x={end?px-4:px+4} y={12+row*13} fontSize="10" fontWeight="700" textAnchor={end?"end":"start"} fill={col} stroke="#fff" strokeWidth="4" paintOrder="stroke">{label}</text></g>;
  }
  var bVal=function(v,cx,col){
    if(slot<34||!(v>1e-9))return null;
    var t=fm(v),wide=t.length*5.4>bw+8,yy=yb(v)-3;
    return wide?<text x={cx+3} y={yy} fontSize="9" fill={col} fontWeight="600" transform={"rotate(-90 "+(cx+3)+" "+yy+")"}>{t}</text>
      :<text x={cx} y={yy} fontSize="9" textAnchor="middle" fill={col} fontWeight="600">{t}</text>;
  };
  var sf={months:ws.map(function(w){return w.monday;}),week:true,nowIdx:nowIdx};
  var fin=showReal&&pace?pace.finish:null,finIn=fin&&ws[n-1].monday>=fin.monday;
  var bt={padding:"1px 7px",fontSize:11,minWidth:0};
  var key=function(col,w,dash,txt){return <span><svg width="22" height="8"><line x1="0" x2="22" y1="4" y2="4" stroke={col} strokeWidth={w} strokeDasharray={dash||""}/></svg> {txt}</span>;};
  var clip="kpiclip"+String(kpi.id||"sel").replace(/[^\w]/g,"");
  var hw=hi===null?null:ws[hi],nMiss=ws.filter(function(w){return w.missing;}).length;
  return <div className="sched-noprint" style={{marginBottom:12,border:"1px solid #e8e6df",borderRadius:8,padding:"8px 10px",background:"#fff"}}>
    <div style={{display:"flex",gap:14,flexWrap:"wrap",fontSize:11.5,color:"#555",alignItems:"center"}}>
      {showTheo&&key(KPI_COL_PLAN,2.2,"",base?"Planned (revised)":"Planned")}
      {showBase&&key(KPI_COL_BASE,1.6,"3 3","Original plan")}
      {showReal&&key(KPI_COL_REAL,2.6,"","Actual")}
      {fin&&key(KPI_COL_REAL,1.8,"5 4","Forecast at the current pace")}
      {extra.length>0&&<span>thin coloured lines = zones</span>}
      {showReal&&nMiss>0&&<span><svg width="12" height="10"><circle cx="6" cy="5" r="3.5" fill="#fff" stroke={KPI_COL_MISS} strokeWidth="1.6"/></svg> week not entered</span>}
      {fin&&!finIn&&<b style={{color:kpiDelayCol(fin.delay)}}>Forecast finish {fmtDate(fin.monday)}, beyond the chart</b>}
      {lay.scrolls&&<span style={{color:"#888"}}>← scroll sideways →</span>}
    </div>
    <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",fontSize:11,color:"#666",margin:"6px 0"}}>
      <span>Vertical scale</span>
      <button className={"fchip"+(!fit?" on":"")} style={bt} onClick={function(){setP("fit",false);}}>From 0</button>
      <button className={"fchip"+(fit?" on":"")} style={bt} onClick={function(){setP("fit",true);}} title="The scale fits the weeks in view and follows when you scroll">Fit to view</button>
      <span style={{marginLeft:10}}>Zoom</span>
      <button className="btn btn-sm" style={bt} disabled={zStep<=0} onClick={function(){setP("z",zStep-1);}} title="More weeks in view">−</button>
      <button className="btn btn-sm" style={bt} disabled={zStep>=KPI_CURVE_Z.length-1} onClick={function(){var k=zStep+1;while(k<KPI_CURVE_Z.length-1&&KPI_CURVE_Z[k]<=slot)k++;setP("z",k);}} title="Wider weeks">＋</button>
      <button className={"fchip"+(zStep===0?" on":"")} style={bt} onClick={function(){setP("z",0);}} title="The whole period in view">All</button>
      <span style={{marginLeft:10}}>Height</span>
      {["S","M","L"].map(function(t,k){return <button key={t} className={"fchip"+(hStep===k?" on":"")} style={bt} onClick={function(){setP("h",k);}}>{t}</button>;})}
      <button className={"fchip"+(bars?" on":"")} style={Object.assign({},bt,{marginLeft:10})} onClick={function(){setP("bars",!bars);}}>Volume per week</button>
      {base&&showTheo&&<button className={"fchip"+(showBase?" on":"")} style={bt} onClick={function(){setP("base",!showBase);}}>Original plan</button>}
    </div>
    <div ref={lay.boxRef} style={{position:"relative",display:"flex"}}>
      <svg width={L} height={Htot} style={{flex:"0 0 auto",display:"block"}}>
        {rng.ticks.map(function(g){return <text key={g} x={L-6} y={y(g)+3} fontSize="10" textAnchor="end" fill="#888">{fm(g)}</text>;})}
        {lo>0&&<text x={L-6} y={curveBot+12} fontSize="9" textAnchor="end" fill={KPI_COL_MISS}>not from 0</text>}
        <text x={2} y={12} fontSize="10" fill="#888">{unit}</text>
        {bars&&<g><text x={L-6} y={yb(bMax)+3} fontSize="10" textAnchor="end" fill="#888">{fm(bMax)}</text>
          <text x={L-6} y={bandBot} fontSize="10" textAnchor="end" fill="#888">0</text>
          <text x={4} y={bandTop+BH/2+3} fontSize="9.5" fill="#666" fontWeight="600" textAnchor="middle" transform={"rotate(-90 9 "+(bandTop+BH/2)+")"}>per week</text></g>}
      </svg>
      <div ref={lay.scRef} style={{overflowX:"auto",overflowY:"hidden",flex:"1 1 auto",position:"relative"}}>
        <div style={{position:"relative",width:Wp}}>
        <svg width={Wp} height={Htot} style={{display:"block"}} onMouseLeave={function(){setHi(null);}}>
          <defs><clipPath id={clip}><rect x={0} y={T-6} width={Wp} height={curveBot-T+10}/></clipPath></defs>
          {ws.map(function(w,i){return <ConColFrame key={w.monday} s={sf} i={i} slot={slot} top={T-4} base={bandBot} H={Htot}/>;})}
          {ws.map(function(w,i){return w.off?<rect key={"o"+i} x={i*slot} y={T-4} width={slot} height={bandBot-T+4} fill="#8b8578" opacity=".12"><title>Week off</title></rect>:null;})}
          <line x1={n*slot} x2={n*slot} y1={T-4} y2={bandBot} stroke="#e6e2d8"/>
          <line x1={0} x2={n*slot} y1={bandBot+18} y2={bandBot+18} stroke="#e6e2d8"/>
          {rng.ticks.map(function(g,k){return <line key={g} x1={0} x2={n*slot} y1={y(g)} y2={y(g)} stroke={k===0?"#bbb":"#eee"}/>;})}
          {bars&&<g>
            <line x1={0} x2={n*slot} y1={yb(bMax)} y2={yb(bMax)} stroke="#f0ede6"/>
            {ws.map(function(w,i){
              var cx=i*slot+slot/2,p=showTheo?w.plannedThis||0:0,r=showReal?w.actualThis||0:0;
              return <g key={w.monday} opacity={hi===null||hi===i?1:.5}>
                {p>1e-9&&<rect x={cx-bw-1} y={yb(p)} width={bw} height={bandBot-yb(p)} fill={KPI_COL_PLAN} opacity=".85"/>}
                {r>1e-9&&<rect x={cx+1} y={yb(r)} width={bw} height={bandBot-yb(r)} fill={KPI_COL_REAL} opacity=".85"/>}
                {bVal(p,cx-bw/2-1,KPI_COL_PLAN_TXT)}{bVal(r,cx+bw/2+1,KPI_COL_REAL)}
              </g>;})}
            <line x1={0} x2={n*slot} y1={bandBot} y2={bandBot} stroke="#bbb"/>
          </g>}
          {finIn&&mark(fin.monday,"Forecast "+fmtDate(fin.monday)+" · "+kpiDelayTxt(fin.delay),fin.delay>0?"#b3302a":"#1e6b3a",0,"5 3")}
          {showBase&&base.end!==kpi.endDate&&mark(base.end,"Original end "+fmtDate(base.end),KPI_COL_BASE,2,"2 3")}
          {showTheo&&mark(kpi.endDate,"Planned end "+fmtDate(kpi.endDate),KPI_COL_PLAN_TXT,1,"4 3")}
          <g clipPath={"url(#"+clip+")"}>
            {extra.map(function(e,k){return <g key={"x"+k}>{line(e.vals,e.color,1.2,e.dash,.7,false,"x"+k)}<title>{e.label}</title></g>;})}
            {showBase&&line(bs,KPI_COL_BASE,1.6,"3 3",1,true,"b")}
            {showTheo&&line(plan,KPI_COL_PLAN,2.2,"",1,true,"p")}
            {fin&&line(pj,KPI_COL_REAL,1.8,"5 4",.8,false,"f")}
            {showReal&&line(real,KPI_COL_REAL,2.6,"",1,true,"r")}
            {ws.map(function(w,i){
              var p=showTheo?plan[i]:null,r=showReal?real[i]:null,up=r===null||p===null||p>=r;
              return <g key={w.monday} opacity={hi===null||hi===i?1:.5}>
                {p!==null&&slot>=12&&<circle cx={x(i)} cy={y(p)} r="2.2" fill={KPI_COL_PLAN}/>}
                {r!==null&&slot>=8&&!w.missing&&<circle cx={x(i)} cy={y(r)} r="2.8" fill={KPI_COL_REAL}/>}
                {p!==null&&lab(p,i,up,KPI_COL_PLAN_TXT)}
                {r!==null&&!w.missing&&lab(r,i,!up,KPI_COL_REAL,i===lastTyped)}
              </g>;})}
          </g>
          {showReal&&ws.map(function(w,i){return w.missing?<circle key={"m"+i} cx={i*slot+slot/2} cy={y(Math.max(lo,Math.min(max,w.actualCum)))} r="3.5" fill="#fff" stroke={KPI_COL_MISS} strokeWidth="1.6"/>:null;})}
          {hi!==null&&<line x1={x(hi)} x2={x(hi)} y1={T-4} y2={bandBot} stroke="#888"/>}
          {ws.map(function(w,i){return <rect key={w.monday} x={i*slot} y={T-4} width={slot} height={bandBot-T+4} fill="transparent" onMouseEnter={function(){setHi(i);}}/>;})}
        </svg>
        {hw&&<div style={{position:"absolute",top:6,left:x(hi),transform:x(hi)>Wp/2?"translateX(calc(-100% - 12px))":"translateX(12px)",background:"#fff",border:"1px solid #ddd",borderRadius:8,padding:"6px 10px",fontSize:12,pointerEvents:"none",boxShadow:"0 2px 8px rgba(0,0,0,.08)",whiteSpace:"nowrap",zIndex:2}}>
          <b>Week of {fmtDate(hw.monday)}</b> <span style={{color:"#888"}}>— cumulative at its end</span>
          {showTheo&&<div>Planned: <b>{fm(hw.planCum)}</b> <span style={{color:"#888"}}>{hw.off?"(week off)":"(+"+fm(hw.plannedThis)+")"}</span></div>}
          {showBase&&<div>Original plan: <b>{fm(hw.baseCum)}</b></div>}
          {showReal&&<div>Actual: <b>{real[hi]===null?"—":fm(real[hi])}</b>{hw.missing?<span style={{color:KPI_COL_MISS}}> not entered</span>:hw.typed?<span style={{color:"#888"}}> (+{fm(hw.actualThis)})</span>:null}</div>}
          {showTheo&&showReal&&hw.isPast&&real[hi]!==null&&<div>Gap: <b style={{color:real[hi]<hw.planCum-1e-6?"var(--red)":"var(--green)"}}>{(real[hi]>hw.planCum?"+":"")+fm(real[hi]-hw.planCum)}</b></div>}
          {pj[hi]!==null&&real[hi]===null&&<div>Forecast: <b>{fm(pj[hi])}</b></div>}
        </div>}
        </div>
      </div>
    </div>
  </div>;
}
// The same curve for paper (the interactive one scrolls and would be cropped).
function KpiCurvePrint({weeks,pace,base,unit}){
  var ws=kpiCurveWeeks(weeks,pace);if(!ws.length)return null;
  var lastTyped=-1;ws.forEach(function(w,i){if(w.typed)lastTyped=i;});
  var pj={};if(pace&&pace.finish)pace.finish.pts.forEach(function(p){pj[p.monday]=p.cum;});
  var ser=[{vals:ws.map(function(w){return w.planCum;}),color:KPI_COL_PLAN,dash:"5,4",w:2,end:true}];
  if(base)ser.push({vals:ws.map(function(w){return w.baseCum;}),color:KPI_COL_BASE,dash:"2,3",w:1.3});
  ser.push({vals:ws.map(function(w){return pj[w.monday]===undefined?null:pj[w.monday];}),color:KPI_COL_REAL,dash:"5,4",w:1.4,op:.7});
  ser.push({vals:ws.map(function(w,i){return i<=lastTyped?w.actualCum:null;}),color:KPI_COL_REAL,w:2.6,dots:true,end:true});
  return <div className="sched-print-only"><KpiLineChart weeks={ws} series={ser} unit={unit} curIdx={ws.findIndex(function(w){return w.isCurrent;})}/>
    <div style={{fontSize:9,color:"#555"}}>Dashed gold = planned{base?" (revised) · dotted grey = original plan":""} · solid blue = actual · dashed blue = forecast</div></div>;
}

// ---------------------------------------------------------------- headline
// The ONE forecast of a KPI: what is left, the current pace against the pace needed, the finish.
function KpiForecast({kpi,weeks,pace,schedules}){
  if(!pace.now)return null;
  var u=kpi.unit||"",f=pace.finish,b=kpi.baseline,done=pace.remaining<=0;
  var short=pace.needed!==null&&pace.rate<pace.needed-1e-6;
  return <div className="kpi-strip">
    <div className={"kpi"+(done?" good":"")}>
      <div className="kpi-l">Remaining to do</div>
      <div className="kpi-v" style={{fontSize:17}}>{done?"Done":kpiFmt(pace.remaining)}{!done&&<small>{u}</small>}</div>
      <div className="kpi-s">{kpiFmt(pace.now.actualCum)} of {kpiFmt(pace.target)} {u}</div>
    </div>
    <div className={"kpi"+(!done&&short?" bad":"")}>
      <div className="kpi-l">Current pace</div>
      <div className="kpi-v" style={{fontSize:17}}>{kpiFmt(pace.rate)}<small>{u}/week</small></div>
      <div className="kpi-s" title="Weeks entered only; weeks off are not counted">{pace.nRate?"last "+pace.nRate+" week"+(pace.nRate>1?"s":"")+" entered"+(pace.nAll>pace.nRate?" · "+kpiFmt(pace.avg)+" since the start":""):"no production yet"}</div>
    </div>
    <div className={"kpi"+(!done&&pace.needed===null?" bad":"")}>
      <div className="kpi-l">Pace needed to finish on time</div>
      <div className="kpi-v" style={{fontSize:17}}>{done?"Done":pace.needed===null?"Plan end passed":kpiFmt(pace.needed)}{!done&&pace.needed!==null&&<small>{u}/week</small>}</div>
      {!done&&pace.needed!==null&&<div className="kpi-s">over {pace.weeksLeft} week{pace.weeksLeft>1?"s":""}</div>}
    </div>
    <div className={"kpi"+(!done&&f&&f.delay>0?" bad":"")}>
      <div className="kpi-l">Forecast finish</div>
      <div className="kpi-v" style={{fontSize:17}}>{done?"Reached":f?fmtDate(f.monday):"No forecast"}</div>
      <div className="kpi-s">{done?"":f?<span style={{color:kpiDelayCol(f.delay),fontWeight:700}}>{kpiDelayTxt(f.delay)}</span>:pace.nAll?"nothing produced lately":"no production yet"}
        {!done&&f&&b&&b.end&&b.end!==kpi.endDate&&<span title={"Original plan: end "+fmtDate(b.end)}> · {kpiDelayTxt(kpiWeekGap(kpiMonday(b.end),f.monday))} vs original</span>}</div>
    </div>
  </div>;
}
// Weeks nobody filled: a forgotten week and a week without production are not the same thing.
function KpiMissing({weeks,onZero,con}){
  var l=weeks.filter(function(w){return w.missing;});if(!l.length)return null;
  return <div className="sched-noprint" style={{fontSize:12,color:"#8a4b00",background:"#fff4dc",border:"1px solid #f0d9a8",borderRadius:8,padding:"6px 10px",margin:"0 0 10px",display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
    <span>⚠ <b>{l.length} week{l.length>1?"s":""} not entered</b>: {l.slice(0,8).map(function(w){return fmtDate(w.monday).slice(0,5);}).join(", ")}{l.length>8?"…":""}. Left out of the pace. {con?"No pour is recorded in Concrete since "+(con.last?fmtDate(con.last):"the start")+": is the register up to date?":"Type the quantity below, or 0 if nothing was done."}</span>
    {onZero&&<button className="btn btn-sm" onClick={function(){if(safeConfirm("Enter 0 for "+(l.length>1?"these "+l.length+" weeks":"this week")+"?\n\n"+l.map(function(w){return fmtDate(w.monday);}).join(", ")))onZero(l.map(function(w){return w.monday;}));}}>Set to 0</button>}
  </div>;
}

// ---------------------------------------------------------------- plan
// Distribution of the plan read from the linked schedule activities: how many of them are
// planned in each week. Null when no linked activity has a bar.
function kpiSchedPlan(links,schedules){
  var ix=conSchedIndex(schedules),w={};
  (links||[]).forEach(function(l){
    var e=ix[l.schedId+":"+l.rowId];if(!e)return;
    var c=e.row.cells||{},ks=Object.keys(c).filter(function(m){return isValidDate(m)&&(c[m]==="plan"||c[m]==="both");});
    if(!ks.length){var sp=conSchedRowSpan(e.row);if(sp.start&&sp.finish)for(var m=kpiMonday(sp.start),i=0;m<=sp.finish&&i<KPI_MAX_WEEKS;m=addCalDays(m,7),i++)ks.push(m);}
    ks.forEach(function(m){m=kpiMonday(m);w[m]=(w[m]||0)+1;});
  });
  var ms=Object.keys(w).sort();if(!ms.length)return null;
  var o={};ms.forEach(function(m){o[m]=w[m];});
  return{planWeights:o,startDate:ms[0],endDate:addCalDays(ms[ms.length-1],6)};
}
function kpiSchedOffWeeks(kpi,schedules){
  var o={};(schedules||[]).filter(function(s){return s.zone===kpi.zone;}).forEach(function(s){(s.holidayWeeks||[]).forEach(function(m){
    if(isValidDate(m)&&m>=kpiMonday(kpi.startDate)&&m<=kpi.endDate)o[kpiMonday(m)]=1;});});
  return Object.keys(o).sort();
}
function KpiPlanPanel({kpi,weeks,schedules,onSave}){
  const [open,setOpen]=useState(false);
  const [picking,setPicking]=useState(false);
  var shape=kpi.planShape||"even",b=kpi.baseline,pbw=kpi.planByWeek||{};
  var nOff=weeks.filter(function(w){return w.off&&w.inPlan;}).length,zoned=kpiParts(kpi).length>0;
  var nTyped=zoned?0:weeks.filter(function(w){return w.pinned&&!w.off;}).length;
  var sp=open&&shape==="sched"?kpiSchedPlan(kpi.schedLinks,schedules):null;
  var moved=sp&&JSON.stringify([sp.planWeights,sp.startDate,sp.endDate])!==JSON.stringify([kpi.planWeights,kpi.startDate,kpi.endDate]);
  var hol=open?kpiSchedOffWeeks(kpi,schedules).filter(function(m){return !kpiIsOff(kpi,m);}):[];
  var lastPlan=weeks.reduce(function(m,w){return Math.max(m,w.planCum);},0),tgt=Number(kpi.totalTarget)||0;
  function save(p){onSave(Object.assign({},kpi,p));}
  function takeSched(links){
    var s=kpiSchedPlan(links,schedules);
    if(!s){safeAlert("These activities have no planned week in the schedule.");return;}
    save(Object.assign({planShape:"sched",schedLinks:links},s));
  }
  function pick(k){if(k==="sched"){if((kpi.schedLinks||[]).length&&kpiSchedPlan(kpi.schedLinks,schedules))takeSched(kpi.schedLinks);else setPicking(true);}else save({planShape:k});}
  var lbl=(KPI_SHAPES.find(function(s){return s[0]===shape;})||KPI_SHAPES[0])[1];
  return <div className="sched-noprint" style={{border:"1px solid #e8e6df",borderRadius:8,marginBottom:12,background:"#fff"}}>
    <div onClick={function(){setOpen(!open);}} style={{cursor:"pointer",padding:"7px 12px",fontSize:12,display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
      <span style={{color:"var(--ink-3)"}}>{open?"▾":"▸"}</span><b>Plan</b>
      <span style={{color:"var(--ink-3)"}}>{lbl}{nOff?" · "+nOff+" week"+(nOff>1?"s":"")+" off":""}{nTyped?" · "+nTyped+" week"+(nTyped>1?"s":"")+" typed":""}{b?" · original plan kept ("+fmtDate(b.start)+" → "+fmtDate(b.end)+", "+kpiFmt(b.target)+")":""}</span>
      {!zoned&&Math.abs(lastPlan-tgt)>Math.max(0.05,tgt*0.001)&&<b style={{color:"var(--red)"}}>⚠ typed weeks total {kpiFmt(lastPlan)}, target {kpiFmt(tgt)}</b>}
    </div>
    {open&&<div style={{padding:"4px 12px 12px",borderTop:"1px solid #f0ede6",fontSize:12}}>
      <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",margin:"8px 0"}}>
        <span style={{width:92,color:"var(--ink-3)"}}>Distribution</span>
        {KPI_SHAPES.map(function(s){return <button key={s[0]} className={"fchip"+(shape===s[0]?" on":"")} title={s[2]} onClick={function(){pick(s[0]);}}>{s[1]}</button>;})}
        {shape==="sched"&&<button className="btn btn-sm" onClick={function(){setPicking(true);}}>{(kpi.schedLinks||[]).length} activit{(kpi.schedLinks||[]).length===1?"y":"ies"} · change</button>}
        {moved&&<span style={{color:"var(--amber)"}}>The schedule has changed: {fmtDate(sp.startDate)} → {fmtDate(sp.endDate)} <button className="btn btn-sm" onClick={function(){save(sp);}}>↻ Update the plan</button></span>}
      </div>
      <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",margin:"8px 0"}}>
        <span style={{width:92,color:"var(--ink-3)"}}>Weeks off</span>
        <span>{nOff?weeks.filter(function(w){return w.off&&w.inPlan;}).map(function(w){return fmtDate(w.monday).slice(0,5);}).join(", "):"none"} <span style={{color:"var(--ink-3)"}}>— ⏸ in the table below to add or remove one</span></span>
        {hol.length>0&&<button className="btn btn-sm" title={hol.map(function(m){return fmtDate(m);}).join(", ")} onClick={function(){var o=Object.assign({},pbw);hol.forEach(function(m){o[m]=0;});save({planByWeek:o});}}>＋ {hol.length} neutralised week{hol.length>1?"s":""} of the zone schedule</button>}
        {Object.keys(pbw).length>0&&<button className="btn btn-sm" title="Weeks off and typed weeks go back to the distribution above" onClick={function(){if(safeConfirm("Remove every week off and every typed week of the plan?"))save({planByWeek:{}});}}>Clear</button>}
      </div>
      <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",margin:"8px 0 0"}}>
        <span style={{width:92,color:"var(--ink-3)"}}>Original plan</span>
        {b?<span>kept on {fmtDate(b.at)}{b.by?" ("+b.by+")":""}: {fmtDate(b.start)} → {fmtDate(b.end)}, {kpiFmt(b.target)} {kpi.unit}</span>
          :<span style={{color:"var(--ink-3)"}}>kept automatically the first time the plan changes after quantities were entered</span>}
        <button className="btn btn-sm" onClick={function(){if(!b||safeConfirm("Replace the original plan by the plan of today? The delay against the first one is no longer shown."))onSave(Object.assign({},kpi,{baseline:kpiMakeBase(kpi)}));}}>{b?"Replace by today's plan":"Keep today's plan as original"}</button>
        {b&&<button className="btn btn-sm" onClick={function(){if(safeConfirm("Forget the original plan? Only the revised plan stays."))onSave(Object.assign({},kpi,{baseline:null}));}}>Forget</button>}
      </div>
    </div>}
    {picking&&<ConSchedPicker schedules={schedules} ix={conSchedIndex(schedules)} links={kpi.schedLinks||[]} zone={kpi.zone} onClose={function(){setPicking(false);}}
      onChange={function(l){setPicking(false);if(l.length)takeSched(l);}}/>}
  </div>;
}

// ---------------------------------------------------------------- every KPI
// One line per KPI, worst first: not done and late on its forecast, then behind the plan.
function kpiRows(kpis){
  return(kpis||[]).map(function(k){
    var w=kpiWeeks(k),p=kpiPace(k,w),st=kpiStatus(k,w,p),r=p.ref;
    var gap=r&&r.monday>=kpiMonday(k.startDate)?r.actualCum-r.planCum:null;
    // started, behind and no pace: no date can be given, the worst case
    var sev=st.k==="done"?-3000:st.k==="nodate"?-2000:st.k==="wait"?-1000:p.finish?p.finish.delay:p.behind?5000:0;
    return{k:k,weeks:w,pace:p,st:st,gap:gap,gapPct:gap!==null&&p.target>0?gap/p.target*100:null,
      pct:p.target>0&&p.now?Math.min(100,Math.round(p.now.actualCum/p.target*100)):0,miss:w.filter(function(x){return x.missing;}).length,sev:sev};
  }).sort(function(a,b){return b.sev-a.sev||(a.gapPct===null?0:a.gapPct)-(b.gapPct===null?0:b.gapPct)||String(a.k.name).localeCompare(String(b.k.name));});
}
function kpiFinishTxt(r){return r.st.k==="done"?"Reached":r.pace.finish?fmtDate(r.pace.finish.monday):r.st.k==="wait"||r.st.k==="nodate"?"—":"No forecast";}
// Table for the printed reports (all KPIs, or one zone in the weekly report).
function kpiReportTable(rows,noZone){
  if(!rows.length)return '<div class="none">No KPI.</div>';
  return '<table><tr>'+(noZone?'':'<th>Zone</th>')+'<th style="width:22%">KPI</th><th>Done</th><th>%</th><th>Gap to the plan</th><th>Current pace</th><th>Pace needed</th><th>Planned end</th><th>Forecast finish</th><th>Status</th></tr>'+
    rows.map(function(r){var u=" "+esc(r.k.unit||""),f=r.pace.finish,open=r.st.k!=="done";
      return '<tr>'+(noZone?'':'<td>'+esc(r.k.zone)+'</td>')+'<td><b>'+esc(r.k.name)+'</b>'+(r.miss?'<br/><span class="pill yel">'+r.miss+' week(s) not entered</span>':'')+'</td>'+
        '<td>'+(r.pace.now?kpiFmt(r.pace.now.actualCum):"0")+' / '+kpiFmt(r.k.totalTarget)+u+'</td><td>'+r.pct+'%</td>'+
        '<td>'+(r.gap===null||!open?"—":(r.gap>0?"+":"")+kpiFmt(r.gap))+'</td><td>'+(r.pace.nRate?kpiFmt(r.pace.rate)+"/wk":"—")+'</td><td>'+(open&&r.weeks.length?r.pace.needed===null?"end passed":kpiFmt(r.pace.needed)+"/wk":"—")+'</td>'+
        '<td>'+esc(fmtDate(r.k.endDate))+'</td><td>'+esc(kpiFinishTxt(r))+(open&&f?'<br/>'+kpiDelayTxt(f.delay):'')+'</td><td><span class="pill '+r.st.pill+'">'+r.st.label+'</span></td></tr>';}).join("")+'</table>';
}
function KpiSpark({r}){
  var ws=r.weeks,W=90,H=30,t=Math.max(r.pace.target,r.pace.now?r.pace.now.actualCum:0,1e-9),n=ws.length;if(!n)return null;
  var last=-1;ws.forEach(function(w,i){if(w.typed)last=i;});
  function p(f,to){return "0,"+(H-2)+" "+ws.slice(0,to).map(function(w,i){return ((i+1)/n*W).toFixed(1)+","+(H-2-(H-4)*Math.min(1,Math.max(0,f(w)/t))).toFixed(1);}).join(" ");}
  return <svg width={W} height={H} style={{display:"block"}}><polyline points={p(function(w){return w.planCum;},n)} fill="none" stroke={KPI_COL_PLAN} strokeWidth="1.4"/>
    {last>=0&&<polyline points={p(function(w){return w.actualCum;},last+1)} fill="none" stroke={KPI_COL_REAL} strokeWidth="2"/>}</svg>;
}
// Open a KPI in its zone, with "↩ Back" to the view we come from.
function kpiOpenInZone(k,setView){
  try{localStorage.setItem("pp_zone_cur",k.zone||"");localStorage.setItem("pp_zone_subtab","kpi");localStorage.setItem("pp_zone_kpi",k.id);}catch(e){}
  window.dispatchEvent(new CustomEvent("pp-back-nav",{detail:{}}));
  setView("zone");
}
var KPI_FILTERS=[["","All"],["late","Late"],["behind","Behind the plan"],["miss","Not entered"],["open","In progress"],["done","Done"]];
function kpiFilterHit(r,f){
  if(f==="late")return r.st.k!=="done"&&(!!r.pace.finish&&r.pace.finish.delay>0||r.sev===5000);
  if(f==="behind")return r.st.k==="behind";
  if(f==="miss")return r.miss>0;
  if(f==="open")return ["behind","risk","ok"].indexOf(r.st.k)>=0;
  if(f==="done")return r.st.k==="done";
  return true;
}
function KpisView({kpis,zones,onOpen}){
  const [f,setF]=useState("");
  const [zone,setZone]=useState("");
  const [q,setQ]=useState("");
  var zs=(zones||[]).slice();(kpis||[]).forEach(function(k){if(k.zone&&zs.indexOf(k.zone)<0)zs.push(k.zone);});
  zs=zs.filter(function(z){return(kpis||[]).some(function(k){return k.zone===z;});});
  var ql=_navNorm(q.trim());
  var all=kpiRows(kpis).filter(function(r){return(!zone||r.k.zone===zone)&&(!ql||_navNorm(r.k.name+" "+r.k.zone).indexOf(ql)>=0);});
  var rows=all.filter(function(r){return kpiFilterHit(r,f);});
  var rt={textAlign:"right",whiteSpace:"nowrap"};
  return <div>
    <div className="page-hdr">
      <div><div className="page-title">KPI</div><div className="page-sub">Every KPI of every zone, the most late first</div></div>
      <div className="page-actions"><button className="btn" disabled={!rows.length} onClick={function(){
        openReport("KPI progress "+today(),'<h1>KPI progress</h1><div class="sub">Riviera Tower · '+esc(fmtDate(today()))+(zone?" · "+esc(zone):"")+(f?" · "+esc(KPI_FILTERS.find(function(x){return x[0]===f;})[1]):"")+'</div>'+kpiReportTable(rows));}}>Print</button></div>
    </div>
    <div className="filter-bar" style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",marginBottom:12}}>
      <input type="text" placeholder="Search a KPI…" value={q} onChange={function(e){setQ(e.target.value);}} style={{width:200}}/>
      <select value={zone} onChange={function(e){setZone(e.target.value);}} style={{width:"auto"}}><option value="">All zones</option>{zs.map(function(z){return <option key={z} value={z}>{z}</option>;})}</select>
      {KPI_FILTERS.map(function(x){var n=all.filter(function(r){return kpiFilterHit(r,x[0]);}).length;return <button key={x[0]} className={"fchip"+(f===x[0]?" on":"")} onClick={function(){setF(x[0]);}}>{x[1]} ({n})</button>;})}
    </div>
    {!rows.length?<div className="empty"><div className="empty-txt">{(kpis||[]).length?"No KPI matches the filters.":"No KPI yet. Create one in Zone › KPI Tracker."}</div></div>
    :<div style={{overflowX:"auto"}}><table className="tbl tbl-cards" style={{fontSize:12}}>
      <thead><tr><th>KPI</th><th>Zone</th><th>Curve</th><th style={rt}>Done</th><th>Progress</th><th style={rt}>Gap to the plan</th><th style={rt}>Pace / needed</th><th>Planned end</th><th>Forecast finish</th><th>Status</th></tr></thead>
      <tbody>{rows.map(function(r){var k=r.k,p=r.pace,open=r.st.k!=="done";
        return <tr key={k.id} style={{cursor:"pointer"}} onClick={function(){onOpen(k);}} title="Open this KPI in its zone">
          <td data-l="KPI" style={{minWidth:150}}><b>{k.name}</b>{r.miss>0&&<div style={{fontSize:10.5,color:KPI_COL_MISS}}>{r.miss} week{r.miss>1?"s":""} not entered</div>}</td>
          <td data-l="Zone">{k.zone}</td>
          <td data-l="Curve"><KpiSpark r={r}/></td>
          <td data-l="Done" style={rt}>{kpiFmt(p.now?p.now.actualCum:0)} / {kpiFmt(k.totalTarget)} {k.unit}</td>
          <td data-l="Progress"><div style={{display:"flex",gap:6,alignItems:"center"}}><div className="meter" style={{width:60}}><i className={r.st.k==="done"?"good":r.st.k==="behind"?"bad":""} style={{width:r.pct+"%"}}/></div><b>{r.pct}%</b></div></td>
          <td data-l="Gap to the plan" style={Object.assign({},rt,{fontWeight:700,color:!open||r.gap===null||Math.abs(r.gap)<0.05?"var(--ink-3)":r.gap<0?"var(--red)":"var(--green)"})}>{!open||r.gap===null?"—":(r.gap>0?"+":"")+kpiFmt(r.gap)}</td>
          <td data-l="Pace / needed" style={rt}>{p.nRate?kpiFmt(p.rate):"—"} / {!open||!r.weeks.length?"—":p.needed===null?"end passed":kpiFmt(p.needed)}</td>
          <td data-l="Planned end" style={{whiteSpace:"nowrap"}}>{fmtDate(k.endDate)}{k.baseline&&k.baseline.end!==k.endDate&&<div style={{fontSize:10.5,color:"var(--ink-3)"}}>original {fmtDate(k.baseline.end)}</div>}</td>
          <td data-l="Forecast finish" style={{whiteSpace:"nowrap"}}><b>{kpiFinishTxt(r)}</b>{open&&p.finish&&<div style={{fontSize:10.5,fontWeight:700,color:kpiDelayCol(p.finish.delay)}}>{kpiDelayTxt(p.finish.delay)}</div>}</td>
          <td data-l="Status" style={{whiteSpace:"nowrap",fontWeight:600,color:r.st.col}}>{r.st.label}</td>
        </tr>;})}</tbody>
    </table></div>}
  </div>;
}
// Dashboard: the KPIs that need attention, five at most.
function KpiDashCard({kpis,onOpen,onAll}){
  if(!(kpis||[]).length)return null;
  var all=kpiRows(kpis),bad=all.filter(function(r){return kpiFilterHit(r,"late")||r.st.k==="behind";}),miss=all.filter(function(r){return r.miss>0;}).length;
  return <div className="card" style={{marginBottom:16}}>
    <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}><b style={{fontSize:13}}>KPI late or behind ({bad.length} of {all.length})</b>
      {miss>0&&<span style={{fontSize:11,color:KPI_COL_MISS}}>{miss} with weeks not entered</span>}
      {onAll&&<button className="btn btn-sm" style={{marginLeft:"auto"}} onClick={onAll}>All KPIs</button>}</div>
    {!bad.length?<div style={{fontSize:12,color:"var(--ink-3)"}}>Every KPI follows its plan.</div>
    :<table className="tbl" style={{fontSize:12}}><tbody>{bad.slice(0,5).map(function(r){return <tr key={r.k.id} style={{cursor:onOpen?"pointer":"default"}} onClick={function(){if(onOpen)onOpen(r.k);}}>
      <td><b>{r.k.name}</b> <span style={{color:"var(--ink-3)"}}>· {r.k.zone}</span></td><td style={{textAlign:"right"}}>{r.pct}%</td>
      <td style={{whiteSpace:"nowrap"}}>{r.pace.finish?"finish "+fmtDate(r.pace.finish.monday):"no forecast"} {r.pace.finish&&<b style={{color:kpiDelayCol(r.pace.finish.delay)}}>{kpiDelayTxt(r.pace.finish.delay)}</b>}</td>
      <td style={{color:r.st.col,fontWeight:600}}>{r.st.label}</td></tr>;})}</tbody></table>}
  </div>;
}

// ---------------------------------------------------------------- concrete pours → KPI
// kpi.conLink = {wbs:{wbsId: partId | ""}}: the KPI takes its weekly quantities from the pours of
// these concrete WBS (all types, m³), never typed twice. App gives kpiFromPours(kpis, pours) to
// every view and saves through kpiStoreRaw, so the quantities typed before the link stay stored
// untouched and come back when it is removed. A KPI split by zone needs the zone of each WBS.
// A week without a pour is a real 0 up to the last pour of the whole register, "not entered" after.
function kpiConIds(k){return Object.keys((k&&k.conLink&&k.conLink.wbs)||{});}
var _kpiLive={k:null,p:null,d:"",out:null},_kpiRaw=new WeakMap();
function kpiFromPours(kpis,pours){
  var t=today();if(_kpiLive.k===kpis&&_kpiLive.p===pours&&_kpiLive.d===t)return _kpiLive.out;
  var by=null,last="";
  var out=(kpis||[]).map(function(k){
    var ids=kpiConIds(k);if(!ids.length)return k;
    if(!by){by={};(pours||[]).forEach(function(p){if(!isValidDate(p.date)||p.date>t)return;(by[p.wbsId]=by[p.wbsId]||[]).push(p);if(p.date>last)last=p.date;});}
    var parts=kpiParts(k),pid={},wa={},bp={},r3=function(v){return Math.round(v*1000)/1000;};parts.forEach(function(p){pid[p.id]=1;});
    ids.forEach(function(id){
      var z=k.conLink.wbs[id];if(parts.length&&!pid[z])return;
      (by[id]||[]).forEach(function(p){
        var q=(p.lines||[]).reduce(function(s,l){return s+_invNum(l.qty);},0),o={};
        conSpread(q,p.from||p.date,p.date,o,true);
        Object.keys(o).forEach(function(m){wa[m]=(wa[m]||0)+o[m];if(parts.length){if(!bp[m])bp[m]={};bp[m][z]=(bp[m][z]||0)+o[m];}});
      });
    });
    if(last&&isValidDate(k.startDate))for(var m=kpiMonday(k.startDate),e=kpiMonday(last),i=0;m<=e&&i<KPI_MAX_WEEKS;m=addCalDays(m,7),i++)if(wa[m]===undefined)wa[m]=0;
    Object.keys(wa).forEach(function(m){wa[m]=r3(wa[m]);if(parts.length){var w=bp[m]||{};bp[m]={};parts.forEach(function(p){bp[m][p.id]=r3(w[p.id]||0);});}});
    var live=Object.assign({},k,{weeklyActuals:wa,weeklyByPart:parts.length?bp:{},_con:{last:last}});
    _kpiRaw.set(live,k);return live;
  });
  _kpiLive={k:kpis,p:pours,d:t,out:out};return out;
}
function kpiStoreRaw(list,stored){
  var by={};(stored||[]).forEach(function(k){by[k.id]=k;});
  return list.map(function(k){
    if(!k._con)return k;
    if(_kpiRaw.has(k)&&by[k.id])return by[k.id];             // not touched
    var o=Object.assign({},k),r=by[k.id]||{};delete o._con;
    ["weeklyActuals","weeklyByPart"].forEach(function(f){if(r[f]===undefined)delete o[f];else o[f]=r[f];});
    if(!o.weeklyActuals)o.weeklyActuals={};
    return o;
  });
}
function kpiWbsQty(w){var s=function(m){return Object.keys(m||{}).reduce(function(a,t){return a+_invNum(m[t]);},0);};return s(w.dwg)||s(w.theo);}
function KpiPourPanel({kpi,conWbs,onSave}){
  const [sel,setSel]=useState(null);            // {wbsId: partId} while choosing
  const [q,setQ]=useState("");
  var ids=kpiConIds(kpi),parts=kpiParts(kpi),by={};(conWbs||[]).forEach(function(w){by[w.id]=w;});
  if(!ids.length&&!(conWbs||[]).length)return null;
  var link=(kpi.conLink||{}).wbs||{},pid={};parts.forEach(function(p){pid[p.id]=p;});
  var noZone=parts.length?ids.filter(function(id){return !pid[link[id]];}):[],gone=ids.filter(function(id){return !by[id];});
  var tot=0,pt={};ids.forEach(function(id){var v=by[id]?kpiWbsQty(by[id]):0;tot+=v;pt[link[id]]=(pt[link[id]]||0)+v;});
  var tgt=parts.length?!noZone.length&&parts.every(function(p){return Math.abs((pt[p.id]||0)-(Number(p.target)||0))<0.5;}):Math.abs(tot-(Number(kpi.totalTarget)||0))<0.5;
  var m3=/^m\s*(3|³)$|^cu/i.test(String(kpi.unit||"").trim());
  function takeTarget(){
    if(!parts.length){onSave(Object.assign({},kpi,{totalTarget:Math.round(tot*100)/100}));return;}
    onSave(kpiResync(kpi,parts.map(function(p){return Object.assign({},p,{target:Math.round((pt[p.id]||0)*100)/100});})));
  }
  function open(){setQ("");setSel(Object.assign({},link));}
  function guess(w){var z=String(w.zone||"").trim().toLowerCase(),p=z&&parts.find(function(x){return String(x.name||"").trim().toLowerCase()===z;});return p?p.id:"";}
  var ql=q.trim().toLowerCase(),list=sel?(conWbs||[]).filter(function(w){return !ql||(conWbsLabel(w)+" "+(w.zone||"")).toLowerCase().indexOf(ql)>=0;})
    .sort(function(a,b){return conWbsLabel(a).localeCompare(conWbsLabel(b),undefined,{numeric:true});}):[];
  return <div className="sched-noprint" style={{border:"1px solid #e8e6df",borderRadius:8,marginBottom:12,background:ids.length?"#f3f7fd":"#fff",padding:"7px 12px",fontSize:12}}>
    <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
      <b>Concrete pours</b>
      {ids.length?<span>quantities read from the pours of {ids.length} WBS{kpi._con&&kpi._con.last?" · register up to "+fmtDate(kpi._con.last):" · no pour recorded yet"}</span>
        :<span style={{color:"var(--ink-3)"}}>quantities typed by hand below</span>}
      <button className="btn btn-sm" onClick={open}>{ids.length?"Change the WBS":"🔗 Take the quantities from the pours"}</button>
      {ids.length>0&&!tgt&&tot>0&&!noZone.length&&<button className="btn btn-sm" title="Drawings quantity of each WBS, else its budget" onClick={takeTarget}>Target = quantity of these WBS ({kpiFmt(tot)} m³)</button>}
      {ids.length>0&&<button className="btn btn-sm" onClick={function(){if(safeConfirm("Stop reading the pours? The quantities typed by hand before the link come back."))onSave(Object.assign({},kpi,{conLink:null}));}}>Unlink</button>}
    </div>
    {ids.length>0&&!m3&&<div style={{color:"var(--amber)",marginTop:4}}>⚠ The unit of this KPI is “{kpi.unit||"empty"}”, the pours are in m³.</div>}
    {noZone.length>0&&<div style={{color:"var(--red)",marginTop:4}}>⚠ {noZone.length} WBS without a zone of this KPI: their pours are not counted. Open “Change the WBS” to choose it.</div>}
    {gone.length>0&&<div style={{color:"var(--amber)",marginTop:4}}>⚠ {gone.length} linked WBS no longer exist{gone.length>1?"":"s"} in Concrete (deleted or merged).</div>}
    {sel&&<InvModal title={"Pours of “"+(kpi.name||"KPI")+"”"} onClose={function(){setSel(null);}} footer={<>
        <span style={{marginRight:"auto",fontSize:12}}>{Object.keys(sel).length} WBS · {kpiFmt(Object.keys(sel).reduce(function(s,id){return s+(by[id]?kpiWbsQty(by[id]):0);},0))} m³</span>
        <button className="btn" onClick={function(){setSel(null);}}>Cancel</button>
        <button className="btn btn-pri" disabled={!Object.keys(sel).length} onClick={function(){var o={};Object.keys(sel).forEach(function(id){if(by[id])o[id]=sel[id];});onSave(Object.assign({},kpi,{conLink:{wbs:o}}));setSel(null);}}>Save</button></>}>
      <input type="text" autoFocus placeholder="Search code, name, zone…" value={q} onChange={function(e){setQ(e.target.value);}} style={{marginBottom:8}}/>
      <div style={{maxHeight:"50vh",overflow:"auto"}}><table className="tbl" style={{fontSize:12}}>
        <thead><tr><th style={{width:30}}><input type="checkbox" title="All the lines shown" checked={list.length>0&&list.every(function(w){return sel[w.id]!==undefined;})} onChange={function(e){var o=Object.assign({},sel);list.forEach(function(w){if(!e.target.checked)delete o[w.id];else if(o[w.id]===undefined)o[w.id]=guess(w);});setSel(o);}}/></th><th>WBS</th><th>Zone</th><th style={{textAlign:"right"}}>m³</th>{parts.length>0&&<th>Zone of the KPI</th>}</tr></thead>
        <tbody>{list.map(function(w){var on=sel[w.id]!==undefined;
          function set(v){var o=Object.assign({},sel);if(v===null)delete o[w.id];else o[w.id]=v;setSel(o);}
          return <tr key={w.id}><td><input type="checkbox" checked={on} onChange={function(){set(on?null:guess(w));}}/></td><td>{conWbsLabel(w)}</td><td>{w.zone}</td><td style={{textAlign:"right"}}>{kpiFmt(kpiWbsQty(w))}</td>
            {parts.length>0&&<td>{on&&<select value={pid[sel[w.id]]?sel[w.id]:""} onChange={function(e){set(e.target.value);}} style={{fontSize:12,padding:"2px 6px",borderColor:pid[sel[w.id]]?undefined:"var(--red)"}}><option value="">— choose —</option>{parts.map(function(p){return <option key={p.id} value={p.id}>{p.name}</option>;})}</select>}</td>}</tr>;})}</tbody>
      </table></div>
    </InvModal>}
  </div>;
}

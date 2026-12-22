// ===========================================================================
// app-manprod.js — Manpower productivity: hours against the work really done.
//
// Each WBS of the manpower can be linked to a measure of progress. One record per WBS in
// pp_manpower_meta:
//   {id:"prod_"+key, kind:"prod", wbs, src, refs:[ids], pctBy:{monday: %}, qty, unit, bh, by, at}
//   src  "kpi"   KPIs of the zones (same unit)           quantity entered per week
//        "con"   WBS of the Concrete tab                 m³ poured up to the end of the week
//        "steel" WBS of the Steel tab                    t = theoretical × % of the last financial point
//        "pct"   progress % typed by hand (pctBy)        qty / unit optional, to get h per unit
//   bh   budget hours typed for this WBS (admin); empty = its budget lines, else its original plan, else its plan
//
// For each linked WBS, measured at the last week the progress is known (asOf, never after the cut-off):
//   earned hours = budget hours × progress %          gain / loss = earned − spent (< 0 = loss)
//   h per unit   = spent ÷ quantity done, against budget hours ÷ total quantity
//   forecast     = spent ÷ progress % (the yield so far goes on); under MP_YIELD_MIN % it is too early:
//                  spent + plan, as for a WBS without a link
//   finish       = the hours left spent at the planned head count, longer or shorter than the plan
// The original plan (kind "planBase") is a copy of the plan lines, kept before the plan is aligned on the real.
// ===========================================================================
var MP_YIELD_MIN=5;              // % of progress under which the yield says nothing yet
var MP_COL_ORG="#8b8578";        // original plan
var MP_COL_EARN="#6b3fa0";       // earned hours
var MP_SRC={kpi:"KPI",con:"Concrete",steel:"Steel",pct:"Typed %"};

function mpFmtU(v){return v===null||v===undefined||!isFinite(v)?"—":invFmt(v,Math.abs(v)>=100?0:Math.abs(v)>=10?1:2);}
function mpLinkOf(meta,name){
  var k=mpActKey(name);if(!k)return null;
  return (meta||[]).find(function(m){return m&&m.kind==="prod"&&mpActKey(m.wbs)===k;})||null;
}

// ---------------------------------------------------------------- original plan
// {lines, at, by, auto} — or, for a plan aligned before the original was kept, the plan as it was
// before its last alignment (recovered:true).
function mpPlanBase(meta,plan){
  var r=(meta||[]).find(function(x){return x&&x.kind==="planBase";});
  if(r)return r;
  var al=(meta||[]).find(function(x){return x&&x.kind==="planAlign";});
  if(!al||!(al.prev||[]).length)return null;
  var pv={};al.prev.forEach(function(x){pv[x.id]=x;});
  return {recovered:true,at:al.at,by:al.by,lines:(plan||[]).filter(function(l){return (al.created||[]).indexOf(l.id)<0;})
    .map(function(l){var x=pv[l.id];return x?Object.assign({},l,{start:x.start,end:x.end,byWeek:x.byWeek||{}}):l;})};
}
function mpMakePlanBase(lines,auto){
  return {id:"planBase",kind:"planBase",auto:!!auto,at:today(),by:window._currentUser?window._currentUser.name:"",
    lines:(lines||[]).map(function(l){return {id:l.id,label:l.label||"",company:l.company||"",workers:_invNum(l.workers),start:l.start,end:l.end,hpw:mpLineHpw(l),byWeek:l.byWeek||{}};})};
}
// Hours per week and per WBS of a set of plan lines.
function mpPlanHours(lines){
  var o={w:{},acts:{}};
  (lines||[]).forEach(function(l){
    var k=mpActKey(l.label),hp=mpLineHpw(l);
    mpWeeksBetween(l.start,l.end).forEach(function(w){
      var h=mpLineWorkers(l,w)*hp;o.w[w]=(o.w[w]||0)+h;
      if(k){var a=o.acts[k]||(o.acts[k]={});a[w]=(a[w]||0)+h;}
    });
  });
  return o;
}

// ---------------------------------------------------------------- progress of a link
// {unit, target, qty(week), pct(week) — cumulative at the END of the week, 0–100 —, asOf, note, warn, lost}
function mpProgress(link,src,cutoff){
  if(!link||!link.src||!cutoff)return null;
  var refs=link.refs||[],out={unit:"",target:0,asOf:"",note:"",warn:"",lost:0},end=function(w){return addCalDays(w,6);};
  function pick(list){var l=(list||[]).filter(function(x){return refs.indexOf(x.id)>=0;});out.lost=refs.length-l.length;return l;}
  function ratio(list,done,tgt){return function(w){var a=0,b=0;list.forEach(function(x){var t=tgt(x);if(!(t>0))return;b+=t;a+=Math.min(t,Math.max(0,done(x,w)));});return b>0?a/b*100:null;};}
  if(link.src==="pct"){
    var pb=link.pctBy||{},ks=Object.keys(pb).filter(function(w){return isValidDate(w)&&mpHas(pb[w]);}).sort();
    out.unit=link.unit||"";out.target=_invNum(link.qty);
    out.pct=function(w){var v=0;ks.forEach(function(k){if(k<=w)v=Math.max(0,Math.min(100,Number(pb[k])));});return v;};
    out.qty=function(w){return out.target*out.pct(w)/100;};
    ks.forEach(function(k){if(k<=cutoff)out.asOf=k;});
    if(!out.asOf)out.warn="no progress typed yet";
  }else if(link.src==="kpi"){
    var l=pick(src.kpis);
    var dn=function(k,w){var s=0,wa=k.weeklyActuals||{};Object.keys(wa).forEach(function(m){if(m<=w)s+=Number(wa[m])||0;});return s;};
    out.unit=l.length?(l[0].unit||""):"";l.forEach(function(k){out.target+=Number(k.totalTarget)||0;});
    out.pct=ratio(l,dn,function(k){return Number(k.totalTarget)||0;});
    out.qty=function(w){return l.reduce(function(s,k){return s+dn(k,w);},0);};
    var open=0,miss=0;
    l.forEach(function(k){
      var ty=Object.keys(k.weeklyActuals||{}).filter(function(m){return isValidDate(m)&&m<=cutoff;}).sort();
      if(!ty.length)return;
      miss+=kpiWeeks(k).filter(function(w){return w.missing&&w.monday<=ty[ty.length-1];}).length;
      if(dn(k,cutoff)>=(Number(k.totalTarget)||0)-1e-6)return;          // finished: nothing more to enter
      open++;var last=ty[ty.length-1];if(!out.asOf||last<out.asOf)out.asOf=last;
    });
    if(!open&&l.some(function(k){return dn(k,cutoff)>0;}))out.asOf=cutoff;
    if(!out.asOf)out.warn="nothing entered in the KPI yet";
    else if(miss)out.warn=miss+" KPI week"+(miss>1?"s":"")+" not entered";
  }else if(link.src==="con"){
    var cw=pick(src.conWbs),cum={};
    var th=function(w){var d=_stSum(w.dwg),t=_stSum(w.theo);return d>0?d:t;};
    cw.forEach(function(w){cum[w.id]=[];});
    (src.conPours||[]).forEach(function(p){if(cum[p.wbsId])cum[p.wbsId].push(p);});
    var memo={},pd=function(x,w){var mk=x.id+"|"+w;if(memo[mk]===undefined)memo[mk]=cum[x.id].reduce(function(s,p){return s+(p.lines||[]).reduce(function(a,ln){return a+conShareUpTo(_invNum(ln.qty),p.from||p.date,p.date,end(w));},0);},0);return memo[mk];};
    // a WBS ticked complete counts 100 % once its last pour is in, whatever the m³
    var eq=function(x,w){return x.done&&!cum[x.id].some(function(p){return p.date>end(w);})?th(x):pd(x,w);};
    out.unit="m³";cw.forEach(function(w){out.target+=th(w);});
    out.pct=ratio(cw,eq,th);out.qty=function(w){return cw.reduce(function(s,x){return s+pd(x,w);},0);};
    out.asOf=cw.length?cutoff:"";
    if(cw.length&&!cw.some(function(w){return cum[w.id].length;}))out.warn="nothing poured yet";
  }else if(link.src==="steel"){
    var sw=pick(src.steelWbs);
    // points of finished weeks only: a point dated from the Friday on tells the state of its week
    var pts=(src.steelPeriods||[]).filter(function(p){return isValidDate(p.date);}).map(function(p){var m=_flowMonday(p.date);return {p:p,w:p.date>=addCalDays(m,4)?m:addCalDays(m,-7)};})
      .sort(function(a,b){return a.p.date.localeCompare(b.p.date);});
    var at=function(w){var r=null;pts.forEach(function(x){if(x.w<=w)r=x.p;});return r;};
    var sd=function(x,w){var p=at(w);return p?steelWbsKg(x)*steelPct(p,x.id)/100:0;};
    out.unit="t";sw.forEach(function(w){out.target+=steelWbsKg(w)/1000;});
    out.pct=ratio(sw,sd,steelWbsKg);out.qty=function(w){return sw.reduce(function(s,x){return s+sd(x,w);},0)/1000;};
    pts.forEach(function(x){if(x.w<=cutoff){out.asOf=x.w;out.note="steel point of "+fmtDate(x.p.date);}});
    if(!out.asOf)out.warn="no steel financial point yet";
    out.noTrend=true;
  }else return null;
  if(link.src!=="pct"&&!(out.target>0)){out.warn=refs.length&&out.lost===refs.length?"the linked item was deleted":"no total quantity";}
  else if(out.lost)out.warn=out.lost+" linked item"+(out.lost>1?"s":"")+" deleted"+(out.warn?" · "+out.warn:"");
  return out;
}

// ---------------------------------------------------------------- hours left → weeks
// Spends rem hours after the cut-off at the planned hours per week; when the plan is over, goes on at the
// average of its last 4 worked weeks (no plan left: rate). {w:{monday:h}, finish}
function mpRunOut(rem,planW,cutoff,rate){
  var out={w:{},finish:""};if(!(rem>0.5))return out;
  var ws=Object.keys(planW||{}).filter(function(w){return w>cutoff&&planW[w]>0;}).sort(),last=ws[ws.length-1]||"";
  var tail=ws.slice(-4),r=tail.length?tail.reduce(function(s,w){return s+planW[w];},0)/tail.length:rate||0;
  var w=cutoff;
  for(var i=0;i<400&&rem>0.5;i++){
    w=addCalDays(w,7);
    var h=last&&w<=last?(planW[w]||0):r;
    if(!(h>0)){if(last&&w<=last)continue;break;}
    var x=Math.min(h,rem);out.w[w]=x;rem-=x;out.finish=w;
  }
  if(rem>0.5){var k=out.finish||addCalDays(cutoff,7);out.w[k]=(out.w[k]||0)+rem;out.finish="";}   // no pace known: no date
  return out;
}

// ---------------------------------------------------------------- the figures
function mpProd(M,meta,bRec,src){
  var t=M.tot,co=t.cutoff,rows=[],fc={},fin="",openEnd=false;
  function addW(m){Object.keys(m).forEach(function(w){fc[w]=(fc[w]||0)+m[w];});}
  var P={rows:rows,n:0,nLinked:0,nYield:0,spent:0,earned:0,spentAll:0,eac:t.eac,fc:fc,finish:"",planEnd:""};
  var restW={};M.rows.forEach(function(r){if(co&&r.week>co&&r.budget>0)restW[r.week]=r.budget;if(r.budget>0)P.planEnd=r.week;});
  M.activities.forEach(function(a){
    if(a.key==="(no activity)")return;
    P.n++;
    var lk=mpLinkOf(meta,a.name),pg=mpProgress(lk,src,co);
    var r={key:a.key,name:a.name,link:lk,pg:pg,linked:!!pg,spent:a.real,rem:0,eac:null,finish:"",method:"plan"};
    var bl=bRec?mpBudgetHours(bRec,a.name):0;
    if(lk&&_invNum(lk.bh)>0){r.bh=_invNum(lk.bh);r.bhSrc="typed";}
    else if(bl>0){r.bh=bl;r.bhSrc="budget lines";}
    else if(t.hasOrg&&a.org>0){r.bh=a.org;r.bhSrc="original plan";}
    else if(a.budget>0){r.bh=a.budget;r.bhSrc="planned hours";}
    else{r.bh=null;r.bhSrc="";}
    function spentTo(w){return Object.keys(a.weeks).reduce(function(s,k){return k<=w?s+a.weeks[k]:s;},0);}
    var pw={};Object.keys(a.planW).forEach(function(w){if(co&&w>co&&a.planW[w]>0)pw[w]=a.planW[w];});
    var remPlan=Object.keys(pw).reduce(function(s,w){return s+pw[w];},0);
    var pws=Object.keys(pw).sort();r.planEnd=pws[pws.length-1]||"";
    r.eac=a.real+remPlan;r.rem=remPlan;r.finish=r.planEnd;
    if(pg){
      P.nLinked++;
      r.target=pg.target;r.unit=pg.unit;r.asOf=pg.asOf;
      r.rateB=r.bh!==null&&pg.target>0?r.bh/pg.target:null;
      if(pg.asOf){
        r.pct=pg.pct(pg.asOf);r.qty=pg.qty(pg.asOf);r.spentAt=spentTo(pg.asOf);
        if(r.pct>=100-1e-6)r.spentAt=a.real;                               // finished: every hour counts
        if(r.pct!==null&&r.bh!==null){r.earned=r.bh*r.pct/100;r.gain=r.earned-r.spentAt;r.pf=r.spentAt>0?r.earned/r.spentAt:null;
          P.earned+=r.earned;P.spent+=r.spentAt;P.spentAll+=a.real;P.nYield++;}
        r.rateR=r.qty>0&&r.spentAt>0&&pg.target>0?r.spentAt/r.qty:null;
        if(!pg.noTrend&&pg.target>0){
          var w0=addCalDays(pg.asOf,-28),dq=r.qty-pg.qty(w0),dh=spentTo(pg.asOf)-spentTo(w0);
          r.rate4=dq>1e-9&&dh>0&&r.qty-dq>1e-9?dh/dq:null;
        }
        if(r.pct!==null&&r.spentAt>0&&r.pct>=MP_YIELD_MIN){
          r.method="yield";
          r.eac=r.pct>=100-1e-6?a.real:Math.max(a.real,r.spentAt/(r.pct/100));r.rem=r.eac-a.real;
          var wk=Object.keys(a.weeks).filter(function(w){return a.weeks[w]>0;}).sort().slice(-4);
          var run=mpRunOut(r.rem,pw,co,wk.length?wk.reduce(function(s,w){return s+a.weeks[w];},0)/wk.length:0);
          r.finish=run.finish;r.noDate=r.rem>0.5&&!run.finish;if(r.noDate)openEnd=true;
          Object.keys(pw).forEach(function(w){restW[w]=Math.max(0,(restW[w]||0)-pw[w]);});
          addW(run.w);if(run.finish>fin)fin=run.finish;
          P.eac+=r.eac-(a.real+remPlan);P.yieldAny=true;
        }else r.early=r.pct!==null&&r.pct<MP_YIELD_MIN;
      }
    }
    r.vsB=r.bh!==null&&r.eac!==null?r.bh-r.eac:null;
    rows.push(r);
  });
  Object.keys(restW).forEach(function(w){if(restW[w]>0.5){fc[w]=(fc[w]||0)+restW[w];if(w>fin)fin=w;}});
  P.finish=openEnd?"":fin;
  P.gain=P.nYield?P.earned-P.spent:null;P.pf=P.nYield&&P.spent>0?P.earned/P.spent:null;
  P.cov=t.real>0?P.spentAll/t.real*100:null;
  // Earned hours of the whole view, week by week: only when (nearly) every hour spent is on a measured WBS.
  P.earnTo="";
  if(P.nYield&&P.cov>=99){
    var ms=rows.filter(function(r){return r.earned!==undefined;});
    ms.forEach(function(r){if(r.pct<100-1e-6&&(!P.earnTo||r.asOf<P.earnTo))P.earnTo=r.asOf;});
    P.earnTo=P.earnTo||co;
    P.earnAt=function(w){return ms.reduce(function(s,r){return s+r.bh*(r.pg.pct(w)||0)/100;},0);};
  }
  return P;
}
// The ONE forecast of the manpower: where a yield is known it replaces "spent + plan" everywhere (tiles,
// man-months, months, report). t.eacPlan keeps the figure of the plan.
function mpApplyForecast(M,P){
  var t=M.tot;t.eacPlan=t.eac;t.byYield=!!(P&&P.yieldAny);
  if(!t.byYield)return;
  t.eac=P.eac;t.eacDiff=t.budget-t.eac;t.eacBgtDiff=t.hasBgt?t.bgt-t.eac:null;
}
function mpEacNote(t){return t.byYield?"at the real yield of the linked WBS, plan for the others":"spent + planned to spend";}
function mpFinTxt(w){return w?"W"+mpIsoWeek(w)+" · "+fmtDate(addCalDays(w,5)):"—";}
function mpFinDelay(a,b){return a&&b?Math.round((parseISODate(a)-parseISODate(b))/604800000):null;}
function mpDelayTxt(n){return n===null?"":n===0?"on the planned end":Math.abs(n)+" wk "+(n>0?"after":"before")+" the planned end";}

// ---------------------------------------------------------------- curve
// Weeks of the curve: those of the model, then the weeks the forecast needs beyond them.
function mpCurveRows(M,P){
  var t=M.tot,co=t.cutoff,fc=P?P.fc:{},l=M.rows.slice(),last=l.length?l[l.length-1]:null;
  if(last){
    var fw=Object.keys(fc).sort(),mx=fw[fw.length-1]||"";
    for(var w=addCalDays(last.week,7),g=0;mx&&w<=mx&&g<200;w=addCalDays(w,7),g++)
      l.push({week:w,bgt:0,budget:0,real:0,hasR:false,cumB:last.cumB,cumG:last.cumG,cumO:last.cumO,cumR:last.cumR,extra:true});
  }
  var c=t.real;
  return l.map(function(r){
    var f=null;if(co&&r.week===co)f=t.real;else if(co&&r.week>co){c+=fc[r.week]||0;f=c;}
    return {r:r,week:r.week,budget:r.budget,bgt:r.bgt,cumB:r.cumB,cumG:t.hasBgt?r.cumG:null,cumO:t.hasOrg?r.cumO:null,
      cumR:r.toDate?r.cumR:null,real:r.real,hasR:r.hasR,missing:r.missing,fcW:co&&r.week>co?fc[r.week]||0:null,cumF:P&&co?f:null,
      cumE:P&&P.earnAt&&r.week<=P.earnTo?P.earnAt(r.week):null};
  });
}
function mpCurvePrefs(){try{var o=JSON.parse(localStorage.getItem("pp_mp_curve")||"{}");return o&&typeof o==="object"?o:{};}catch(e){return {};}}
function MpCurve({M,P}){
  const [hi,setHi]=useState(null);
  const [pref,setPref]=useState(mpCurvePrefs);
  function setP(k,v){var o=Object.assign({},pref);o[k]=v;setPref(o);try{localStorage.setItem("pp_mp_curve",JSON.stringify(o));}catch(e){}}
  var t=M.tot,ws=mpCurveRows(M,P),n=ws.length,cur=_flowMonday(today());
  var nowIdx=ws.findIndex(function(w){return w.week===(t.cutoff||cur);});
  var L=62,Rm=14,T=46,B=40;
  var hStep=pref.h>=0&&pref.h<KPI_CURVE_H.length?pref.h:1,H=KPI_CURVE_H[hStep]+T;
  var zStep=pref.z>=0&&pref.z<KPI_CURVE_Z.length?pref.z:0,fit=!!pref.fit,bars=pref.bars!==false;
  var lay=useConCols(Math.max(1,n),true,nowIdx,L,Rm,KPI_CURVE_Z[zStep]),slot=lay.slot,Wp=lay.Wp;
  if(!n)return <div style={{color:"#9b968b",fontSize:12}}>No week yet.</div>;
  var hide=pref.hide||{};
  var all=[["bgt","Budget",MP_COL_BGT,2,"6 3","cumG",t.hasBgt],["org","Original plan",MP_COL_ORG,1.6,"2 3","cumO",t.hasOrg],["plan",t.hasOrg?"Planned (today)":"Planned",MP_COL_BUDGET,2.2,"","cumB",t.budget>0],
    ["earn","Earned",MP_COL_EARN,2,"","cumE",!!(P&&P.earnAt)],["real","Real",MP_COL_REAL,2.8,"","cumR",!!t.cutoff],["fc",t.byYield?"Forecast at the real yield":"Forecast (spent + plan)",MP_COL_REAL,1.8,"5 4","cumF",!!(P&&t.cutoff)]]
    .filter(function(s){return s[6];});
  var on=all.filter(function(s){return !hide[s[0]];}),has=function(k){return on.some(function(s){return s[0]===k;});};
  var a0=fit?Math.max(0,lay.i0-1):0,a1=fit?Math.min(n-1,lay.i1):n-1,vals=[];
  on.forEach(function(s){for(var i=a0;i<=a1;i++){var v=ws[i][s[5]];if(v!==null&&v!==undefined)vals.push(v);}});
  if(!vals.length)vals=[0,1];
  var vMax=Math.max.apply(null,vals),vMin=Math.min.apply(null,vals),rng;
  if(fit)rng=_conNiceRange(Math.max(0,vMin),vMin+(vMax-vMin)/1.07);
  else{var mx=_conNiceMax(Math.max(vMax,1));rng={lo:0,hi:mx,ticks:[0,.25,.5,.75,1].map(function(g){return mx*g;})};}
  var lo=rng.lo,max=rng.hi,x=function(i){return (i+1)*slot;},y=function(v){return T+(H-T-B)*(1-(v-lo)/(max-lo));};
  var cBot=H-B,BH=bars?Math.round((H-T)*0.36):0,bTop=cBot+(bars?16:0),bBot=bTop+BH,Ht=bBot+B,bMax=1;
  for(var q=a0;q<=a1;q++)bMax=Math.max(bMax,ws[q].budget||0,ws[q].real||0,ws[q].fcW||0);
  bMax=_conNiceMax(bMax);
  var yb=function(v){return bBot-(BH-12)*Math.max(0,Math.min(v,bMax))/bMax;},bw=Math.max(1.5,Math.min(20,slot>8?(slot-8)/2:slot*0.4));
  var top=M.companies.filter(function(c){return c.real>0;}).slice(0,MP_TOP),keys=top.map(function(c){return c.key;}),others=M.companies.filter(function(c){return c.real>0;}).length>MP_TOP;
  var every=Math.max(1,Math.ceil(46/slot)),ci=ws.findIndex(function(w){return w.week===t.cutoff;}),anchor=ci>=0?ci:0;
  function line(s){
    var segs=[],cu=s[0]==="fc"?[]:["0,"+y(Math.max(lo,0))];
    ws.forEach(function(w,i){var v=w[s[5]];if(v===null||v===undefined){if(cu.length)segs.push(cu);cu=[];}else cu.push(x(i)+","+y(v));});if(cu.length)segs.push(cu);
    return segs.map(function(g,k){return g.length>1?<polyline key={s[0]+k} points={g.join(" ")} fill="none" stroke={s[2]} strokeWidth={s[3]} strokeDasharray={s[4]} strokeLinejoin="round"/>:null;});
  }
  function lab(v,i,above,col,bold){
    if((i-anchor)%every!==0||v===null||v===undefined||v<lo||v>max)return null;
    var yy=y(v)+(above?-7:14),tx=invFmt(v,0);if(yy>cBot-2)yy=y(v)-7;if(yy<T-2)yy=y(v)+14;
    return <text x={Math.max(x(i)-3,tx.length*5.6+2)} y={yy} fontSize="9.5" textAnchor="end" fill={col} fontWeight={bold?700:600} stroke="#fff" strokeWidth="3" paintOrder="stroke">{tx}</text>;
  }
  function mark(wk,txt,col,row,dash){
    var k=ws.findIndex(function(w){return w.week===wk;});if(k<0)return null;
    var px=x(k),e=px>txt.length*5.6+8;
    return <g><line x1={px} x2={px} y1={14+row*13} y2={cBot} stroke={col} strokeWidth="1.2" strokeDasharray={dash}/>
      <text x={e?px-4:px+4} y={12+row*13} fontSize="10" fontWeight="700" textAnchor={e?"end":"start"} fill={col} stroke="#fff" strokeWidth="4" paintOrder="stroke">{txt}</text></g>;
  }
  var refK=has("plan")?"cumB":has("bgt")?"cumG":null,refCol=refK==="cumB"?MP_COL_BUDGET:MP_COL_BGT;
  var sf={months:ws.map(function(w){return w.week;}),week:true,nowIdx:nowIdx},bt={padding:"1px 7px",fontSize:11,minWidth:0},hw=hi===null?null:ws[hi];
  var dl=P?mpFinDelay(P.finish,P.planEnd):null;
  return <div className="sched-noprint">
    <div style={{display:"flex",gap:6,flexWrap:"wrap",fontSize:11.5,color:"#555",alignItems:"center"}}>
      {all.map(function(s){var off=!!hide[s[0]];return <button key={s[0]} type="button" title={off?"Show this line":"Hide this line"} onClick={function(){var h=Object.assign({},hide);h[s[0]]=!off;setP("hide",h);}}
        style={{background:"none",border:"none",cursor:"pointer",fontFamily:"inherit",fontSize:11.5,color:"#555",opacity:off?.4:1,padding:"1px 4px",textDecoration:off?"line-through":"none"}}>
        <svg width="22" height="8"><line x1="0" x2="22" y1="4" y2="4" stroke={s[2]} strokeWidth={s[3]} strokeDasharray={s[4]}/></svg> {s[1]}</button>;})}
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
      {["S","M","L"].map(function(s,k){return <button key={s} className={"fchip"+(hStep===k?" on":"")} style={bt} onClick={function(){setP("h",k);}}>{s}</button>;})}
      <button className={"fchip"+(bars?" on":"")} style={Object.assign({},bt,{marginLeft:10})} onClick={function(){setP("bars",!bars);}}>Hours per week</button>
    </div>
    <div ref={lay.boxRef} style={{position:"relative",display:"flex"}}>
      <svg width={L} height={Ht} style={{flex:"0 0 auto",display:"block"}}>
        {rng.ticks.map(function(g){return <text key={g} x={L-6} y={y(g)+3} fontSize="10" textAnchor="end" fill="#888">{invFmt(g,0)}</text>;})}
        {lo>0&&<text x={L-6} y={cBot+12} fontSize="9" textAnchor="end" fill="#b35c00">not from 0</text>}
        <text x={2} y={12} fontSize="10" fill="#888">hours</text>
        {bars&&<g><text x={L-6} y={yb(bMax)+3} fontSize="10" textAnchor="end" fill="#888">{invFmt(bMax,0)}</text><text x={L-6} y={bBot} fontSize="10" textAnchor="end" fill="#888">0</text>
          <text x={4} y={bTop+BH/2+3} fontSize="9.5" fill="#666" fontWeight="600" textAnchor="middle" transform={"rotate(-90 9 "+(bTop+BH/2)+")"}>per week</text></g>}
      </svg>
      <div ref={lay.scRef} style={{overflowX:"auto",overflowY:"hidden",flex:"1 1 auto",position:"relative"}}>
        <div style={{position:"relative",width:Wp}}>
        <svg width={Wp} height={Ht} style={{display:"block"}} onMouseLeave={function(){setHi(null);}}>
          <defs><clipPath id="mpclip"><rect x={0} y={T-6} width={Wp} height={cBot-T+10}/></clipPath></defs>
          {ws.map(function(w,i){return <ConColFrame key={w.week} s={sf} i={i} slot={slot} top={T-4} base={bBot} H={Ht}/>;})}
          <line x1={n*slot} x2={n*slot} y1={T-4} y2={bBot} stroke="#e6e2d8"/><line x1={0} x2={n*slot} y1={bBot+18} y2={bBot+18} stroke="#e6e2d8"/>
          {rng.ticks.map(function(g,k){return <line key={g} x1={0} x2={n*slot} y1={y(g)} y2={y(g)} stroke={k===0?"#bbb":"#eee"}/>;})}
          {bars&&<g>
            {ws.map(function(w,i){
              var cx=i*slot+slot/2,acc=0,by={};
              if(w.hasR)((w.r.entry&&w.r.entry.real)||[]).forEach(function(z){var k=mpCompanyKey(z.company)||"(no company)";k=keys.indexOf(k)>=0?k:"__o";by[k]=(by[k]||0)+_invNum(z.hours);});
              return <g key={w.week}>
                {w.budget>0&&<rect x={cx-bw-1} y={yb(w.budget)} width={bw} height={bBot-yb(w.budget)} fill={MP_COL_BUDGET} opacity=".7"/>}
                {keys.concat(["__o"]).map(function(k,c){var h=by[k]||0;if(!h)return null;var y1=yb(acc+h),hh=yb(acc)-y1;acc+=h;return <rect key={k} x={cx+1} y={y1} width={bw} height={Math.max(.5,hh)} fill={k==="__o"?"#b9b4a8":MP_COMPANY_COLS[c%MP_COMPANY_COLS.length]}/>;})}
                {w.fcW>0&&has("fc")&&<rect x={cx+1} y={yb(w.fcW)} width={bw} height={bBot-yb(w.fcW)} fill={MP_COL_REAL} opacity=".28"/>}
              </g>;})}
            <line x1={0} x2={n*slot} y1={bBot} y2={bBot} stroke="#bbb"/>
          </g>}
          {has("fc")&&P.finish&&mark(P.finish,"Forecast end "+mpFinTxt(P.finish)+(dl?" · "+Math.abs(dl)+" wk "+(dl>0?"late":"early"):""),dl>0?"#b3302a":"#1e6b3a",0,"5 3")}
          {has("plan")&&P&&P.planEnd&&mark(P.planEnd,"Planned end "+mpFinTxt(P.planEnd),"#7a611d",1,"4 3")}
          {t.cutoff&&mark(t.cutoff,"Cut-off W"+mpIsoWeek(t.cutoff),"#14171c",2,"3 3")}
          <g clipPath="url(#mpclip)">
            {on.map(line)}
            {ws.map(function(w,i){
              var a=refK?w[refK]:null,r=has("real")&&!w.missing?w.cumR:null,up=r===null||a===null||a>=r;
              return <g key={w.week}>
                {r!==null&&slot>=8&&<circle cx={x(i)} cy={y(r)} r="2.6" fill={MP_COL_REAL}/>}
                {a!==null&&lab(a,i,up,refCol)}{r!==null&&lab(r,i,!up,MP_COL_REAL,i===ci)}
              </g>;})}
          </g>
          {ws.map(function(w,i){return w.missing?<circle key={"m"+i} cx={i*slot+slot/2} cy={cBot-6} r="3.5" fill="#fff" stroke="#b35c00" strokeWidth="1.6"/>:null;})}
          {hi!==null&&hi<n&&<line x1={x(hi)} x2={x(hi)} y1={T-4} y2={bBot} stroke="#888"/>}
          {ws.map(function(w,i){return <rect key={w.week} x={i*slot} y={T-4} width={slot} height={bBot-T+4} fill="transparent" onMouseEnter={function(){setHi(i);}}/>;})}
        </svg>
        {hw&&<div style={{position:"absolute",top:6,left:x(hi),transform:x(hi)>Wp/2?"translateX(calc(-100% - 12px))":"translateX(12px)",background:"#fff",border:"1px solid #ddd",borderRadius:8,padding:"6px 10px",fontSize:12,pointerEvents:"none",boxShadow:"0 2px 8px rgba(0,0,0,.08)",whiteSpace:"nowrap",zIndex:2}}>
          <b>{mpWeekLabel(hw.week)}</b> <span style={{color:"#888"}}>— cumulative (this week)</span>
          {on.map(function(s){var v=hw[s[5]];if(v===null||v===undefined||(s[0]==="fc"&&hw.fcW===null))return null;
            var wk=s[0]==="bgt"?hw.bgt:s[0]==="plan"?hw.budget:s[0]==="real"?hw.real:s[0]==="fc"?hw.fcW:null;
            return <div key={s[0]}><span style={{color:s[2]}}>●</span> {s[1]}: <b>{invFmt(v,0)}</b> h{wk!==null?<span style={{color:"#888"}}> (+{invFmt(wk,0)})</span>:null}</div>;})}
          {hw.missing&&<div style={{color:"#b35c00"}}>real hours not entered</div>}
          {hw.hasR&&((hw.r.entry&&hw.r.entry.note)||"")&&<div style={{color:"#666",maxWidth:260,whiteSpace:"normal"}}>{hw.r.entry.note}</div>}
        </div>}
        </div>
      </div>
    </div>
    {bars&&<div style={{display:"flex",gap:12,flexWrap:"wrap",fontSize:11,color:"#6f6b62",marginTop:4}}>
      <span>Hours per week:</span>
      {[[MP_COL_BUDGET,"Planned"]].concat(top.map(function(c,k){return [MP_COMPANY_COLS[k%MP_COMPANY_COLS.length],c.name];}),others?[["#b9b4a8","Others"]]:[]).map(function(c,i){
        return <span key={i} style={{display:"flex",alignItems:"center",gap:4}}><span style={{width:10,height:10,borderRadius:2,background:c[0]}}/>{c[1]}</span>;})}
      {P&&t.cutoff&&<span style={{display:"flex",alignItems:"center",gap:4}}><span style={{width:10,height:10,borderRadius:2,background:MP_COL_REAL,opacity:.28}}/>Forecast</span>}
    </div>}
    {P&&P.nYield>0&&!P.earnAt&&<div style={{fontSize:11,color:"#9b968b",marginTop:4}}>The “Earned” line appears when every WBS with hours is linked to its progress, or when the view is filtered on one linked WBS.</div>}
  </div>;
}

// ---------------------------------------------------------------- productivity tab
function MpProductivity({M,P,src,meta,saveMeta,can,isAdmin,onPick}){
  const [ed,setEd]=useState(null);
  var t=M.tot,R={textAlign:"right",fontFamily:"var(--font-mono)"},S={fontSize:10.5,color:"#888",fontWeight:400,fontFamily:"var(--font-sans,inherit)"};
  if(!P)return <div className="empty"><div className="empty-txt">The progress is known per WBS, not per activity of the imported file: clear that filter to see the productivity.</div></div>;
  var rows=P.rows.slice().sort(function(a,b){var x=a.gain===undefined?null:a.gain,y=b.gain===undefined?null:b.gain;
    if(x===null&&y===null)return b.spent-a.spent;if(x===null)return 1;if(y===null)return -1;return x-y;});
  return <div>
    {!P.nLinked&&<div style={{fontSize:12.5,background:"#eef4fb",border:"1px solid #cfe0f3",borderRadius:8,padding:"8px 12px",marginBottom:12}}>
      <b>Link each WBS to the work it produces</b> (a KPI, the concrete poured, the steel, or a % typed by hand). The app then gives the hours per m², m³ or t, the hours gained or lost, and a forecast at the real yield.{can?" Click a line to start.":""}</div>}
    <div className="card" style={{padding:0,overflowX:"auto"}}>
      <table className="tbl tbl-cards" style={{fontSize:12,margin:0}}>
        <thead><tr><th>WBS</th><th>Measured by</th><th style={{textAlign:"right"}}>Budget h</th><th style={{textAlign:"right"}}>Progress</th><th style={{textAlign:"right"}}>Spent h</th>
          <th style={{textAlign:"right"}} title="Budget hours × progress %">Earned h</th><th style={{textAlign:"right"}} title="Earned − spent (< 0 = more hours spent than the work done is worth)">Gain (+) / loss (−)</th>
          <th style={{textAlign:"right"}} title="Hours spent ÷ quantity done, against the budget">h per unit</th><th style={{textAlign:"right"}} title="Spent ÷ progress %; spent + plan when nothing is measured yet">Forecast h</th><th style={{textAlign:"right"}} title="With the planned head count">Finish</th></tr></thead>
        <tbody>{rows.map(function(r){
          var lk=r.link,dl=mpFinDelay(r.finish,r.planEnd),old=r.asOf&&r.pct<100&&r.asOf<t.cutoff;
          return <tr key={r.key} onClick={can?function(){setEd(r);}:undefined} style={{cursor:can?"pointer":"default"}} title={can?"Click to choose what measures its progress":""}>
            <td className="card-main" style={{fontWeight:600,minWidth:140}}>{r.name}{onPick&&<button className="btn btn-sm" style={{padding:"0 6px",fontSize:10,marginLeft:6}} title="Filter the whole manpower view on it" onClick={function(e){e.stopPropagation();onPick("wbs",r.name);}}>⚲ filter</button>}</td>
            <td data-l="Measured by" style={{minWidth:130}}>{r.pg?<>{MP_SRC[lk.src]}{lk.src!=="pct"&&(lk.refs||[]).length>1?" × "+lk.refs.length:""}
              {r.asOf&&<div style={Object.assign({},S,old?{color:"#b35c00"}:{})}>{r.pg.note||"to W"+mpIsoWeek(r.asOf)}</div>}{r.pg.warn&&<div style={Object.assign({},S,{color:"#b35c00"})}>⚠ {r.pg.warn}</div>}</>:<span style={{color:can?"var(--blue)":"#999"}}>{can?"＋ link":"not linked"}</span>}</td>
            <td data-l="Budget h" style={R}>{r.bh===null?"—":invFmt(r.bh,0)}<div style={S}>{r.bhSrc}</div></td>
            <td data-l="Progress" style={R}>{r.pct===undefined||r.pct===null?"—":<b>{invFmt(r.pct,0)} %</b>}{r.pct!==undefined&&r.target>0&&<div style={S}>{mpFmtU(r.qty)} / {mpFmtU(r.target)} {r.unit}</div>}</td>
            <td data-l="Spent h" style={Object.assign({},R,{color:MP_COL_REAL,fontWeight:700})}>{invFmt(r.spent,0)}{old&&Math.abs(r.spent-r.spentAt)>=.5&&<div style={S} title="Hours at the last known progress: the only ones compared">{invFmt(r.spentAt,0)} to W{mpIsoWeek(r.asOf)}</div>}</td>
            <td data-l="Earned h" style={Object.assign({},R,{color:MP_COL_EARN})}>{r.earned===undefined?"—":invFmt(r.earned,0)}</td>
            <td data-l="Gain / loss" style={Object.assign({},R,{fontWeight:700,color:r.gain===undefined?"#ccc":mpVarCol(r.gain)})}>{r.gain===undefined?"—":mpSigned(r.gain)}{r.gain!==undefined&&r.earned>0&&<div style={Object.assign({},S,{color:"inherit"})}>{(r.gain>0?"+":"")+invFmt(r.gain/r.earned*100,0)} %</div>}</td>
            <td data-l="h per unit" style={R}>{r.rateR?<b style={{color:r.rateB?mpVarCol(Math.abs(r.rateB-r.rateR)<.005*r.rateB?0:r.rateB>r.rateR?1:-1):undefined}}>{mpFmtU(r.rateR)}</b>:"—"}{r.unit&&(r.rateR||r.rateB)?<span style={S}> h/{r.unit}</span>:null}
              {r.rateB&&<div style={S}>budget {mpFmtU(r.rateB)}</div>}{r.rate4&&<div style={S} title="Same figure on the last 4 weeks">4 wk {mpFmtU(r.rate4)}</div>}</td>
            <td data-l="Forecast h" style={Object.assign({},R,{whiteSpace:"nowrap"})}><b>{invFmt(r.eac,0)}</b>{r.vsB!==null&&<div style={Object.assign({},S,{color:mpVarCol(r.vsB)})}>{mpSigned(r.vsB)} vs budget</div>}<div style={S}>{r.method==="yield"?"real yield":r.early?"plan (under "+MP_YIELD_MIN+" %)":"plan"}</div></td>
            <td data-l="Finish" style={Object.assign({},R,{whiteSpace:"nowrap"})}>{r.rem<=.5?(r.pct>=100?"✓ done":"—"):r.finish?mpFinTxt(r.finish):r.noDate?<span style={{color:"#b35c00"}}>no plan</span>:"—"}{r.method==="yield"&&r.rem>.5&&dl!==null&&dl!==0&&<div style={Object.assign({},S,{color:dl>0?"#b3302a":"#1e6b3a"})}>{Math.abs(dl)} wk {dl>0?"after":"before"} the plan</div>}</td>
          </tr>;})}
          {P.nYield>0&&<tr style={{background:"#fffaf0",fontWeight:700}}><td className="card-main">Measured WBS</td><td>{P.nYield} of {P.n}</td><td/><td/><td style={R}>{invFmt(P.spent,0)}</td><td style={R}>{invFmt(P.earned,0)}</td>
            <td style={Object.assign({},R,{color:mpVarCol(P.gain)})}>{mpSigned(P.gain)}</td><td/><td/><td/></tr>}
        </tbody>
      </table>
      <div style={{fontSize:11,color:"#9b968b",padding:"8px 12px"}}>Earned = budget hours × progress. Gain / loss = earned − spent, compared at the last week the progress is known. Forecast = spent ÷ progress: the yield so far goes on (from {MP_YIELD_MIN} % of progress). Finish = the hours left at the planned head count.</div>
    </div>
    {ed&&<MpLinkEditor r={ed} src={src} cutoff={t.cutoff} meta={meta} saveMeta={saveMeta} isAdmin={isAdmin} onClose={function(){setEd(null);}}/>}
  </div>;
}

function MpLinkEditor({r,src,cutoff,meta,saveMeta,isAdmin,onClose}){
  const [d,setD]=useState(function(){return Object.assign({src:"kpi",refs:[],pctBy:{},qty:"",unit:"",bh:""},r.link||{});});
  const [q,setQ]=useState("");
  function set(k,v){setD(function(o){var n=Object.assign({},o);n[k]=v;return n;});}
  var num=function(v){var s=String(v===undefined||v===null?"":v).trim();if(!s)return null;var n=_stParseNum(s);return isFinite(n)?n:NaN;};
  // items of the source, those sharing a word with the WBS name first
  var words=mpActKey(r.name).split(" ").filter(function(w){return w.length>3;});
  var items=(d.src==="kpi"?(src.kpis||[]).map(function(k){return {id:k.id,n:k.name||"(no name)",z:k.zone||"",s:mpFmtU(Number(k.totalTarget)||0)+" "+(k.unit||""),u:k.unit||""};})
    :d.src==="con"?conSortWbs(src.conWbs||[]).map(function(w){var dw=_stSum(w.dwg);return {id:w.id,n:conWbsLabel(w),z:w.zone||"",s:mpFmtU(dw>0?dw:_stSum(w.theo))+" m³"};})
    :d.src==="steel"?(src.steelWbs||[]).map(function(w){return {id:w.id,n:(w.code?w.code+" — ":"")+(w.description||""),z:w.zone||"",s:mpFmtU(steelWbsKg(w)/1000)+" t"};}):[])
    .map(function(x,i){var k=mpActKey(x.n);x.hit=words.some(function(w){return k.indexOf(w)>=0;});x.i=i;x.on=d.refs.indexOf(x.id)>=0;return x;});
  var qk=mpActKey(q),list=items.filter(function(x){return x.on||!qk||mpActKey(x.n+" "+x.z).indexOf(qk)>=0;}).sort(function(a,b){return (b.hit-a.hit)||a.i-b.i;});
  function pickSrc(s){if(s!==d.src)setD(function(o){return Object.assign({},o,{src:s,refs:r.link&&r.link.src===s?r.link.refs||[]:[]});});}
  function tog(id){set("refs",d.refs.indexOf(id)>=0?d.refs.filter(function(x){return x!==id;}):d.refs.concat([id]));}
  var pb={};Object.keys(d.pctBy||{}).forEach(function(w){var v=num(d.pctBy[w]);if(v!==null&&isFinite(v))pb[w]=v;});
  var pv=d.src&&(d.src==="pct"||d.refs.length)?mpProgress(Object.assign({},d,{pctBy:pb,qty:num(d.qty)||0}),src,cutoff):null;
  var units={};if(d.src==="kpi")items.forEach(function(x){if(x.on)units[mpActKey(x.u)||x.u]=x.u||"(no unit)";});
  var mixed=Object.keys(units).length>1;
  var wks=[];if(cutoff)for(var i=0;i<6;i++)wks.push(addCalDays(cutoff,-7*i));
  Object.keys(d.pctBy||{}).forEach(function(w){if(wks.indexOf(w)<0)wks.push(w);});wks.sort().reverse();
  function write(rec){
    var id="prod_"+r.key,cur=meta.find(function(m){return m===r.link||(m&&m.id===id);});
    if(!rec)saveMeta(meta.filter(function(m){return m!==cur;}));
    else saveMeta(cur?meta.map(function(m){return m===cur?Object.assign(rec,{id:cur.id}):m;}):[Object.assign(rec,{id:id})].concat(meta));
    onClose();
  }
  function save(){
    if(blockIfReadOnly())return;
    if(mixed){safeAlert("The KPIs chosen have different units ("+Object.keys(units).map(function(k){return units[k];}).join(", ")+"): their quantities cannot be added. Keep one unit.");return;}
    if(d.src!=="pct"&&!d.refs.length){safeAlert("Tick at least one line, or use “Remove the link”.");return;}
    var bad=Object.keys(d.pctBy||{}).some(function(w){var v=num(d.pctBy[w]);return v!==null&&!(v>=0&&v<=100);});
    if(d.src==="pct"&&bad){safeAlert("A progress is a number from 0 to 100.");return;}
    var qty=num(d.qty),bh=num(d.bh);
    if((qty!==null&&!(qty>=0))||(bh!==null&&!(bh>=0))){safeAlert("Type a number, or leave it empty.");return;}
    var rec={kind:"prod",wbs:r.name,src:d.src,refs:d.src==="pct"?[]:d.refs,by:window._currentUser?window._currentUser.name:"",at:today()};
    if(Object.keys(pb).length)rec.pctBy=pb;
    if(qty)rec.qty=qty;if(String(d.unit||"").trim())rec.unit=String(d.unit).trim();
    if(bh)rec.bh=bh;
    write(rec);
  }
  function remove(){if(blockIfReadOnly())return;if(safeConfirm("Remove the link of “"+r.name+"”?\nIts forecast goes back to spent + plan."+(Object.keys(pb).length?"\nThe % typed by hand are deleted.":"")))write(null);}
  var inp={padding:"4px 6px",textAlign:"right",width:90};
  return <InvModal title={"Progress of “"+r.name+"”"} width={720} onClose={onClose} footer={<React.Fragment>
    {r.link&&<button className="btn" style={{marginRight:"auto"}} onClick={remove}>Remove the link</button>}
    <button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-pri" onClick={save}>Save</button></React.Fragment>}>
    <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",marginBottom:10}}><span style={{fontSize:12,color:"#666"}}>Measured by</span>
      {[["kpi","KPI of a zone"],["con","Concrete poured"],["steel","Steel fixed"],["pct","% typed by hand"]].map(function(s){return <button key={s[0]} className={"fchip"+(d.src===s[0]?" on":"")} onClick={function(){pickSrc(s[0]);}}>{s[1]}</button>;})}</div>
    {d.src!=="pct"&&<>
      <input type="text" value={q} onChange={function(e){setQ(e.target.value);}} placeholder="Search…" style={{width:"100%",padding:"6px 8px",marginBottom:6}}/>
      <div style={{maxHeight:260,overflowY:"auto",border:"1px solid var(--rule)",borderRadius:8}}>
        {!list.length&&<div style={{padding:12,fontSize:12,color:"#999"}}>Nothing found.</div>}
        {list.map(function(x){return <label key={x.id} style={{display:"flex",gap:8,alignItems:"center",padding:"6px 10px",borderBottom:"1px solid #f0ede6",cursor:"pointer",fontSize:12.5,background:x.on?"var(--gold-soft)":undefined,textTransform:"none",letterSpacing:"normal",margin:0}}>
          <input type="checkbox" checked={x.on} onChange={function(){tog(x.id);}} style={{width:15,height:15}}/><span style={{flex:1}}>{x.n}</span><span style={{color:"#888"}}>{x.z}</span><span style={{fontFamily:"var(--font-mono)",minWidth:90,textAlign:"right"}}>{x.s}</span></label>;})}
      </div>
      <div style={{fontSize:11,color:"#888",marginTop:4}}>Several lines may be ticked: their quantities are added. The same line may measure several WBS (e.g. formwork and rebar crews on the same concrete).</div></>}
    {d.src==="pct"&&<>
      <div style={{display:"flex",gap:14,flexWrap:"wrap",marginBottom:10,fontSize:12.5,alignItems:"center"}}>
        <span>Total quantity <input type="text" inputMode="decimal" value={d.qty||""} onChange={function(e){set("qty",e.target.value);}} placeholder="optional" style={inp}/></span>
        <span>Unit <input type="text" value={d.unit||""} onChange={function(e){set("unit",e.target.value);}} placeholder="m², m…" style={Object.assign({},inp,{width:70,textAlign:"left"})}/></span></div>
      <table className="tbl" style={{fontSize:12.5,width:"auto"}}><thead><tr><th>End of the week</th><th style={{textAlign:"right"}}>Total progress %</th></tr></thead>
        <tbody>{wks.map(function(w){return <tr key={w}><td>{mpWeekLabel(w)}</td><td><input type="text" inputMode="decimal" value={(d.pctBy||{})[w]===undefined?"":d.pctBy[w]} placeholder="–" style={inp}
          onChange={function(e){var v=e.target.value,m=Object.assign({},d.pctBy);if(v.trim()==="")delete m[w];else m[w]=v;set("pctBy",m);}}/></td></tr>;})}</tbody></table>
      {!wks.length&&<div style={{fontSize:12,color:"#b35c00"}}>Enter real hours first: the progress is typed per week of hours.</div>}</>}
    <div style={{marginTop:12,fontSize:12.5}}>Budget hours of this WBS {isAdmin?<input type="text" inputMode="decimal" value={d.bh||""} onChange={function(e){set("bh",e.target.value);}} placeholder={r.bh!==null&&r.bhSrc!=="typed"?String(Math.round(r.bh)):"auto"} style={inp}/>:<b>{r.bh===null?"—":invFmt(r.bh,0)}</b>}
      <span style={{color:"#888",fontSize:11}}> {isAdmin?"empty = its budget lines, else its original plan, else its plan":"set by the admin"}</span></div>
    <div style={{marginTop:12,background:"#f3f8f4",border:"1px solid #d5e8db",borderRadius:8,padding:"8px 12px",fontSize:12.5}}>
      {mixed?<span style={{color:"#b3302a"}}>These KPIs have different units: keep one unit.</span>:!pv?<span style={{color:"#888"}}>{cutoff?"Tick what this WBS produces.":"No real hours yet."}</span>
        :pv.asOf&&pv.pct(pv.asOf)!==null?<span>Progress at W{mpIsoWeek(pv.asOf)}: <b>{invFmt(pv.pct(pv.asOf),1)} %</b>{pv.target>0?<> · {mpFmtU(pv.qty(pv.asOf))} of {mpFmtU(pv.target)} {pv.unit}</>:null}{pv.note?" · "+pv.note:""}</span>:null}
      {!mixed&&pv&&pv.warn&&<div style={{color:"#b35c00"}}>⚠ {pv.warn}</div>}</div>
  </InvModal>;
}

// ---------------------------------------------------------------- report
function mpReportProd(P){
  if(!P||!P.nLinked)return "";
  var h=function(v){return v===null||v===undefined?"—":invFmt(v,0);},c=function(v){return v===null||v===undefined?"":' style="color:'+mpVarCol(v)+';font-weight:600"';};
  return '<h2>Productivity</h2><div class="sub">Earned = budget hours × progress · gain / loss = earned − spent at the last known progress · forecast at the real yield where it is measured.</div>'+
    '<table><thead><tr><th>WBS</th><th style="text-align:left">Measured by</th><th>Budget h</th><th>Progress</th><th>Quantity</th><th>Spent h</th><th>Earned h</th><th>Gain / loss</th><th>h/unit budget</th><th>h/unit real</th><th>Forecast h</th><th>Finish</th></tr></thead><tbody>'+
    P.rows.filter(function(r){return r.linked;}).map(function(r){return '<tr><td>'+esc(r.name)+'</td><td style="text-align:left">'+MP_SRC[r.link.src]+(r.asOf?' · W'+mpIsoWeek(r.asOf):'')+'</td><td>'+h(r.bh)+'</td><td>'+(r.pct===undefined||r.pct===null?"—":invFmt(r.pct,0)+" %")+'</td><td>'+(r.target>0&&r.qty!==undefined?mpFmtU(r.qty)+" / "+mpFmtU(r.target)+" "+esc(r.unit):"—")+'</td><td>'+h(r.asOf?r.spentAt:r.spent)+'</td><td>'+h(r.earned)+'</td><td'+c(r.gain)+'>'+(r.gain===undefined?"—":mpSigned(r.gain))+'</td><td>'+mpFmtU(r.rateB)+'</td><td>'+mpFmtU(r.rateR)+'</td><td>'+h(r.eac)+(r.method==="yield"?"":" (plan)")+'</td><td>'+(r.rem<=.5?(r.pct>=100?"done":"—"):mpFinTxt(r.finish))+'</td></tr>';}).join("")+
    (P.nYield?'<tr class="tot"><td>Measured WBS</td><td style="text-align:left">'+P.nYield+' of '+P.n+'</td><td></td><td></td><td></td><td>'+h(P.spent)+'</td><td>'+h(P.earned)+'</td><td'+c(P.gain)+'>'+mpSigned(P.gain)+'</td><td></td><td></td><td></td><td></td></tr>':'')+'</tbody></table>';
}

// Autopilot: follow each trail in 4-Low with lockers; report progress.
// On the Trail Park's crawls (trail.ways, src/maps/trailpark.js: clear ways through the boulder fields,
// every one at the trail's rating, not marked in game) it drives one way, WAY=0 (default), 1 or 2,
// picking its way round the tall boulders (crux kind 'block' / 'edge') and over everything else (crawl
// rocks, notches, kickers, ledges, embedded rock). On maps whose trails publish marked lines
// (trail.lines: the jungle and desert wide crawls) it drives LINE=easy (default), hard or extreme.
// Pace: 4-Low first gear, throttle eased up below 0.3 m/s and backed off above 1.6 m/s, held up on
// climbs. Stuck for RETRY s (20): it backs up and tries the next way; STUCK s (150) without progress
// ends the run. A run is done 8 m from the trail's end (the far gate).
// usage: [WAY=0|1|2] [LINE=easy|hard|extreme] node test/trails.mjs [ids] [secs] [diff] [trail name filter]
import RAPIER from '@dimforge/rapier3d-compat';
import { generateRocks, generateTrees, buildTerrainPhysics, heightAt, TRAILS, pathPoint } from '../src/terrain.js';
import { ALL_VEHICLES } from '../src/specs.js';
import { Vehicle } from '../src/vehicle.js';
await RAPIER.init();
const H=1/200;
const LINE=(process.env.LINE||'easy').toLowerCase(), WAY=+(process.env.WAY||0);
const world=new RAPIER.World({x:0,y:-9.81,z:0}); world.timestep=H; world.numSolverIterations=8;
const rocks=generateRocks();
for (const r of rocks){ let m=0; for(let i=0;i<r.pts.length;i+=3) m=Math.max(m,Math.hypot(r.pts[i],r.pts[i+2])); r.rad=m; let ym=-1e9; for(let i=1;i<r.pts.length;i+=3) ym=Math.max(ym,r.pts[i]); r.top=r.y+ym; r.topH=r.top-heightAt(r.x,r.z); }
// (embedded rocks are low crawl-over relief: driven over, not around; so are low rocks and the packed crawl-overs)
// (Trail Park: only its tall boulders, tagged by kind; elsewhere anything over 0.33 m that isn't a ledge)
const avoid=rocks.filter(r=>r.crux?.kind==='block'||r.crux?.kind==='edge'||(!r.crux?.trail&&!r.ledge&&!r.embed&&r.crux?.kind!=='over'&&!(r.topH<0.33)));
const lineOf=(t,s)=>t.wayAt?t.wayAt(WAY,s):t.lineAt?t.lineAt(LINE,s):0;
globalThis.lineOf0=lineOf;
function pickLine(t,s,spec,lineOf=globalThis.lineOf0){ // lateral offset with most clearance from boulders over the next 8 m, near the marked line
  const L=lineOf(t,s), hw=(t.corridor?Math.min(...[0,4,8].map(q=>widthOf(t,s+q))):t.width)/2, span=t.scout?0.4:t.wayAt?1.0:t.corridor?1.6:hw;
  let bestO=L,bestC=-1e9;
  for(let o=Math.max(-hw+0.6,L-span);o<=Math.min(hw-0.6,L+span)+1e-6;o+=0.25){ let c=1e9;
    for(let q=s;q<s+8;q+=1){ const p=pathPoint(t,q); const lq=lineOf(t,q)-L; const x=p.x-p.tz*(o+lq), z=p.z+p.tx*(o+lq);
      for(const r of avoid){ if(Math.abs(r.x-x)>5||Math.abs(r.z-z)>5) continue; const d=Math.hypot(r.x-x,r.z-z)-r.rad-spec.track/2; if(d<c) c=d; } }
    c = Math.min(c, 2.5) - Math.abs(o-L)*(t.corridor?0.15:0.05); if(c>bestC){bestC=c;bestO=o;} } // past 2.5 m of room, stay on the line
  return bestO-L; }
function widthOf(t,s){ const P=t.pts; if(P[0].w===undefined) return t.width; const i=Math.max(0,Math.min(P.length-1,P.findIndex(p=>p.s>=s))); return P[i<0?P.length-1:i].w; }
const terrain=buildTerrainPhysics(RAPIER, world, rocks, generateTrees());
const ids=(process.argv[2]||'lc70,taco,wrx').split(',');
const secs=+(process.argv[3]||120);
for (const id of ids) {
  const spec=ALL_VEHICLES.find(v=>v.id===id); const res=[];
  for (const t of TRAILS.filter(t=>(!process.argv[4]||process.argv[4]==='all'||t.diff===process.argv[4]) && (!process.argv[5]||t.name.toLowerCase().includes(process.argv[5].toLowerCase())) && t.graded!==false)) { // (the desert's dune route runs in test/desert.mjs)
    const p0=pathPoint(t,4);
    const car=new Vehicle(RAPIER, world, spec, terrain, {x:p0.x,y:heightAt(p0.x,p0.z)+spec.tire.radius-spec.axleY+0.5,z:p0.z}, Math.atan2(-p0.tx,-p0.tz));
    car.airedDown=true; const d=car.dt; d.range=spec.ranges.low?'low':'high'; d.gear=1; d.lockF=spec.lockers.front; d.lockR=true;
    const inp={throttle:0,brake:0,steer:0}; let s=4, stuckT=0, best=4, flips=0, tries=0, rec=0, lastRec=-1e9, way=WAY, doneT=null;
    // a driver who doesn't stop at the first rock that holds him: after RETRY s (default 20) without
    // progress it stops, backs up 3 s, and tries the next clear way (Trail Park) or a line 0.8 m to
    // one side (elsewhere); STUCK s (default 150) without progress ends the run as stuck
    const RETRY=+(process.env.RETRY||20);
    const lineNow=(t,q)=>t.wayAt?t.wayAt(way,q):lineOf(t,q);
    let el=0;
    for (let i=0;i<secs/H;i++){ el=i*H;
      if (i%20===0){
        const p=car.chassis.translation();
        // nearest s
        let bs=s, bd=1e9; for (let q=Math.max(0,s-10); q<Math.min(t.length,s+20); q+=0.5){ const pp=pathPoint(t,q); const dd=Math.hypot(pp.x-p.x,pp.z-p.z); if(dd<bd){bd=dd;bs=q;} }
        s=bs; if (s>best+0.5) { best=s; stuckT=el; }
        if (best>=t.length-8) { doneT=el; break; }
        if (el-stuckT>(+process.env.STUCK||150)) break; // no progress for STUCK s: stuck
        if (rec>0) { // backing up
          rec-=20*H;
          if (rec>2.6) { inp.throttle=0; inp.brake=1; inp.steer=0; }
          else { if (d.gear!==-1) d.gear=-1; inp.brake=0; inp.throttle=0.55; inp.steer=0; }
          if (rec<=0) { inp.throttle=0; inp.brake=1; d.gear=1; car._line=t.scout?[0.7,-0.7,0][tries%3]:t.wayAt?0:((tries%2)?0.8:-0.8); }
          car.step(inp,H); continue;
        }
        if (RETRY>0 && el-stuckT>RETRY && el-lastRec>RETRY+4 && tries<20) { tries++; lastRec=el; rec=3.4; if (t.wayAt) way=(way+1)%t.ways.length; car.step(inp,H); continue; }
        if (i%100===0 && !(lastRec>0 && el-lastRec<(t.scout?14:8))) car._line=pickLine(t,s+2,spec,lineNow);
        const sl=Math.min(t.length,s+4+spec.wheelbase), lk=pathPoint(t,sl); const o=(car._line||0)+lineNow(t,sl); const look={x:lk.x-lk.tz*o,z:lk.z+lk.tx*o};
        const {heading}=car.attitude(); const want=Math.atan2(-(look.x-p.x),-(look.z-p.z));
        let err=want-heading; err=Math.atan2(Math.sin(err),Math.cos(err));
        inp.steer=Math.max(-1,Math.min(1,err*2.2));
        const v=car.speed();
        // more throttle the steeper it gets, so the engine doesn't bog and roll back (as test/crawl.mjs)
        const floor=Math.min(0.7, 0.05+Math.max(0,Math.sin(car.attitude().pitch))*0.7);
        inp.brake=0;
        inp.throttle = v<0.3 ? Math.min(1.0, inp.throttle+0.02) : v<0.6 ? Math.min(0.6, inp.throttle+0.02) : v>1.6 ? Math.max(floor, inp.throttle-0.05) : inp.throttle;
        if (car.upsideDown()) { flips++; const pp=pathPoint(t,s); car.reset({x:pp.x,y:heightAt(pp.x,pp.z)+2,z:pp.z},Math.atan2(-pp.tx,-pp.tz)); }
      }
      car.step(inp,H);
    }
    if (doneT==null) { const p=car.chassis.translation(), a=car.attitude(); console.log(`  stuck@${t.name} s=${best.toFixed(1)} pitch=${(a.pitch*57.3).toFixed(0)} roll=${(a.roll*57.3).toFixed(0)} rpm=${car.dt.rpm.toFixed(0)} v=${car.speed().toFixed(2)} thr=${inp.throttle.toFixed(2)} steer=${inp.steer.toFixed(2)} wheels=${car.wheelState.map(w=>(w.grounded?"g":"-")+w.mat+" slip"+w.slip.toFixed(1)+" N"+(w.load/1000).toFixed(1)).join(", ")} `); for(const pt of car.patches) console.log("    patch w"+pt.wheel, "mat",pt.mat,"n",[pt.n.x,pt.n.y,pt.n.z].map(x=>x.toFixed(2)).join(","),"N",(pt.N/1000).toFixed(1),"k",pt.k.toFixed(2),"cap/h",(pt.cap/H/1000).toFixed(1),"impL/h",(pt.imp/H/1000).toFixed(1),"d",[pt.d.x,pt.d.y,pt.d.z].map(x=>x.toFixed(2)).join(",")); const parts=[["chassis",car.chassis],["frontAxle",car.axles[0].body],["rearAxle",car.axles[1].body]]; for(const [nm,b] of parts.filter(p=>p[1])){ for(let k=0;k<b.numColliders();k++){ const col=b.collider(k); world.contactPairsWith(col,o=>world.contactPair(col,o,(m)=>{ let n=0; for(let q=0;q<m.numContacts();q++) if(m.contactDist(q)<0.02) n++; if(n) console.log("    contact:",nm,"collider",k,"with",terrain.rockHandles.has(o.handle)?"ROCK":o.handle===terrain.ground.handle?"GROUND":"other", n,"pts"); })); } } }
    res.push(`${t.name.split(' ')[0]}(${t.diff}) ${best.toFixed(0)}/${t.length.toFixed(0)}m ${doneT!=null?'done '+doneT.toFixed(0)+'s':'STUCK at '+stuckT.toFixed(0)+'s'}${tries?' backups:'+tries:''}${flips?' flips:'+flips:''}`);
    car.destroy();
  }
  console.log(id.padEnd(7), res.join(' | '));
}

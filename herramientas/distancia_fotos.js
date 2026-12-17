const fs=require('fs');
const [,,HIST,GEO,DIA]=process.argv;
const h=JSON.parse(fs.readFileSync(HIST,'utf8'));
const g=JSON.parse(fs.readFileSync(GEO,'utf8'));
const porGid=new Map();
for(const f of g.features){for(const gid of f.properties.gids)porGid.set(gid,f);porGid.set(f.id,f);}
const local=(iso)=>new Date(new Date(iso).getTime()-5*3600e3).toISOString();
const dia=(iso)=>local(iso).slice(0,10);
function dist(lat,lon,f){ // metros al polígono (0 si dentro)
  const k=111320, kx=k*Math.cos(lat*Math.PI/180);
  const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
  let dentro=false,min=Infinity;
  for(const p of polys)for(const ring of p){
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const ax=(ring[j][0]-lon)*kx,ay=(ring[j][1]-lat)*k,bx=(ring[i][0]-lon)*kx,by=(ring[i][1]-lat)*k;
      if((ay>0)!==(by>0)&&0<(bx-ax)*(0-ay)/(by-ay)+ax)dentro=!dentro;
      const dx=bx-ax,dy=by-ay,L=dx*dx+dy*dy;let t=L?-(ax*dx+ay*dy)/L:0;t=Math.max(0,Math.min(1,t));
      min=Math.min(min,Math.hypot(ax+t*dx,ay+t*dy));
    }}
  return dentro?0:min;
}
const resp=h.registros.filter(r=>r.t==='respuesta');
const dias={};for(const r of resp){const d=dia(r.recibido);dias[d]=dias[d]||{reg:0,fotos:0};dias[d].reg++;dias[d].fotos+=(r.fotos||[]).length;}
console.log('Por día (registros / fotos):',JSON.stringify(dias));
const hoy=resp.filter(r=>dia(r.recibido)===DIA);
const filas=[];
for(const r of hoy)for(const f of (r.fotos||[])){
  const feat=porGid.get(r.id)||porGid.get((r.gids||[])[0]);
  const conGps=f.lat!=null&&f.lon!=null;
  const lat=conGps?f.lat:r.lat, lon=conGps?f.lon:r.lon;
  const d=(feat&&lat!=null)?dist(lat,lon,feat):null;
  filas.push({enc:r.encuestador,clave:r.clave,id:r.id,hora:local(f.hora||r.fin).slice(11,16),fuente:conGps?'foto':(r.lat!=null?'formulario':'sin GPS'),prec:conGps?f.precision:r.precision,d:d==null?null:Math.round(d),archivo:f.archivo,driveId:f.driveId});
}
const enc={};for(const r of hoy){const e=enc[r.encuestador]=enc[r.encuestador]||{reg:0,conFoto:0,fotos:0};e.reg++;if((r.fotos||[]).length)e.conFoto++;e.fotos+=(r.fotos||[]).length;}
console.log('\nHoy',DIA,': registros',hoy.length,'· con foto',hoy.filter(r=>(r.fotos||[]).length).length,'· fotos',filas.length);
console.log('Por encuestador:');for(const [k,v] of Object.entries(enc).sort((a,b)=>b[1].fotos-a[1].fotos))console.log(' ',k,JSON.stringify(v));
const ds=filas.filter(x=>x.d!=null).map(x=>x.d).sort((a,b)=>a-b);
const q=(p)=>ds.length?ds[Math.min(ds.length-1,Math.floor(p*ds.length))]:null;
const rango=(a,b)=>ds.filter(x=>x>=a&&x<b).length;
console.log('\nDistancia foto→predio (m): n',ds.length,'mediana',q(.5),'p90',q(.9),'máx',ds[ds.length-1]);
console.log(' dentro (0 m):',rango(0,1),'| 1–10:',rango(1,10),'| 10–25:',rango(10,25),'| 25–50:',rango(25,50),'| 50–100:',rango(50,100),'| >=100:',rango(100,1e9),'| sin GPS:',filas.filter(x=>x.d==null).length);
console.log(' fuente GPS:',JSON.stringify(filas.reduce((a,x)=>(a[x.fuente]=(a[x.fuente]||0)+1,a),{})));
const pe={};for(const x of filas){if(x.d==null)continue;(pe[x.enc]=pe[x.enc]||[]).push(x.d);}
console.log('\nPor encuestador (mediana / máx m, fotos >50 m):');
for(const [k,v] of Object.entries(pe)){v.sort((a,b)=>a-b);console.log(' ',k,'→',v[Math.floor(v.length/2)],'/',v[v.length-1],'·',v.filter(x=>x>50).length,'de',v.length);}
console.log('\nFotos a más de 50 m:');
for(const x of filas.filter(x=>x.d>50).sort((a,b)=>b.d-a.d))console.log(' ',x.d,'m',x.enc,x.clave,x.hora,'prec',x.prec,'('+x.fuente+')');
const csv=['encuestador,clave_cat,gid,hora,fuente_gps,precision_m,distancia_m,archivo,enlace'].concat(filas.sort((a,b)=>(b.d??-1)-(a.d??-1)).map(x=>[x.enc,"'"+x.clave,x.id,x.hora,x.fuente,x.prec??'',x.d??'',x.archivo,'https://drive.google.com/file/d/'+x.driveId+'/view'].map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')));
fs.writeFileSync(process.argv[5],'\ufeff'+csv.join('\r\n'));

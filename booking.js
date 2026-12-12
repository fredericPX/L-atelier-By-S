/* Réservation en ligne : lien entre la page cliente (reserver.html) et l'app de Sara (index.html).
   Deux modes, choisis dans booking-config.js :
   - "demo"     : tout reste dans ce navigateur (pour essayer sur un seul téléphone, sans compte).
   - "supabase" : les demandes passent par une base Supabase, l'acompte par Stripe. */
(function(){
const CFG=Object.assign({mode:'demo',supabaseUrl:'',supabaseKey:'',payment:'stripe'},window.ATELIER_BOOKING||{});
const DEMO_CAT='atelier-booking-demo-catalog', DEMO_BK='atelier-booking-demo-bookings', SESS='atelier-booking-session';
const uuid=()=>(crypto.randomUUID?crypto.randomUUID():'b'+Date.now().toString(36)+Math.random().toString(36).slice(2,10));
const jget=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch(e){return d}};
const jset=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};

/* ---- Calculs partagés ---- */
const toMin=t=>{const [h,m]=t.split(':').map(Number);return h*60+m};
const toHM=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
function depositFor(items,pct){const base=items.reduce((a,s)=>a+(Number(s.price)||0),0);return Math.round(base*pct)/100}
/* Créneaux libres d'une journée : horaires d'ouverture, pas de chevauchement, délai minimum. */
function slotsFor(cat,date,dur,busy,now){
  now=now||new Date();
  const dow=new Date(date+'T12:00').getDay();
  const h=(cat.hours||{})[dow]; if(!h||!h.length)return [];
  const step=cat.step||30, out=[];
  const taken=(busy||[]).filter(b=>b.date===date).map(b=>[toMin(b.time),toMin(b.time)+(Number(b.dur)||60)]);
  const minStart=now.getTime()+(cat.noticeH??12)*36e5;
  for(const [o,c] of h){
    for(let m=toMin(o);m+dur<=toMin(c);m+=step){
      const t=new Date(date+'T'+toHM(m)+':00').getTime(); if(t<minStart)continue;
      if(taken.some(([a,b])=>m<b&&m+dur>a))continue;
      out.push(toHM(m));
    }
  }
  return out;
}

/* ---- Mode démo (localStorage) ---- */
const demo={
  async getCatalog(){return jget(DEMO_CAT,null)},
  async publishCatalog(cat){jset(DEMO_CAT,cat)},
  async getBusy(){return jget(DEMO_BK,[]).filter(b=>['awaiting_payment','pending','accepted'].includes(b.status)).map(b=>({date:b.date,time:b.time,dur:b.dur}))},
  async createBooking(b){const cat=jget(DEMO_CAT,{});const row=Object.assign({},b,{id:uuid(),created_at:new Date().toISOString(),
      deposit:depositFor(b.items,cat.depositPct??30),status:'pending',deposit_paid:CFG.payment==='stripe'});
    const all=jget(DEMO_BK,[]);all.push(row);jset(DEMO_BK,all);return {id:row.id,deposit:row.deposit,status:row.status}},
  async listBookings(){return jget(DEMO_BK,[])},
  async update(id,patch){const all=jget(DEMO_BK,[]);const r=all.find(x=>x.id===id);if(r)Object.assign(r,patch,{decided_at:new Date().toISOString()});jset(DEMO_BK,all);return r},
  async decide(id,accept){return demo.update(id,{status:accept?'accepted':'refused'})},
  signedIn(){return true}, async signIn(){return true}, signOut(){}
};

/* ---- Mode Supabase (API REST, sans bibliothèque) ---- */
const sb={
  base:CFG.supabaseUrl.replace(/\/$/,''),
  sess(){return jget(SESS,null)},
  async token(){let s=sb.sess();if(!s)return CFG.supabaseKey;
    if(Date.now()>s.exp-60e3){const r=await fetch(sb.base+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{apikey:CFG.supabaseKey,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:s.refresh})});
      if(!r.ok){localStorage.removeItem(SESS);throw new Error('Session expirée, reconnectez-vous')}
      const j=await r.json();s={access:j.access_token,refresh:j.refresh_token,exp:Date.now()+j.expires_in*1000,email:s.email};jset(SESS,s)}
    return s.access},
  async req(path,opt){opt=opt||{};const tok=opt.anon?'':await sb.token();
    const h={apikey:CFG.supabaseKey,'Content-Type':'application/json'};if(!opt.anon)h.Authorization='Bearer '+tok; // clé publique seule pour les clientes
    const r=await fetch(sb.base+path,Object.assign({},opt,{headers:Object.assign(h,opt.headers||{})}));
    if(!r.ok){let m='';try{const j=await r.json();m=j.error||j.message||''}catch(e){}throw new Error(m||('Erreur '+r.status))}
    return r.status===204?null:r.json()},
  async getCatalog(){const r=await sb.req('/rest/v1/catalog?id=eq.1&select=data',{anon:true});return r[0]?.data||null},
  async publishCatalog(cat){await sb.req('/rest/v1/catalog?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:1,data:cat,updated_at:new Date().toISOString()})})},
  async getBusy(from,to){return sb.req('/rest/v1/rpc/busy_slots',{method:'POST',anon:true,body:JSON.stringify({d_from:from,d_to:to})})},
  async createBooking(b){ // la fonction serveur recalcule l'acompte, vérifie le créneau et renvoie la page de paiement Stripe
    const back=location.href.split(/[?#]/)[0];
    return sb.req('/functions/v1/booking-checkout',{method:'POST',anon:true,body:JSON.stringify(Object.assign({},b,{return_url:back}))})},
  async listBookings(){return sb.req('/rest/v1/bookings?select=*&order=created_at.desc&limit=200')},
  async update(id,patch){const r=await sb.req('/rest/v1/bookings?id=eq.'+encodeURIComponent(id),{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(Object.assign({},patch,{decided_at:new Date().toISOString()}))});return r[0]},
  async decide(id,accept){
    if(CFG.payment==='stripe')return sb.req('/functions/v1/booking-decide',{method:'POST',body:JSON.stringify({id,accept})});
    return sb.update(id,{status:accept?'accepted':'refused'})},
  signedIn(){return !!sb.sess()},
  async signIn(email,password){const r=await fetch(sb.base+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:CFG.supabaseKey,'Content-Type':'application/json'},body:JSON.stringify({email,password})});
    if(!r.ok)throw new Error('E-mail ou mot de passe incorrect');const j=await r.json();jset(SESS,{access:j.access_token,refresh:j.refresh_token,exp:Date.now()+j.expires_in*1000,email});return true},
  signOut(){localStorage.removeItem(SESS)}
};

const api=CFG.mode==='supabase'&&CFG.supabaseUrl&&CFG.supabaseKey?sb:demo;
window.AtelierBooking=Object.assign({},api,{mode:api===sb?'supabase':'demo',payment:CFG.payment,slotsFor,depositFor,toMin,toHM});
})();

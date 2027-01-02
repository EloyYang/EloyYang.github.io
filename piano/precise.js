// 정밀 분석: Transkun 2.0 피아노 채보 모델(Yujia Yan, MIT)을 ONNX 로 바꿔 브라우저에서 돌린다.
// 입력은 44.1kHz 모노, 출력은 [시작초, 길이초, MIDI 음, 세기] 목록
const FS=44100,HOP=1024,WIN=4096,T=691,MEL=229,SEG=705600,STEP=353280,PADN=352800,NP=90,DT=HOP/FS;
const PITCH=i=>i<2?-1:i+19;

/* ---------- 멜 스펙트로그램 (창 6개) ---------- */
const WINS=(()=>{const a=[new Float32Array(WIN).map((_,i)=>.5-.5*Math.cos(2*Math.PI*i/WIN))],s=[0.23673050105571747,0.30765897035598755,0.6513311266899109,0.336031436920166,0.22925055027008057],c=[0.3427625298500061,0.4463801681995392,0.49210235476493835,0.5828545093536377,0.720033586025238];for(let k=0;k<5;k++)a.push(new Float32Array(WIN).map((_,i)=>Math.exp(-.5*((i-WIN*c[k])/(s[k]*WIN/2))**2)));return a})();
const BANK=(()=>{const h=f=>2595*Math.log10(1+f/700),lo=h(30),hi=h(8000),p=Array.from({length:MEL+2},(_,i)=>700*(10**((lo+(hi-lo)*i/(MEL+1))/2595)-1)),r=[];for(let m=0;m<MEL;m++){const w=[];for(let b=0;b<=WIN/2;b++){const f=b*(FS/2)/(WIN/2),v=Math.min((f-p[m])/(p[m+1]-p[m]),(p[m+2]-f)/(p[m+2]-p[m+1]));if(v>0)w.push(b,v)}r.push(Float64Array.from(w))}return r})();
const COS=new Float64Array(WIN/2).map((_,i)=>Math.cos(2*Math.PI*i/WIN)),SIN=new Float64Array(WIN/2).map((_,i)=>-Math.sin(2*Math.PI*i/WIN)),REV=new Uint16Array(WIN).map((_,i)=>{let r=0;for(let b=0;b<12;b++)r|=(i>>b&1)<<(11-b);return r});
const RE=new Float64Array(WIN),IM=new Float64Array(WIN);
function fft(){for(let n=2;n<=WIN;n<<=1){const h=n>>1,s=WIN/n;for(let i=0;i<WIN;i+=n)for(let j=0,k=0;j<h;j++,k+=s){const a=i+j,b=a+h,x=RE[b]*COS[k]-IM[b]*SIN[k],y=RE[b]*SIN[k]+IM[b]*COS[k];RE[b]=RE[a]-x;IM[b]=IM[a]-y;RE[a]+=x;IM[a]+=y}}}
function mel(seg){ // 앞뒤 반 창씩 0 을 덧댄 691 프레임. 소리가 없으면 null
  const L=new Float32Array((T-1)*HOP+WIN);L.set(seg,WIN/2);
  let s=0,q=0;const N=T*WIN;for(let t=0;t<T;t++)for(let i=t*HOP,e=i+WIN;i<e;i++){s+=L[i];q+=L[i]*L[i]}
  const mean=s/N,sd=Math.sqrt(Math.max(0,(q-s*mean)/(N-1)));if(sd<1e-5)return null;
  const out=new Float32Array(T*MEL*6),P=[new Float64Array(WIN/2+1),new Float64Array(WIN/2+1)],LE=Math.log(1e-5);
  for(let t=0;t<T;t++)for(let w=0;w<6;w+=2){const A=WINS[w],B=WINS[w+1],o=t*HOP;
    for(let i=0;i<WIN;i++){const x=(L[o+i]-mean)/(sd+1e-8),r=REV[i];RE[r]=x*A[i];IM[r]=x*B[i]}fft();
    for(let k=0;k<=WIN/2;k++){const m=(WIN-k)&(WIN-1),a=RE[k]+RE[m],b=IM[k]-IM[m],c=IM[k]+IM[m],d=RE[m]-RE[k];P[0][k]=(a*a+b*b)/4/WIN;P[1][k]=(c*c+d*d)/4/WIN}
    for(let m=0;m<MEL;m++){const k=BANK[m];for(let z=0;z<2;z++){let v=0;for(let i=0;i<k.length;i+=2)v+=P[z][k[i]]*k[i+1];out[(t*MEL+m)*6+w+z]=(Math.log(v+1e-5)-LE)/-LE}}}
  return out}

/* ---------- 구간 해석: 음마다 가장 그럴듯한 시작·끝 조합을 찾는다 ---------- */
function paths(S,D,start){const R=[];const q=new Float64Array(T),ptr=new Int32Array(T);
  for(let p=0;p<NP;p++){const s=S[Math.floor(p/30)],o=(p%30)*T*T,d=p*T;q[T-1]=Math.max(0,D[d+T-1]);
    for(let j=T-2;j>=0;j--){let b=q[j+1],w=-1;for(let i=j+1,k=o+i*T+j;i<T;i++,k+=T){const v=q[i]+s[k]*(i-j);if(v>b){b=v;w=i}}ptr[j]=w;q[j]=b+Math.max(0,D[d+j])}
    const r=[];let j=start[p];while(j<T-1){if(D[d+j]>0)r.push(j,j);if(ptr[j]<0)j++;else{r.push(j,ptr[j]);j=ptr[j]}}if(D[d+T-1]>0)r.push(T-1,T-1);R.push(r)}
  return R}
const cb=l=>{if(Math.abs(l)<1e-3)return .5+l/12;const p=1/(1+Math.exp(-l));return p/(2*p-1)-1/l};

async function transcribe(ort,body,head,x,tick){
  const last=689,step=STEP/HOP,by=Array.from({length:NP},()=>[]);let start=new Array(NP).fill(344);const total=Math.ceil((x.length+PADN)/STEP);
  for(let c=0;c<total;c++){
    const from=c*STEP-PADN,seg=new Float32Array(SEG);seg.set(x.subarray(Math.max(0,from),Math.max(0,Math.min(x.length,from+SEG))),Math.max(0,-from));
    const m=mel(seg),ends=new Array(NP).fill(0);
    if(m){
      const t0=performance.now(),r=await body.run({mel:new ort.Tensor('float32',m,[1,T,MEL,6])}),S=[r.s0.data,r.s1.data,r.s2.data],C=r.c.data,path=paths(S,r.d.data,start),n=path.reduce((a,p)=>a+p.length/2,0);
      if(n){const X=new Float32Array(n*768);let k=0;path.forEach((p,i)=>{for(let j=0;j<p.length;j+=2,k++){const a=(i*T+p[j])*256,b=(i*T+p[j+1])*256,o=k*768;for(let z=0;z<256;z++){X[o+z]=C[a+z];X[o+256+z]=C[b+z];X[o+512+z]=C[a+z]*C[b+z]}}});
        const h=await head.run({x:new ort.Tensor('float32',X,[n,768])}),V=h.v.data,O=h.o.data,base=from/FS;k=0;
        path.forEach((p,i)=>{let le=0;for(let j=0;j<p.length;j+=2,k++){
          const of=z=>Math.max(-.5,Math.min(.5,(cb(O[k*4+z])-.5)/.99)),on=p[j]>0||O[k*4+2]>0,off=p[j+1]<last||O[k*4+3]>0;
          let s=Math.max((p[j]+of(0))*DT,le),e=Math.max((p[j+1]+of(1))*DT,s+1e-8);le=e;if(off)ends[i]=p[j+1];
          s=Math.max(0,s+base);e=Math.max(s,e+base);const q=by[i],z=q.at(-1),note={s,e,v:Number(V[k]),off};
          if(z&&s<z.e){if(on)q[q.length-1]=note;else{z.off=off;z.e=Math.max(z.e,e)}}else if(on)q.push(note)}})}
      tick((c+1)/total,performance.now()-t0)
    }else tick((c+1)/total,0);
    start=ends.map(e=>Math.max(0,e-step))
  }
  const out=[];by.forEach((q,i)=>{if(i<2)return;if(q.length)q.at(-1).off=true;const r=q.filter(n=>n.off).sort((a,b)=>a.s-b.s);r.forEach((n,j)=>{const e=j+1<r.length?Math.min(n.e,r[j+1].s):n.e;if(e-n.s>.015)out.push([n.s,e-n.s,PITCH(i),Math.max(1,n.v)/127])})});
  return out.sort((a,b)=>a[0]-b[0])}
if(typeof module!=='undefined')module.exports={mel,transcribe};

/* ---------- 워커 ---------- */
if(typeof importScripts==='function'){
  const CDN='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';let ready;
  const fetchAll=async(n,tell)=>{const r=await Promise.all(Array.from({length:n},async(_,i)=>{const a=await fetch('model/body-'+i+'.bin');if(!a.ok)throw Error('모델을 내려받지 못했습니다');const b=new Uint8Array(await a.arrayBuffer());tell();return b}));const o=new Uint8Array(r.reduce((s,b)=>s+b.length,0));let p=0;for(const b of r){o.set(b,p);p+=b.length}return o};
  const load=async()=>{
    importScripts(CDN+'ort.webgpu.min.js');ort.env.wasm.wasmPaths=CDN;ort.env.wasm.numThreads=1;ort.env.logLevel='error';
    let k=0;const meta=await(await fetch('model/meta.json')).json(),buf=await fetchAll(meta.parts,()=>postMessage({load:++k/meta.parts}));
    const head=await ort.InferenceSession.create('model/head.onnx',{executionProviders:['wasm']});let body,gpu=false;
    try{if(!navigator.gpu||!await navigator.gpu.requestAdapter())throw 0;body=await ort.InferenceSession.create(buf,{executionProviders:['webgpu']});gpu=true}catch(e){body=await ort.InferenceSession.create(buf,{executionProviders:['wasm']})}
    return{body,head,gpu}};
  onmessage=async({data})=>{try{ready||=load();const m=await ready;postMessage({gpu:m.gpu});
    postMessage({notes:await transcribe(ort,m.body,m.head,data.audio,(p,ms)=>postMessage({p,ms}))})}catch(e){ready=null;postMessage({error:String(e&&e.message||e)})}}
}

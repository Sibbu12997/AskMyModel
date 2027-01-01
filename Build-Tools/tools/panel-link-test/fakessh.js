// A small SSH server for the panel's own tests (tools/test-server-panel.sh), on 127.0.0.1 only: what it answers is read from
// beh.json at every request. Never part of a kit or a setup file.
const net=require("net"),c=require("crypto"),fs=require("fs"),path=require("path");
const D=__dirname, PORT=+process.argv[2]||22022;
const beh=()=>{try{return JSON.parse(fs.readFileSync(path.join(D,"beh.json"),"utf8"))}catch(e){return {}}};
const T0=Date.now(); const log=(...a)=>{const l=((Date.now()-T0)/1000).toFixed(1)+"s "+a.join(" ");fs.appendFileSync(path.join(D,"fakessh.log"),l+"\n")};
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0);return b}, str=s=>{const b=Buffer.isBuffer(s)?s:Buffer.from(s);return Buffer.concat([u32(b.length),b])};
const mp=b=>{let i=0;while(i<b.length-1&&b[i]===0)i++;b=b.subarray(i);if(b[0]&0x80)b=Buffer.concat([Buffer.from([0]),b]);return str(b)};
const hk=c.generateKeyPairSync("ed25519"); const hkraw=hk.publicKey.export({format:"der",type:"spki"}).subarray(-32);
const KS=Buffer.concat([str("ssh-ed25519"),str(hkraw)]);
fs.writeFileSync(path.join(D,"hostkey.txt"),`[127.0.0.1]:${PORT} ssh-ed25519 ${KS.toString("base64")}`);
let conn=0;
net.createServer(sock=>{
  const id=++conn; const VS="SSH-2.0-fake"; setTimeout(()=>sock.write(VS+"\r\n"),beh().connDelay||0); sock.on("error",()=>{}); sock.on("close",()=>log("#"+id,"closed"));
  let buf=Buffer.alloc(0),VC=null,IC,IS,sid=null,enc=null,dec=null,mk,mkin,seqO=0,seqI=0,first=null,chans={},nextc=0,curLen=null,plain=null,pend=null;
  const send=p=>{ if(sock.destroyed)return; const bs=enc?16:8; let pad=bs-((5+p.length)%bs); if(pad<4)pad+=bs; const k=Buffer.concat([u32(p.length+pad+1),Buffer.from([pad]),p,c.randomBytes(pad)]);
    if(enc){const m=c.createHmac("sha256",mk).update(u32(seqO)).update(k).digest(); sock.write(Buffer.concat([enc.update(k),m]));} else sock.write(k); seqO++; };
  IS=Buffer.concat([Buffer.from([20]),c.randomBytes(16),str("curve25519-sha256"),str("ssh-ed25519"),str("aes128-ctr"),str("aes128-ctr"),str("hmac-sha2-256"),str("hmac-sha2-256"),str("none"),str("none"),str(""),str(""),Buffer.from([0]),u32(0)]);
  const handle=p=>{ let o=1; const rs=()=>{const n=p.readUInt32BE(o);o+=4;const s=p.subarray(o,o+n);o+=n;return s}, ru=()=>{const n=p.readUInt32BE(o);o+=4;return n}, rb=()=>p[o++];
    switch(p[0]){
      case 20: IC=Buffer.from(p); send(IS); break;
      case 30:{ const QC=rs(); const e=c.generateKeyPairSync("x25519"); const QS=e.publicKey.export({format:"der",type:"spki"}).subarray(-32);
        const pub=c.createPublicKey({key:Buffer.concat([Buffer.from("302a300506032b656e032100","hex"),QC]),format:"der",type:"spki"}); const K=mp(c.diffieHellman({privateKey:e.privateKey,publicKey:pub}));
        const H=c.createHash("sha256").update(Buffer.concat([str(VC),str(VS),str(IC),str(IS),str(KS),str(QC),str(QS),K])).digest(); if(!sid)sid=H;
        send(Buffer.concat([Buffer.from([31]),str(KS),str(QS),str(Buffer.concat([str("ssh-ed25519"),str(c.sign(null,H,hk.privateKey))]))])); send(Buffer.from([21]));
        const kd=(x,n)=>c.createHash("sha256").update(Buffer.concat([K,H,Buffer.from(x),sid])).digest().subarray(0,n);
        enc=c.createCipheriv("aes-128-ctr",kd("D",16),kd("B",16)); mk=kd("F",32); pend={d:c.createDecipheriv("aes-128-ctr",kd("C",16),kd("A",16)),m:kd("E",32)}; break;}
      case 21: dec=pend.d; mkin=pend.m; break;
      case 5: { const s=rs(); send(Buffer.concat([Buffer.from([6]),str(s)])); break; }
      case 50:{ const u=rs().toString(); rs(); const m=rs().toString(); if(m!=="publickey"){ const b=beh().banner; if(b)send(Buffer.concat([Buffer.from([53]),str(b),str("")])); send(Buffer.concat([Buffer.from([51]),str("publickey"),Buffer.from([0])])); }
        else { const has=rb(),a=rs(),k=rs(); if(!has)send(Buffer.concat([Buffer.from([60]),str(a),str(k)])); else {log("#"+id,"auth",u);send(Buffer.from([52]));} } break;}
      case 80:{ rs(); if(rb())send(Buffer.from([82])); break;}
      case 90:{ const t=rs().toString(),rc=ru(),rw=ru(),mx=ru(); const lc=nextc++; 
        if(t==="direct-tcpip"){ const B=beh(); if(B.bridge!=="up"){ log("#"+id,"direct-tcpip refused"); send(Buffer.concat([Buffer.from([92]),u32(rc),u32(2),str("Connection refused"),str("")])); break; }
          const s=net.connect(B.bridgePort,"127.0.0.1"); chans[lc]={rc,s}; s.on("connect",()=>send(Buffer.concat([Buffer.from([91]),u32(rc),u32(lc),u32(0x7fffffff),u32(32768)])));
          s.on("data",d=>{for(let i=0;i<d.length;i+=16384)send(Buffer.concat([Buffer.from([94]),u32(rc),str(d.subarray(i,i+16384))]))}); s.on("error",()=>{}); s.on("close",()=>{send(Buffer.concat([Buffer.from([96]),u32(rc)]));send(Buffer.concat([Buffer.from([97]),u32(rc)]))}); }
        else { chans[lc]={rc,n:0}; send(Buffer.concat([Buffer.from([91]),u32(rc),u32(lc),u32(beh().win===undefined?0x7fffffff:beh().win),u32(32768)])); } break;}
      case 98:{ const ch=chans[ru()],t=rs().toString(),w=rb(); if(t==="exec"){ const cmd=rs().toString(); const act=cmd.split(" ")[0]; if(((beh().act||{})[act]||{}).echo) ch.echo=true; const b=(beh().act||{})[act]||{out:"ok\n"}; log("#"+id,"EXEC",cmd,JSON.stringify(b).slice(0,80));
            if(w)send(Buffer.concat([Buffer.from([99]),u32(ch.rc)]));
            if(b.echo)break;
            setTimeout(()=>{ if(b.drop){log("#"+id,"DROP during",act);sock.destroy();return;} if(b.out)send(Buffer.concat([Buffer.from([94]),u32(ch.rc),str(b.out)])); if(b.err)send(Buffer.concat([Buffer.from([95]),u32(ch.rc),u32(1),str(b.err)]));
              send(Buffer.concat([Buffer.from([98]),u32(ch.rc),str("exit-status"),Buffer.from([0]),u32(b.code||0)])); send(Buffer.concat([Buffer.from([96]),u32(ch.rc)])); send(Buffer.concat([Buffer.from([97]),u32(ch.rc)])); log("#"+id,"DONE",act); },b.delay||0); }
          else if(w)send(Buffer.concat([Buffer.from([t==="exec"?99:100]),u32(ch.rc)])); break;}
      case 94:{ const ch=chans[ru()],d=rs(); if(ch&&ch.s)ch.s.write(d); else if(ch&&ch.echo)ch.in=Buffer.concat([ch.in||Buffer.alloc(0),d]); break;}
      case 96:{ const ch=chans[ru()]; if(ch&&ch.s)ch.s.end(); else if(ch&&ch.echo){ const h=c.createHash("sha256").update(ch.in||"").digest("hex"); send(Buffer.concat([Buffer.from([94]),u32(ch.rc),str("got "+(ch.in||"").length+" "+h+"\n")])); send(Buffer.concat([Buffer.from([98]),u32(ch.rc),str("exit-status"),Buffer.from([0]),u32(0)])); send(Buffer.concat([Buffer.from([97]),u32(ch.rc)])); } break;}
      case 1: sock.end(); break;
    } };
  sock.on("data",d=>{ buf=Buffer.concat([buf,d]);
    if(!VC){const i=buf.indexOf("\n"); if(i<0)return; VC=buf.subarray(0,i).toString().trim(); buf=buf.subarray(i+1);}
    for(;;){ if(!dec){ if(buf.length<4)return; const L=buf.readUInt32BE(0); if(buf.length<4+L)return; const p=buf.subarray(5,4+L-buf[4]); buf=buf.subarray(4+L); seqI++; handle(Buffer.from(p)); }
      else { if(!first){ if(buf.length<16)return; first=dec.update(buf.subarray(0,16)); buf=buf.subarray(16); curLen=first.readUInt32BE(0); } const need=curLen+4-16+32; if(buf.length<need)return; const rest=dec.update(buf.subarray(0,curLen-12)); buf=buf.subarray(need); const all=Buffer.concat([first,rest]); first=null; seqI++; handle(Buffer.from(all.subarray(5,4+curLen-all[4]))); } }
  });
}).listen(PORT,"127.0.0.1",()=>log("listening",PORT));
// the fake bridge
require("http").createServer((q,r)=>{const b=beh(); log("HTTP",q.method,q.url,"key="+(q.headers["x-askmymodel-key"]||"-").slice(0,8)); if(b.needKey&&q.headers["x-askmymodel-key"]!==b.needKey){r.writeHead(404);return r.end("{\"error\":\"Route not found.\"}")} let n=b.http||{}; let k=Object.keys(n).find(x=>q.url.startsWith(x)); const v=k?n[k]:{code:404,body:'{"error":"Route not found."}'}; r.writeHead(v.code||200,{"content-type":"application/json"}); r.end(v.nest?("["+"[".repeat(v.nest)):v.body);}).listen(PORT+1,"127.0.0.1");

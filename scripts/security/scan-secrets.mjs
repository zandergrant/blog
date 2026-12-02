#!/usr/bin/env node
// Dependency-free credential checks. Never print matching credential values.
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
const limit=2_000_000;
const git=(args,options={})=>execFileSync("git",args,{maxBuffer:96*1024*1024,...options});
const patterns=[
 ["Stripe secret",/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{24,}\b/g],
 ["Stripe signing secret",/\bwhsec_[A-Za-z0-9_-]{24,}\b/g],
 ["OpenAI API key",/\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/g],
 ["Supabase secret",/\bsb_secret_[A-Za-z0-9_-]{20,}\b/g],
 ["Resend API key",/\bre_[A-Za-z0-9_]{24,}\b/g],
 ["Google API key",/\bAIza[0-9A-Za-z_-]{35}\b/g],
 ["AWS access key ID",/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
 ["GitHub credential",/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g],
 ["Private key",/-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g],
 ["Database password in URL",/\bpostgres(?:ql)?:\/\/[^:\s/@]+:[^@\s/]{8,}@[^/\s]+/g],
 ["JWT bearer",/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{15,}\b/g],
 ["Privileged public variable",/\b(?:NEXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_)[A-Z0-9_]*(?:SERVICE_ROLE|SECRET_KEY|PRIVATE_KEY|OPENAI_API_KEY|GEMINI_API_KEY|RESEND_API_KEY|STRIPE_RESTRICTED|STRIPE_SECRET|AWS_SECRET_ACCESS_KEY)[A-Z0-9_]*\b/g]
];
function scan(path,text){
 const findings=[];
 for(const [label,pattern] of patterns){
  pattern.lastIndex=0;
  for(const m of text.matchAll(pattern)){
   const value=m[0];
   if(label==="Stripe signing secret" && ((path==="tests/billing-webhook-signature.test.ts"&&value==="whsec_"+"synthetic_fixture_only")||(path==="tests/billing-csrf.test.mjs"&&value==="whsec_"+"mock_signature_key_not_used_for_real_payments")))continue;
   let review=false;
   if(label==="JWT bearer"){
    try{const payload=JSON.parse(Buffer.from(value.split(".")[1],"base64url").toString("utf8"));if(payload.role==="anon")continue;}catch{}
   }
   if(label==="Google API key"){
    // Firebase browser config is intentionally public, but restrictions/rules still require review.
    const area=text.slice(Math.max(0,m.index-600),m.index+600);
    if(/firebase(?:Config|app|\.initializeApp)|firebaseapp\.com|authDomain/i.test(area))review=true;
   }
   if(label==="Database password in URL"&&/localhost|127\.0\.0\.1|example\.(?:com|invalid)|placeholder|postgres:postgres@/i.test(value))continue;
   findings.push({path,line:text.slice(0,m.index).split("\n").length,label,review});
  }
 }
 return findings;
}
if(process.argv.includes("--self-test")){
 const samples=[["sk_live_"+"A".repeat(28),"Stripe secret"],["whsec_"+"A".repeat(28),"Stripe signing secret"],["sk-proj-"+"A".repeat(40),"OpenAI API key"],["sb_secret_"+"A".repeat(24),"Supabase secret"],["NEXT_PUBLIC_"+"SUPABASE_SERVICE_ROLE_KEY","Privileged public variable"],["AIza"+"A".repeat(35),"Google API key"],["AKIA"+"A".repeat(16),"AWS access key ID"],["ghp_"+"A".repeat(36),"GitHub credential"]];
 for(const [value,label] of samples)if(!scan("sample.txt",value).some(f=>f.label===label&&!f.review))throw Error("Detector failed: "+label);
 if(!scan("sample.html","firebaseConfig = { apiKey: '"+ "AIza"+"A".repeat(35)+"' }").some(f=>f.review))throw Error("Firebase classification failed");
 if(scan("sample.ts","NEXT_PUBLIC_SUPABASE_URL=example\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=example").length)throw Error("Safe public configuration flagged");
 console.log("Credential scanner self-test passed.");process.exit(0);
}
let current=0,historical=0,reviewCount=0,skipped=0,inspected=0;
const seen=new Set();
function report(findings,phase,sha=""){
 for(const f of findings){
  const key=[phase,sha,f.path,f.line,f.label].join(":");
  if(seen.has(key))continue;seen.add(key);
  console.log(phase+" "+(sha?sha+" ":"")+f.path+":"+f.line+": "+f.label+(f.review?" (verify provider restrictions)":""));
  if(f.review)reviewCount++;else if(phase==="CURRENT")current++;else historical++;
 }
}
function inspect(path,bytes,phase,sha=""){
 if(bytes.length>limit){skipped++;return;}
 if(bytes.includes(0))return;
 inspected++;report(scan(path,bytes.toString("utf8")),phase,sha);
}
const tracked=git(["ls-files","-z"]).toString("utf8").split("\0").filter(Boolean);
for(const path of tracked){try{inspect(path,readFileSync(path),"CURRENT");}catch{skipped++;}}
if(process.argv.includes("--history")){
 const refs=git(["rev-list","--objects","--all"]).toString("utf8").split("\n").filter(Boolean);
 const objects=new Map(refs.map(line=>[line.split(" ",1)[0],line.slice(line.indexOf(" ")+1)]));
 const info=git(["cat-file","--batch-check=%(objectname) %(objecttype) %(objectsize)"],{input:[...objects.keys()].join("\n")+"\n"}).toString("utf8").split("\n").filter(Boolean);
 const blobs=[];
 for(const line of info){const [sha,type,size]=line.split(" ");if(type!=="blob")continue;if(Number(size)>limit){skipped++;continue;}blobs.push(sha);}
 for(let i=0;i<blobs.length;i+=16){
  const ids=blobs.slice(i,i+16);
  const buf=git(["cat-file","--batch"],{input:ids.join("\n")+"\n"});
  let pos=0;
  for(const id of ids){
   const end=buf.indexOf(10,pos);if(end<0)throw Error("Incomplete Git blob header");
   const [sha,type,size]=buf.subarray(pos,end).toString("utf8").split(" ");
   const n=Number(size);if(sha!==id||type!=="blob"||!Number.isSafeInteger(n))throw Error("Invalid Git blob response");
   pos=end+1;inspect(objects.get(id)||id,buf.subarray(pos,pos+n),"HISTORY",sha);pos+=n+1;
  }
 }
}
console.log("Scanned "+inspected+" text objects; current candidates="+current+", historical candidates="+historical+", public-config reviews="+reviewCount+", skipped="+skipped+".");
if(current||historical)process.exitCode=1;

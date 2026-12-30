import test from "node:test";
import assert from "node:assert/strict";
import {createClient,PRODUCT} from "./client.mjs";
import {ALLOWED_ACTIONS} from "./msr-integration.mjs";
const action=ALLOWED_ACTIONS[0],target="opaque-id-123",username="test.user";
const input={action,target,gateToken:"synthetic-proof"};
const ok=body=>({ok:true,json:async()=>body});
const response=b=>({approved:true,app:PRODUCT.id,action:b.action,digest:b.digest,approver:username,deviceBound:true,expires_in:120,approval_token:"synthetic-token"});
test("bound app approval; descriptor is not a mutation",async()=>{
 const c=createClient({username,fetchImpl:async(url,o)=>{
  assert.equal(url,"https://msr4096.com/api/approval/app-approve");assert.equal(o.redirect,"error");
  const b=JSON.parse(o.body);assert.deepEqual(Object.keys(b).sort(),["action","app","digest","gateToken","target","username"].sort());
  assert.equal(b.app,PRODUCT.id);assert.equal(b.target,target);return ok(response(b));
 }});
 assert.equal((await c.msr.requestApproval(input)).approval_token,"synthetic-token");
});
test("wrong action, target, or absent proof never sends",async()=>{
 const c=createClient({username,fetchImpl:()=>assert.fail("unexpected network")});
 for(const b of [{...input,action:"unknown"},{...input,target:"file|data"},{...input,gateToken:""}])await assert.rejects(c.msr.requestApproval(b));
});
test("binding and device/TTL mismatches fail closed",async()=>{
 for(const override of [{app:"other"},{digest:undefined},{deviceBound:false},{expires_in:121},{approval_token:""}]){
  const c=createClient({username,fetchImpl:async(_,o)=>ok({...response(JSON.parse(o.body)),...override})});
  await assert.rejects(c.msr.requestApproval(input));
 }
});
test("check is not approval and sends no gate token",async()=>{
 const c=createClient({username,fetchImpl:async(url,o)=>{
  assert.equal(url,"https://msr4096.com/api96/fresh-approval/check");
  const b=JSON.parse(o.body);assert.equal("gateToken" in b,false);return ok({ok:true,approved:false,product:b.product,action:b.action,digest:b.digest});
 }});
 assert.equal((await c.msr.checkApproval(input)).approved,false);
});
test("sealed validation refuses extra fields before transmission",async()=>{
 const b64=n=>Buffer.alloc(n).toString("base64url");
 const env={product:PRODUCT.id,version:1,record_id:"record-id-0123456",account_ref:"account-ref-0123456",suite_id:"96-NEON-1",epoch:1,size_bucket:1024,ciphertext:b64(1052),wrapped_dek_owner:b64(60),wrapped_dek_recovery:null,created_minute:1};
 let calls=0;
 const c=createClient({username,fetchImpl:async(url,o)=>{calls++;assert.equal(url,"https://msr4096.com/api96/sealed/validate");assert.deepEqual(JSON.parse(o.body),{product:PRODUCT.id,envelope:env});return ok({ok:true,product:PRODUCT.id,stored:false,decryptableByServer:false});}});
 await assert.rejects(c.msr.validateServerEnvelope({...env,plaintext:"forbidden"}));
 assert.equal(calls,0);assert.equal((await c.msr.validateServerEnvelope(env)).stored,false);assert.equal(calls,1);
});

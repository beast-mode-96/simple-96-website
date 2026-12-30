import {test} from "node:test";
import assert from "node:assert/strict";
import transfer from "../device-transfer.js";
const key=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
const pub=await crypto.subtle.exportKey("jwk",key.publicKey);
test("request has only public fields; rejects private key and hidden fields",()=>{
  const req=transfer.makeRequest("test96","device-123456",pub);
  assert.deepEqual(transfer.readRequest(JSON.stringify(req)),req);
  assert.equal(req.publicKey.d,undefined);
  assert.throws(()=>transfer.makeRequest("test96","device-123456",{...pub,d:"secret"}));
  assert.throws(()=>transfer.readRequest(JSON.stringify({...req,privateKey:"fake"})));
});
test("transfer payload binds current/new device IDs and both coordinates",async()=>{
  const payload=transfer.payload("reclaim","test96","device-abcdef","device-123456",pub);
  assert.deepEqual(JSON.parse(payload),["simple96","device-transfer-v2","reclaim","test96","device-abcdef","device-123456",pub.x,pub.y]);
  const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key.privateKey,new TextEncoder().encode(payload));
  assert.equal(transfer.signature(Buffer.from(sig).toString("base64url")),true);
  assert.equal(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key.publicKey,sig,new TextEncoder().encode(payload)),true);
  assert.equal(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key.publicKey,sig,new TextEncoder().encode(transfer.payload("reclaim","test96","device-abcdef","device-654321",pub))),false);
});

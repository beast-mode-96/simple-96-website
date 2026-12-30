// Public wire format shared with the private Simple96 server. Transfer
// requests contain only the new device's public key and opaque identifier.
(function(root) {
  "use strict";
  function user(v) { return typeof v==="string" && /^[a-z0-9][a-z0-9._]{1,18}[a-z0-9]$/.test(v); }
  function device(v) { return typeof v==="string" && /^device-[A-Za-z0-9_-]{6,80}$/.test(v); }
  function coord(v) { return typeof v==="string" && /^[A-Za-z0-9_-]{43}$/.test(v); }
  function publicKey(key) {
    if(!key || key.kty!=="EC" || key.crv!=="P-256" || !coord(key.x) || !coord(key.y) || key.d!==undefined) throw new Error("invalid public key");
    return {kty:"EC",crv:"P-256",x:key.x,y:key.y};
  }
  function makeRequest(username,deviceKeyId,key) {
    if(!user(username)||!device(deviceKeyId))throw new Error("invalid transfer identifiers");
    return {version:2,username:username,deviceKeyId:deviceKeyId,publicKey:publicKey(key)};
  }
  function readRequest(text) {
    if(typeof text!=="string"||text.length>1024)throw new Error("invalid transfer request");
    var obj=JSON.parse(text);
    if(!obj||obj.version!==2||Object.keys(obj).sort().join(",")!=="deviceKeyId,publicKey,username,version")throw new Error("invalid transfer request");
    return makeRequest(obj.username,obj.deviceKeyId,obj.publicKey);
  }
  function payload(action,username,oldId,newId,key) {
    if(!["reclaim","rotate"].includes(action)||!user(username)||!device(oldId)||!device(newId)||oldId===newId)throw new Error("invalid device change");
    var pub=publicKey(key);
    return JSON.stringify(["simple96","device-transfer-v2",action,username,oldId,newId,pub.x,pub.y]);
  }
  function signature(v) { return typeof v==="string" && /^[A-Za-z0-9_-]{86}$/.test(v); }
  function newId() {
    return "device-"+Array.from(crypto.getRandomValues(new Uint8Array(16)),function(b){return b.toString(16).padStart(2,"0");}).join("");
  }
  var api={makeRequest:makeRequest,readRequest:readRequest,payload:payload,signature:signature,newId:newId};
  root.Simple96Transfer=api;
  if(typeof module!=="undefined")module.exports=api;
})(typeof window!=="undefined"?window:globalThis);

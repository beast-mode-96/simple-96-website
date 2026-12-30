// Public MSR integration contract; no private core, secrets, or customer content.
// Approval is not a mutation. The product backend must atomically consume
// the returned token, and real device confirmation is a separate prerequisite.
import { isServerEnvelope } from "./server-envelope.mjs";
const BASE = "https://msr4096.com";
export const ALLOWED_ACTIONS = Object.freeze(["delete-account","export","recovery"]);
export const PRODUCT_ID = "simple-96";
const USER = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const REF = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export function createMsrIntegration({username, fetchImpl=(...a)=>fetch(...a)}={}) {
  if(typeof username!=="string" || !USER.test(username)) throw new Error("bad_username");
  async function post(path,body) {
    const response=await fetchImpl(BASE+path,{method:"POST",redirect:"error",cache:"no-store",
      credentials:"omit",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    if(!response?.ok) throw new Error("MSR refused");
    const data=await response.json();
    if(!data || typeof data!=="object" || Array.isArray(data)) throw new Error("MSR refused");
    return data;
  }
  async function binding({action,target}={}) {
    if(!ALLOWED_ACTIONS.includes(action) || typeof target!=="string" || !REF.test(target)) throw new Error("Invalid approval binding");
    const bytes=new TextEncoder().encode([PRODUCT_ID,action,target,username].join("|"));
    const digest=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(v=>v.toString(16).padStart(2,"0")).join("");
    return {product:PRODUCT_ID,username,action,target,digest};
  }
  return Object.freeze({
    allowedActions:ALLOWED_ACTIONS,
    async checkApproval(input) {
      const b=await binding(input);
      const r=await post("/api96/fresh-approval/check",b);
      if(r.ok!==true || r.approved!==false || r.product!==b.product || r.action!==b.action || r.digest!==b.digest) throw new Error("MSR check mismatch");
      return Object.freeze({...b,approved:false});
    },
    async requestApproval({action,target,gateToken}={}) {
      const {product,...b}=await binding({action,target});
      if(typeof gateToken!=="string" || !gateToken || gateToken.length>4096) throw new Error("Fresh MSR gate proof required");
      const r=await post("/api/approval/app-approve",{app:product,...b,gateToken});
      if(r.approved!==true || r.app!==product || r.action!==b.action || r.digest!==b.digest ||
         r.approver!==username || r.deviceBound!==true || !Number.isSafeInteger(r.expires_in) ||
         r.expires_in<1 || r.expires_in>120 || typeof r.approval_token!=="string" ||
         !r.approval_token || r.approval_token.length>4096) throw new Error("MSR approval mismatch");
      return Object.freeze({approved:true,app:product,action:b.action,digest:b.digest,approver:username,
        deviceBound:true,expires_in:r.expires_in,approval_token:r.approval_token});
    },
    async validateServerEnvelope(envelope) {
      if(!isServerEnvelope(envelope,PRODUCT_ID)) throw new Error("Invalid sealed wire envelope");
      const r=await post("/api96/sealed/validate",{product:PRODUCT_ID,envelope});
      if(r.ok!==true || r.product!==PRODUCT_ID || r.stored!==false || r.decryptableByServer!==false) throw new Error("MSR sealed validation mismatch");
      return Object.freeze({ok:true,product:PRODUCT_ID,stored:false,decryptableByServer:false,productionReady:false});
    }
  });
}

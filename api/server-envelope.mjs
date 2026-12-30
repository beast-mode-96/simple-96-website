// Public wire-format validator. No keys, encryption, or private implementation.
export const SERVER_SUITE = "96-NEON-1";
export const SERVER_BUCKETS = Object.freeze([1024, 4096, 16384, 65536, 262144]);
const FIELDS = Object.freeze(["record_id","account_ref","product","suite_id","epoch","size_bucket",
  "ciphertext","wrapped_dek_owner","wrapped_dek_recovery","version","created_minute"]);
const B64 = /^[A-Za-z0-9_-]+$/;
const byteLen = value => typeof value === "string" && B64.test(value) && value.length % 4 !== 1
  ? Math.floor(value.length * 3 / 4) : -1;
const opaque = (v,min,max) => typeof v === "string" && B64.test(v) && v.length>=min && v.length<=max;
export function isServerEnvelope(row, product) {
  if (!row || typeof row !== "object" || Array.isArray(row) ||
      Object.keys(row).length !== FIELDS.length || !FIELDS.every(k=>Object.hasOwn(row,k))) return false;
  return row.product === product && typeof product === "string" && row.suite_id === SERVER_SUITE &&
    row.version === 1 && Number.isSafeInteger(row.epoch) && row.epoch>0 &&
    SERVER_BUCKETS.includes(row.size_bucket) && opaque(row.record_id,16,64) &&
    opaque(row.account_ref,16,128) && byteLen(row.ciphertext)===row.size_bucket+28 &&
    byteLen(row.wrapped_dek_owner)===60 &&
    (row.wrapped_dek_recovery===null || byteLen(row.wrapped_dek_recovery)===60) &&
    Number.isSafeInteger(row.created_minute) && row.created_minute>=0;
}

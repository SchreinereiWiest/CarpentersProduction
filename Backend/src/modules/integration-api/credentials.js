import { createHash, createPublicKey, randomBytes, randomUUID, timingSafeEqual, verify } from "node:crypto";
import { POLICY_VERSION } from "./policy.js";

export const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,99}$/;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;

export const digest = value => createHash("sha256").update(value).digest("hex");

export function createCredential(tenantId) {
  const id = randomUUID();
  const raw = `cp1.${tenantId}.${id}.${randomBytes(32).toString("base64url")}`;
  return { raw, data: { id, prefix: `cp1-${id.slice(0, 8)}`, verifier: digest(raw) } };
}

export function parseCredential(header) {
  const match = /^Bearer (cp1\.([0-9a-f-]{36})\.([0-9a-f-]{36})\.[A-Za-z0-9_-]{43})$/i.exec(header ?? "");
  if (!match || !UUID_PATTERN.test(match[2]) || !UUID_PATTERN.test(match[3])) return null;
  return { raw: match[1], tenantId: match[2], id: match[3] };
}

export function verifyCredential(raw, storedVerifier) {
  if (!/^[0-9a-f]{64}$/.test(storedVerifier ?? "")) return false;
  return timingSafeEqual(Buffer.from(digest(raw), "hex"), Buffer.from(storedVerifier, "hex"));
}

export function normalizeDelegationKey(pem) {
  if (typeof pem !== "string" || pem.length > 240
      || !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(pem)) return null;
  try {
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== "ed25519") return null;
    return {
      publicKey: key.export({ type: "spki", format: "pem" }),
      keyId: digest(key.export({ type: "spki", format: "der" }))
    };
  } catch {
    return null;
  }
}

function decodeSegment(encoded) {
  const value = Buffer.from(encoded, "base64url");
  if (value.toString("base64url") !== encoded) throw new Error("Invalid encoding");
  const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(value));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid object");
  return parsed;
}

const claimKeys = [
  "iss", "aud", "sub", "tenant", "service", "token", "run", "step", "operation",
  "bodyHash", "serviceGrantVersion", "tokenGrantVersion", "policyVersion", "iat", "nbf", "exp", "jti"
];

export function verifyDelegation(proof, { service, token, operation, bodyHash, now }) {
  if (!service.publicKey || !service.issuer || typeof proof !== "string" || proof.length > 2048
      || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(proof)) return null;

  try {
    const [headerPart, claimsPart, signature] = proof.split(".");
    const header = decodeSegment(headerPart);
    if (Object.keys(header).length !== 3 || header.alg !== "EdDSA"
        || header.typ !== "cp-delegation+jwt" || header.kid !== service.keyId) return null;
    const signatureBytes = Buffer.from(signature, "base64url");
    if (signatureBytes.toString("base64url") !== signature
        || !verify(null, Buffer.from(`${headerPart}.${claimsPart}`), service.publicKey, signatureBytes)) return null;

    const claims = decodeSegment(claimsPart);
    if (Object.keys(claims).length !== claimKeys.length || !claimKeys.every(key => Object.hasOwn(claims, key))) return null;

    const seconds = Math.floor(now.getTime() / 1000);
    if (claims.iss !== service.issuer || claims.aud !== service.audience
        || claims.tenant !== service.tenantId || claims.service !== service.id || claims.token !== token.id
        || claims.operation !== operation || claims.bodyHash !== bodyHash
        || claims.serviceGrantVersion !== service.grantVersion || claims.tokenGrantVersion !== token.grantVersion
        || claims.policyVersion !== POLICY_VERSION
        || typeof claims.sub !== "string" || !IDENTIFIER_PATTERN.test(claims.sub)
        || ![claims.run, claims.step].every(value => typeof value === "string" && UUID_PATTERN.test(value))
        || typeof claims.jti !== "string" || !NONCE_PATTERN.test(claims.jti)
        || ![claims.iat, claims.nbf, claims.exp].every(Number.isSafeInteger)
        || claims.iat > claims.nbf || claims.nbf > seconds || claims.exp <= seconds
        || claims.exp - claims.iat > 60) return null;
    return claims;
  } catch {
    return null;
  }
}

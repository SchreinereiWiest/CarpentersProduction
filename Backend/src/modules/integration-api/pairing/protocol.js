import { randomBytes, verify } from "node:crypto";
import { TLSSocket } from "node:tls";
import { digest, UUID_PATTERN } from "../credentials.js";
import { serviceAudience } from "../policy.js";

export const version = "1";
export const membershipScope = "identity.membership.verify";
export const membershipPolicyVersion = 1;
export const pairingPath = "/api/pairing/v1";
export const membershipPath = "/api/identity/v1";
export const enrollmentMs = 15 * 60_000;
export const proofSeconds = 45;
export const pairingEnabled = () => process.env.SERVICE_PAIRING_ENABLED === "true";
export const fingerprintPattern = /^[a-f0-9]{64}$/;
export const noncePattern = /^[A-Za-z0-9_-]{22,64}$/;
export const instanceSan = (target, id) => `urn:cp-pairing:${target}:${id}`;
export const audienceFor = (target, id) => target === "design-suite"
  ? `cp-membership-v1:${digest(serviceAudience()).slice(0, 20)}:${id}`
  : serviceAudience();

export class PairingError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
export const invalid = () => { throw new PairingError(400, "INVALID_INPUT"); };
export const missing = () => { throw new PairingError(404, "NOT_FOUND"); };
export const denied = () => { throw new PairingError(401, "INVALID_CREDENTIALS"); };
export const conflict = () => { throw new PairingError(409, "PAIRING_STATE_CONFLICT"); };

export function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      !Object.keys(value).every(key => allowed.includes(key)) || !required.every(key => Object.hasOwn(value, key))) invalid();
  return value;
}

export function string(value, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) invalid();
  return value.trim();
}

export function uuid(value) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) invalid();
  return value;
}

export function integer(value, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) invalid();
  return value;
}

export function makeEnrollment(tenantId, id) {
  return {
    code: `cpp1.${tenantId}.${id}.${randomBytes(32).toString("base64url")}`,
    challenge: randomBytes(24).toString("base64url")
  };
}

export function getPrivatePeer(req) {
  if (!(req.socket instanceof TLSSocket) || !req.socket.authorized) return null;
  const certificate = req.socket.getPeerX509Certificate();
  if (!certificate || Date.parse(certificate.validFrom) > Date.now() ||
      !(Date.parse(certificate.validTo) > Date.now())) return null;
  return { san: certificate.subjectAltName, fingerprint: digest(certificate.raw) };
}

export function matchesPeer(peer, pairing, fingerprint) {
  return peer?.san === `URI:${instanceSan(pairing.target, pairing.instanceId)}`
    && peer.fingerprint === fingerprint;
}

function decode(value) {
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value) throw new Error("Invalid encoding");
  return bytes;
}

const decodeJson = value => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decode(value)));

export function verifyPairingProof(proof, { key, pairing, peer, operation, bodyHash, now = Date.now() }) {
  if (!key?.publicKey || typeof proof !== "string" || proof.length > 3072 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/.test(proof)) return null;
  try {
    const [head, payload, signature] = proof.split(".");
    const header = fields(decodeJson(head), ["alg", "typ", "kid"]);
    if (header.alg !== "EdDSA" || header.typ !== "cp-pairing+jwt" || header.kid !== key.keyId ||
        !verify(null, Buffer.from(`${head}.${payload}`), key.publicKey, decode(signature))) return null;
    const grant = fields(decodeJson(payload),
      ["version", "tenant", "pairing", "instance", "aud", "operation", "bodyHash", "fingerprint", "iat", "exp", "jti"]);
    const seconds = Math.floor(now / 1000);
    if (grant.version !== version || grant.tenant !== pairing.tenantId || grant.pairing !== pairing.id ||
        grant.instance !== pairing.instanceId || grant.aud !== pairing.audience || grant.operation !== operation ||
        grant.bodyHash !== bodyHash || grant.fingerprint !== peer.fingerprint || !Number.isSafeInteger(grant.iat) ||
        !Number.isSafeInteger(grant.exp) || grant.iat > seconds || grant.exp <= seconds ||
        grant.exp - grant.iat > proofSeconds || typeof grant.jti !== "string" || !noncePattern.test(grant.jti)) return null;
    return { nonce: grant.jti, expiresAt: new Date(grant.exp * 1_000) };
  } catch {
    return null;
  }
}

export function membershipNonce(time, nonce) {
  if (typeof time !== "string" || !/^\d{10}$/.test(time) ||
      typeof nonce !== "string" || !noncePattern.test(nonce)) return null;
  const seconds = Math.floor(Date.now() / 1000);
  const issued = Number(time);
  if (issued > seconds || issued + proofSeconds <= seconds) return null;
  return { nonce, expiresAt: new Date((issued + proofSeconds) * 1_000) };
}

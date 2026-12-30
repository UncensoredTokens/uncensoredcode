import { DEFAULT_UNCENSOREDTOKENS_BASE_URL, type UtEntitlements } from "@uncensoredcode/protocol";
import { mapUtEntitlementsPayload } from "@uncensoredcode/providers";

const MAX_UT_RESPONSE_BYTES = 64 * 1024;
const ALLOWED_UT_ORIGINS = new Set(["https://uncensoredtokens.com", "https://www.uncensoredtokens.com"]);

export interface PkcePair {
  verifier: string;
  challenge: string;
  state: string;
}

export interface UtExchangeResult {
  apiKey: string;
  signInKey?: string;
  entitlements: UtEntitlements;
}

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function createPkcePair(): Promise<PkcePair> {
  const verifierBytes = new Uint8Array(32);
  const stateBytes = new Uint8Array(18);
  crypto.getRandomValues(verifierBytes);
  crypto.getRandomValues(stateBytes);
  const verifier = base64Url(verifierBytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = base64Url(new Uint8Array(digest));
  return { verifier, challenge, state: base64Url(stateBytes) };
}

export function maskUtSignInKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const tail = trimmed.slice(-4);
  return `••••-••••-••••-${tail}`;
}

export function utSiteOrigin(baseUrl?: string): string {
  const raw = (baseUrl || DEFAULT_UNCENSOREDTOKENS_BASE_URL).trim();
  try {
    return new URL(raw).origin;
  } catch {
    return "https://uncensoredtokens.com";
  }
}

export function utApiBase(baseUrl?: string): string {
  const raw = (baseUrl || DEFAULT_UNCENSOREDTOKENS_BASE_URL).trim().replace(/\/+$/, "");
  return raw || DEFAULT_UNCENSOREDTOKENS_BASE_URL;
}

export function validateAllowedUtApiBase(baseUrl?: string): string {
  const normalized = utApiBase(baseUrl);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("Invalid UncensoredTokens API base URL.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("UncensoredTokens API base URL must not contain credentials, query, or fragment.");
  }
  if (parsed.protocol === "https:" && ALLOWED_UT_ORIGINS.has(parsed.origin)) {
    return normalized;
  }
  const allowDevLocal = process.env.UNCENSOREDCODE_ALLOW_LOCAL_UT === "1";
  if (allowDevLocal && parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")) {
    return normalized;
  }
  throw new Error("Only the official https://uncensoredtokens.com API origin is allowed.");
}

async function readBoundedText(res: Response, maxBytes = MAX_UT_RESPONSE_BYTES): Promise<string> {
  const buf = await res.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    throw new Error("UncensoredTokens response exceeded size limit.");
  }
  return new TextDecoder().decode(buf);
}

export async function exchangeUtCode(
  apiBase: string,
  code: string,
  verifier: string,
): Promise<{ status: "pending" } | { status: "retry"; statusCode: number } | { status: "ok"; data: UtExchangeResult }> {
  const safeBase = validateAllowedUtApiBase(apiBase);
  const res = await fetch(`${safeBase}/auth/device/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 202) {
    return { status: "pending" };
  }
  if (res.status === 429 || res.status >= 500) {
    return { status: "retry", statusCode: res.status };
  }
  const text = await readBoundedText(res);
  if (!res.ok) {
    throw new Error(`UncensoredTokens exchange failed (HTTP ${res.status}).`);
  }
  const json = JSON.parse(text) as Record<string, unknown>;
  const apiKey = typeof json.api_key === "string" ? json.api_key : "";
  const entitlements = mapUtEntitlementsPayload(json.entitlements);
  if (!apiKey || !entitlements) {
    throw new Error("UncensoredTokens returned an incomplete connection payload.");
  }
  const signInKey = typeof json.signin_key === "string" && json.signin_key.trim() ? json.signin_key.trim() : undefined;
  return { status: "ok", data: { apiKey, signInKey, entitlements } };
}

export async function startUtDeviceCode(
  apiBase: string,
  challenge: string,
  clientLabel: string,
): Promise<{ deviceCode: string; userCode: string; verificationUri: string; expiresAt: string; intervalSec: number }> {
  const safeBase = validateAllowedUtApiBase(apiBase);
  const res = await fetch(`${safeBase}/auth/device/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code_challenge: challenge, client_label: clientLabel }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  const text = await readBoundedText(res);
  if (!res.ok) {
    throw new Error(`Could not start device login (HTTP ${res.status}).`);
  }
  const json = JSON.parse(text) as Record<string, unknown>;
  return {
    deviceCode: String(json.device_code ?? ""),
    userCode: String(json.user_code ?? ""),
    verificationUri: String(json.verification_uri ?? ""),
    expiresAt: String(json.expires_at ?? ""),
    intervalSec: Number(json.interval ?? 5),
  };
}

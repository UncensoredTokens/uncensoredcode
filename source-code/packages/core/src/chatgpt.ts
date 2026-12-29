import { createHash, randomBytes } from "node:crypto";
import { UNCENSOREDCODE_VERSION } from "@uncensoredcode/protocol";

export const CHATGPT_DYNAMIC_CLIENT_ID = "dynamic_agent_client";
export const CHATGPT_APP_NAME = "UncensoredCode";
export const CHATGPT_RESOURCE = "https://api.openai.com/v1";
export const CHATGPT_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "resource.invoke",
  "chatgpt.tokens.use.direct",
];
export const CHATGPT_PLAN_SCOPE = "chatgpt.tokens.use.direct";

export type ChatGptFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ChatGptEndpoints {
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  jwksUrl: string;
  issuer: string;
  apiBaseUrl: string;
}

export const DEFAULT_CHATGPT_ENDPOINTS: ChatGptEndpoints = {
  authorizeUrl: "https://auth.openai.com/api/accounts/authorize",
  tokenUrl: "https://auth.openai.com/api/accounts/oauth/token",
  revokeUrl: "https://auth.openai.com/api/accounts/oauth/revoke",
  jwksUrl: "https://auth.openai.com/.well-known/jwks.json",
  issuer: "https://auth.openai.com",
  apiBaseUrl: CHATGPT_RESOURCE,
};

export interface ChatGptTokenResponse {
  accessToken: string;
  refreshToken: string;
  idToken?: string;
  expiresIn: number;
  scopes: string[];
  serverNow?: number;
}

export interface ChatGptCredential {
  version: 1;
  providerId: string;
  clientId: string;
  hostId: string;
  issuer: string;
  subject: string;
  email?: string;
  idToken: string;
  accessToken: string;
  refreshToken: string;
  scopes: string[];
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Pkce {
  verifier: string;
  challenge: string;
}

export function base64Url(input: Uint8Array | string): string {
  return Buffer.from(input).toString("base64url");
}

export function randomToken(bytes = 32): string {
  return base64Url(randomBytes(bytes));
}

export function createPkce(): Pkce {
  const verifier = randomToken(48);
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function numeric(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export class ChatGptAuthError extends Error {
  code: string;

  constructor(message: string, code = "chatgpt_auth_error") {
    super(message);
    this.name = "ChatGptAuthError";
    this.code = code;
  }
}

function parseTokenResponse(payload: unknown, fallbackRefreshToken?: string, serverNow?: number): ChatGptTokenResponse {
  const raw = record(payload);
  if (!raw) throw new ChatGptAuthError("ChatGPT returned an invalid token response.", "invalid_token_response");
  const accessToken = text(raw.access_token);
  const refreshToken = text(raw.refresh_token) ?? fallbackRefreshToken;
  if (!accessToken || !refreshToken) {
    throw new ChatGptAuthError("ChatGPT did not return renewable credentials. Sign in again.", "invalid_token_response");
  }
  const expiresIn = numeric(raw.expires_in) ?? 3600;
  const scope = text(raw.scope);
  const idToken = text(raw.id_token);
  return {
    accessToken,
    refreshToken,
    ...(idToken ? { idToken } : {}),
    expiresIn: Math.max(30, expiresIn),
    scopes: scope ? scope.split(/\s+/).filter(Boolean) : [],
    ...(serverNow !== undefined ? { serverNow } : {}),
  };
}

function responseServerTime(response: Response): number | undefined {
  const header = response.headers.get("date");
  if (!header) return undefined;
  const parsed = Date.parse(header);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function tokenUserAgent(): string {
  return `UncensoredCode/${UNCENSOREDCODE_VERSION}`;
}

async function postTokenForm(
  fetchImpl: ChatGptFetch,
  url: string,
  form: Record<string, string>,
): Promise<{ payload: unknown; serverNow?: number }> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": tokenUserAgent(),
      },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new ChatGptAuthError(`Could not reach ChatGPT sign-in: ${err instanceof Error ? err.message : String(err)}`, "network_error");
  }
  const rawText = await response.text().catch(() => "");
  let payload: unknown;
  try {
    payload = rawText ? JSON.parse(rawText) : {};
  } catch {
    payload = undefined;
  }
  if (!response.ok) {
    const raw = record(payload);
    const code = text(raw?.error) ?? `http_${response.status}`;
    const description = text(raw?.error_description) ?? text(raw?.detail) ?? rawText.slice(0, 300);
    if (
      code === "invalid_grant" ||
      code === "invalid_refresh_token" ||
      code === "token_expired" ||
      code === "refresh_token_expired" ||
      code === "refresh_token_invalidated" ||
      code === "refresh_token_reused"
    ) {
      throw new ChatGptAuthError("This ChatGPT sign-in has expired or was revoked. Connect ChatGPT Plan again.", "chatgpt_reconnect");
    }
    throw new ChatGptAuthError(
      `ChatGPT sign-in failed (${code})${description ? `: ${description}` : ""}.`,
      code === "access_denied" ? "access_denied" : "chatgpt_auth_error",
    );
  }
  const serverNow = responseServerTime(response);
  return { payload, ...(serverNow !== undefined ? { serverNow } : {}) };
}

export async function exchangeChatGptCode(
  endpoints: ChatGptEndpoints,
  fetchImpl: ChatGptFetch,
  input: { code: string; clientId: string; redirectUri: string; verifier: string },
): Promise<ChatGptTokenResponse> {
  const result = await postTokenForm(fetchImpl, endpoints.tokenUrl, {
    grant_type: "authorization_code",
    client_id: input.clientId,
    code: input.code,
    code_verifier: input.verifier,
    redirect_uri: input.redirectUri,
    resource: CHATGPT_RESOURCE,
  });
  return parseTokenResponse(result.payload, undefined, result.serverNow);
}

export async function refreshChatGptCredential(
  endpoints: ChatGptEndpoints,
  fetchImpl: ChatGptFetch,
  credential: ChatGptCredential,
): Promise<ChatGptCredential> {
  const result = await postTokenForm(fetchImpl, endpoints.tokenUrl, {
    grant_type: "refresh_token",
    client_id: credential.clientId,
    refresh_token: credential.refreshToken,
    resource: CHATGPT_RESOURCE,
  });
  const token = parseTokenResponse(result.payload, credential.refreshToken, result.serverNow);
  const now = new Date();
  return {
    ...credential,
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    idToken: token.idToken ?? credential.idToken,
    scopes: token.scopes.length > 0 ? token.scopes : credential.scopes,
    expiresAt: new Date(now.getTime() + token.expiresIn * 1000).toISOString(),
    updatedAt: now.toISOString(),
  };
}

export async function revokeChatGptCredential(
  endpoints: ChatGptEndpoints,
  fetchImpl: ChatGptFetch,
  credential: ChatGptCredential,
): Promise<boolean> {
  try {
    const response = await fetchImpl(endpoints.revokeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        "User-Agent": tokenUserAgent(),
      },
      body: new URLSearchParams({
        token: credential.refreshToken,
        token_type_hint: "refresh_token",
        client_id: credential.clientId,
      }).toString(),
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function decodeJwtPart(part: string): Record<string, unknown> | undefined {
  try {
    return record(JSON.parse(Buffer.from(part, "base64url").toString("utf8")));
  } catch {
    return undefined;
  }
}

export interface IdTokenClaims {
  issuer: string;
  subject: string;
  email?: string;
  audience: string;
}

let jwksCache:
  | { url: string; keys: Record<string, unknown>[]; fetchedAt: number; serverTime?: number }
  | undefined;

async function loadJwks(
  fetchImpl: ChatGptFetch,
  url: string,
): Promise<{ keys: Record<string, unknown>[]; serverNow?: number }> {
  if (jwksCache && jwksCache.url === url && Date.now() - jwksCache.fetchedAt < 5 * 60 * 1000) {
    const serverNow =
      jwksCache.serverTime !== undefined ? jwksCache.serverTime + (Date.now() - jwksCache.fetchedAt) : undefined;
    return { keys: jwksCache.keys, ...(serverNow !== undefined ? { serverNow } : {}) };
  }
  const response = await fetchImpl(url, {
    headers: { Accept: "application/json", "User-Agent": tokenUserAgent() },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new ChatGptAuthError("Could not verify the ChatGPT identity token.", "invalid_id_token");
  const payload = record(await response.json().catch(() => undefined));
  const keys = Array.isArray(payload?.keys)
    ? payload.keys.filter((item): item is Record<string, unknown> => record(item) !== undefined)
    : [];
  if (keys.length === 0) throw new ChatGptAuthError("ChatGPT returned no identity signing keys.", "invalid_id_token");
  const fetchedAt = Date.now();
  const serverTime = responseServerTime(response);
  jwksCache = { url, keys, fetchedAt, ...(serverTime !== undefined ? { serverTime } : {}) };
  return { keys, ...(serverTime !== undefined ? { serverNow: serverTime } : {}) };
}

export async function verifyChatGptIdToken(
  fetchImpl: ChatGptFetch,
  endpoints: ChatGptEndpoints,
  input: { idToken: string; clientId: string; nonce?: string; now?: Date },
): Promise<IdTokenClaims> {
  const parts = input.idToken.split(".");
  if (parts.length !== 3) throw new ChatGptAuthError("ChatGPT returned an invalid identity token.", "invalid_id_token");
  const header = decodeJwtPart(parts[0]);
  const claims = decodeJwtPart(parts[1]);
  if (!header || !claims || header.alg !== "RS256" || typeof header.kid !== "string") {
    throw new ChatGptAuthError("ChatGPT returned an unsupported identity token.", "invalid_id_token");
  }
  const jwks = await loadJwks(fetchImpl, endpoints.jwksUrl);
  const jwk = jwks.keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new ChatGptAuthError("ChatGPT identity signing key was not found.", "invalid_id_token");
  let valid = false;
  try {
    const keyData = jwk as unknown as {
      kty: string;
      n?: string;
      e?: string;
      alg?: string;
      kid?: string;
      use?: string;
      key_ops?: string[];
      ext?: boolean;
    };
    const key = await crypto.subtle.importKey("jwk", keyData, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, Buffer.from(parts[2], "base64url"), Buffer.from(`${parts[0]}.${parts[1]}`));
  } catch {
    valid = false;
  }
  if (!valid) throw new ChatGptAuthError("ChatGPT identity token signature is invalid.", "invalid_id_token");
  const issuer = text(claims.iss);
  const subject = text(claims.sub);
  const audiences = typeof claims.aud === "string" ? [claims.aud] : Array.isArray(claims.aud) ? claims.aud.filter((item): item is string => typeof item === "string") : [];
  const exp = numeric(claims.exp);
  const now = input.now?.getTime() ?? jwks.serverNow ?? Date.now();
  if (issuer !== endpoints.issuer) throw new ChatGptAuthError("ChatGPT identity token has the wrong issuer.", "invalid_id_token");
  if (!subject) throw new ChatGptAuthError("ChatGPT identity token has no subject.", "invalid_id_token");
  if (!audiences.includes(input.clientId)) throw new ChatGptAuthError("ChatGPT identity token was issued for another client.", "invalid_id_token");
  if (exp === undefined || exp * 1000 < now - 5 * 60 * 1000) {
    throw new ChatGptAuthError("ChatGPT identity token is expired or this computer's clock is out of sync.", "invalid_id_token");
  }
  if (input.nonce !== undefined && claims.nonce !== input.nonce) {
    throw new ChatGptAuthError("ChatGPT identity token nonce does not match this sign-in.", "invalid_id_token");
  }
  const email = text(claims.email);
  return { issuer, subject, audience: input.clientId, ...(email ? { email } : {}) };
}

export function buildChatGptAuthorizeUrl(
  endpoints: ChatGptEndpoints,
  input: {
    redirectUri: string;
    state: string;
    nonce: string;
    challenge: string;
    hostId: string;
    clientId?: string;
    idTokenHint?: string;
    loginHint?: string;
  },
): string {
  const params = new URLSearchParams({
    client_id: input.clientId ?? CHATGPT_DYNAMIC_CLIENT_ID,
    ext_agent_host_id: input.hostId,
    response_type: "code",
    redirect_uri: input.redirectUri,
    scope: CHATGPT_SCOPES.join(" "),
    resource: CHATGPT_RESOURCE,
    state: input.state,
    nonce: input.nonce,
    code_challenge_method: "S256",
    code_challenge: input.challenge,
  });
  if (!input.clientId) params.set("agent_name_hint", CHATGPT_APP_NAME);
  if (input.idTokenHint) params.set("id_token_hint", input.idTokenHint);
  if (input.loginHint) params.set("login_hint", input.loginHint);
  return `${endpoints.authorizeUrl}?${params.toString()}`;
}

export function parseChatGptRedirect(input: string): { code?: string; clientId?: string; state?: string; error?: string } {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return { code: trimmed };
  try {
    const url = new URL(trimmed);
    const code = url.searchParams.get("code") ?? undefined;
    const clientId = url.searchParams.get("client_id") ?? undefined;
    const state = url.searchParams.get("state") ?? undefined;
    const error = url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? undefined;
    return {
      ...(code ? { code } : {}),
      ...(clientId ? { clientId } : {}),
      ...(state ? { state } : {}),
      ...(error ? { error } : {}),
    };
  } catch {
    return {};
  }
}

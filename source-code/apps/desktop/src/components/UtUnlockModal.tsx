import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Eye, EyeOff, Lock, RefreshCw, ShieldCheck, X } from "lucide-react";
import type { UtEntitlements, UtSignInKeyResult } from "@uncensoredcode/protocol";
import { openExternal, type UncensoredCodeClient } from "../api";
import { Badge } from "./ui";

const ALLOWED_UT_ORIGINS = new Set(["https://uncensoredtokens.com", "https://www.uncensoredtokens.com"]);

function safeUtExternalUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" && ALLOWED_UT_ORIGINS.has(parsed.origin)) return parsed.toString();
    if (parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")) return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

export interface UtUnlockModalProps {
  api: UncensoredCodeClient;
  providerId: string;
  modelId?: string;
  reason?: "subscription_required" | "quota_exhausted";
  entitlements?: UtEntitlements | null;
  onRefresh: () => Promise<UtEntitlements | null>;
  onClose: () => void;
}

export function UtUnlockModal({
  api,
  providerId,
  modelId,
  reason = "subscription_required",
  entitlements,
  onRefresh,
  onClose,
}: UtUnlockModalProps) {
  const [signInInfo, setSignInInfo] = useState<UtSignInKeyResult | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyTarget, setBusyTarget] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    api
      .utSignInKey(providerId, false)
      .then((res) => {
        if (mountedRef.current) setSignInInfo(res);
      })
      .catch(() => {
        void 0;
      });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("keydown", onKey);
    };
  }, [api, providerId, onClose]);

  const handleToggleReveal = async () => {
    if (revealedKey) {
      setRevealedKey(null);
      return;
    }
    try {
      const res = await api.utSignInKey(providerId, true);
      if (mountedRef.current && res.key) setRevealedKey(res.key);
    } catch {
      if (mountedRef.current) setError("Could not read your Sign-In Key from the OS keychain.");
    }
  };

  const handleCopy = async () => {
    try {
      const key = revealedKey ?? (await api.utSignInKey(providerId, true)).key;
      if (!key) return;
      await navigator.clipboard.writeText(key);
      if (mountedRef.current) {
        setCopied(true);
        window.setTimeout(() => {
          if (mountedRef.current) setCopied(false);
        }, 1800);
      }
    } catch {
      if (mountedRef.current) setError("Could not copy your Sign-In Key.");
    }
  };

  const handleOpen = async (target: "subscription" | "wallet") => {
    setError(null);
    setBusyTarget(target);
    try {
      const handoff = await api.utHandoff(providerId, target, modelId);
      const safeUrl = safeUtExternalUrl(handoff.url);
      if (!safeUrl) {
        throw new Error("Rejected unexpected sign-in link origin.");
      }
      await openExternal(safeUrl);
    } catch (err) {
      const fallback = safeUtExternalUrl(
        target === "subscription" ? entitlements?.links.subscribeUrl : entitlements?.links.walletUrl,
      );
      if (fallback) {
        await openExternal(fallback).catch(() => void 0);
      } else if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Could not open UncensoredTokens.com.");
      }
    } finally {
      if (mountedRef.current) setBusyTarget(null);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const next = await onRefresh();
      if (next?.hasPaidAccess && mountedRef.current) {
        onClose();
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "Could not refresh account access.");
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  };

  const plans = entitlements?.plans?.length
    ? entitlements.plans
    : [
        { code: "starter", name: "Starter", price: 12, allowanceTokens: 30_000_000, tagline: "", coveredUsd: 6, features: [] },
        { code: "silver", name: "Silver", price: 30, allowanceTokens: 80_000_000, tagline: "", coveredUsd: 16, features: [] },
        { code: "gold", name: "Gold", price: 50, allowanceTokens: 150_000_000, tagline: "", coveredUsd: 30, features: [] },
        { code: "platinum", name: "Platinum", price: 100, allowanceTokens: 320_000_000, tagline: "", coveredUsd: 64, features: [] },
      ];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Unlock UncensoredTokens Pro Models" onClick={onClose}>
      <div className="modal-card ut-unlock-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Lock size={16} />
            <strong>{reason === "quota_exhausted" ? "Free Daily Tokens Used Up" : "Unlock Private & Pro Models"}</strong>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <p style={{ margin: 0, fontSize: "0.875rem", opacity: 0.85 }}>
            {modelId ? (
              <>
                <strong>{modelId}</strong> requires an active UncensoredTokens subscription or wallet balance.
              </>
            ) : (
              "Subscribe starting at $12/mo to unlock 250+ private TEE/ZDR models and 30M+ cost-weighted tokens."
            )}
          </p>

          <div className="ut-account-box">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.78rem", opacity: 0.75 }}>
                Account: <strong>{entitlements?.username || signInInfo?.username || entitlements?.accountId || "UncensoredTokens"}</strong>
              </span>
              {entitlements?.freeQuota && (
                <Badge tone="neutral">
                  {Math.max(0, Math.round(entitlements.freeQuota.tokensRemainingToday / 1000))}k free left today
                </Badge>
              )}
            </div>

            {signInInfo?.hasKey && (
              <div style={{ marginTop: 10 }}>
                <div style={{ fontSize: "0.75rem", marginBottom: 6, opacity: 0.8 }}>
                  Your UncensoredTokens.com Sign-In Key:
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <code style={{ flex: 1, minWidth: 160, padding: "6px 10px", borderRadius: 6, fontSize: "0.8rem" }}>
                    {revealedKey ?? signInInfo.masked}
                  </code>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleToggleReveal()}>
                    {revealedKey ? <EyeOff size={13} /> : <Eye size={13} />}
                    <span>{revealedKey ? "Hide" : "Reveal"}</span>
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleCopy()}>
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copied ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <div style={{ fontSize: "0.7rem", marginTop: 6, opacity: 0.65 }}>
                  Never share this key — it logs into your UncensoredTokens.com wallet and subscriptions.
                </div>
              </div>
            )}
          </div>

          <div className="ut-plan-strip">
            {plans.map((p) => (
              <div key={p.code} className={p.code === "gold" ? "ut-plan-mini is-featured" : "ut-plan-mini"}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                  <strong>{p.name}</strong>
                  {p.code === "gold" && <Badge tone="blue">Best value</Badge>}
                </div>
                <div style={{ fontSize: "1.05rem", fontWeight: 700 }}>${p.price}/mo</div>
                <div style={{ fontSize: "0.72rem", opacity: 0.72 }}>{Math.round(p.allowanceTokens / 1_000_000)}M tokens</div>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "0.76rem", opacity: 0.75 }}>
            <ShieldCheck size={14} />
            <span>Clicking below signs you into your exact account ID automatically in your browser.</span>
          </div>

          {error && <div style={{ fontSize: "0.8rem", color: "#E5484D" }}>{error}</div>}
        </div>

        <div className="modal-foot" style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleRefresh()} disabled={refreshing}>
            <RefreshCw size={13} />
            <span>{refreshing ? "Refreshing..." : "Refresh Access"}</span>
          </button>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleOpen("wallet")} disabled={busyTarget !== null}>
              <span>Add Wallet Funds</span>
              <ExternalLink size={12} />
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleOpen("subscription")} disabled={busyTarget !== null}>
              <span>Subscribe from $12/mo</span>
              <ExternalLink size={12} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

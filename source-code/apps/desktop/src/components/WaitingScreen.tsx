import { useState } from "react";
import { Check, Copy, RefreshCw, Terminal } from "lucide-react";
import { Mascot } from "./Mascot";
import { Spinner } from "./ui";

export interface WaitingScreenProps {
  booting: boolean;
  detail?: string;
  onRetry: () => void;
}

const COMMANDS = ["bun run daemon", "uncensoredcode serve"];

export function WaitingScreen({ booting, detail, onRetry }: WaitingScreenProps) {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(command);
      window.setTimeout(() => setCopied((value) => (value === command ? null : value)), 1600);
    } catch {
      void 0;
    }
  };

  return (
    <div className="waiting-screen">
      <div className="waiting-grain" aria-hidden="true" />
      <div className="waiting-card">
        <div className="waiting-mascot">
          <div className="waiting-halo" aria-hidden="true" />
          <Mascot state={booting ? "thinking" : "waiting"} size={200} grain={0.14} />
        </div>
        <div className="waiting-kicker">UncensoredCode Desktop</div>
        <h1 className="waiting-title">{booting ? "Waking UncensoredCode…" : "Waiting for UncensoredCode daemon"}</h1>
        <p className="waiting-text">
          {booting
            ? "Looking for the local agent daemon on this machine."
            : "The cockpit is ready, but the local agent daemon isn't answering yet. Start it in a terminal and UncensoredCode will connect by itself."}
        </p>

        <div className="waiting-commands">
          {COMMANDS.map((command) => (
            <button key={command} type="button" className="waiting-command" onClick={() => void copy(command)} title={`Copy “${command}”`}>
              <Terminal size={15} aria-hidden="true" />
              <code>{command}</code>
              <span className="waiting-command-copy">{copied === command ? <Check size={14} /> : <Copy size={14} />}</span>
            </button>
          ))}
        </div>

        <div className="waiting-actions">
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            <RefreshCw size={15} className={booting ? "spin" : undefined} />
            {booting ? "Checking…" : "Retry connection"}
          </button>
          {!booting && (
            <span className="waiting-auto">
              <span className="waiting-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              Retrying automatically
            </span>
          )}
        </div>

        <div className="waiting-detail">
          <Spinner size={12} />
          <span>{detail || "Trying http://127.0.0.1:4096 · reading ~/.uncensoredcode/daemon.json"}</span>
        </div>
      </div>
      <div className="waiting-foot">Open-source coding agent · UncensoredTokens.com</div>
    </div>
  );
}

export default WaitingScreen;

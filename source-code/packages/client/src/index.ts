export {
  DEFAULT_BASE_URL,
  UncensoredCodeClient,
  baseUrlPort,
  isConfigResponse,
  isLocalBaseUrl,
  normalizeBaseUrl,
  parseSseEvent,
  unwrapConfig,
} from "./client.ts";
export type {
  CompactInput,
  CreateProviderInput,
  EventStreamOptions,
  FetchLike,
  HealthOptions,
  UncensoredCodeClientOptions,
  StreamBackoff,
  StreamState,
  StreamStateInfo,
  StreamStateListener,
  SubscribeOptions,
  SwarmInput,
  UpdateConfigInput,
  UpdateConfigResult,
  UpdateProviderInput,
} from "./client.ts";
export { UncensoredCodeApiError, UncensoredCodeDaemonError, errorMessage, isAbortError, isUncensoredCodeApiError } from "./errors.ts";
export { SseParser } from "./sse.ts";
export type { SseMessage } from "./sse.ts";
export {
  daemonInfoPath,
  describeProbe,
  discoverDaemon,
  ensureDaemon,
  findRepoRoot,
  probeDaemon,
  readDaemonInfo,
  resolveConnectionInfo,
  resolveDaemonSpawn,
  resolveHomeDir,
} from "./connection.ts";
export type {
  DaemonProbe,
  DaemonProbeState,
  DaemonSpawnSpec,
  DiscoverDaemonOptions,
  DiscoveredDaemon,
  EnsureDaemonOptions,
  EnsureDaemonResult,
  ResolveConnectionOptions,
  ResolveDaemonSpawnOptions,
} from "./connection.ts";

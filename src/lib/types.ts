// Mirrors the serde DTOs in crates/portside-core/src/{models,settings}.rs,
// crates/portside-store and crates/portside-monitor. Keep in sync.

export type Severity = "critical" | "warning" | "info";

export type ActionKind =
  | "viewLogs"
  | "viewPreviousLogs"
  | "deletePod"
  | "rolloutRestart"
  | "scale"
  | "cordon"
  | "uncordon"
  | "runBackup"
  | "setUpBackup";

export interface ConditionInfo {
  type: string;
  status: string;
  reason: string | null;
  message: string | null;
  lastTransitionMs: number | null;
}

export interface NodeInfo {
  name: string;
  ready: boolean;
  unschedulable: boolean;
  roles: string[];
  kubeletVersion: string;
  osImage: string;
  kernelVersion: string;
  /** amd64, arm64, … */
  arch: string;
  internalIp: string | null;
  cpuCapacity: number;
  cpuAllocatable: number;
  memCapacity: number;
  memAllocatable: number;
  cpuUsage: number | null;
  memUsage: number | null;
  cpuRequests: number;
  memRequests: number;
  podCount: number;
  podCapacity: number;
  conditions: ConditionInfo[];
  createdMs: number | null;
}

export interface ContainerInfo {
  name: string;
  image: string;
  init: boolean;
  ready: boolean;
  restarts: number;
  state: "running" | "waiting" | "terminated" | "unknown";
  reason: string | null;
  message: string | null;
  startedMs: number | null;
  lastTerminatedReason: string | null;
  lastTerminatedExitCode: number | null;
  lastTerminatedMs: number | null;
}

export interface PodInfo {
  namespace: string;
  name: string;
  uid: string;
  node: string | null;
  phase: string;
  status: string;
  readyContainers: number;
  totalContainers: number;
  restarts: number;
  lastRestartMs: number | null;
  createdMs: number | null;
  deletingSinceMs: number | null;
  ownerKind: string | null;
  ownerName: string | null;
  podIp: string | null;
  qosClass: string | null;
  cpuUsage: number | null;
  memUsage: number | null;
  cpuRequests: number;
  memRequests: number;
  memLimits: number;
  containers: ContainerInfo[];
  conditions: ConditionInfo[];
}

export interface WorkloadInfo {
  kind: "Deployment" | "StatefulSet" | "DaemonSet" | "Job" | "CronJob";
  namespace: string;
  name: string;
  desired: number;
  ready: number;
  available: number;
  updated: number;
  failed: number;
  images: string[];
  paused: boolean;
  /** Scaled to 0 through Portside; the replica count Restore brings back. */
  disabledReplicas: number | null;
  /** Scaled to 0 by this backup for a copy; still set with no run going = left stopped. */
  backupOffline: string | null;
  conditionMessage: string | null;
  createdMs: number | null;
  schedule: string | null;
  lastScheduleMs: number | null;
  lastSuccessfulMs: number | null;
  /** PersistentVolumeClaims its pods mount. */
  claims: string[];
  /** hostPath folders its pods keep data in (out of reach of volume backups). */
  hostPaths: string[];
}

export interface VolumeClaimInfo {
  namespace: string;
  name: string;
  phase: string;
  storageClass: string | null;
  capacity: string | null;
  volumeName: string | null;
  createdMs: number | null;
  accessModes: string[];
  /** Running or pending pods that mount it. */
  mountedBy: string[];
  /** Workloads whose pods mount it, e.g. "Deployment/web". */
  usedBy: string[];
  /** Why files can't be written right now; empty = writable. */
  writeBlockers: string[];
}

export interface ServicePort {
  name: string | null;
  port: number;
  targetPort: string | null;
  nodePort: number | null;
  protocol: string;
}

export interface ServiceInfo {
  namespace: string;
  name: string;
  type: "ClusterIP" | "NodePort" | "LoadBalancer" | "ExternalName" | string;
  clusterIp: string | null;
  external: string[];
  ports: ServicePort[];
  selector: Record<string, string>;
  podsMatched: number;
  /** No pods on purpose: its workload is scaled to 0, or it's a CronJob between runs. */
  idle: boolean;
  podsReady: number;
  podNames: string[];
  routes: string[];
  createdMs: number | null;
}

export interface IngressRoute {
  /** "*" when the rule has no host; "(default)" for the default backend. */
  host: string;
  path: string;
  service: string | null;
  /** Port number or name. */
  port: string | null;
  /** A non-Service backend, as "Kind/name". */
  resource: string | null;
  serviceFound: boolean;
}

export interface IngressInfo {
  namespace: string;
  name: string;
  class: string | null;
  routes: IngressRoute[];
  tlsHosts: string[];
  address: string[];
  createdMs: number | null;
}

export interface AutoscalerInfo {
  namespace: string;
  name: string;
  targetKind: string;
  targetName: string;
  minReplicas: number;
  maxReplicas: number;
  currentReplicas: number;
  desiredReplicas: number;
  /** "cpu 45% / 80%", … */
  metrics: string[];
  /** Why it can't scale (a False AbleToScale/ScalingActive condition). */
  problem: string | null;
  /** Wants more than maxReplicas. */
  atMax: boolean;
  lastScaleMs: number | null;
  createdMs: number | null;
}

export interface PersistentVolumeInfo {
  name: string;
  phase: "Available" | "Bound" | "Released" | "Failed" | "Pending" | string;
  capacity: string | null;
  storageClass: string | null;
  reclaimPolicy: string | null;
  accessModes: string[];
  /** "namespace/name" of the claim it's (or was) bound to. */
  claim: string | null;
  /** "hostPath /var/lib/…", "nfs host:/path", "csi driver", … */
  source: string | null;
  node: string | null;
  message: string | null;
  phaseSinceMs: number | null;
  createdMs: number | null;
}

export interface StorageClassInfo {
  name: string;
  provisioner: string;
  reclaimPolicy: string | null;
  bindingMode: string | null;
  allowExpansion: boolean;
  isDefault: boolean;
  volumes: number;
  claims: number;
  createdMs: number | null;
}

export interface ConfigInfo {
  kind: "ConfigMap" | "Secret";
  namespace: string;
  name: string;
  secretType: string | null;
  keys: string[];
  sizeBytes: number;
  immutable: boolean;
  usedBy: string[];
  createdMs: number | null;
}

export interface ServiceAccountInfo {
  namespace: string;
  name: string;
  /** Handed to every pod running as this account. */
  imagePullSecrets: string[];
  /** Of those, the ones that don't exist in the namespace. */
  missingPullSecrets: string[];
  /** null = the default (token mounted). */
  automountToken: boolean | null;
  /** "Role/x (RoleBinding y)", "ClusterRole/x (ClusterRoleBinding y, all namespaces)". */
  roles: string[];
  /** Workloads whose pods run as it, "Kind/name". */
  usedBy: string[];
  createdMs: number | null;
}

/** A pull secret listing a registry host. Never the values. */
export interface RegistryCredential {
  namespace: string;
  secret: string;
  username: string | null;
  /** ServiceAccounts that hand it to their pods. */
  serviceAccounts: string[];
}

export interface RegistryInfo {
  host: string;
  /** Distinct images in use from it, without the host. */
  images: string[];
  /** "namespace/Kind/name". */
  usedBy: string[];
  credentials: RegistryCredential[];
  /** Workloads pulling from it with no pull secret for it, "namespace/Kind/name". */
  withoutCredentials: string[];
  /** "namespace/pod (container): image" stuck on an image pull error. */
  pullErrors: string[];
}

export interface RegistryCredentialInput {
  namespace: string;
  name: string;
  server: string;
  username: string;
  password: string;
  email: string | null;
}

export interface EventInfo {
  namespace: string;
  objectKind: string;
  objectName: string;
  reason: string;
  message: string;
  type: string;
  count: number;
  firstMs: number | null;
  lastMs: number | null;
  source: string | null;
}

export interface Issue {
  key: string;
  severity: Severity;
  category: "pod" | "node" | "workload" | "network" | "storage" | "config" | "event" | "logs";
  rule: string;
  kind: string;
  namespace: string | null;
  name: string;
  title: string;
  detail: string;
  hint: string | null;
  sinceMs: number | null;
  actions: ActionKind[];
  firstSeenMs: number | null;
}

export interface ClusterTotals {
  nodes: number;
  nodesReady: number;
  pods: number;
  podsRunning: number;
  podsPending: number;
  podsFailed: number;
  cpuAllocatable: number;
  memAllocatable: number;
  cpuUsage: number | null;
  memUsage: number | null;
  cpuRequests: number;
  memRequests: number;
}

/** One saved connection at a glance (the all-clusters home screen). */
export interface ClusterSummary {
  profileId: string;
  clusterId: string;
  /** When it was last tried; null = not checked yet. */
  checkedMs: number | null;
  /** When it last answered; the numbers are from then. */
  okMs: number | null;
  /** Why the last check failed; null = it answered. */
  error: string | null;
  serverVersion: string | null;
  metricsAvailable: boolean;
  totals: ClusterTotals;
  namespaces: number;
  workloads: number;
  volumes: number;
  backups: number;
  lastBackupMs: number | null;
  critical: number;
  warning: number;
  info: number;
  /** The worst few problems, critical first. */
  topIssues: Issue[];
}

export interface ClusterSnapshot {
  collectedAtMs: number;
  clusterId: string;
  serverVersion: string | null;
  metricsAvailable: boolean;
  totals: ClusterTotals;
  nodes: NodeInfo[];
  pods: PodInfo[];
  workloads: WorkloadInfo[];
  volumes: VolumeClaimInfo[];
  services: ServiceInfo[];
  ingresses: IngressInfo[];
  autoscalers: AutoscalerInfo[];
  persistentVolumes: PersistentVolumeInfo[];
  storageClasses: StorageClassInfo[];
  /** ConfigMaps and Secrets: key names and sizes only. */
  configs: ConfigInfo[];
  serviceAccounts: ServiceAccountInfo[];
  /** Hosts images are pulled from, plus hosts a pull secret has credentials for. */
  registries: RegistryInfo[];
  /** Volume backups Portside set up. */
  backups: BackupInfo[];
  events: EventInfo[];
  issues: Issue[];
  namespaces: string[];
}

/** portside-core/backup.rs. Every object a backup creates is `portside-backup-<name>`. */
export interface BackupSpec {
  namespace: string;
  name: string;
  /** The PersistentVolumeClaim being backed up. */
  claim: string;
  /** Cron expression, in `timeZone`. */
  schedule: string;
  /** IANA name; null = the cluster's (UTC on k3s). */
  timeZone: string | null;
  /** Archives kept on the cluster. */
  keep: number;
  /** Raise a problem after this long without a successful run; 0 = never. */
  maxAgeHours: number;
  /** Only used when the backup claim is created. */
  claimSize: string;
  storageClass: string | null;
  /** Scale `workloads` to 0 for the copy and back up afterwards. */
  offline: boolean;
  /** "Deployment/web": stopped during the copy when `offline`. */
  workloads: string[];
  image: string;
}

export interface BackupInfo {
  namespace: string;
  name: string;
  cronJob: string;
  /** null when the CronJob's settings annotation is missing (edited by hand). */
  spec: BackupSpec | null;
  schedule: string;
  timeZone: string | null;
  suspended: boolean;
  running: boolean;
  lastScheduleMs: number | null;
  lastSuccessfulMs: number | null;
  /** The newest finished run failed. */
  lastFailure: string | null;
  lastFailureMs: number | null;
  claimPhase: string | null;
  claimCapacity: string | null;
  createdMs: number | null;
}

/** portside-monitor/backups.rs: backups this PC makes. */
export type BackupJob = "pull" | "manifests";

export interface JobRecord {
  lastAttemptMs: number | null;
  lastSuccessMs: number | null;
  error: string | null;
  summary: string | null;
  /** Parts the last successful run couldn't save. */
  warning: string | null;
}

export interface ProfileBackupStatus {
  profileId: string;
  name: string;
  /** Its folder under the backup folder. */
  folder: string;
  pull: JobRecord;
  manifests: JobRecord;
  /** The job running for this connection, if any. */
  running: BackupJob | null;
  /** Its jobs waiting their turn (jobs run one at a time across every connection). */
  queued: BackupJob[];
}

export interface LocalBackupStatus {
  folder: string;
  /** What it's doing right now. */
  activity: string | null;
  /** Jobs waiting their turn, across every connection. */
  queued: number;
  profiles: ProfileBackupStatus[];
}

/** Archives on this PC for one volume backup of the active connection. */
export interface LocalArchives {
  namespace: string;
  name: string;
  count: number;
  bytes: number;
  newestMs: number | null;
}

export interface Status {
  state: "unconfigured" | "connecting" | "connected" | "error";
  message: string | null;
  clusterId: string | null;
  serverVersion: string | null;
  lastPollMs: number | null;
  lastPollDurationMs: number | null;
  lastLogSyncMs: number | null;
  lastLogSyncLines: number;
  logSyncErrors: number;
  paused: boolean;
}

// --- settings ----------------------------------------------------------------

export type SshAuth =
  | { kind: "key"; privateKeyPath: string; passphrase: string | null }
  | { kind: "password"; password: string };

/** What an SSH host has (before offering to install k3s). */
export interface HostProbe {
  k3sInstalled: boolean;
  k3sVersion: string | null;
  k3sRunning: boolean;
  /** readable | root-only | missing */
  kubeconfig: string;
  os: string;
  arch: string;
  packageManager: string | null;
  hasCurl: boolean;
  hasSystemd: boolean;
  sudoOk: boolean;
  hostKeyFingerprint: string | null;
}

/** What a new machine needs to join the active cluster (mirrors `join::JoinInfo`). */
export interface JoinInfo {
  token: string | null;
  /** etcd | sqlite */
  datastore: string | null;
  registriesYaml: string | null;
  note: string | null;
}

/** Options for the join script (mirrors `join::JoinOptions`). */
export interface JoinOptions {
  clusterName: string;
  serverUrl: string;
  token: string | null;
  version: string | null;
  nodeName: string | null;
  labels: string[];
  taints: string[];
  registriesYaml: string | null;
  updateSystem: boolean;
}

export interface K3sInstallOptions {
  updateSystem: boolean;
  channel: "stable" | "latest";
  version: string | null;
  kubeconfigReadable: boolean;
  traefik: boolean;
  servicelb: boolean;
  localStorage: boolean;
  metricsServer: boolean;
  secretsEncryption: boolean;
  clusterInit: boolean;
  tlsSan: string | null;
  nodeName: string | null;
}

export interface K3sInstallLog {
  jobId: string;
  text: string;
}

/** Stands in for a saved password/passphrase in settings from the backend (mirrors `SAVED_SECRET`). */
export const SAVED_SECRET = "__portside_saved__";

export interface SshConnection {
  host: string;
  port: number;
  username: string;
  auth: SshAuth;
  kubeconfigCommand: string;
  apiHost: string;
  apiPort: number;
  hostKeyFingerprint: string | null;
  /** Sent to sudo on stdin; blank = passwordless sudo (or the SSH password). */
  sudoPassword: string | null;
  /** Set by the backend to keep two profiles' stored data apart; pass it through untouched. */
  partition?: string | null;
}

export type Connection =
  | { mode: "local"; kubeconfigPath: string | null; context: string | null; partition?: string | null }
  | ({ mode: "ssh" } & SshConnection);

export interface ConnectionProfile {
  id: string;
  name: string;
  connection: Connection;
}

export interface Settings {
  connections: ConnectionProfile[];
  activeConnectionId: string | null;
  pollIntervalSecs: number;
  collectLogs: boolean;
  logIntervalSecs: number;
  initialLogLookbackHours: number;
  maxLogBytesPerPull: number;
  retentionDays: number;
  excludedNamespaces: string[];
  highUsagePercent: number;
  restartWarningThreshold: number;
  errorLogSpikePerHour: number;
  closeToTray: boolean;
  notifyCritical: boolean;
  notifyWarnings: boolean;
  backgroundCheckMinutes: number;
  monitoringPaused: boolean;
  /** Archive folder; null = "archives" in the app data folder. */
  archiveDir: string | null;
  /** Image for the pod that mounts a volume for the file browser. */
  filesHelperImage: string;
  /** Copy volume backup archives from every connection to this PC. */
  backupPull: boolean;
  /** Schedule-picker cron, in this PC's local time. */
  backupPullSchedule: string;
  /** Archives kept on this PC per volume backup; 0 = all. */
  backupKeepLocal: number;
  /** Delete each archive from the cluster once its copy here is verified (SHA-256). */
  backupPullRemove: boolean;
  /** Volume backups not copied to this PC: `<connection id>/<namespace>/<name>` (pullSkipKey). */
  backupPullSkip: string[];
  /** Back up every connection's manifests and cluster-wide settings to this PC. */
  manifestBackup: boolean;
  manifestBackupSchedule: string;
  /** Manifest backups kept per connection; 0 = all. */
  manifestBackupKeep: number;
  /** null = `backups` in the app data folder. */
  backupDir: string | null;
  /** Seals Secret values etc. into cluster backups. SAVED_SECRET when one is saved; null = none. */
  backupPassphrase: string | null;
  /** Also snapshot the k3s datastore (SSH connections; needs the passphrase). */
  backupDatastore: boolean;
  /** Export images only the node has (SSH connections). */
  backupImages: boolean;
}

// --- store ---------------------------------------------------------------

export type LogLevel = "trace" | "debug" | "info" | "warning" | "error";

export interface LogRecord {
  id: number;
  tsMs: number;
  namespace: string;
  pod: string;
  container: string;
  level: LogLevel;
  message: string;
}

export interface LogQuery {
  search?: string | null;
  namespace?: string | null;
  pod?: string | null;
  container?: string | null;
  /** Pods of this workload, including gone ones. Needs `namespace`. */
  workload?: WorkloadRef | null;
  levels?: LogLevel[];
  sinceMs?: number | null;
  untilMs?: number | null;
  beforeId?: number | null;
  limit?: number | null;
}

export interface WorkloadRef {
  kind: string;
  name: string;
}

/** A pod with stored log lines, alive or gone. */
export interface LogSource {
  namespace: string;
  pod: string;
  /** Recorded controller; null for pods seen before owners were recorded. */
  ownerKind: string | null;
  ownerName: string | null;
  lines: number;
  errors: number;
  warnings: number;
  firstMs: number;
  lastMs: number;
}

export interface Sample {
  tsMs: number;
  cpu: number;
  mem: number;
}

export interface HistogramBucket {
  bucketMs: number;
  trace: number;
  debug: number;
  info: number;
  warning: number;
  error: number;
}

export interface PodLogTotals {
  namespace: string;
  pod: string;
  errors: number;
  warnings: number;
  total: number;
}

export interface ErrorPattern {
  pattern: string;
  sample: string;
  count: number;
  pods: string[];
  lastMs: number;
}

export interface IssueHistoryEntry {
  id: number;
  key: string;
  severity: Severity;
  category: string;
  kind: string;
  namespace: string | null;
  name: string;
  title: string;
  detail: string;
  firstSeenMs: number;
  lastSeenMs: number;
  resolvedMs: number | null;
}

export interface StorageStats {
  logLines: number;
  oldestLogMs: number | null;
  nodeSamples: number;
  podSamples: number;
  issuesTracked: number;
  dbBytes: number;
}

export interface LiveLogLine {
  tsMs: number;
  level: LogLevel;
  message: string;
}

// --- manifests ---------------------------------------------------------------

export interface ObjectRef {
  kind: string;
  name: string;
}

/** An object that belongs with a workload (export / copy). */
export interface RelatedRef extends ObjectRef {
  reason: string;
  /** Exists in the workload's namespace. */
  exists: boolean;
  /** Holds credentials; never pre-selected. */
  sensitive: boolean;
  defaultSelected: boolean;
  /** Came through the ServiceAccount its pods run as, "ServiceAccount/x". */
  via: string | null;
}

export interface ConfigEntry {
  key: string;
  /** Text value; null for binary entries (read-only). */
  value: string | null;
  binary: boolean;
  size: number;
}

export interface ConfigData {
  kind: "ConfigMap" | "Secret";
  namespace: string;
  name: string;
  resourceVersion: string;
  secretType: string | null;
  immutable: boolean;
  entries: ConfigEntry[];
}

export interface CopyResult extends ObjectRef {
  /** `copied` is for "Volume files" rows (a claim's files). */
  outcome: "created" | "updated" | "unchanged" | "copied" | "error";
  message: string | null;
}

export interface CopyRequest {
  kind: string;
  namespace: string;
  name: string;
  extras: ObjectRef[];
  targetConnectionId: string;
  targetNamespace: string;
  /** Claims (among `extras`) whose files go too, through this PC. */
  dataClaims: string[];
  /** For `files:progress` events and cancelTransfer. */
  transferId: string;
  dryRun: boolean;
}

export interface CopyOutcome {
  /** One row per object in apply order; a last row for the target ServiceAccount when pull secrets were attached. */
  results: CopyResult[];
  /** What the target still has to provide: unticked config, missing classes, pull secrets, nodes. */
  warnings: string[];
}

/** A workload the editor / copy dialog acts on. */
export interface ManifestTarget {
  kind: string;
  namespace: string;
  name: string;
}

// --- import --------------------------------------------------------------------

export interface SourceFile {
  name: string;
  content: string;
}

export interface ManifestDoc {
  index: number;
  source: string;
  apiVersion: string | null;
  kind: string | null;
  name: string | null;
  namespace: string | null;
  error: string | null;
}

export interface ImportResult {
  index: number;
  source: string;
  kind: string;
  name: string;
  namespace: string | null;
  /** `skipped` (rebuilds only): left to k3s; `copied`: a claim's files were restored. */
  outcome: "created" | "updated" | "error" | "skipped" | "copied";
  message: string | null;
}

// --- port-forwarding ---------------------------------------------------------

export interface ForwardInfo {
  id: number;
  profileId: string;
  clusterName: string;
  namespace: string;
  service: string;
  servicePort: number;
  localPort: number;
  pod: string | null;
  targetPort: number | null;
  activeConnections: number;
  totalConnections: number;
  lastError: string | null;
  startedMs: number;
}

// --- archives ------------------------------------------------------------------

export interface ArchivedObject extends ObjectRef {
  /** Removed from the cluster when archived. */
  removed: boolean;
  error: string | null;
}

/** archive.json in an archive folder. */
export interface ArchiveMeta {
  /** Folder path under the archive root. */
  id: string;
  format: number;
  kind: string;
  namespace: string;
  name: string;
  clusterId: string;
  /** Profile it came from (Restore's default target). */
  profileId: string;
  connectionName: string;
  archivedMs: number;
  replicas: number | null;
  images: string[];
  objects: ArchivedObject[];
  logLines: number;
  restoredMs: number | null;
  restoredTo: string | null;
}

export interface ArchivePlanItem extends RelatedRef {
  /** Other workloads/Services that still use it; removing it would break them. */
  usedBy: string[];
}

export interface RemoveResult extends ObjectRef {
  outcome: "removed" | "already gone" | "error";
  message: string | null;
}

export interface ArchiveOutcome {
  archive: ArchiveMeta;
  results: RemoveResult[];
}

// --- volume files ----------------------------------------------------------------

/** A file browser session: one helper pod mounting one claim. */
export interface FileSession {
  id: number;
  profileId: string;
  namespace: string;
  claim: string;
  pod: string;
  writable: boolean;
  /** Why it's read-only, when `writable` is false. */
  blockers: string[];
  mountedBy: string[];
  startedMs: number;
  expiresMs: number;
}

export interface FileEntry {
  name: string;
  kind: "file" | "dir" | "link" | "other";
  size: number;
  modifiedMs: number | null;
  linkToDir: boolean;
}

export interface FileListing {
  path: string;
  entries: FileEntry[];
  totalBytes: number | null;
  freeBytes: number | null;
}

export interface FileProgress {
  transferId: string;
  label: string;
  done: number;
  total: number | null;
}

export interface UploadSummary {
  files: number;
  folders: number;
  bytes: number;
}

export interface LocalPathInfo {
  path: string;
  name: string;
  dir: boolean;
}

// --- cluster backups and rebuilds (portside-core/cluster_backup.rs, portside-monitor/rebuild.rs) ---

export interface NodeSummary {
  hostname: string;
  k3sVersion: string | null;
  datastore: string | null;
  arch: string;
  files: string[];
  sealedFiles: string[];
  leftOut: string[];
  execStart: string | null;
  agentImages: string[];
}

export interface BackupIndex {
  version: number;
  cluster: string;
  clusterId: string;
  takenMs: number;
  serverVersion: string | null;
  objects: number;
  sealedSecrets: number;
  sealed: boolean;
  helmReleases: number;
  customResources: number;
  node: NodeSummary | null;
  datastore: string | null;
  images: { image: string; file: string }[];
  volumeBackups: { namespace: string; name: string; claim: string }[];
  skipped: string[];
  warnings: string[];
}

export interface ClusterBackupEntry {
  folder: string;
  stamp: string;
  /** null for backups made before backup.json existed. */
  index: BackupIndex | null;
  sealed: boolean;
  takenMs: number | null;
}

export interface VolumeArchive {
  namespace: string;
  name: string;
  file: string;
  bytes: number;
  modifiedMs: number | null;
}

export interface ClusterBackups {
  root: string;
  backups: ClusterBackupEntry[];
  volumes: Record<string, VolumeArchive[]>;
}

export interface NodeRestoreRequest {
  folder: string;
  stamp: string;
  targetProfileId: string;
  passphrase: string | null;
  restart: boolean;
  jobId: string;
}

export interface NodeRestoreOutcome {
  files: string[];
  images: string[];
  restarted: boolean;
  k3sInstalled: boolean;
}

export interface RebuildRequest {
  folder: string;
  stamp: string;
  targetProfileId: string;
  passphrase: string | null;
  volumes: boolean;
  dryRun: boolean;
  jobId: string;
}

export interface RebuildOutcome {
  results: ImportResult[];
  warnings: string[];
}

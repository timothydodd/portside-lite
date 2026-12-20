import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, RefreshCw, Server, WifiOff } from "lucide-react";
import * as ipc from "../lib/ipc";
import { clusterHealth, HEALTH_TONE, healthLabel, type ClusterHealth } from "../lib/clusters";
import { errorMessage, fmtAgo, fmtPct, pct } from "../lib/format";
import type { ClusterSummary, ConnectionProfile, Issue } from "../lib/types";
import { connectionSummary, ModeIcon } from "../components/ClusterSwitcher";
import { EmptyState, Meter, PageHeader, SeverityIcon, StatTile, StatusPill } from "../components/ui";
import { useClusterStore } from "../stores/cluster";
import { useNavStore, type Page } from "../stores/nav";
import { toast } from "../stores/toast";

interface Row {
  profile: ConnectionProfile;
  summary: ClusterSummary | undefined;
  health: ClusterHealth;
}

/** How long "Check now" waits for every cluster to report back. */
const CHECK_GIVE_UP_MS = 90_000;
/** Rows in "Needs attention" before it points at the clusters instead. */
const ATTENTION_ROWS = 8;
const CARD_ISSUES = 3;

/** Has numbers worth adding up: it answered the last check. */
const answering = (r: Row) => r.health !== "unreachable" && r.health !== "pending";

/** All clusters at a glance: who's answering, what's wrong, how full they are. */
export default function HomePage() {
  const settings = useClusterStore((s) => s.settings);
  const summaries = useClusterStore((s) => s.summaries);
  const switchConnection = useClusterStore((s) => s.switchConnection);
  const go = useNavStore((s) => s.go);
  const [checkingSince, setCheckingSince] = useState<number | null>(null);
  // Keeps the "… ago" labels moving while nothing else changes (e.g. paused).
  const [, setTick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (checkingSince == null) return;
    const t = setTimeout(() => setCheckingSince(null), CHECK_GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [checkingSince]);

  const rows = useMemo<Row[]>(
    () =>
      (settings?.connections ?? []).map((profile) => {
        const summary = summaries.find((s) => s.profileId === profile.id);
        return { profile, summary, health: clusterHealth(summary) };
      }),
    [settings, summaries],
  );

  if (!settings) return null;
  if (rows.length === 0) {
    return (
      <EmptyState icon={<Server size={28} />} title="No clusters yet">
        Add a connection in Settings and it shows up here.
      </EmptyState>
    );
  }

  const paused = settings.monitoringPaused;
  const checking = checkingSince != null && rows.some((r) => (r.summary?.checkedMs ?? 0) < checkingSince);

  const open = async (profileId: string, page: Page) => {
    try {
      await switchConnection(profileId);
      go(page);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const live = rows.filter(answering);
  const unreachable = rows.filter((r) => r.health === "unreachable");
  const pending = rows.filter((r) => r.health === "pending");
  const sum = (f: (s: ClusterSummary) => number) => live.reduce((n, r) => n + f(r.summary!), 0);
  const critical = sum((s) => s.critical);
  const warning = sum((s) => s.warning);
  const nodes = sum((s) => s.totals.nodes);
  const nodesReady = sum((s) => s.totals.nodesReady);

  const flagged: { row: Row; issue: Issue }[] = live
    .flatMap((row) => row.summary!.topIssues.map((issue) => ({ row, issue })))
    .sort((a, b) => Number(b.issue.severity === "critical") - Number(a.issue.severity === "critical"));
  const shown = flagged.slice(0, Math.max(0, ATTENTION_ROWS - unreachable.length));
  const more = critical + warning - shown.length;

  return (
    <div>
      <PageHeader
        title="All clusters"
        subtitle={`${rows.length} cluster${rows.length === 1 ? "" : "s"} · the active one is checked every ${settings.pollIntervalSecs}s, the others every ${settings.backgroundCheckMinutes} min`}
      >
        <button
          className="btn-ghost"
          disabled={checking || paused}
          title={paused ? "Monitoring is paused" : "Check every cluster right now"}
          onClick={() => {
            setCheckingSince(Date.now());
            void ipc.checkAllNow().catch((e) => {
              setCheckingSince(null);
              toast.error(errorMessage(e));
            });
          }}
        >
          <RefreshCw size={14} className={checking ? "animate-spin" : ""} />
          {checking ? "Checking…" : "Check now"}
        </button>
      </PageHeader>

      <div className="flex flex-col gap-5 p-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile
            label="Clusters answering"
            value={`${live.length}/${rows.length}`}
            sub={
              unreachable.length
                ? `${unreachable.length} unreachable`
                : pending.length
                  ? `${pending.length} not checked yet`
                  : "all reachable"
            }
            tone={unreachable.length ? "critical" : pending.length ? undefined : "good"}
          />
          <StatTile
            label="Problems"
            value={critical + warning}
            sub={`${critical} critical · ${warning} warning`}
            tone={critical ? "critical" : warning ? "warning" : live.length ? "good" : undefined}
          />
          <StatTile label="Nodes ready" value={`${nodesReady}/${nodes}`} tone={nodesReady < nodes ? "critical" : undefined} />
          <StatTile
            label="Pods running"
            value={`${sum((s) => s.totals.podsRunning)}/${sum((s) => s.totals.pods)}`}
            sub={`${sum((s) => s.totals.podsPending)} pending · ${sum((s) => s.totals.podsFailed)} failed`}
          />
        </div>

        <section className="flex flex-col gap-2">
          <h2 className="card-title">Needs attention</h2>
          {unreachable.length + shown.length === 0 ? (
            <div className="card flex items-center gap-3 px-4 py-6 text-sm text-content-secondary">
              <CheckCircle2 size={20} className="shrink-0 text-good" />
              {live.length === 0
                ? "Waiting for the first check to come back."
                : pending.length
                  ? `No critical or warning problems on the ${live.length} checked so far.`
                  : "No critical or warning problems on any cluster."}
            </div>
          ) : (
            <div className="card divide-y divide-border-light">
              {unreachable.map(({ profile, summary }) => (
                <button
                  key={profile.id}
                  className="grid w-full grid-cols-[auto_minmax(0,14rem)_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => void open(profile.id, "overview")}
                >
                  <WifiOff size={16} className="text-critical" aria-label="Unreachable" />
                  <span className="truncate font-medium text-content">{profile.name} isn't answering</span>
                  <span className="truncate text-xs text-content-muted" title={summary?.error ?? undefined}>{summary?.error}</span>
                  <span className="whitespace-nowrap text-xs text-content-muted">
                    {summary?.okMs ? `last answered ${fmtAgo(summary.okMs)}` : "never answered"}
                  </span>
                </button>
              ))}
              {shown.map(({ row, issue }) => (
                <button
                  key={`${row.profile.id}/${issue.key}`}
                  className="grid w-full grid-cols-[auto_minmax(0,14rem)_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => void open(row.profile.id, "problems")}
                >
                  <SeverityIcon severity={issue.severity} />
                  <span className="truncate font-medium text-content" title={issue.title}>{issue.title}</span>
                  <span className="truncate text-xs text-content-muted" title={issue.detail}>
                    {issue.namespace ? `${issue.namespace} · ` : ""}
                    {issue.detail}
                  </span>
                  <span className="tint-muted max-w-40 truncate rounded px-1.5 py-0.5 text-[11px] font-semibold">{row.profile.name}</span>
                </button>
              ))}
              {more > 0 && (
                <div className="px-4 py-2 text-xs text-content-muted">
                  …and {more} more. Open a cluster below to see all of its problems.
                </div>
              )}
            </div>
          )}
        </section>

        <section>
          <h2 className="card-title mb-2">Clusters</h2>
          <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
            {rows.map((r) => (
              <ClusterCard
                key={r.profile.id}
                row={r}
                active={r.profile.id === settings.activeConnectionId}
                paused={paused}
                onOpen={() => void open(r.profile.id, "overview")}
              />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <div className="text-[11px] text-content-muted">{label}</div>
      <div className="text-base font-semibold tabular-nums text-content">{value}</div>
    </div>
  );
}

function ClusterCard({ row, active, paused, onOpen }: { row: Row; active: boolean; paused: boolean; onOpen: () => void }) {
  const { profile, summary: s, health } = row;
  const hasData = s?.okMs != null;
  const stale = health === "unreachable";
  const cpu = s ? pct(s.totals.cpuUsage, s.totals.cpuAllocatable) : null;
  const mem = s ? pct(s.totals.memUsage, s.totals.memAllocatable) : null;
  const facts = s
    ? [
        `${s.workloads} workload${s.workloads === 1 ? "" : "s"}`,
        `${s.namespaces} namespace${s.namespaces === 1 ? "" : "s"}`,
        `${s.volumes} volume${s.volumes === 1 ? "" : "s"}`,
        s.backups > 0 && `${s.backups} backup${s.backups === 1 ? "" : "s"}, last ran ${fmtAgo(s.lastBackupMs)}`,
      ].filter(Boolean)
    : [];

  return (
    <button className="card flex flex-col gap-3 px-4 py-3 text-left transition-colors hover:border-accent" onClick={onOpen} title={`Open ${profile.name}`}>
      <div className="w-full">
        <div className="flex items-center gap-2">
          <ModeIcon connection={profile.connection} className="text-content-muted" />
          <span className="truncate font-medium text-content">{profile.name}</span>
          {active && <span className="tint-muted rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">Active</span>}
          <span className="ml-auto">
            <StatusPill status={healthLabel(s)} tone={HEALTH_TONE[health]} />
          </span>
        </div>
        <div className="mt-0.5 truncate text-xs text-content-muted">
          {connectionSummary(profile.connection)}
          {s?.serverVersion && ` · ${s.serverVersion}`}
        </div>
      </div>

      {stale && (
        <div className="tint-critical flex w-full items-start gap-2 rounded px-2.5 py-2 text-xs">
          <WifiOff size={14} className="mt-0.5 shrink-0" />
          <span className="line-clamp-3 min-w-0 break-words">{s?.error}</span>
        </div>
      )}

      {hasData ? (
        <div className={`flex w-full flex-col gap-3 ${stale ? "opacity-60" : ""}`}>
          <div className="grid grid-cols-3 gap-2">
            <Fact label="Nodes ready" value={`${s.totals.nodesReady}/${s.totals.nodes}`} />
            <Fact label="Pods running" value={`${s.totals.podsRunning}/${s.totals.pods}`} />
            <Fact label="Problems" value={s.critical + s.warning} />
          </div>
          <div className="flex flex-col gap-2">
            <Meter value={cpu} label={<><span>CPU</span><span>{s.metricsAvailable ? fmtPct(cpu) : "no metrics"}</span></>} />
            <Meter value={mem} label={<><span>Memory</span><span>{s.metricsAvailable ? fmtPct(mem) : "no metrics"}</span></>} />
          </div>
          {s.topIssues.length > 0 && (
            <div className="flex flex-col gap-1">
              {s.topIssues.slice(0, CARD_ISSUES).map((i) => (
                <div key={i.key} className="flex items-center gap-1.5 text-xs text-content-secondary">
                  <SeverityIcon severity={i.severity} size={13} />
                  <span className="truncate" title={i.title}>{i.title}</span>
                </div>
              ))}
              {s.critical + s.warning > CARD_ISSUES && (
                <div className="pl-5 text-[11px] text-content-muted">+{s.critical + s.warning - CARD_ISSUES} more</div>
              )}
            </div>
          )}
          <div className="text-[11px] text-content-muted">{facts.join(" · ")}</div>
        </div>
      ) : (
        !stale && (
          <div className="py-4 text-xs text-content-muted">
            {paused ? "Not checked yet: monitoring is paused." : "Not checked yet. The first check runs shortly after the app starts."}
          </div>
        )
      )}

      {s?.checkedMs != null && (
        <div className="mt-auto w-full border-t border-border-light pt-2 text-[11px] text-content-muted">
          {stale
            ? `Tried ${fmtAgo(s.checkedMs)} · ${hasData ? `numbers are from ${fmtAgo(s.okMs)}` : "it has never answered"}`
            : `Checked ${fmtAgo(s.checkedMs)}`}
        </div>
      )}
    </button>
  );
}

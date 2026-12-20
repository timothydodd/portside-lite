import type { ClusterSummary } from "./types";

/** Where one cluster stands, worst first. */
export type ClusterHealth = "unreachable" | "critical" | "warning" | "healthy" | "pending";

export function clusterHealth(s: ClusterSummary | undefined): ClusterHealth {
  if (!s || s.checkedMs == null) return "pending";
  if (s.error) return "unreachable";
  if (s.critical > 0) return "critical";
  if (s.warning > 0) return "warning";
  return "healthy";
}

export const HEALTH_TONE: Record<ClusterHealth, "good" | "warning" | "critical" | "muted"> = {
  unreachable: "critical",
  critical: "critical",
  warning: "warning",
  healthy: "good",
  pending: "muted",
};

export const HEALTH_DOT: Record<ClusterHealth, string> = {
  unreachable: "bg-critical",
  critical: "bg-critical",
  warning: "bg-warning",
  healthy: "bg-good",
  pending: "bg-content-muted",
};

export function healthLabel(s: ClusterSummary | undefined): string {
  switch (clusterHealth(s)) {
    case "unreachable":
      return "Unreachable";
    case "critical":
      return `${s!.critical} critical`;
    case "warning":
      return `${s!.warning} warning${s!.warning === 1 ? "" : "s"}`;
    case "healthy":
      return "Healthy";
    default:
      return "Not checked yet";
  }
}

const ORDER: ClusterHealth[] = ["unreachable", "critical", "warning", "healthy", "pending"];

/** The worst state among several clusters ("pending" only when none has been checked). */
export function worstHealth(all: ClusterHealth[]): ClusterHealth {
  return ORDER.find((h) => all.includes(h)) ?? "pending";
}

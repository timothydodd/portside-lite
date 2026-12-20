import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Download, Eye, EyeOff } from "lucide-react";
import * as ipc from "../lib/ipc";
import { saveScriptFile } from "../lib/files";
import { errorMessage } from "../lib/format";
import type { JoinInfo, NodeInfo } from "../lib/types";
import { activeProfile, useClusterStore } from "../stores/cluster";
import { toast } from "../stores/toast";
import { Modal, Spinner, StatusPill } from "./ui";

const SCRIPT_NAME = "join-k3s.sh";
const TOKEN_MASK = "<join token: hidden here, included when you copy or save>";

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.info(`Copied ${what}`);
  } catch {
    toast.error("Couldn't copy to the clipboard");
  }
}

/** A command the user runs, with a copy button. */
function Cmd({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2 rounded-md bg-muted px-2 py-1">
      <code className="mono flex-1 overflow-x-auto whitespace-pre text-[11px] text-content-secondary">{children}</code>
      <button className="btn-quiet shrink-0" title="Copy" onClick={() => void copy(children, "the command")}>
        <Copy size={12} />
      </button>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="flex gap-3">
      <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-content-secondary">{n}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 className="text-xs font-semibold text-content">{title}</h3>
        {children}
      </div>
    </section>
  );
}

const splitList = (s: string) => s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);

/** The server's address as other machines reach it: a control-plane node's InternalIP. */
function guessServerUrl(nodes: NodeInfo[], sshHost: string | null): string {
  const cp = nodes.find((n) => n.roles.some((r) => r === "control-plane" || r === "master") && n.internalIp);
  const host = cp?.internalIp ?? sshHost ?? "";
  if (!host) return "https://";
  return `https://${host.includes(":") ? `[${host}]` : host}:6443`;
}

/**
 * Add a machine to the cluster as a k3s worker (agent): pre-fill what we can
 * (address, version, and over SSH the join token and registry config), make
 * a script to run on the new machine, explain the steps, then watch for the
 * node to appear.
 */
export default function AddNodeDialog({ onClose }: { onClose: () => void }) {
  const snapshot = useClusterStore((s) => s.snapshot);
  const settings = useClusterStore((s) => s.settings);
  const profile = activeProfile(settings);
  const nodes = useMemo(() => snapshot?.nodes ?? [], [snapshot]);

  // Taken once, so nodes that join while the dialog is open stand out.
  const [known] = useState(() => new Set(nodes.map((n) => n.name)));
  const [generated] = useState(() => new Date().toLocaleString());

  const server = nodes.find((n) => n.roles.some((r) => r === "control-plane" || r === "master")) ?? nodes[0];
  const sshHost = profile?.connection.mode === "ssh" ? profile.connection.host : null;

  const [info, setInfo] = useState<JoinInfo | null>(null);
  const [serverUrl, setServerUrl] = useState(() => guessServerUrl(nodes, sshHost));
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [version, setVersion] = useState(server?.kubeletVersion ?? "");
  const [nodeName, setNodeName] = useState("");
  const [labels, setLabels] = useState("");
  const [taints, setTaints] = useState("");
  const [updateSystem, setUpdateSystem] = useState(true);
  const [useRegistries, setUseRegistries] = useState(true);
  const [script, setScript] = useState<{ text: string; warnings: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    ipc
      .nodeJoinInfo()
      .then((i) => {
        if (!live) return;
        setInfo(i);
        if (i.token) setToken((t) => t || i.token!);
      })
      .catch((e) => live && setInfo({ token: null, datastore: null, registriesYaml: null, note: errorMessage(e) }));
    return () => {
      live = false;
    };
  }, []);

  const nameTaken = nodeName.trim() !== "" && known.has(nodeName.trim());
  const registries = useRegistries ? info?.registriesYaml ?? null : null;

  // Regenerate the script as the form changes (debounced; the backend validates).
  const seq = useRef(0);
  useEffect(() => {
    const id = ++seq.current;
    const t = setTimeout(() => {
      ipc
        .nodeJoinScript(
          {
            clusterName: profile?.name ?? "",
            serverUrl: serverUrl.trim(),
            token: token.trim() || null,
            version: version.trim() || null,
            nodeName: nodeName.trim() || null,
            labels: splitList(labels),
            taints: splitList(taints),
            registriesYaml: registries,
            updateSystem,
          },
          generated,
        )
        .then((r) => {
          if (id !== seq.current) return;
          setScript({ text: r.script, warnings: r.warnings });
          setError(null);
        })
        .catch((e) => {
          if (id !== seq.current) return;
          setScript(null);
          setError(errorMessage(e));
        });
    }, 200);
    return () => clearTimeout(t);
  }, [profile?.name, serverUrl, token, version, nodeName, labels, taints, registries, updateSystem, generated]);

  const preview = useMemo(() => {
    if (!script) return "";
    const tk = token.trim();
    return tk ? script.text.split(tk).join(TOKEN_MASK) : script.text;
  }, [script, token]);

  const save = async () => {
    if (!script) return;
    try {
      const path = await saveScriptFile(SCRIPT_NAME, script.text);
      if (path) toast.success(`Saved ${path}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const joined = nodes.filter((n) => !known.has(n.name));
  const clusterArchs = useMemo(() => [...new Set(nodes.filter((n) => known.has(n.name)).map((n) => n.arch).filter(Boolean))], [nodes, known]);
  const target = nodeName.trim() || "NEW-MACHINE";

  return (
    <Modal title="Add a node" onClose={onClose} wide explicitClose>
      <div className="flex flex-col gap-5 text-sm">
        <p className="text-xs text-content-muted">
          Adds another Linux machine to <span className="font-medium text-content-secondary">{profile?.name ?? "this cluster"}</span> as a worker (a k3s agent).
          Portside makes a script with this cluster's address, join token and version; you run it once on the new machine, and the node shows up here.
        </p>

        <Step n={1} title="Get the machine ready">
          <ul className="list-disc space-y-1 pl-4 text-xs text-content-secondary">
            <li>64-bit Linux with systemd: Ubuntu, Debian, Raspberry Pi OS, Fedora, and so on. At least 1 GB of memory and 2 GB of free disk.</li>
            <li>
              A <b>unique hostname</b> (<span className="mono">sudo hostnamectl set-hostname worker-2</span>) and a fixed address (a DHCP reservation on your router is enough).
            </li>
            <li>
              It must reach the server on <b>TCP 6443</b>, and all nodes must reach each other on <b>UDP 8472</b> (the pod network) and <b>TCP 10250</b> (logs, exec and metrics).
              If a firewall is on (ufw, firewalld), allow your LAN.
            </li>
            <li>SSH access and a login that can use sudo, so you can copy the script over and run it.</li>
            <li>
              Raspberry Pi: the script turns on memory cgroups in <span className="mono">cmdline.txt</span> if needed and asks you to reboot and run it again.
            </li>
          </ul>
        </Step>

        <Step n={2} title="Check the details">
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2 block">
              <span className="field-label">Server address (as the new machine reaches it)</span>
              <input className="field mono w-full" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="https://192.168.1.10:6443" />
            </label>
            <label className="col-span-2 block">
              <span className="field-label">Join token</span>
              <div className="flex gap-2">
                <input
                  className="field mono w-full"
                  type={showToken ? "text" : "password"}
                  value={token}
                  autoComplete="off"
                  placeholder={info ? "Paste the server's node-token" : "Reading it from the server…"}
                  onChange={(e) => setToken(e.target.value)}
                />
                <button className="btn-ghost shrink-0" title={showToken ? "Hide" : "Show"} onClick={() => setShowToken((v) => !v)}>
                  {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              {!info ? (
                <span className="mt-1 flex items-center gap-1.5 text-[11px] text-content-muted">
                  <Spinner size={11} /> Reading it from the server over SSH…
                </span>
              ) : info.token && token.trim() === info.token ? (
                <span className="mt-1 flex items-center gap-1 text-[11px] text-good">
                  <CheckCircle2 size={11} /> Read from the server. It isn't saved by Portside.
                </span>
              ) : (
                <div className="mt-1 flex flex-col gap-1 text-[11px] text-content-muted">
                  {info.note && <span>{info.note}</span>}
                  <span>On the server, run this and paste what it prints:</span>
                  <Cmd>sudo cat /var/lib/rancher/k3s/server/node-token</Cmd>
                </div>
              )}
            </label>
            <label className="block">
              <span className="field-label">k3s version</span>
              <input className="field mono w-full" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="latest stable" />
              <span className="mt-1 block text-[11px] text-content-muted">Same as the server, so they stay compatible.</span>
            </label>
            <label className="block">
              <span className="field-label">Node name (optional)</span>
              <input className="field mono w-full" value={nodeName} onChange={(e) => setNodeName(e.target.value.toLowerCase())} placeholder="the machine's hostname" />
              {nameTaken ? (
                <span className="mt-1 flex items-center gap-1 text-[11px] text-critical">
                  <AlertTriangle size={11} /> A node with this name is already in the cluster.
                </span>
              ) : (
                <span className="mt-1 block text-[11px] text-content-muted">Every node needs its own name.</span>
              )}
            </label>
            <label className="block">
              <span className="field-label">Labels (optional)</span>
              <input className="field mono w-full" value={labels} onChange={(e) => setLabels(e.target.value)} placeholder="disk=ssd zone=garage" />
            </label>
            <label className="block">
              <span className="field-label">Taints (optional)</span>
              <input className="field mono w-full" value={taints} onChange={(e) => setTaints(e.target.value)} placeholder="gpu=true:NoSchedule" />
            </label>
            <label className="col-span-2 flex items-center gap-2 text-xs text-content-secondary">
              <input type="checkbox" className="accent-brand" checked={updateSystem} onChange={(e) => setUpdateSystem(e.target.checked)} />
              Update the machine's packages first
            </label>
            {info?.registriesYaml && (
              <label className="col-span-2 flex items-center gap-2 text-xs text-content-secondary">
                <input type="checkbox" className="accent-brand" checked={useRegistries} onChange={(e) => setUseRegistries(e.target.checked)} />
                Copy the server's <span className="mono">registries.yaml</span> (registry mirrors and logins) to the new node
              </label>
            )}
            {info?.datastore === "sqlite" && (
              <p className="col-span-2 text-[11px] text-content-muted">
                This cluster keeps its state in SQLite, so it has one server; new machines join as workers. (More servers need embedded etcd.)
              </p>
            )}
          </div>
        </Step>

        <Step n={3} title="Get the script">
          {error ? (
            <div className="tint-critical flex items-start gap-2 rounded-md px-3 py-2 text-xs">
              <AlertTriangle size={14} className="mt-px shrink-0" /> {error}
            </div>
          ) : (
            <>
              {!token.trim() && (
                <div className="tint-warning flex items-start gap-2 rounded-md px-3 py-2 text-xs">
                  <AlertTriangle size={14} className="mt-px shrink-0" /> No join token yet: the script stops and says where to find it. Paste the token above first.
                </div>
              )}
              {nameTaken && (
                <div className="tint-critical flex items-start gap-2 rounded-md px-3 py-2 text-xs">
                  <AlertTriangle size={14} className="mt-px shrink-0" /> “{nodeName.trim()}” is already a node. Joining another machine with that name would clash with it.
                </div>
              )}
              {script?.warnings.map((w) => (
                <div key={w} className="tint-warning flex items-start gap-2 rounded-md px-3 py-2 text-xs">
                  <AlertTriangle size={14} className="mt-px shrink-0" /> {w}
                </div>
              ))}
              <pre className="mono max-h-56 overflow-auto whitespace-pre rounded-md bg-muted p-2 text-[11px] text-content-secondary">{preview || " "}</pre>
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" disabled={!script} onClick={() => script && void copy(script.text, "the script")}>
                  <Copy size={14} /> Copy script
                </button>
                <button className="btn-ghost" disabled={!script} onClick={() => void save()}>
                  <Download size={14} /> Save {SCRIPT_NAME}…
                </button>
              </div>
              <p className="text-[11px] text-content-muted">The script holds the cluster's join token, which lets any machine join. Keep it private and delete it when you're done.</p>
            </>
          )}
        </Step>

        <Step n={4} title="Run it on the new machine">
          <p className="text-xs text-content-secondary">If you saved it, copy it over and run it (replace user and address with the new machine's):</p>
          <Cmd>{`scp ${SCRIPT_NAME} user@${target}:`}</Cmd>
          <Cmd>{`ssh -t user@${target} "sudo sh ${SCRIPT_NAME} && rm ${SCRIPT_NAME}"`}</Cmd>
          <p className="text-xs text-content-secondary">Or, logged in on the machine, paste it into a file and run it:</p>
          <Cmd>{`nano ${SCRIPT_NAME}    # paste, then Ctrl+O, Enter, Ctrl+X`}</Cmd>
          <Cmd>{`sudo sh ${SCRIPT_NAME} && rm ${SCRIPT_NAME}`}</Cmd>
          <p className="text-[11px] text-content-muted">
            It checks the machine and that it can reach the server, installs k3s {version.trim() || "(latest stable)"} as an agent, and waits for it to start. It's safe to run again
            if it stops early; if k3s is already there it tells you how to remove it first.
          </p>
        </Step>

        <Step n={5} title="Watch it join">
          {joined.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-content-muted">
              <Spinner size={12} /> Waiting for a new node… it appears within a minute or so of the script finishing.
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {joined.map((n) => (
                <div key={n.name} className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-content">{n.name}</span>
                    <span className="text-content-muted">
                      {[n.arch, n.internalIp, n.kubeletVersion].filter(Boolean).join(" · ")}
                    </span>
                    <span className="ml-auto">
                      <StatusPill status={n.ready ? "Ready" : "Joining"} tone={n.ready ? "good" : "warning"} />
                    </span>
                  </div>
                  {n.arch && clusterArchs.length > 0 && !clusterArchs.includes(n.arch) && (
                    <div className="tint-warning flex items-start gap-2 rounded-md px-3 py-2 text-xs">
                      <AlertTriangle size={14} className="mt-px shrink-0" />
                      This node is {n.arch}; the rest of the cluster is {clusterArchs.join(", ")}. Pods whose images aren't built for {n.arch} fail here with “exec format error”.
                      Build multi-arch images, or pin those workloads with a <span className="mono">kubernetes.io/arch</span> node selector.
                    </div>
                  )}
                </div>
              ))}
              {joined.some((n) => !n.ready) && (
                <p className="text-[11px] text-content-muted">A node turns Ready once its pod network is up. If it stays NotReady, check UDP 8472 between the machines and <span className="mono">journalctl -u k3s-agent</span> on it.</p>
              )}
            </div>
          )}
        </Step>

        <details className="text-xs text-content-secondary">
          <summary className="cursor-pointer font-medium">Afterwards, and removing a node later</summary>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>Existing pods don't move by themselves; new and restarted ones spread over the nodes. Workloads with node-local storage (local-path volumes) stay on the node their data is on.</li>
            <li>Images pulled as <span className="mono">localhost:&lt;port&gt;/…</span> only work on the node running that registry. Point a mirror at its LAN address in registries.yaml instead.</li>
            <li>Logs on the node: <span className="mono">journalctl -u k3s-agent -f</span>. Config: <span className="mono">/etc/rancher/k3s/</span>.</li>
            <li>
              To remove it: Cordon it on the Nodes page, drain it (<span className="mono">kubectl drain NAME --ignore-daemonsets --delete-emptydir-data</span>), delete it (
              <span className="mono">kubectl delete node NAME</span>), then on the machine run <span className="mono">/usr/local/bin/k3s-agent-uninstall.sh</span>.
            </li>
          </ul>
        </details>

        <div className="flex justify-end">
          <button className="btn-ghost" onClick={onClose}>
            {joined.some((n) => n.ready) ? "Done" : "Close"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

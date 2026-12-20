//! Adding a machine to a cluster as a k3s agent (worker): what we can learn
//! from the server, the options the UI collects, and the shell script the
//! user runs on the new machine. Pure; reading the server over SSH is in
//! `portside_kube::k3s::join_info`.

use serde::{Deserialize, Serialize};

use crate::cluster_backup::sh_quote;

/// Run as root on the server: the token agents join with, the datastore
/// kind, and the registry config (after a marker line, verbatim).
pub const JOIN_INFO_SCRIPT: &str = r#"d=/var/lib/rancher/k3s/server
t=$(cat $d/agent-token 2>/dev/null || cat $d/node-token 2>/dev/null || true)
echo "token=$(printf '%s' "$t" | head -n 1)"
if [ -d $d/db/etcd ]; then echo "datastore=etcd"; elif [ -f $d/db/state.db ]; then echo "datastore=sqlite"; else echo "datastore="; fi
echo "---registries.yaml---"
cat /etc/rancher/k3s/registries.yaml 2>/dev/null || true
"#;

const REGISTRIES_MARKER: &str = "---registries.yaml---";

/// What the server told us (SSH profiles only), for pre-filling the form.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinInfo {
    /// The agent join token, if it could be read.
    pub token: Option<String>,
    /// `etcd` or `sqlite` (only `etcd` can take more servers).
    pub datastore: Option<String>,
    /// `/etc/rancher/k3s/registries.yaml`, if the server has one.
    pub registries_yaml: Option<String>,
    /// Why some of it is missing, for the UI.
    pub note: Option<String>,
}

pub fn parse_join_info(output: &str) -> JoinInfo {
    let (head, registries) = match output.split_once(REGISTRIES_MARKER) {
        Some((h, r)) => (h, Some(r.trim_start_matches(['\r', '\n']))),
        None => (output, None),
    };
    let get = |key: &str| {
        head.lines()
            .find_map(|l| l.strip_prefix(key).and_then(|r| r.strip_prefix('=')))
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    JoinInfo {
        token: get("token"),
        datastore: get("datastore"),
        registries_yaml: registries.filter(|r| !r.trim().is_empty()).map(str::to_string),
        note: None,
    }
}

/// Everything the join script needs. The UI fills it from the snapshot,
/// [`JoinInfo`] and the user.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinOptions {
    /// Display name of the cluster, for the script's header.
    #[serde(default)]
    pub cluster_name: String,
    /// `https://<server>:6443`, as the new machine reaches it.
    pub server_url: String,
    /// Blank: the script stops and says where to find it.
    #[serde(default)]
    pub token: Option<String>,
    /// The cluster's k3s version, e.g. `v1.31.4+k3s1`; blank = stable channel.
    #[serde(default)]
    pub version: Option<String>,
    /// Blank: the machine's hostname.
    #[serde(default)]
    pub node_name: Option<String>,
    /// `key=value`.
    #[serde(default)]
    pub labels: Vec<String>,
    /// `key=value:Effect` or `key:Effect`.
    #[serde(default)]
    pub taints: Vec<String>,
    /// Written to `/etc/rancher/k3s/registries.yaml` before the install.
    #[serde(default)]
    pub registries_yaml: Option<String>,
    /// Update the OS packages first.
    #[serde(default)]
    pub update_system: bool,
}

fn clean(v: Option<&str>) -> Option<String> {
    v.map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

fn dns_label(s: &str) -> bool {
    !s.is_empty() && s.len() <= 63 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        && s.starts_with(|c: char| c.is_ascii_alphanumeric())
        && s.ends_with(|c: char| c.is_ascii_alphanumeric())
}

/// A label key: optional `prefix/` (a DNS subdomain) and a name.
fn label_key(k: &str) -> bool {
    match k.split_once('/') {
        Some((prefix, name)) => !prefix.is_empty() && prefix.len() <= 253 && prefix.split('.').all(dns_label) && dns_label(name),
        None => dns_label(k),
    }
}

/// The kubelet may not set labels under these prefixes itself (NodeRestriction),
/// except the `node.kubernetes.io/` and `kubelet.kubernetes.io/` families.
fn restricted_label(k: &str) -> bool {
    let Some((prefix, _)) = k.split_once('/') else { return false };
    let allowed = ["node.kubernetes.io", "kubelet.kubernetes.io"];
    if allowed.iter().any(|a| prefix == *a || prefix.ends_with(&format!(".{a}"))) {
        return false;
    }
    ["kubernetes.io", "k8s.io"].iter().any(|r| prefix == *r || prefix.ends_with(&format!(".{r}")))
}

fn label_ok(l: &str) -> Result<(), String> {
    let (k, v) = l.split_once('=').ok_or_else(|| format!("Label “{l}” should look like key=value."))?;
    if !label_key(k) {
        return Err(format!("“{k}” isn't a valid label key."));
    }
    if !(v.is_empty() || dns_label(v)) {
        return Err(format!("“{v}” isn't a valid label value (letters, digits, '-', '_', '.')."));
    }
    if restricted_label(k) {
        return Err(format!(
            "A node can't give itself the label “{k}” (kubernetes.io and k8s.io keys are reserved). Add it from the Nodes page after it joins, or use another prefix."
        ));
    }
    Ok(())
}

fn taint_ok(t: &str) -> Result<(), String> {
    let (kv, effect) = t.rsplit_once(':').ok_or_else(|| format!("Taint “{t}” should look like key=value:NoSchedule."))?;
    if !matches!(effect, "NoSchedule" | "PreferNoSchedule" | "NoExecute") {
        return Err(format!("A taint's effect is NoSchedule, PreferNoSchedule or NoExecute, not “{effect}”."));
    }
    let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
    if !label_key(k) || !(v.is_empty() || dns_label(v)) {
        return Err(format!("“{kv}” isn't a valid taint key/value."));
    }
    Ok(())
}

/// Only what can sit in a URL host or version without surprises.
fn plain(value: &str) -> bool {
    !value.is_empty() && value.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+' | ':' | '[' | ']'))
}

/// Why the options can't become a script, if they can't. A missing token is
/// fine (the script explains where to get it).
pub fn validate(o: &JoinOptions) -> Result<(), String> {
    let url = o.server_url.trim();
    let rest = url.strip_prefix("https://").ok_or("The server address starts with https://, e.g. https://192.168.1.10:6443.")?;
    let host_port = rest.trim_end_matches('/');
    if !plain(host_port) {
        return Err("The server address should be https://<host or IP>:6443.".into());
    }
    if matches!(host_port.split(':').next(), Some("127.0.0.1" | "localhost" | "[" | "")) || host_port.starts_with("[::1]") {
        return Err("The new machine can't reach the server at a loopback address. Use the server's LAN address.".into());
    }
    if let Some(t) = clean(o.token.as_deref()) {
        if !t.chars().all(|c| c.is_ascii_graphic() && !matches!(c, '\'' | '"' | '\\' | '`' | '$')) {
            return Err("The token has characters a k3s token doesn't (it looks like K10…::server:…).".into());
        }
    }
    if let Some(v) = clean(o.version.as_deref()) {
        if !v.starts_with('v') || !plain(&v) {
            return Err("A version looks like v1.31.4+k3s1.".into());
        }
    }
    if let Some(n) = clean(o.node_name.as_deref()) {
        if n.len() > 63 || !n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '.') || !dns_label(&n) {
            return Err("The node name must be lowercase letters, digits, '-' or '.' (at most 63).".into());
        }
    }
    for l in o.labels.iter().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        label_ok(l)?;
    }
    for t in o.taints.iter().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        taint_ok(t)?;
    }
    Ok(())
}

/// Things worth a warning in the registry config the new node will get:
/// mirrors at a loopback address only work on a node that runs that registry.
pub fn registry_warnings(yaml: &str) -> Vec<String> {
    let mut out = Vec::new();
    for host in ["localhost", "127.0.0.1"] {
        if yaml.lines().any(|l| !l.trim_start().starts_with('#') && l.contains(&format!("://{host}"))) {
            out.push(format!(
                "registries.yaml points a mirror at {host}. That's the new machine itself, so pulls through it fail there unless it runs the registry too. Use the registry's LAN address instead."
            ));
        }
    }
    out
}

/// The installer's agent flags.
fn agent_args(o: &JoinOptions) -> Vec<String> {
    let mut args = vec!["agent".to_string()];
    if let Some(n) = clean(o.node_name.as_deref()) {
        args.extend(["--node-name".into(), n]);
    }
    for l in o.labels.iter().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        args.extend(["--node-label".into(), l.to_string()]);
    }
    for t in o.taints.iter().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        args.extend(["--node-taint".into(), t.to_string()]);
    }
    args
}

/// A here-document delimiter that doesn't occur in `body`.
fn heredoc_tag(body: &str) -> String {
    let mut tag = "PORTSIDE_EOF".to_string();
    while body.lines().any(|l| l.trim() == tag) {
        tag.push('_');
    }
    tag
}

/// The script to run on the new machine (as root or with sudo). Call
/// [`validate`] first. `generated` is a human-readable timestamp for the header.
pub fn join_script(o: &JoinOptions, generated: &str) -> String {
    let url = o.server_url.trim().trim_end_matches('/');
    let token = clean(o.token.as_deref()).unwrap_or_default();
    let version = clean(o.version.as_deref()).unwrap_or_default();
    let node_name = clean(o.node_name.as_deref());
    let cluster = if o.cluster_name.trim().is_empty() { "your cluster" } else { o.cluster_name.trim() };
    let args = agent_args(o).iter().map(|a| sh_quote(a)).collect::<Vec<_>>().join(" ");

    let mut s = String::new();
    s.push_str("#!/bin/sh\n");
    s.push_str(&format!("# Join this machine to the k3s cluster \"{}\" as a worker node.\n", cluster.replace('\n', " ")));
    s.push_str(&format!("# Made by Portside Lite on {generated}.\n"));
    s.push_str("#\n# Run it on the NEW machine:   sudo sh join-k3s.sh\n");
    s.push_str("# It contains the cluster's join token: keep it private and delete it afterwards.\n\n");
    s.push_str("set -eu\n\n");
    s.push_str(&format!("K3S_URL={}\n", sh_quote(url)));
    s.push_str(&format!("K3S_TOKEN={}\n", sh_quote(&token)));
    s.push_str(&format!("K3S_VERSION={}   # blank = latest stable\n", sh_quote(&version)));
    s.push_str(&format!("NODE_NAME={}   # blank = this machine's hostname\n", sh_quote(node_name.as_deref().unwrap_or(""))));
    s.push_str(&format!("UPDATE_SYSTEM={}\n\n", if o.update_system { "yes" } else { "no" }));

    s.push_str(
        r#"say()  { printf '\n==> %s\n' "$*"; }
fail() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || fail "Run this as root."
  exec sudo sh "$0" "$@"
fi

[ -n "$K3S_TOKEN" ] || fail "K3S_TOKEN is empty. On the SERVER run:  sudo cat /var/lib/rancher/k3s/server/node-token
       then paste the value between the quotes on the K3S_TOKEN= line above (or into Portside Lite) and run this again."

say "Checking this machine"
[ "$(uname -s)" = "Linux" ] || fail "k3s runs on Linux only."
case "$(uname -m)" in
  x86_64|amd64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  armv7l|armhf) ARCH=arm ;;
  *) fail "Unsupported CPU architecture: $(uname -m)" ;;
esac
echo "Architecture: $ARCH"
[ -r /etc/os-release ] && . /etc/os-release && echo "OS: ${PRETTY_NAME:-unknown}"
if command -v k3s >/dev/null 2>&1; then
  fail "k3s is already installed here ($(k3s --version | head -n 1)).
       To start over, run /usr/local/bin/k3s-agent-uninstall.sh (or k3s-uninstall.sh) first."
fi
command -v systemctl >/dev/null 2>&1 || command -v rc-service >/dev/null 2>&1 || fail "k3s needs systemd or OpenRC."

HOST=${NODE_NAME:-$(hostname)}
echo "Node name: $HOST"
case "$HOST" in
  localhost|localhost.*) fail "The hostname is '$HOST'. Give the machine a unique hostname (hostnamectl set-hostname <name>) or set NODE_NAME above." ;;
esac

if [ "$ARCH" = arm64 ] || [ "$ARCH" = arm ]; then
  if [ -f /proc/cgroups ] && ! grep -q '^memory[[:space:]].*[[:space:]]1$' /proc/cgroups; then
    for f in /boot/firmware/cmdline.txt /boot/cmdline.txt; do
      if [ -f "$f" ]; then
        if ! grep -q 'cgroup_enable=memory' "$f"; then
          cp "$f" "$f.bak-portside"
          sed -i '1 s/$/ cgroup_memory=1 cgroup_enable=memory/' "$f"
          echo "Turned on memory cgroups in $f (backup: $f.bak-portside)."
        fi
        fail "This board needs a reboot to turn on memory cgroups. Reboot, then run this script again."
      fi
    done
    echo "Warning: memory cgroups look disabled; k3s may not start."
  fi
fi

install_pkgs() {
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -q
    [ "$UPDATE_SYSTEM" = yes ] && apt-get upgrade -y -q
    apt-get install -y -q "$@"
  elif command -v dnf >/dev/null 2>&1; then
    [ "$UPDATE_SYSTEM" = yes ] && dnf upgrade -y
    dnf install -y "$@"
  elif command -v yum >/dev/null 2>&1; then
    [ "$UPDATE_SYSTEM" = yes ] && yum update -y
    yum install -y "$@"
  elif command -v zypper >/dev/null 2>&1; then
    zypper --non-interactive refresh
    [ "$UPDATE_SYSTEM" = yes ] && zypper --non-interactive update
    zypper --non-interactive install "$@"
  elif command -v apk >/dev/null 2>&1; then
    apk update
    [ "$UPDATE_SYSTEM" = yes ] && apk upgrade
    apk add "$@"
  else
    return 1
  fi
}

if [ "$UPDATE_SYSTEM" = yes ] || ! command -v curl >/dev/null 2>&1; then
  say "Installing curl$( [ "$UPDATE_SYSTEM" = yes ] && echo ' and updating the system' )"
  install_pkgs curl ca-certificates || command -v curl >/dev/null 2>&1 || fail "Couldn't install curl; install it and run this again."
fi

say "Checking the server at $K3S_URL"
if ! curl -sk --max-time 10 -o /dev/null "$K3S_URL/cacerts"; then
  fail "Can't reach $K3S_URL from here.
       Check the address, that both machines are on the same network,
       and that the server's firewall allows TCP 6443 from this machine."
fi
echo "The server answers."

"#,
    );

    if let Some(reg) = o.registries_yaml.as_deref().filter(|r| !r.trim().is_empty()) {
        let tag = heredoc_tag(reg);
        s.push_str("say \"Writing /etc/rancher/k3s/registries.yaml (copied from the server)\"\n");
        s.push_str("mkdir -p /etc/rancher/k3s\n");
        s.push_str(&format!("cat > /etc/rancher/k3s/registries.yaml <<'{tag}'\n"));
        s.push_str(reg.trim_end_matches('\n'));
        s.push_str(&format!("\n{tag}\n"));
        s.push_str("chmod 600 /etc/rancher/k3s/registries.yaml\n\n");
    }

    s.push_str(&format!(
        r#"say "Installing the k3s agent"
export K3S_URL K3S_TOKEN
if [ -n "$K3S_VERSION" ]; then export INSTALL_K3S_VERSION="$K3S_VERSION"; else export INSTALL_K3S_CHANNEL=stable; fi
curl -sfL https://get.k3s.io | sh -s - {args}

say "Waiting for the k3s agent to start"
i=0
until {{ command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet k3s-agent; }} || {{ command -v rc-service >/dev/null 2>&1 && rc-service k3s-agent status >/dev/null 2>&1; }}; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    command -v journalctl >/dev/null 2>&1 && journalctl -u k3s-agent -n 40 --no-pager || true
    fail "The k3s agent didn't start within 2 minutes; see the log above."
  fi
  sleep 2
done

say "Done"
echo "'$HOST' is joining the cluster. It shows up on Portside Lite's Nodes page"
echo "within a minute or so and turns Ready once its network is up."
echo "Logs on this machine:  journalctl -u k3s-agent -f"
echo "Remove it later:       drain + delete the node, then /usr/local/bin/k3s-agent-uninstall.sh"
"#
    ));
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opts() -> JoinOptions {
        JoinOptions {
            cluster_name: "home".into(),
            server_url: "https://192.168.1.10:6443".into(),
            token: Some("K10abc::server:def".into()),
            version: Some("v1.31.4+k3s1".into()),
            ..Default::default()
        }
    }

    #[test]
    fn join_info_parses() {
        let out = "token=K10abc::server:def\ndatastore=sqlite\n---registries.yaml---\nmirrors:\n  docker.io:\n    endpoint:\n      - \"https://mirror.lan\"\n";
        let i = parse_join_info(out);
        assert_eq!(i.token.as_deref(), Some("K10abc::server:def"));
        assert_eq!(i.datastore.as_deref(), Some("sqlite"));
        assert!(i.registries_yaml.unwrap().starts_with("mirrors:\n"));

        let none = parse_join_info("token=\ndatastore=\n---registries.yaml---\n");
        assert_eq!(none, JoinInfo::default());
    }

    #[test]
    fn script_has_the_values_and_flags() {
        let o = JoinOptions {
            node_name: Some("worker-2".into()),
            labels: vec!["disk=ssd".into(), " ".into()],
            taints: vec!["gpu=true:NoSchedule".into()],
            update_system: true,
            ..opts()
        };
        assert!(validate(&o).is_ok());
        let s = join_script(&o, "today");
        assert!(s.starts_with("#!/bin/sh\n"));
        assert!(s.contains("K3S_URL='https://192.168.1.10:6443'"));
        assert!(s.contains("K3S_TOKEN='K10abc::server:def'"));
        assert!(s.contains("K3S_VERSION='v1.31.4+k3s1'"));
        assert!(s.contains("UPDATE_SYSTEM=yes"));
        assert!(s.contains("sh -s - 'agent' '--node-name' 'worker-2' '--node-label' 'disk=ssd' '--node-taint' 'gpu=true:NoSchedule'"));
        assert!(!s.contains("registries.yaml <<"));
    }

    #[test]
    fn registries_go_in_a_heredoc_that_cannot_end_early() {
        let o = JoinOptions { registries_yaml: Some("mirrors: {}\nPORTSIDE_EOF\n".into()), ..opts() };
        let s = join_script(&o, "today");
        assert!(s.contains("<<'PORTSIDE_EOF_'\nmirrors: {}\nPORTSIDE_EOF\nPORTSIDE_EOF_\n"));
    }

    #[test]
    fn bad_options_are_refused() {
        let o = opts();
        assert!(validate(&JoinOptions { server_url: "http://10.0.0.1:6443".into(), ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { server_url: "https://127.0.0.1:6443".into(), ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { server_url: "https://x;rm -rf /".into(), ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { token: Some("abc'; rm -rf /".into()), ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { version: Some("1.31".into()), ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { node_name: Some("Bad Name".into()), ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { labels: vec!["nolabel".into()], ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { labels: vec!["node-role.kubernetes.io/worker=true".into()], ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { labels: vec!["node.kubernetes.io/pool=a".into()], ..o.clone() }).is_ok());
        assert!(validate(&JoinOptions { taints: vec!["gpu=true:Never".into()], ..o.clone() }).is_err());
        assert!(validate(&JoinOptions { taints: vec!["dedicated:NoExecute".into()], ..o.clone() }).is_ok());
        assert!(validate(&JoinOptions { token: None, version: Some(" ".into()), ..o }).is_ok(), "blank means unset");
    }

    #[test]
    fn loopback_mirrors_are_flagged() {
        assert_eq!(registry_warnings("mirrors:\n  localhost:8085:\n    endpoint:\n      - \"http://localhost:8085\"\n").len(), 1);
        assert!(registry_warnings("mirrors:\n  r.lan:\n    endpoint:\n      - \"https://r.lan\"\n").is_empty());
        assert!(registry_warnings("# - http://127.0.0.1:5000\n").is_empty());
    }
}

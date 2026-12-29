#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
node_exe=${AEGISPI_NODE_EXE:-node}
if [[ $("$node_exe" -p "process.versions.node + '/' + process.versions.sqlite") != 22.23.5/3.54.1 ]]; then
  echo "Expected Node 22.23.5 with SQLite 3.54.1." >&2
  exit 2
fi
env_args=()
[[ ! -f .env ]] || env_args+=(--env-file=.env)
read_setting() {
  "$node_exe" "${env_args[@]}" --input-type=module -e 'process.stdout.write(process.env[process.argv[1]] ?? "")' "$1"
}

action=${1:-status}
case "$action" in start|open|desktop|stop|status|restart) ;; *) echo "Usage: $0 {start|open|desktop|stop|status|restart}" >&2; exit 2 ;; esac

data_dir=$(read_setting AEGISPI_DATA_DIR)
if [[ $action == desktop && ( -z "$data_dir" || ! -d "$data_dir" ) ]]; then
  echo "Explicit initialized directory required." >&2; exit 1
fi
data_dir=${data_dir:-data}
[[ ! -L "$data_dir" ]] || { echo "Refusing linked data directory." >&2; exit 1; }
if [[ $action == status || $action == stop ]]; then
  if [[ ! -d "$data_dir" ]]; then
    if [[ $action == stop ]]; then echo "AegisPi is already stopped."; exit 0; fi
    echo "AegisPi is not reachable."
    exit 1
  fi
else
  mkdir -p -- "$data_dir"
fi
data_dir=$(cd -- "$data_dir" && pwd -P)
case "$action" in
  start|open|restart) preflight=--initialize-only ;;
  *) preflight=--check-installation ;;
esac
if [[ $action == desktop ]]; then
  [[ $("$node_exe" src/index.ts --data-dir "$data_dir" --check-installation) == current ]] || exit 1
else
  "$node_exe" src/index.ts --data-dir "$data_dir" "$preflight" >/dev/null
fi
run_dir="${XDG_RUNTIME_DIR:-/tmp}/aegis-pi-$(id -u)"
if [[ $action == status && ! -d "$run_dir" ]]; then echo "AegisPi is not reachable."; exit 1; fi
mkdir -m 700 -- "$run_dir" 2>/dev/null || true
if [[ -L "$run_dir" || $(stat -c '%u:%a' -- "$run_dir") != "$(id -u):700" ]]; then
  echo "Unsafe AegisPi runtime directory." >&2
  exit 1
fi
instance=$(printf '%s' "$data_dir" | sha256sum | cut -c1-16)
state_file="$run_dir/$instance.current"
token_file="$run_dir/$instance.token"
exec 9>"$run_dir/$instance.lock"
if [[ $action == open || $action == desktop ]]; then
  flock -xn 9 || { echo "Management busy. Check status and retry." >&2; exit 1; }
  port=$(read_setting AEGISPI_PORT)
  port=${port:-4310}
  [[ $port =~ ^[1-9][0-9]{0,4}$ && $port -le 65535 ]] || exit 2
  url="http://127.0.0.1:$port"
else
  flock -x 9
fi

AEGISPI_CONSOLE_TOKEN=$(read_setting AEGISPI_CONSOLE_TOKEN)
if [[ -z "$AEGISPI_CONSOLE_TOKEN" ]]; then
  if [[ ! -e "$token_file" && ( "$action" == start || "$action" == open || "$action" == desktop || "$action" == restart ) ]]; then
    (set -C; "$node_exe" -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$token_file")
  fi
  if [[ -f "$token_file" && ! -L "$token_file" && $(stat -c '%u:%a' -- "$token_file") == "$(id -u):600" ]]; then
    IFS= read -r AEGISPI_CONSOLE_TOKEN < "$token_file" || true
  fi
fi
export AEGISPI_CONSOLE_TOKEN

request() {
  [[ -f "$state_file" ]] || return 3
  [[ -n "$AEGISPI_CONSOLE_TOKEN" ]] || return 1
  local socket=$(<"$state_file")
  [[ "$socket" == "$run_dir/$instance."*/host.sock && $(dirname -- "$(dirname -- "$socket")") == "$run_dir" &&
     ! -L "$(dirname -- "$socket")" && ! -L "$socket" ]] || return 1
  "$node_exe" --input-type=module - "$socket" "$1" "$data_dir" "${url:-}" <<'NODE'
import { connect } from "node:net";
import { unixManagementProof } from "./src/runtime/local-management.ts";
const [socketPath, action, directory, url] = process.argv.slice(2);
const target = action === "open" ? ["open", directory, url] : action;
const socket = connect(socketPath, () => socket.write(unixManagementProof(process.env.AEGISPI_CONSOLE_TOKEN, socketPath, target)));
let reply = "";
let errorCode;
socket.setTimeout(action === "stop" ? 30_000 : 2000, () => socket.destroy());
socket.on("error", (error) => { errorCode = error.code; });
socket.on("data", (chunk) => { reply += chunk; });
socket.on("close", () => {
  if (reply !== (action === "stop" ? "stopped\n" : action === "open" ? "ready\n" : "running\n")) {
    process.exitCode = errorCode === "ECONNREFUSED" || errorCode === "ENOENT" ? 3 : 1;
  }
});
NODE
}

status() {
  if request status; then echo "AegisPi is running."; else echo "AegisPi is not reachable."; return 1; fi
}

start() {
  local status_code
  if request status; then echo "AegisPi is already running."; return 0; else status_code=$?; fi
  if (( status_code != 3 )); then echo "AegisPi did not authenticate the status request." >&2; return 1; fi
  if [[ -f "$state_file" ]]; then clear_state "$(<"$state_file")"; fi
  if [[ -z "$AEGISPI_CONSOLE_TOKEN" ]]; then echo "No console token configured." >&2; return 1; fi
  local launch_dir socket pid
  launch_dir=$(mktemp -d "$run_dir/$instance.XXXXXX")
  socket="$launch_dir/host.sock"
  if (( ${#socket} >= 104 )); then
    rmdir -- "$launch_dir"
    echo "AegisPi management socket path is too long." >&2
    return 1
  fi
  nohup "$node_exe" "${env_args[@]}" src/index.ts --data-dir "$data_dir" --unix-management-socket "$socket" \
    </dev/null >"$run_dir/$instance.log" 2>&1 9>&- &
  pid=$!
  printf '%s\n' "$socket" > "$state_file.tmp"
  mv -f -- "$state_file.tmp" "$state_file"
  for (( attempt=0; attempt<160; attempt++ )); do
    if request status; then echo "AegisPi started."; return 0; fi
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    sleep 0.25
  done
  kill -TERM "$pid" 2>/dev/null || true
  echo "AegisPi failed to start. See the private log in $run_dir." >&2
  return 1
}

clear_state() {
  local socket=$1
  local directory
  directory=$(dirname -- "$socket")
  # Only remove a socket created for this installation inside its private runtime directory.
  if [[ "$directory" == "$run_dir/$instance."* && $(dirname -- "$directory") == "$run_dir" &&
      "$socket" == "$directory/host.sock" && ! -L "$directory" ]]; then
    if [[ -S "$socket" ]]; then rm -- "$socket"; fi
    rmdir -- "$directory" 2>/dev/null || true
  fi
  rm -f -- "$state_file"
}

stop() {
  local socket status_code
  if [[ ! -f "$state_file" ]]; then echo "AegisPi is already stopped."; return 0; fi
  socket=$(<"$state_file")
  if request stop; then
    echo "AegisPi stopped."
  else
    status_code=$?
    if (( status_code != 3 )); then echo "AegisPi did not confirm shutdown." >&2; return 1; fi
    echo "AegisPi is already stopped."
  fi
  clear_state "$socket"
}

case "$action" in
  desktop)
    start
    request open || { echo "Desktop target mismatch." >&2; exit 1; }
    printf '%s' "$AEGISPI_CONSOLE_TOKEN" | "$node_exe" scripts/open-desktop.ts "$data_dir" "$port" ;;
  open)
    start
    request open || { echo "Console target not ready. Check directory, port and status." >&2; exit 1; }
    echo "AegisPi console: $url/"
    if [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] && command -v xdg-open >/dev/null; then
      unset AEGISPI_CONSOLE_TOKEN
      xdg-open "$url/" 9>&- || echo "Open the console manually." >&2
    fi ;;
  start) start ;;
  stop) stop ;;
  status) status ;;
  restart) stop && start ;;
esac

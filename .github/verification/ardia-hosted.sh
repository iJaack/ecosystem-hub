#!/bin/bash
set -Eeuo pipefail
trap 'printf "controller_failure line=%s rc=%s\n" "$LINENO" "$?" >&2' ERR
umask 077
[[ "$1" =~ ^[0-9]{1,20}$ && "$2" =~ ^[0-9]{1,5}$ ]]
unit="ardia-fixture-$1-$2.service"
base="/mnt/${unit%.service}"
store="$base/store"
image="$base/store.img"
# Leave 1 MiB for the host filesystem's allocation metadata, verified below.
store_cap=2500000000
bytes=$(((store_cap - 1048576) / 4096 * 4096))
clean() {
  [[ ! -L "$base" && ! -L "$store" && ! -L "$image" ]] || return 1
  systemctl stop "$unit" >/dev/null 2>&1 || :
  ! systemctl is-active --quiet "$unit" || return 1
  local group="/sys/fs/cgroup/system.slice/$unit/cgroup.events"
  if [[ -e "$group" ]]; then grep -qx 'populated 0' "$group" || return 1; fi
  if mountpoint -q "$store"; then umount "$store" || return 1; fi
  ! mountpoint -q "$store" || return 1
  if [[ -f "$image" ]]; then
    local loops
    loops=$(losetup -j "$image") || return 1
    [[ -z "$loops" ]] || return 1
    rm -- "$image" || return 1
  fi
  if [[ -d "$store" ]]; then rmdir "$store" || return 1; fi
  if [[ -d "$base" ]]; then rmdir "$base" || return 1; fi
  printf 'teardown=verified unit=%s\n' "$unit"
}
if [[ ${3:-} == cleanup ]]; then clean; exit; fi
[[ $(uname -m) == x86_64 && ! -e "$base" && ! -L "$base" ]]
mkdir -m 0711 "$base"
finish() { local result=$?; trap - EXIT; clean || exit 74; exit "$result"; }
trap finish EXIT
trap 'exit 130' INT TERM
mkdir -m 0711 "$store"
fallocate -l "$bytes" "$image"
verify_backing() {
  local logical allocated
  logical=$(stat -c %s "$image")
  allocated=$(($(stat -c %b "$image") * 512))
  printf 'backing expected=%s logical=%s allocated=%s store_cap=%s\n' "$bytes" "$logical" "$allocated" "$store_cap"
  [[ "$logical" == "$bytes" && "$allocated" -ge "$logical" && "$allocated" -le "$store_cap" ]]
}
verify_backing
mkfs.ext4 -F -q -m 0 -E nodiscard "$image"
verify_backing
mount -o loop,nodev,nosuid "$image" "$store"
options=$(findmnt -rn -o OPTIONS --mountpoint "$store")
[[ ,$options, == *,nodev,* && ,$options, == *,nosuid,* ]]
python3 - "$store" <<'PY'
import errno, os, sys
p = sys.argv[1] + '/capacity.control'
s = os.statvfs(sys.argv[1])
assert s.f_blocks * s.f_frsize <= 2_500_000_000
with open(p, 'xb') as f:
    try:
        os.posix_fallocate(f.fileno(), 0, 2_500_000_001)
    except OSError as e:
        if e.errno != errno.ENOSPC:
            raise
    else:
        raise SystemExit('store unexpectedly grew')
os.unlink(p)
PY
printf 'hard backing and ENOSPC verified\n'
mkdir -m 0755 "$store/payload" "$store/control" "$store/staging"
install -m 0444 "$(dirname "$0")/ardia-probe.py" "$store/control/probe.py"
asset='https://github.com/ardia-browser/ardia/releases/download/v0.2.51-nightly.4/Ardia-0.2.51-nightly.4-linux-x64.deb'
export HOME="$store/staging" TMPDIR="$store/staging"
curl -q --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --max-time 100 --max-filesize 198568496 --output "$store/staging/ardia.deb" "$asset"
[[ $(stat -c %s "$store/staging/ardia.deb") == 198568496 ]]
(cd "$store/staging"; echo 'b6f444b85161deb92425909eae62701cbb81b116ed36f9d8f9f39e3e23ee19b2  ardia.deb' | sha256sum --check --status)
dpkg-deb -x "$store/staging/ardia.deb" "$store/payload" >"$store/staging/unpack.log" 2>&1
install -o nobody -g nogroup -m 0700 -d "$store/writable" "$store/writable/shm" "$store/writable/tmp"
# Root-controlled output file. The child receives only its already-open FD.
install -m 0600 /dev/null "$store/control/probe.log"
rc=0
systemd-run --quiet --wait --unit="$unit" \
  -p User=nobody -p Group=nogroup -p KillMode=control-group -p RuntimeMaxSec=95s -p TimeoutStopSec=5s \
  -p PrivateNetwork=yes -p PrivateDevices=yes -p PrivateMounts=yes -p ProtectSystem=strict -p ProtectHome=yes \
  -p ProtectControlGroups=yes -p ProtectKernelTunables=yes -p ProtectKernelModules=yes -p ProtectKernelLogs=yes \
  -p NoNewPrivileges=yes -p CapabilityBoundingSet= -p RestrictSUIDSGID=yes -p LockPersonality=yes \
  -p LimitCORE=0 -p 'InaccessiblePaths=/run -/dev/mqueue' \
  -p "ReadWritePaths=$store/writable" -p "BindPaths=$store/writable/shm:/dev/shm" \
  -p "BindPaths=$store/writable/tmp:/tmp $store/writable/tmp:/var/tmp" \
  -p "StandardOutput=file:$store/control/probe.log" -p 'StandardError=inherit' \
  /usr/bin/python3 -IB "$store/control/probe.py" "$store" || rc=$?
printf 'service_client_exit=%s\n' "$rc"
if (( rc == 226 )); then
  journalctl --unit="$unit" --no-pager -o cat -n 16 | python3 -c '
import re, sys
for line in sys.stdin:
    if "mount namespacing" not in line and "mount namespace" not in line:
        continue
    for label, token in (("shared-memory", "/dev/shm"), ("system-runtime", "/run"),
                         ("temporary-store", "/tmp"), ("store", "/mnt/ardia-fixture")):
        if token in line:
            print("namespace_failed_path=" + label)
    for key in ("Permission denied", "Operation not permitted", "No such file or directory", "Invalid argument", "Not a directory"):
        if key in line:
            print("namespace_failed_reason=" + key)
' || :
fi
for marker in NETWORK_PASS OFFSTORE_DENIED CONTROL_PASS PACKAGE_LAUNCH RENDER_PASS STARTUP_DENIED PIPE_CLOSED DOM_TIMEOUT; do
  if grep -Fqx -m1 "$marker" "$store/control/probe.log"; then printf '%s\n' "$marker"; fi
done
(( rc == 0 ))
grep -Fqx CONTROL_PASS "$store/control/probe.log"
grep -Fqx RENDER_PASS "$store/control/probe.log"

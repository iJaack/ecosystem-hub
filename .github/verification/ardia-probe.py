"""One fixed, signed-out DOM probe via a local debugging pipe, never a TCP port."""

import errno
import fcntl
import json
import os
from pathlib import Path
import secrets
import select
import socket
import subprocess
import sys
import time


def controls(store, scratch):
    assert os.geteuid() != 0
    assert {name for _, name in socket.if_nameindex()} == {'lo'}
    # Documentation networks, with no route and no request payload.
    for family, target in ((socket.AF_INET, ('192.0.2.1', 443)),
                           (socket.AF_INET6, ('2001:db8::1', 443, 0, 0))):
        try:
            with socket.socket(family) as sock:
                sock.settimeout(1)
                sock.connect(target)
        except OSError as exc:
            assert exc.errno in {errno.ENETUNREACH, errno.EHOSTUNREACH, errno.EACCES,
                                 errno.EPERM, errno.EAFNOSUPPORT}
        else:
            raise RuntimeError('external connection unexpectedly succeeded')
    print('NETWORK_PASS', flush=True)
    for root in (store, store / 'payload', Path('/var/lib'), Path('/mnt'), Path('/run')):
        code = ('import os,sys; p=sys.argv[1]; '
                'f=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600); os.close(f)')
        try:
            fd = os.open(root / '.ardia-boundary-control', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except OSError as exc:
            assert exc.errno in {errno.EROFS, errno.EACCES, errno.EPERM}
        else:
            os.close(fd)
            raise RuntimeError('write outside scratch was permitted')
        # A separate child uses the same inherited confinement as helpers.
        result = subprocess.run([sys.executable, '-IB', '-c', code, str(root / '.ardia-helper-control')],
                                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=3)
        assert result.returncode == 1 and any(x in result.stderr for x in (
            b'PermissionError', b'Read-only file system'))
    print('OFFSTORE_DENIED', flush=True)
    for root in (scratch, Path('/tmp'), Path('/var/tmp'), Path('/dev/shm')):
        assert root.stat().st_dev == scratch.stat().st_dev
        with (root / '.ardia-allowed-control').open('xb') as f:
            f.write(b'bounded')
        (root / '.ardia-allowed-control').unlink()
    print('CONTROL_PASS', flush=True)


def render(store, scratch):
    home = scratch / 'home'
    profile = scratch / 'profile'
    home.mkdir(mode=0o700)
    profile.mkdir(mode=0o700)
    launcher = store / 'payload/usr/bin/ardia'
    assert launcher.resolve(strict=True).is_relative_to(store / 'payload')
    env = {'PATH': '/usr/bin:/bin', 'HOME': str(home), 'TMPDIR': '/tmp',
           'XDG_RUNTIME_DIR': str(home), 'XDG_CONFIG_HOME': str(home / '.config'),
           'XDG_CACHE_HOME': str(home / '.cache'), 'XDG_DATA_HOME': str(home / '.local'),
           'DBUS_SESSION_BUS_ADDRESS': 'unix:path=/tmp/no-session-bus',
           'CUPS_SERVER': '/tmp/no-cups-server', 'ARDIA_BACKGROUND': '1',
           'ARDIA_DATA_DIR': str(profile), 'DISPLAY': '', 'WAYLAND_DISPLAY': ''}
    r_in, w_in = os.pipe()
    r_out, w_out = os.pipe()
    child_in, child_out = [fcntl.fcntl(fd, fcntl.F_DUPFD_CLOEXEC, 10) for fd in (r_in, w_out)]
    os.close(r_in)
    os.close(w_out)
    argv = [str(launcher), f'--user-data-dir={profile}', '--remote-debugging-pipe',
            '--ozone-platform=headless', '--ozone-override-screen-size=1280,720',
            '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
            '--no-first-run', '--no-default-browser-check', '--password-store=basic',
            '--disable-extensions', '--disable-background-networking', '--disable-component-update',
            '--disable-sync']
    with (scratch / 'browser.log').open('xb') as log:
        proc = subprocess.Popen(['/bin/bash', '-c', 'in=$1 out=$2; exec 3<&"$in" 4>&"$out" {in}<&- {out}>&-; shift 2; exec "$@"',
                                 'launch', str(child_in), str(child_out), *argv], env=env, cwd=scratch,
                                stdin=subprocess.DEVNULL, stdout=log, stderr=log, pass_fds=(child_in, child_out))
        os.close(child_in)
        os.close(child_out)
        pending = bytearray()
        ident = 0

        def call(method, params=None, session=None):
            nonlocal ident
            ident += 1
            msg = {'id': ident, 'method': method, 'params': params or {}}
            if session:
                msg['sessionId'] = session
            os.write(w_in, json.dumps(msg).encode() + b'\0')
            until = time.monotonic() + 10
            while time.monotonic() < until:
                if b'\0' not in pending:
                    if not select.select([r_out], [], [], max(0, until - time.monotonic()))[0]:
                        break
                    block = os.read(r_out, 8192)
                    if not block:
                        print('PIPE_CLOSED', flush=True)
                        raise RuntimeError('browser closed its pipe')
                    pending.extend(block)
                    if len(pending) > 262144:
                        raise RuntimeError('oversized browser reply')
                while b'\0' in pending:
                    end = pending.index(0)
                    response = json.loads(pending[:end])
                    del pending[:end + 1]
                    if response.get('id') == ident:
                        return response['result']
            raise RuntimeError('browser control deadline')

        try:
            print('PACKAGE_LAUNCH', flush=True)
            nonce = secrets.token_hex(16)
            url = f'data:text/html,<title>{nonce}</title><p id="fixture">{nonce}</p>'
            target = call('Target.createTarget', {'url': url})['targetId']
            session = call('Target.attachToTarget', {'targetId': target, 'flatten': True})['sessionId']
            deadline = time.monotonic() + 20
            while time.monotonic() < deadline:
                result = call('Runtime.evaluate', {'expression':
                              'document.title + ":" + document.getElementById("fixture")?.textContent',
                              'returnByValue': True}, session)['result']
                if result.get('value') == f'{nonce}:{nonce}':
                    print('RENDER_PASS', flush=True)
                    return
                time.sleep(.25)
            print('DOM_TIMEOUT', flush=True)
            raise RuntimeError('synthetic DOM did not render')
        finally:
            os.close(w_in)
            os.close(r_out)
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=4)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=4)
            with (scratch / 'browser.log').open('rb') as diagnostics:
                data = diagnostics.read(65536).lower()
                if any(reason in data for reason in (b"can't start chromium's sandbox",
                                                     b"no usable sandbox", b"failed to move to new namespace",
                                                     b"apparmor restricts unprivileged user namespaces")):
                    print('STARTUP_DENIED', flush=True)


if __name__ == '__main__':
    store = Path(sys.argv[1])
    scratch = store / 'writable'
    controls(store, scratch)
    render(store, scratch)

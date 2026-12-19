#!/usr/bin/env python3
"""Linux-only diagnostic wrapper. Fail closed if network denial cannot be installed.
No model/data downloads or external telemetry can originate from the launched process.
This is not the browser app's security boundary or an OS-wide firewall.
"""
import ctypes
import ctypes.util
import errno
import os
import socket
import sys

if len(sys.argv) < 2:
    raise SystemExit("Usage: python3 scripts/run-asr-no-network.py <command> [args...]")
if sys.platform != "linux":
    raise SystemExit("This diagnostic requires a Linux seccomp-capable environment.")
path = ctypes.util.find_library("seccomp")
if not path:
    raise SystemExit("libseccomp is missing; refusing to run unisolated.")
lib = ctypes.CDLL(path, use_errno=True)
lib.seccomp_init.argtypes = [ctypes.c_uint32]
lib.seccomp_init.restype = ctypes.c_void_p
lib.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
lib.seccomp_syscall_resolve_name.restype = ctypes.c_int
lib.seccomp_rule_add.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint]
lib.seccomp_rule_add.restype = ctypes.c_int
lib.seccomp_load.argtypes = [ctypes.c_void_p]
lib.seccomp_load.restype = ctypes.c_int
lib.seccomp_release.argtypes = [ctypes.c_void_p]
SCMP_ACT_ALLOW = 0x7fff0000
SCMP_ACT_ERRNO_EPERM = 0x00050000 | errno.EPERM
ctx = lib.seccomp_init(SCMP_ACT_ALLOW)
if not ctx:
    raise SystemExit("seccomp_init failed")
try:
    # The child uses files and pipes only. Prevent creation or connection of
    # network sockets and message-send syscalls (including io_uring setup).
    for name in ("socket", "connect", "sendto", "sendmsg", "sendmmsg", "io_uring_setup"):
        number = lib.seccomp_syscall_resolve_name(name.encode())
        if number >= 0 and lib.seccomp_rule_add(ctx, SCMP_ACT_ERRNO_EPERM, number, 0):
            raise SystemExit("seccomp rule failed: " + name)
    if lib.seccomp_load(ctx):
        raise SystemExit("seccomp_load failed")
finally:
    lib.seccomp_release(ctx)

# Verify that a network socket cannot even be created; no host is contacted.
for family in (socket.AF_INET, socket.AF_INET6):
    try:
        handle = socket.socket(family, socket.SOCK_STREAM)
    except PermissionError:
        pass
    else:
        handle.close()
        raise SystemExit("network denial self-test failed")
# Close anything inherited beyond the terminal/pipe descriptors.
os.closerange(3, 65536)
print("Network socket creation denied (IPv4 and IPv6); launching local inference.", flush=True)
os.execvp(sys.argv[1], sys.argv[1:])

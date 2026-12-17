"""Lua IO can bypass openin_any. Restrict latexmk and its children to the snapshot and TeX runtime."""
import ctypes as c
import os
import sys

libc = c.CDLL(None, use_errno=True)


def checked(result):
    if result < 0:
        raise OSError(c.get_errno(), os.strerror(c.get_errno()))
    return result


def restrict():
    # Linux landlock.h, syscall numbers shared by x86_64 and aarch64.
    if os.uname().machine not in ("x86_64", "aarch64") or libc.syscall(444, 0, 0, 1) < 3:
        raise RuntimeError("Landlock ABI 3 required")
    execute, write, read, listing, truncate = 1, 2, 4, 8, 1 << 14
    filesystem = (1 << 15) - 1  # ABI 3 handles all filesystem operations through TRUNCATE.
    ruleset = checked(libc.syscall(444, c.byref(c.c_uint64(filesystem)), 8, 0))

    def allow(path, rights):
        fd = os.open(path, os.O_PATH)
        # struct landlock_path_beneath_attr (u64 allowed_access, s32 parent_fd)
        rule = (c.c_uint64 * 2)(rights, fd)
        checked(libc.syscall(445, ruleset, 1, c.byref(rule), 0))
        os.close(fd)

    allow(".", filesystem & ~execute)
    allow("/usr", execute | read | listing)
    for path in ("/etc/fonts", "/etc/texmf", "/var/cache/fontconfig", "/var/lib/texmf"):
        allow(path, read | listing)
    allow("/dev/null", read | write | truncate)
    allow("/dev/urandom", read)
    checked(libc.prctl(38, 1, 0, 0, 0))  # PR_SET_NO_NEW_PRIVS
    checked(libc.syscall(446, ruleset, 0))
    os.close(ruleset)


try:
    restrict()
except (OSError, RuntimeError) as error:
    sys.exit(f"! LuaLaTeX: Landlock unavailable: {error}")
os.execvp("latexmk", ["latexmk", *sys.argv[1:]])

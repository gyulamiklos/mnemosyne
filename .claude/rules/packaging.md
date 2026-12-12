---
paths:
  - "backend/updater.py"
  - "launcher.py"
  - "mnemosyne.spec"
  - "build_*"
  - ".github/workflows/**"
  - "frontend/src/components/UpdateBanner.tsx"
---

# Packaging and auto-update

Moved verbatim from CLAUDE.md; loads when a file matching `paths` is read.

## Traps

- `MNEMOSYNE_APP_DIR` vs `MNEMOSYNE_BUNDLE_DIR`: bundled files are read from the *bundle*. Getting this wrong made every packaged build report itself as version `dev`.
- **A generated script is read back in the platform's encoding, not the one you wrote it in.** `cmd.exe` parses a `.bat` in the console **OEM** code page (cp852 on a Hungarian Windows) while Python's `write_text` produces UTF-8. An install path with one accented character therefore turned the updater's `%APP%` into a *different, non-existent* directory — and robocopy does not object to that, it **creates** it, copies the new build in, exits 3 and reports success. Pass variable text to a generated script as **arguments** (they go through `CreateProcessW` as Unicode) and keep the file itself pure ASCII. This applies to any file a platform tool reads back, not only batch files.
- **A tool's default retry policy can turn a failure into a hang.** `robocopy`'s built-in defaults are `/R:1000000 /W:30` — one locked file and it retries for weeks rather than failing. Always set `/R` and `/W`, and always read the exit code (`< 8` success, `>= 8` at least one file not copied). The same instinct applies elsewhere: check what a CLI does when it *cannot* do the job, not only what it prints when it can.
- **An operation that cannot report back needs a breadcrumb, not optimism.** The updater script runs after the process that launched it is gone, so nothing it does can reach `_state`. It writes `result.txt`, the *next* start reads it (`check_install_result`), and a mismatch surfaces as `install_failed` in the UI. Without that, a failed update is indistinguishable from never having tried: the app restarts on the old version, finds the same release, and offers it again forever while the user re-downloads 160 MB each round. Any fire-and-forget step that outlives the process needs the same shape.
- **Don't wait a fixed number of seconds for another process to die — wait for its pid.** The updater slept 3 s while the app exited after 1 s; two seconds of margin on a machine with a virus scanner is not a margin. And when a copy replaces files a running process holds, a partial copy is the dangerous outcome: `_internal/version.txt` is written *last*, so the stamp the app reads can never say "installed" while the binary is still the old one.
- **A frozen Linux app hands its library path to everything it starts.** The PyInstaller bootloader sets `LD_LIBRARY_PATH` to `_internal/`, so `webbrowser.open` → `xdg-open` → the system browser loaded the bundle's older GLib and died with a symbol lookup error: the server ran, no window ever appeared, and each menu launch left another invisible instance. `launcher.py` restores the original value (`LD_LIBRARY_PATH_ORIG`) at startup; the loader already read it, so only children are affected. Anything that spawns a system program from the frozen app relies on that.

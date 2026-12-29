#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo ""
echo " ======================================"
echo "  Mnemosyne | Linux build"
echo " ======================================"
echo ""

PY=.venv/bin/python
[ -x "$PY" ] || { echo " HIBA: nincs .venv (lásd docs/development.md → Running from source)"; exit 1; }

# 0. Version
GIT_TAG=$(git describe --tags --abbrev=0 2>/dev/null || echo "dev")
printf "%s" "$GIT_TAG" > version.txt
echo " Verzió: $GIT_TAG"
echo ""

# 1. Build frontend
echo "[1/4] Frontend build (npm run build)..."
(cd frontend && npm run build)
echo " OK: frontend/dist/ elkészült"
echo ""

# 2. Python deps
echo "[2/4] Python függőségek telepítése..."
"$PY" -m pip --version >/dev/null 2>&1 \
  && "$PY" -m pip install aiofiles pyinstaller --quiet \
  || uv pip install --python "$PY" aiofiles pyinstaller --quiet
echo " OK: aiofiles, pyinstaller"
echo ""

# 3. PyInstaller
echo "[3/4] PyInstaller csomagolás..."
"$PY" -m PyInstaller mnemosyne.spec --clean --noconfirm
echo ""

# 4. Archive — a tarball, not a zip: it keeps the executable bits (see updater.py)
echo "[4/4] Tömörítés..."
tar -czf Mnemosyne-linux.tar.gz -C dist Mnemosyne

echo ""
echo " ======================================"
echo "  KÉSZ!"
echo ""
echo "  Kimenet: dist/Mnemosyne/ és Mnemosyne-linux.tar.gz"
echo "  Indításhoz: ./dist/Mnemosyne/Mnemosyne"
echo " ======================================"
echo ""

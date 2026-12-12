#!/usr/bin/env bash
# Build Mnemosyne for Linux and install it into a folder of its own.
#
#   ./build_linux.sh                 # installs into ~/.local/share/mnemosyne
#   ./build_linux.sh /path/to/folder # installs there
#
# The packaged app keeps its data next to the executable (projects/,
# config.json). PyInstaller deletes its output folder on every build, so the
# build goes to dist/linux/ and only the program files are then replaced in the
# install folder. Your projects and settings there are never touched.
set -euo pipefail

cd "$(dirname "$0")"
DEST="${1:-$HOME/.local/share/mnemosyne}"
VENV="${MNEMOSYNE_VENV:-$HOME/.venvs/mnemosyne}"

echo ""
echo " ======================================"
echo "  Mnemosyne | Linux build"
echo " ======================================"
echo ""

# 0. Version stamp (restored afterwards, version.txt is tracked)
mkdir -p build
cp version.txt build/version.txt.orig
trap 'cp build/version.txt.orig version.txt' EXIT
GIT_TAG=$(git describe --tags --abbrev=0 2>/dev/null || echo "dev")
printf "%s" "$GIT_TAG" > version.txt
echo " Version: $GIT_TAG"

# 1. Python environment. The repo's .venv may be a Windows one (shared drive),
#    so the Linux venv lives outside the repo.
echo "[1/4] Python environment ($VENV)..."
if [ ! -x "$VENV/bin/python" ]; then
  if command -v uv >/dev/null; then uv venv --python 3.12 "$VENV"; else python3 -m venv "$VENV"; fi
fi
if command -v uv >/dev/null; then
  uv pip install --quiet --python "$VENV/bin/python" -r requirements.txt pyinstaller aiofiles
else
  "$VENV/bin/python" -m pip install --quiet -r requirements.txt pyinstaller aiofiles
fi

# 2. Frontend
echo "[2/4] Frontend build..."
(cd frontend && npm run build)

# 3. PyInstaller, into dist/linux so a Windows build in dist/ is left alone
echo "[3/4] PyInstaller..."
"$VENV/bin/python" -m PyInstaller mnemosyne.spec --clean --noconfirm \
  --distpath dist/linux --workpath build/linux

# 4. Install: replace the program files only
echo "[4/4] Installing into $DEST..."
mkdir -p "$DEST"
rm -rf "$DEST/_internal" "$DEST/Mnemosyne"
cp -a dist/linux/Mnemosyne/. "$DEST/"

mkdir -p "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/mnemosyne.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Mnemosyne
Comment=Family photos and family tree
Exec="$DEST/Mnemosyne"
Path=$DEST
Icon=$DEST/_internal/favicon.png
Terminal=false
Categories=Graphics;Photography;
EOF

echo ""
echo " Done: $DEST/Mnemosyne"
echo " It is also in the application menu as Mnemosyne."
echo " Projects and settings live in $DEST (projects/, config.json)."
echo ""

#!/usr/bin/env bash
set -euo pipefail
tools_dir=$(mktemp -d "$RUNNER_TEMP/b01-tools.XXXXXXXX")
mkdir "$tools_dir/node" "$tools_dir/python"

download() {
  local url=$1 destination=$2 digest=$3
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 150 --output "$destination" "$url"
  echo "$digest  $destination" | sha256sum --check --strict
}

download https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-x64.tar.xz "$tools_dir/node.tar.xz" \
  4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb
tar -xJf "$tools_dir/node.tar.xz" -C "$tools_dir/node" --strip-components=1

download https://github.com/actions/python-versions/releases/download/3.12.14-31661455385/python-3.12.14-linux-24.04-x64.tar.gz \
  "$tools_dir/python.tar.gz" 5a03168292516f6dd6dcf630f4bf5369b108abd7c699a7e1db37f1e622257fff
tar -xzf "$tools_dir/python.tar.gz" -C "$tools_dir/python"
export LD_LIBRARY_PATH="$tools_dir/python/lib"
"$tools_dir/python/bin/python3.12" -m venv "$tools_dir/venv"

download https://storage.googleapis.com/chrome-for-testing-public/156.0.8078.79/linux64/chrome-linux64.zip \
  "$tools_dir/chrome.zip" 7088865f510de22a83226817266274a1a4a57157d78ab429e6315701b19669f7
unzip -q "$tools_dir/chrome.zip" -d "$tools_dir"
export CHROMIUM_PATH="$tools_dir/chrome-linux64/chrome"
export PATH="$tools_dir/venv/bin:$tools_dir/node/bin:$PATH"

test "$(node --version)" = v24.22.3
test "$(npm --version)" = 11.19.1
test "$(python3 --version)" = 'Python 3.12.14'
"$CHROMIUM_PATH" --version | grep -Fx 'Google Chrome for Testing 156.0.8078.79 '
python3 -m pip --isolated install --disable-pip-version-check --only-binary=:all: --require-hashes \
  --index-url https://pypi.org/simple -r .github/ci/b01-browser.lock
python3 -m pip check
python3 -m pip freeze
printf 'Node %s, npm %s, %s\n' "$(node --version)" "$(npm --version)" "$(python3 --version)"
printf '%s\n' "$tools_dir/node/bin" "$tools_dir/venv/bin" >> "$GITHUB_PATH"
printf 'LD_LIBRARY_PATH=%s\nCHROMIUM_PATH=%s\n' "$LD_LIBRARY_PATH" "$CHROMIUM_PATH" >> "$GITHUB_ENV"

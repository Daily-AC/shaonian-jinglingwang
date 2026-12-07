#!/usr/bin/env bash
# QQ group release announcement sender for 《少年精灵王》 via OneBot v11 over SSH.
# DEFAULTS TO --dry-run! Never contacts OneBot unless --send is explicitly passed.
# Reads OneBot credentials exclusively inside the remote bridge container env;
# never stores or prints tokens. Configure SNJLW_SSH_HOST, ONEBOT_BRIDGE_CONTAINER,
# and QQ_GROUP_ID via env vars or gitignored local/config/loop.json.
#
# Usage:
#   ./scripts/loop/announce-release.sh                    # Dry-run preview of latest release
#   ./scripts/loop/announce-release.sh --version v0.3.2   # Dry-run preview of specific version
#   ./scripts/loop/announce-release.sh --send             # Send to QQ group (guards enabled)
#   ./scripts/loop/announce-release.sh --send --ignore-quiet-hours --ignore-cooldown --force-resend

set -euo pipefail

usage() {
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
}

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

DO_SEND=0
VERSION=""
GROUP_OVERRIDE=""
IGNORE_QUIET=0
IGNORE_COOLDOWN=0
FORCE_RESEND=0
STATE_OVERRIDE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --dry-run)
      DO_SEND=0
      shift
      ;;
    --send)
      DO_SEND=1
      shift
      ;;
    --version)
      VERSION="${2:?missing version}"
      shift 2
      ;;
    --group)
      GROUP_OVERRIDE="${2:?missing group id}"
      shift 2
      ;;
    --ignore-quiet-hours)
      IGNORE_QUIET=1
      shift
      ;;
    --ignore-cooldown)
      IGNORE_COOLDOWN=1
      shift
      ;;
    --force-resend)
      FORCE_RESEND=1
      shift
      ;;
    --state)
      STATE_OVERRIDE="${2:?missing state file path}"
      shift 2
      ;;
    *)
      echo "Unknown option: $1 (try --help)" >&2
      exit 1
      ;;
  esac
done

# Validate changelog single source of truth first.
node "$REPO_ROOT/scripts/loop/validate-changelog.mjs" --quiet

GIT_COMMON_DIR="$(git -C "$REPO_ROOT" rev-parse --path-format=absolute --git-common-dir)"
COMMON_ROOT="$(cd "$GIT_COMMON_DIR/.." && pwd)"
DEFAULT_STATE="$COMMON_ROOT/.shots/announced-releases.json"

PLAN_JSON="$(node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const [repoRoot, commonRoot, defaultState, stateOverride, groupOverride, reqVersion] = process.argv.slice(1);

  let cfg = {};
  for (const base of [repoRoot, commonRoot]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(base, "local/config/loop.json"), "utf8"));
      if (parsed && typeof parsed === "object") { cfg = parsed; break; }
    } catch {}
  }

  const sshHost = process.env.QQ_SSH_HOST || process.env.SNJLW_SSH_HOST || cfg.qqSshHost || cfg.sshHost || "";
  const bridgeContainer = process.env.ONEBOT_BRIDGE_CONTAINER || process.env.DSH_BRIDGE_CONTAINER || cfg.bridgeContainer || "";
  const groupId = String(groupOverride || process.env.QQ_GROUP_ID || cfg.groupId || "0");
  const quietStart = process.env.ANNOUNCE_QUIET_START || cfg.quietStart || "23:30";
  const quietEnd = process.env.ANNOUNCE_QUIET_END || cfg.quietEnd || "08:30";
  const cooldownMinutes = Number(process.env.ANNOUNCE_COOLDOWN_MIN || cfg.cooldownMinutes || 60);
  const maxChars = Number(process.env.ANNOUNCE_MAX_CHARS || cfg.maxChars || 480);
  const statePath = path.resolve(stateOverride || process.env.ANNOUNCE_STATE_PATH || cfg.announceStatePath || defaultState);

  if (!/^\d+$/.test(groupId)) {
    console.error("Error: invalid groupId:", groupId);
    process.exit(1);
  }

  const changelog = JSON.parse(fs.readFileSync(path.join(repoRoot, "releases/changelog.json"), "utf8"));
  const rel = reqVersion
    ? changelog.releases.find((r) => r.version === reqVersion)
    : changelog.releases[0];
  if (!rel) {
    console.error("Error: release version not found in releases/changelog.json:", reqVersion);
    process.exit(1);
  }

  const baseUrl = String(process.env.SNJLW_BASE_URL || changelog.baseUrl || "https://snjlw.z10.dev").replace(/\/+$/, "");
  const detailUrl = `${baseUrl}/updates#${rel.version}`;
  const bullets = rel.summary.map((s) => `· ${s.trim()}`).join("\n");
  const message = [
    `【少年精灵王 更新公告 ${rel.version}】`,
    rel.title.trim(),
    "",
    bullets,
    "",
    `详细更新：${detailUrl}`,
    "（遇到问题可在游戏顶部「意见信箱」附图反馈）",
  ].join("\n");

  // Compute current Asia/Shanghai (UTC+8) HH:MM.
  const now = new Date();
  const cst = new Date(now.getTime() + 8 * 3600 * 1000);
  const curMin = cst.getUTCHours() * 60 + cst.getUTCMinutes();
  const cstTimeStr = cst.toISOString().replace("T", " ").slice(0, 16) + " CST";
  function toMin(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
    if (!m) return 0;
    return Number(m[1]) * 60 + Number(m[2]);
  }
  const qs = toMin(quietStart);
  const qe = toMin(quietEnd);
  const inQuiet = qs > qe ? (curMin >= qs || curMin < qe) : (curMin >= qs && curMin < qe);

  let history = [];
  if (fs.existsSync(statePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (Array.isArray(parsed?.sent)) history = parsed.sent;
    } catch {}
  }
  const alreadySent = history.find((h) => h.version === rel.version && String(h.groupId) === groupId) || null;
  const lastEntry = history.filter((h) => String(h.groupId) === groupId).at(-1) || null;
  let cooldownRemainingMin = 0;
  if (lastEntry && lastEntry.sentAt) {
    const elapsedMin = (Date.now() - Date.parse(lastEntry.sentAt)) / 60000;
    if (Number.isFinite(elapsedMin) && elapsedMin < cooldownMinutes) {
      cooldownRemainingMin = Math.ceil(cooldownMinutes - elapsedMin);
    }
  }

  console.log(JSON.stringify({
    sshHost,
    bridgeContainer,
    groupId,
    version: rel.version,
    detailUrl,
    message,
    charCount: message.length,
    maxChars,
    tooLong: message.length > maxChars,
    cstTimeStr,
    quietWindow: `${quietStart}-${quietEnd}`,
    inQuiet,
    alreadySent,
    cooldownMinutes,
    cooldownRemainingMin,
    statePath,
  }));
' "$REPO_ROOT" "$COMMON_ROOT" "$DEFAULT_STATE" "$STATE_OVERRIDE" "$GROUP_OVERRIDE" "$VERSION")"

eval_field() {
  node -e 'const d = JSON.parse(process.argv[1]); const v = d[process.argv[2]]; process.stdout.write(v === null || v === undefined ? "" : String(v));' "$PLAN_JSON" "$1"
}

SSH_HOST="$(eval_field sshHost)"
BRIDGE_CONTAINER="$(eval_field bridgeContainer)"
GROUP_ID="$(eval_field groupId)"
REL_VERSION="$(eval_field version)"
DETAIL_URL="$(eval_field detailUrl)"
CHAR_COUNT="$(eval_field charCount)"
MAX_CHARS="$(eval_field maxChars)"
TOO_LONG="$(eval_field tooLong)"
CST_TIME="$(eval_field cstTimeStr)"
QUIET_WINDOW="$(eval_field quietWindow)"
IN_QUIET="$(eval_field inQuiet)"
COOLDOWN_REMAIN="$(eval_field cooldownRemainingMin)"
STATE_PATH="$(eval_field statePath)"
ALREADY_SENT="$(node -e 'const d = JSON.parse(process.argv[1]); process.stdout.write(d.alreadySent ? d.alreadySent.sentAt : "");' "$PLAN_JSON")"
MESSAGE_TEXT="$(eval_field message)"

MODE_LABEL="DRY-RUN"
if [[ "$DO_SEND" -eq 1 ]]; then
  MODE_LABEL="SEND"
fi
echo "=== QQ Group Release Announcement (${MODE_LABEL}) ==="
echo "Target group : ${GROUP_ID} (via ${SSH_HOST:-<unconfigured>}:${BRIDGE_CONTAINER:-<unconfigured>} -> OneBot v11)"
echo "Version      : $REL_VERSION"
echo "Detail URL   : $DETAIL_URL"
echo "Current time : $CST_TIME (quiet window: $QUIET_WINDOW)"
echo "Length       : ${CHAR_COUNT} / ${MAX_CHARS} chars"
echo "Guards       :"

BLOCKS=()
if [[ "$TOO_LONG" == "true" ]]; then
  echo "  - length      : BLOCKED (${CHAR_COUNT} > ${MAX_CHARS})"
  BLOCKS+=("message exceeds ${MAX_CHARS} chars")
else
  echo "  - length      : OK"
fi

if [[ -n "$ALREADY_SENT" ]]; then
  if [[ "$FORCE_RESEND" -eq 1 ]]; then
    echo "  - dedupe      : OVERRIDDEN (previously sent at $ALREADY_SENT)"
  else
    echo "  - dedupe      : BLOCKED (already sent at $ALREADY_SENT; pass --force-resend to override)"
    BLOCKS+=("version ${REL_VERSION} already announced")
  fi
else
  echo "  - dedupe      : OK (not yet announced)"
fi

if [[ "$IN_QUIET" == "true" ]]; then
  if [[ "$IGNORE_QUIET" -eq 1 ]]; then
    echo "  - quiet-hours : OVERRIDDEN (in $QUIET_WINDOW CST)"
  else
    echo "  - quiet-hours : BLOCKED (in $QUIET_WINDOW CST; pass --ignore-quiet-hours to override)"
    BLOCKS+=("inside quiet hours $QUIET_WINDOW CST")
  fi
else
  echo "  - quiet-hours : OK"
fi

if [[ "$COOLDOWN_REMAIN" -gt 0 ]]; then
  if [[ "$IGNORE_COOLDOWN" -eq 1 ]]; then
    echo "  - cooldown    : OVERRIDDEN (${COOLDOWN_REMAIN}m remaining)"
  else
    echo "  - cooldown    : BLOCKED (${COOLDOWN_REMAIN}m remaining; pass --ignore-cooldown to override)"
    BLOCKS+=("cooldown active (${COOLDOWN_REMAIN}m left)")
  fi
else
  echo "  - cooldown    : OK"
fi

echo ""
echo "--- Message Preview ---"
printf '%s\n' "$MESSAGE_TEXT"
echo "-----------------------"

if [[ "$DO_SEND" -eq 0 ]]; then
  echo ""
  echo "DRY-RUN complete. No network call made and no QQ message sent."
  if [[ "${#BLOCKS[@]}" -gt 0 ]]; then
    echo "Note: --send would currently be blocked by: ${BLOCKS[*]}"
  fi
  exit 0
fi

if [[ "${#BLOCKS[@]}" -gt 0 ]]; then
  echo "Error: refusing to send due to guard(s): ${BLOCKS[*]}" >&2
  exit 1
fi
if [[ -z "$SSH_HOST" || -z "$BRIDGE_CONTAINER" || "$GROUP_ID" == "0" ]]; then
  echo "Error: configure QQ_SSH_HOST (or SNJLW_SSH_HOST), ONEBOT_BRIDGE_CONTAINER, and QQ_GROUP_ID (or local/config/loop.json) before using --send." >&2
  exit 1
fi

read -r -d '' SEND_JS <<'EOF' || true
const groupId = Number(process.argv[1]);
const text = Buffer.from(process.argv[2], 'base64').toString('utf8');
const url = process.env.ONEBOT_URL || 'ws://napcat:3001';
const tok = process.env.ONEBOT_TOKEN || process.env.NAPCAT_TOKEN || process.env.ACCESS_TOKEN || '';
const wsUrl = tok
  ? `${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(tok)}`
  : url;

const ws = new WebSocket(wsUrl);
const timer = setTimeout(() => {
  console.error('Error: OneBot WebSocket send_group_msg timed out.');
  process.exit(2);
}, 15000);

ws.addEventListener('open', () => {
  ws.send(
    JSON.stringify({
      action: 'send_group_msg',
      params: {
        group_id: groupId,
        message: [{ type: 'text', data: { text } }],
      },
      echo: 'announce',
    }),
  );
});

ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data.toString());
  if (m.echo !== 'announce') return;
  clearTimeout(timer);
  if (m.status !== 'ok' || Number(m.retcode) !== 0) {
    console.error(`Error: OneBot rejected send_group_msg (status=${m.status}, retcode=${m.retcode})`);
    ws.close();
    process.exit(1);
  }
  console.log(JSON.stringify({ ok: true, message_id: m.data?.message_id ?? null }));
  ws.close();
  process.exit(0);
});

ws.addEventListener('error', () => {
  clearTimeout(timer);
  console.error('Error: failed to connect to NapCat OneBot WebSocket.');
  process.exit(1);
});
EOF

SCRIPT_B64="$(printf '%s' "$SEND_JS" | base64 | tr -d '\n')"
MSG_B64="$(printf '%s' "$MESSAGE_TEXT" | base64 | tr -d '\n')"

RESP_JSON="$(ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_HOST" \
  "docker exec '$BRIDGE_CONTAINER' node --no-warnings -e \"\$(printf '%s' '$SCRIPT_B64' | base64 -d)\" '$GROUP_ID' '$MSG_B64'")"

node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const [statePath, version, groupId, respJson] = process.argv.slice(1);
  const resp = JSON.parse(respJson);
  let data = { sent: [] };
  if (fs.existsSync(statePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (Array.isArray(parsed?.sent)) data = parsed;
    } catch {}
  }
  data.sent.push({
    version,
    groupId: String(groupId),
    messageId: resp.message_id ?? null,
    sentAt: new Date().toISOString(),
  });
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(data, null, 2) + "\n", "utf8");
  console.log(`ANNOUNCED version=${version} group=${groupId} message_id=${resp.message_id ?? "unknown"}`);
' "$STATE_PATH" "$REL_VERSION" "$GROUP_ID" "$RESP_JSON"

#!/usr/bin/env bash
# Read-only QQ group message puller via an OneBot v11 WebSocket container over SSH.
# Reads OneBot credentials exclusively inside the remote bridge container env;
# never stores or prints tokens.
#
# Config precedence: env vars > local/config/loop.json (gitignored).
#   QQ_SSH_HOST             SSH host running the OneBot container (fallback: SNJLW_SSH_HOST / qqSshHost -> sshHost)
#   ONEBOT_BRIDGE_CONTAINER Container name (also accepts DSH_BRIDGE_CONTAINER)
#   QQ_GROUP_ID             Target QQ group ID
#
# Usage:
#   ./scripts/pull-qq-group.sh                  # Pull latest 80 messages from configured group
#   ./scripts/pull-qq-group.sh --count 150      # Pull latest 150 messages
#   ./scripts/pull-qq-group.sh --group <id>     # Pull another group
#   ./scripts/pull-qq-group.sh --groups         # List joined groups (id, name, member_count)
#   ./scripts/pull-qq-group.sh --json           # Output raw normalized JSON array

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
GIT_COMMON_DIR="$(git -C "$SCRIPT_DIR/.." rev-parse --path-format=absolute --git-common-dir 2>/dev/null || echo "$SCRIPT_DIR/../.git")"
COMMON_ROOT="$(cd "$GIT_COMMON_DIR/.." && pwd)"
read_local_cfg() {
  node -e '
    const fs = require("node:fs");
    const [p, key] = process.argv.slice(1);
    try {
      const o = JSON.parse(fs.readFileSync(p, "utf8"));
      if (o && o[key] !== undefined && o[key] !== null) process.stdout.write(String(o[key]));
    } catch {}
  ' "$COMMON_ROOT/local/config/loop.json" "$1"
}

SSH_HOST="${QQ_SSH_HOST:-${SNJLW_SSH_HOST:-$(read_local_cfg qqSshHost)}}"
SSH_HOST="${SSH_HOST:-$(read_local_cfg sshHost)}"
BRIDGE_CONTAINER="${ONEBOT_BRIDGE_CONTAINER:-${DSH_BRIDGE_CONTAINER:-$(read_local_cfg bridgeContainer)}}"
GROUP_ID="${QQ_GROUP_ID:-$(read_local_cfg groupId)}"
COUNT=80
MODE="history"
AS_JSON=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    --groups)
      MODE="groups"
      shift
      ;;
    --group)
      GROUP_ID="${2:?missing group id}"
      shift 2
      ;;
    --count)
      COUNT="${2:?missing count}"
      shift 2
      ;;
    --json)
      AS_JSON=1
      shift
      ;;
    *)
      echo "Unknown option: $1 (try --help)" >&2
      exit 1
      ;;
  esac
done

if [[ -z "$SSH_HOST" || -z "$BRIDGE_CONTAINER" ]]; then
  echo "Error: configure QQ_SSH_HOST (or SNJLW_SSH_HOST) and ONEBOT_BRIDGE_CONTAINER (or local/config/loop.json)." >&2
  exit 1
fi
if [[ "$MODE" != "groups" ]] && ! [[ "$GROUP_ID" =~ ^[0-9]+$ ]]; then
  echo "Error: configure QQ_GROUP_ID (or local/config/loop.json -> groupId) or pass --group <id>." >&2
  exit 1
fi
if ! [[ "$COUNT" =~ ^[0-9]+$ ]]; then
  echo "Error: count must be a positive integer." >&2
  exit 1
fi

read -r -d '' JS_CODE <<'EOF' || true
const mode = process.argv[1];
const groupId = Number(process.argv[2]);
const count = Math.max(1, Math.min(300, Number(process.argv[3] || 80)));
const asJson = process.argv[4] === '1';

const url = process.env.ONEBOT_URL || 'ws://napcat:3001';
const tok = process.env.ONEBOT_TOKEN || process.env.NAPCAT_TOKEN || process.env.ACCESS_TOKEN || '';
const wsUrl = tok
  ? `${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(tok)}`
  : url;

const ws = new WebSocket(wsUrl);
const timer = setTimeout(() => {
  console.error('Error: OneBot WebSocket request timed out.');
  process.exit(2);
}, 12000);

ws.addEventListener('open', () => {
  if (mode === 'groups') {
    ws.send(JSON.stringify({ action: 'get_group_list', params: {}, echo: 'req' }));
  } else {
    ws.send(
      JSON.stringify({
        action: 'get_group_msg_history',
        params: { group_id: groupId, count, reverseOrder: false },
        echo: 'req',
      }),
    );
  }
});

ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data.toString());
  if (m.echo !== 'req') return;
  clearTimeout(timer);
  if (mode === 'groups') {
    const list = (Array.isArray(m.data) ? m.data : []).map((g) => ({
      group_id: g.group_id,
      group_name: g.group_name,
      member_count: g.member_count,
    }));
    if (asJson) {
      console.log(JSON.stringify(list, null, 2));
    } else {
      for (const g of list) {
        console.log(`${g.group_id} | ${g.member_count}人 | ${g.group_name}`);
      }
    }
  } else {
    const msgs = (m.data?.messages || []).map((msg) => {
      const d = new Date((msg.time || 0) * 1000 + 8 * 3600 * 1000);
      const time = d.toISOString().replace('T', ' ').slice(0, 19);
      const sender = msg.sender?.card || msg.sender?.nickname || String(msg.user_id || '');
      const text = Array.isArray(msg.message)
        ? msg.message
            .map((seg) => {
              if (seg.type === 'text') return seg.data?.text || '';
              if (seg.type === 'image') return '[图片]';
              if (seg.type === 'at') return '@' + (seg.data?.name || seg.data?.qq || '');
              if (seg.type === 'reply') return '[回复]';
              if (seg.type === 'face') return '[表情]';
              if (seg.type === 'forward') return '[转发]';
              return `[${seg.type}]`;
            })
            .join('')
        : String(msg.raw_message || '');
      return {
        message_id: msg.message_id,
        time,
        user_id: msg.user_id,
        sender,
        text: text.replace(/\s+/g, ' ').trim(),
      };
    });
    if (asJson) {
      console.log(JSON.stringify(msgs, null, 2));
    } else {
      console.log(`=== QQ Group ${groupId} (latest ${msgs.length} messages, CST) ===`);
      for (const row of msgs) {
        if (row.text) {
          console.log(`[${row.time.slice(5)}] ${row.sender}: ${row.text}`);
        }
      }
    }
  }
  ws.close();
  process.exit(0);
});

ws.addEventListener('error', () => {
  clearTimeout(timer);
  console.error('Error: failed to connect to NapCat OneBot WebSocket.');
  process.exit(1);
});
EOF

SCRIPT_B64="$(printf '%s' "$JS_CODE" | base64 | tr -d '\n')"
ssh -o BatchMode=yes -o ConnectTimeout=10 "$SSH_HOST" \
  "docker exec '$BRIDGE_CONTAINER' node --no-warnings -e \"\$(printf '%s' '$SCRIPT_B64' | base64 -d)\" '$MODE' '$GROUP_ID' '$COUNT' '$AS_JSON'"

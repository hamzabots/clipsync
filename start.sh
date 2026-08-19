#!/bin/bash
# Starts the relay and the Mac clipboard agent together, and stops both on ^C.
set -euo pipefail
cd "$(dirname "$0")"

node server/index.js &
RELAY=$!
trap 'kill $RELAY 2>/dev/null || true' EXIT INT TERM

# Give the relay a moment to bind before the agent dials in.
sleep 1
node mac/agent.js &
AGENT=$!
trap 'kill $RELAY $AGENT 2>/dev/null || true' EXIT INT TERM

wait $RELAY

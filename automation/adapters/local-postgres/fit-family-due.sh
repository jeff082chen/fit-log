#!/bin/bash
set -euo pipefail
umask 077
cd "$HOME/.local/share/webmaster/family-runtime/automation"
exec "/Applications/Hermes Agent.app/Contents/Resources/agent-payload/venv/bin/python3" -B family_report.py

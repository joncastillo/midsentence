import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
execFileSync('git', [
  'archive', '--format=zip', '--output=' + join(root, 'frontend/dist/midsentence-companion.zip'),
  'HEAD', 'backend/pyproject.toml', 'backend/uv.lock', 'backend/midsentence',
  'config', 'scripts/claude_bridge.py', 'remote', 'avatar_worker',
], { cwd: root, stdio: 'inherit' })

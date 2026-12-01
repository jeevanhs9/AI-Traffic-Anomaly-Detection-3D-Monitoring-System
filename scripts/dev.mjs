import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const frontendRoot = join(root, 'frontend')
const pythonEnv = join(root, '.venv', 'Scripts', 'python.exe')
const python = existsSync(pythonEnv) ? pythonEnv : (process.platform === 'win32' ? 'python' : 'python3')

async function findAvailablePort(start, attempts = 30) {
  for (let port = start; port < start + attempts; port += 1) {
    const available = await new Promise((resolve) => {
      const server = createServer()
      server.once('error', () => resolve(false))
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
    })
    if (available) return port
  }
  throw new Error(`Could not find an available local port starting at ${start}.`)
}

async function waitForBackend(baseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1_000) })
      if (response.ok) return
    } catch {
      // Uvicorn is still starting; retry briefly before opening Vite.
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`FastAPI did not become healthy at ${baseUrl}/api/health within ${timeoutMs / 1000}s.`)
}

const backendPort = await findAvailablePort(Number(process.env.TRAFFIC_BACKEND_PORT || 8000))
const backendUrl = `http://127.0.0.1:${backendPort}`
const sharedEnv = { ...process.env, DEMO_MODE: process.env.DEMO_MODE || 'true' }
const backend = spawn(python, ['-m', 'uvicorn', 'backend.app.main:app', '--host', '127.0.0.1', '--port', String(backendPort)], {
  cwd: root,
  env: sharedEnv,
  stdio: 'inherit',
})

try {
  await waitForBackend(backendUrl)
} catch (error) {
  backend.kill('SIGTERM')
  console.error(error instanceof Error ? error.message : 'FastAPI startup failed.')
  process.exit(1)
}

const frontendEnv = {
  ...sharedEnv,
  VITE_API_PROXY_TARGET: backendUrl,
  VITE_API_BASE_URL: '',
  VITE_WS_BASE_URL: '',
  VITE_TRAFFIC_MAP_MOCK: process.env.VITE_TRAFFIC_MAP_MOCK || 'true',
  VITE_SIMULATION_DEMO: process.env.VITE_SIMULATION_DEMO || 'true',
  VITE_CAMERA_DEMO: process.env.VITE_CAMERA_DEMO || 'true',
  VITE_LOCAL_MAP_DEMO: process.env.VITE_LOCAL_MAP_DEMO || 'true',
}
const frontend = spawn(process.execPath, [join(frontendRoot, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', '5173'], {
  cwd: frontendRoot,
  env: frontendEnv,
  stdio: 'inherit',
})

console.log(`Traffic Ops local demo: API ${backendUrl}; Vite will select an available port starting at 5173.`)
console.log('Local SQLite demo mode is enabled. SUMO remains optional; the browser simulation is at /demo.')
console.log('Backend health check passed; starting Vite after FastAPI is ready.')

let stopping = false
function stopAll(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of [frontend, backend]) {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM')
  }
  process.exitCode = code
}

for (const child of [frontend, backend]) {
  child.once('error', (error) => {
    console.error(`Could not start ${child === backend ? 'backend' : 'frontend'}: ${error.message}`)
    stopAll(1)
  })
  child.once('exit', (code, signal) => {
    if (stopping) return
    if (signal || code !== 0) console.error(`${child === backend ? 'Backend' : 'Frontend'} stopped (${signal || code}).`)
    stopAll(code ?? 1)
  })
}

process.once('SIGINT', () => stopAll(0))
process.once('SIGTERM', () => stopAll(0))

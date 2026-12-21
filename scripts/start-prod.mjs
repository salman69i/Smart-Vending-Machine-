import { spawn } from 'node:child_process';
import path from 'node:path';

try {
  process.loadEnvFile?.(path.resolve(process.cwd(), '.env'));
} catch {
  // Ignore if absent
}

const child = spawn(process.execPath, ['dist-server/server.js'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'production',
  },
});

const forward = (sig) => {
  if (!child.killed) child.kill(sig);
};
process.on('SIGINT', () => forward('SIGINT'));
process.on('SIGTERM', () => forward('SIGTERM'));

child.on('exit', (code) => {
  process.exit(code ?? 0);
});

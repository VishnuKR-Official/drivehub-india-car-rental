import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createDriveHubStore } from './server/store.ts';
import { createDriveHubApp } from './server/app.ts';
import { logEvent } from './server/security.ts';
import { validateEnvironment } from './server/config.ts';
import { defaultPaymentProvider } from './server/payments.ts';

dotenv.config();

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST?.trim() || '0.0.0.0';
  const envValidation = validateEnvironment();
  const appEnv = envValidation.appEnv;
  const isProd = envValidation.isProd;

  if (envValidation.errors.length > 0) {
    for (const err of envValidation.errors) {
      logEvent('error', 'server.config_error', { detail: err });
    }
    throw new Error(`Invalid environment configuration: ${envValidation.errors.join(' ')}`);
  }

  const store = createDriveHubStore();
  const app = createDriveHubApp(store, defaultPaymentProvider);

  const distPath = path.resolve(process.cwd(), 'dist');
  const serveBuiltFrontend = isProd && fs.existsSync(distPath);

  if (serveBuiltFrontend) {
    app.use(express.static(distPath, { maxAge: '1h', index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.get('/', (_req, res) => {
      res.json({
        service: 'drivehub-api',
        status: 'ok',
        health: '/api/health',
        ready: '/api/ready',
      });
    });
  }

  // Startup deployment diagnostics (warnings only; never logs secret values)
  const warnings: string[] = [...envValidation.warnings];
  if (isProd) {
    if (!defaultPaymentProvider.isLiveConfigured()) {
      warnings.push('Payment provider credentials unset (running in sandbox mode).');
    }
    if (!store.hasSuperAdmin() && !process.env.SUPER_ADMIN_PASSCODE?.trim()) {
      warnings.push('No Super Admin account claimed yet and SUPER_ADMIN_PASSCODE is unset.');
    }
  }

  const server = app.listen(port, host, () => {
    logEvent('info', 'server.started', {
      host,
      port,
      environment: appEnv,
      databaseEngine: 'sqlite_wal',
      servingFrontend: serveBuiltFrontend || !isProd,
      paymentProvider: defaultPaymentProvider.name,
      paymentLiveConfigured: defaultPaymentProvider.isLiveConfigured(),
      warningsCount: warnings.length,
    });
    for (const warning of warnings) {
      logEvent('warn', 'server.config_warning', { detail: warning });
    }
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logEvent('info', 'server.shutdown_started', { signal });
    server.close(() => {
      store.close();
      logEvent('info', 'server.shutdown_complete', { signal });
      process.exit(0);
    });
    setTimeout(() => {
      store.close();
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logEvent('error', 'process.unhandled_rejection', {
      reason: reason instanceof Error ? reason.message : String(reason),
    });
  });
  process.on('uncaughtException', (err) => {
    logEvent('error', 'process.uncaught_exception', { message: err.message });
    shutdown('uncaughtException');
  });
}

startServer().catch((err) => {
  logEvent('error', 'server.startup_failed', {
    message: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});

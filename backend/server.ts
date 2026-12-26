import cookieParser from 'cookie-parser';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {connectMongoDB} from './config/db.ts';
import {env} from './config/env.ts';
import {
  globalErrorHandler,
  notFoundApiHandler,
  sanitizeLogText,
  sanitizeStartupError,
} from './middleware/errorHandler.ts';
import {
  createSecurityHeadersMiddleware,
  csrfOriginGuard,
  isAllowedOrigin,
} from './middleware/security.ts';
import adminRoutes from './routes/adminRoutes.ts';
import authRoutes from './routes/authRoutes.ts';
import certificateRoutes from './routes/certificateRoutes.ts';
import eventRoutes from './routes/eventRoutes.ts';
import healthRoutes from './routes/healthRoutes.ts';
import ngoRoutes from './routes/ngoRoutes.ts';
import notificationRoutes from './routes/notificationRoutes.ts';
import portfolioRoutes from './routes/portfolioRoutes.ts';
import studentRoutes from './routes/studentRoutes.ts';
import {
  startNotificationWorker,
  stopNotificationWorker,
} from './services/notificationWorker.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

async function startServer(): Promise<void> {
  const app = express();

  app.set('trust proxy', 1);
  app.use(createSecurityHeadersMiddleware());
  app.use(cookieParser());

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && isAllowedOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api', csrfOriginGuard);
  app.use(express.json({limit: '1mb'}));
  app.use(express.urlencoded({extended: true, limit: '1mb'}));

  // Attempt MongoDB Atlas connection at startup without inventing success
  const dbResult = await connectMongoDB();
  if (dbResult.connected) {
    console.log('[VOLUNTEERLY] MongoDB Atlas connected.');
    startNotificationWorker();
  } else {
    const safeDbError = sanitizeLogText(dbResult.error || 'Connection unavailable.');
    console.warn(`[VOLUNTEERLY] MongoDB Atlas unavailable: ${safeDbError}`);
  }

  // API Routes
  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/student', studentRoutes);
  app.use('/api/events', eventRoutes);
  app.use('/api/ngo', ngoRoutes);
  app.use('/api/certificates', certificateRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/portfolios', portfolioRoutes);

  // Explicit 404 for unmatched API routes before Vite/SPA fallback
  app.use('/api', notFoundApiHandler);

  // Serve Vite middleware in development or static dist/ in production
  if (env.nodeEnv !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      root: projectRoot,
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(projectRoot, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  app.use(globalErrorHandler);

  const server = app.listen(env.port, '0.0.0.0', () => {
    console.log(
      `[VOLUNTEERLY] Express server running on http://0.0.0.0:${env.port} (${env.nodeEnv})`
    );
  });

  const handleShutdown = (signal: string) => {
    console.log(`[VOLUNTEERLY] Received ${signal}, stopping notification worker gracefully.`);
    stopNotificationWorker();
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGTERM', () => handleShutdown('SIGTERM'));
  process.once('SIGINT', () => handleShutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error(`[VOLUNTEERLY] Fatal startup error: ${sanitizeStartupError(err)}`);
  process.exit(1);
});

import express from 'express';
import {createApiRouter} from './routes.ts';
import {initializeStorage} from './storage/index.ts';

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Lazy cold-start storage initialization (safe for concurrent serverless requests)
  app.use('/api', async (_req, res, next) => {
    try {
      await initializeStorage();
      next();
    } catch (err) {
      console.error('[Startup storage error]', err);
      res.status(503).json({
        error: 'Storage backend could not be initialized. Check server environment configuration.',
      });
    }
  });

  app.use('/api', createApiRouter());

  // Structured JSON 404 for unknown API paths
  app.use('/api', (_req, res) => {
    res.status(404).json({error: 'API endpoint not found.'});
  });

  // Global error handler for unexpected middleware exceptions
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      console.error('[Unhandled API error]', err);
      if (res.headersSent) return;
      res.status(500).json({error: 'An unexpected server error occurred.'});
    },
  );

  return app;
}

import express, { Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import routes from '@/routes';
import { errorMiddleware, requestLogger } from '@/middleware';

const app = express();
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
const clientUrl =
  process.env.CLIENT_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000');
let parsedClientUrl: URL;
try {
  parsedClientUrl = new URL(clientUrl);
} catch {
  throw new Error('CLIENT_URL must be an exact HTTPS origin in production');
}
if (
  parsedClientUrl.origin !== clientUrl ||
  (process.env.NODE_ENV === 'production' && parsedClientUrl.protocol !== 'https:')
) {
  throw new Error('CLIENT_URL must be an exact HTTPS origin in production');
}
app.use(helmet());

// ==================== MIDDLEWARE ====================
// CORS
app.use(
  cors({
    origin: clientUrl,
    credentials: true,
  })
);
app.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin !== clientUrl) {
    return res.status(403).json({ success: false, error: 'Invalid request origin' });
  }
  return next();
});

// Request logging
app.use(requestLogger);

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// ==================== ROUTES ====================
app.use('/api', routes);

// ==================== 404 HANDLER ====================
app.use((req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'Route not found',
    path: req.path,
  });
});

// ==================== ERROR HANDLER ====================
app.use(errorMiddleware);

export default app;

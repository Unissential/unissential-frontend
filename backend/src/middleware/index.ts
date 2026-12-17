import { Request, Response, NextFunction, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { verifyToken } from '@/utils/auth';
import { hashAuthToken } from '@/services/auth.service';
import prisma from '@/config/database';
import { logSafeError } from '@/utils/safe-errors';
import { ZodError, ZodType } from 'zod';

// Extend Express Request to include user data
export interface AuthRequest extends Request {
  userId?: string;
  sessionHash?: string;
  user?: {
    userId: string;
    email: string;
  };
}

/**
 * Authentication middleware - verify JWT token
 * Verifies the session cookie and its database-backed session.
 */
export async function sessionMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const allowAnonymous = res.locals.allowAnonymousSession === true;
  const rejectSession = (message: string): void => {
    if (allowAnonymous) {
      next();
      return;
    }
    res.status(401).json({ success: false, error: message });
  };
  const cookie = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('unissential_session='));
  if (!cookie) {
    rejectSession('Authentication required');
    return;
  }

  let decoded;
  try {
    decoded = verifyToken(decodeURIComponent(cookie.slice('unissential_session='.length)));
  } catch {
    rejectSession('Invalid or expired session');
    return;
  }
  try {
    const sessionHash = hashAuthToken(decoded.sessionId);
    const session = await prisma.authSession.findUnique({
      where: { id: sessionHash },
      include: { user: { select: { id: true, email: true, isVerified: true } } },
    });
    if (!session || session.userId !== decoded.userId || session.expiresAt <= new Date()) {
      rejectSession('Invalid or expired session');
      return;
    }
    req.userId = session.user.id;
    req.sessionHash = sessionHash;
    req.user = { userId: session.user.id, email: session.user.email };
    res.locals.isVerified = session.user.isVerified;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function optionalSessionMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  res.locals.allowAnonymousSession = true;
  return sessionMiddleware(req, res, next);
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  return sessionMiddleware(req, res, (error?: unknown) => {
    if (error) return next(error);
    if (!res.locals.isVerified) {
      return res.status(403).json({ success: false, error: 'Email verification required' });
    }
    return next();
  });
}

/**
 * Request validation middleware wrapper
 * Validates request body against Zod schema
 */
export function validateRequest(schema: ZodType): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const validated = schema.parse(req.body);
      req.body = validated;
      next();
    } catch (error) {
      if (!(error instanceof ZodError)) return next(error);
      const errors = error.issues.map((e) => ({
        field: e.path.join('.'),
        message: e.message,
      }));

      res.status(400).json({
        success: false,
        error: 'Validation failed',
        details: errors,
      });
    }
  };
}

export function validateParams(schema: ZodType): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        error: 'Invalid path parameters',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }
    next();
  };
}

/**
 * Async error handler wrapper
 * Wraps async route handlers to catch and forward errors to error middleware
 */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => unknown
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Error handling middleware
 * Centralized error handling for all routes
 */
export function errorMiddleware(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
): Response {
  const type = (err as Error & { type?: string }).type;
  if (type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: 'Invalid request body' });
  }
  if (type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Request body too large' });
  }
  logSafeError('request', err, res.locals.requestId);
  return res.status(500).json({ success: false, error: 'Internal server error' });
}

/**
 * Request logging middleware
 * Logs incoming requests for debugging and monitoring
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  const method = req.method;
  const requestId = randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  // Log response when it finishes
  res.on('finish', () => {
    const duration = Date.now() - start;
    const status = res.statusCode;
    const route = typeof req.route?.path === 'string' ? req.route.path : '[unmatched]';
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        event: 'http_request',
        requestId,
        method,
        route,
        status,
        durationMs: duration,
      })
    );
  });

  next();
}

import { Response } from 'express';
import prisma from '@/config/database';
import { AuthRequest } from '@/middleware';
import { AuthService } from '@/services/auth.service';
import { broadcastNewNotification, disconnectSessionSockets } from '@/services/messaging.realtime';
import { SignupPayload, LoginPayload } from '@/validations';

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/api',
};

export class AuthController {
  static async signup(req: AuthRequest, res: Response): Promise<Response> {
    const result = await AuthService.signup(req.body as SignupPayload);
    return res.status(202).json({ success: true, data: result, message: result.message });
  }

  static async login(req: AuthRequest, res: Response): Promise<Response> {
    try {
      const { token, user, expiresAt } = await AuthService.login(req.body as LoginPayload);
      res.cookie('unissential_session', token, { ...cookieOptions, expires: expiresAt });
      return res.status(200).json({ success: true, data: { user } });
    } catch (error) {
      if (error instanceof Error && error.message === 'Invalid email or password') {
        console.warn(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            event: 'authentication_failure',
            reason: 'invalid_credentials',
            requestId: res.locals.requestId,
          })
        );
        return res.status(401).json({ success: false, error: 'Invalid email or password' });
      }
      if (error instanceof Error && error.message === 'Email verification required') {
        console.warn(
          JSON.stringify({
            timestamp: new Date().toISOString(),
            event: 'authentication_failure',
            reason: 'email_verification_required',
            requestId: res.locals.requestId,
          })
        );
        return res.status(403).json({ success: false, error: error.message });
      }
      throw error;
    }
  }

  static async verifyEmail(req: AuthRequest, res: Response): Promise<Response> {
    try {
      const { user, notification } = await AuthService.verifyEmail(req.body.token);
      await broadcastNewNotification(user.id, notification);
      return res
        .status(200)
        .json({ success: true, data: user, message: 'Email verified successfully' });
    } catch (error) {
      if (error instanceof Error && error.message === 'Invalid or expired verification token') {
        return res.status(400).json({ success: false, error: error.message });
      }
      throw error;
    }
  }

  static async resendVerification(req: AuthRequest, res: Response): Promise<Response> {
    const result = await AuthService.resendVerificationEmail(req.body.email);
    return res.status(200).json({ success: true, data: result, message: result.message });
  }

  static async getMe(req: AuthRequest, res: Response): Promise<Response> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    return res.status(200).json({ success: true, data: await AuthService.getUserById(req.userId) });
  }

  static async updateProfile(req: AuthRequest, res: Response): Promise<Response> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    return res.status(200).json({
      success: true,
      data: await AuthService.updateProfile(req.userId, req.body),
    });
  }

  static async deleteAccount(req: AuthRequest, res: Response): Promise<Response> {
    if (!req.userId)
      return res.status(401).json({ success: false, error: 'Authentication required' });
    const sessions = await AuthService.deleteAccount(req.userId);
    for (const sessionHash of sessions) disconnectSessionSockets(sessionHash);
    res.clearCookie('unissential_session', cookieOptions);
    return res.status(200).json({ success: true });
  }

  static async logout(req: AuthRequest, res: Response): Promise<Response> {
    if (req.sessionHash) await prisma.authSession.deleteMany({ where: { id: req.sessionHash } });
    if (req.sessionHash) disconnectSessionSockets(req.sessionHash);
    res.clearCookie('unissential_session', cookieOptions);
    return res.status(200).json({ success: true });
  }
}

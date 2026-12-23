import { createHash, randomBytes } from 'crypto';
import { Prisma, User } from '@prisma/client';
import prisma from '@/config/database';
import {
  comparePassword,
  generateToken,
  generateVerificationToken,
  hashPassword,
  verifyToken,
} from '@/utils/auth';
import { LoginPayload, NotificationDTO, SignupPayload, UserDTO } from '@/types';
import { assertEmailTransport, sendVerificationEmail } from './verification-email.service';
import { NotificationService } from './notification.service';
import {
  cleanupImageAssets,
  removeStoredImageAssets,
  syncResourceImageAssets,
} from './image-asset.service';

const VERIFICATION_LIFETIME = 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN = 60 * 1000;
const GENERIC_SIGNUP_MESSAGE =
  'If the account can be registered, a verification email will be sent.';
const GENERIC_RESEND_MESSAGE = 'If the account needs verification, an email will be sent.';
const dummyHash = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

export function hashAuthToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function formatUser(user: User): UserDTO {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    university: user.university,
    isVerified: user.isVerified,
    profilePicture: user.profilePicture ?? undefined,
    bio: user.bio ?? undefined,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export class AuthService {
  static async signup(payload: SignupPayload): Promise<{ message: string }> {
    await assertEmailTransport();
    const token = generateVerificationToken();
    const now = new Date();
    const password = await hashPassword(payload.password);
    let created = false;
    try {
      created = await prisma.$transaction(async (tx) => {
        const existing = await tx.user.findFirst({
          where: { email: { equals: payload.email, mode: 'insensitive' } },
          select: { id: true },
        });
        if (existing) return false;
        await tx.user.create({
          data: {
            ...payload,
            password,
            verificationToken: hashAuthToken(token),
            verificationExpires: new Date(now.getTime() + VERIFICATION_LIFETIME),
            verificationSentAt: now,
          },
        });
        return true;
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
        throw error;
      }
    }
    if (created) await sendVerificationEmail(payload.email, token);
    return { message: GENERIC_SIGNUP_MESSAGE };
  }

  static async login(
    payload: LoginPayload
  ): Promise<{ token: string; user: UserDTO; expiresAt: Date }> {
    const user = await prisma.user.findFirst({
      where: { email: { equals: payload.email, mode: 'insensitive' } },
    });
    const valid = await comparePassword(payload.password, user?.password ?? dummyHash);
    if (!user || !valid) throw new Error('Invalid email or password');
    if (!user.isVerified) throw new Error('Email verification required');

    const sessionId = randomBytes(32).toString('hex');
    const token = generateToken({ userId: user.id, email: user.email, sessionId });
    const claims = verifyToken(token);
    if (!claims.exp) throw new Error('Token expiry is not configured');
    await prisma.authSession.create({
      data: {
        id: hashAuthToken(sessionId),
        userId: user.id,
        expiresAt: new Date(claims.exp * 1000),
      },
    });
    return { token, user: formatUser(user), expiresAt: new Date(claims.exp * 1000) };
  }

  static async verifyEmail(
    token: string
  ): Promise<{ user: UserDTO; notification: NotificationDTO }> {
    const hash = hashAuthToken(token);
    return prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { verificationToken: hash } });
      if (!user) throw new Error('Invalid or expired verification token');
      const result = await tx.user.updateMany({
        where: {
          id: user.id,
          isVerified: false,
          verificationToken: hash,
          verificationExpires: { gt: new Date() },
        },
        data: { isVerified: true, verificationToken: null, verificationExpires: null },
      });
      if (result.count !== 1) throw new Error('Invalid or expired verification token');
      const notification = await NotificationService.createAccountVerification(tx, user.id);
      return {
        user: formatUser({ ...user, isVerified: true }),
        notification,
      };
    });
  }

  static async resendVerificationEmail(email: string): Promise<{ message: string }> {
    await assertEmailTransport();
    const token = generateVerificationToken();
    const now = new Date();
    const recipient = await prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
      });
      if (!user || user.isVerified) return null;
      const result = await tx.user.updateMany({
        where: {
          id: user.id,
          isVerified: false,
          OR: [
            { verificationSentAt: null },
            { verificationSentAt: { lte: new Date(now.getTime() - RESEND_COOLDOWN) } },
          ],
        },
        data: {
          verificationToken: hashAuthToken(token),
          verificationExpires: new Date(now.getTime() + VERIFICATION_LIFETIME),
          verificationSentAt: now,
        },
      });
      return result.count === 1 ? user.email : null;
    });
    if (recipient) await sendVerificationEmail(recipient, token);
    return { message: GENERIC_RESEND_MESSAGE };
  }

  static async getUserById(userId: string): Promise<UserDTO> {
    return formatUser(await prisma.user.findUniqueOrThrow({ where: { id: userId } }));
  }

  static async deleteAccount(userId: string): Promise<string[]> {
    const deleted = await prisma.$transaction(async (tx) => {
      const [assets, sessions, conversations] = await Promise.all([
        tx.imageAsset.findMany({ where: { ownerId: userId } }),
        tx.authSession.findMany({ where: { userId }, select: { id: true } }),
        tx.conversationParticipant.findMany({
          where: { userId },
          select: { conversationId: true },
        }),
      ]);
      await tx.user.delete({ where: { id: userId } });
      await tx.conversation.deleteMany({
        where: {
          id: { in: conversations.map(({ conversationId }) => conversationId) },
          participants: { none: {} },
        },
      });
      return { assets, sessionHashes: sessions.map((session) => session.id) };
    });

    await removeStoredImageAssets(deleted.assets);
    return deleted.sessionHashes;
  }

  static async updateProfile(
    userId: string,
    data: { name?: string; bio?: string; profilePicture?: string | null }
  ): Promise<UserDTO> {
    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id: userId }, data });
      const removed =
        data.profilePicture === undefined
          ? []
          : await syncResourceImageAssets(
              tx,
              userId,
              'avatar',
              'user',
              userId,
              data.profilePicture ? [data.profilePicture] : []
            );
      return { user, removed };
    });
    await cleanupImageAssets(result.removed);
    return formatUser(result.user);
  }
}

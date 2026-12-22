import { Router } from 'express';
import {
  authMiddleware,
  sessionMiddleware,
  asyncHandler,
  validateRequest,
  validateParams,
  AuthRequest,
} from '@/middleware';
import { rateLimit } from 'express-rate-limit';
import { AuthController } from '@/controllers/auth.controller';
import { ListingController } from '@/controllers/listing.controller';
import { MarketplaceController } from '@/controllers/marketplace.controller';
import { RoommateController } from '@/controllers/roommate.controller';
import { HealthController } from '@/controllers/health.controller';
import { DashboardController } from '@/controllers/dashboard.controller';
import { MessagingController } from '@/controllers/messaging.controller';
import { NotificationController } from '@/controllers/notification.controller';
import {
  ImageUploadController,
  imageUploadParser,
  uploadFailureMiddleware,
} from '@/controllers/image-upload.controller';
import { optionalSessionMiddleware } from '@/middleware';
import { savedResourceHandlers } from '@/controllers/saved-resource.controller';
import { z } from 'zod';
import {
  signupSchema,
  loginSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  updateProfileSchema,
  createListingSchema,
  updateListingSchema,
  updateListingAvailabilitySchema,
  createMarketplaceProductSchema,
  updateMarketplaceProductSchema,
  createRoommateProfileSchema,
  updateRoommateProfileSchema,
  notificationIdParamsSchema,
} from '@/validations';

const router = Router();

// ==================== IMAGE ROUTES ====================
const imageRouter = Router();
let activeImageUploads = 0;
const imageReadRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many image requests. Please try again later.' },
});
const imageUploadRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many image uploads. Please try again later.' },
});
imageRouter.post(
  '/:purpose',
  authMiddleware,
  (req, res, next) => {
    if (!['avatar', 'listing', 'marketplace'].includes(req.params.purpose)) {
      return res.status(400).json({ success: false, error: 'Invalid image purpose' });
    }
    return next();
  },
  imageUploadRateLimit,
  (req, res, next) => {
    if (activeImageUploads >= 3) {
      return res
        .status(429)
        .json({ success: false, error: 'Image processing is busy. Try again shortly.' });
    }
    activeImageUploads += 1;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      activeImageUploads -= 1;
    };
    res.locals.releaseImageUpload = release;
    const releaseIfNotProcessing = (): void => {
      if (!res.locals.imageProcessing) release();
    };
    res.once('finish', releaseIfNotProcessing);
    res.once('close', releaseIfNotProcessing);
    next();
  },
  imageUploadParser.single('file'),
  asyncHandler(async (req, res) => {
    res.locals.imageProcessing = true;
    try {
      return await ImageUploadController.upload(req as AuthRequest, res);
    } finally {
      res.locals.releaseImageUpload?.();
    }
  })
);
imageRouter.get(
  '/images/:id',
  imageReadRateLimit,
  optionalSessionMiddleware,
  asyncHandler(ImageUploadController.get)
);
imageRouter.delete('/images/:id', authMiddleware, asyncHandler(ImageUploadController.delete));
imageRouter.use(uploadFailureMiddleware);
router.use('/uploads', imageRouter);

// ==================== AUTH ROUTES ====================
const authRouter = Router();

const authReadRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many authentication requests. Please try again later.' },
});
const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many authentication requests. Please try again later.' },
});
authRouter.post(
  '/signup',
  authRateLimit,
  validateRequest(signupSchema),
  asyncHandler(AuthController.signup)
);
authRouter.post(
  '/login',
  authRateLimit,
  validateRequest(loginSchema),
  asyncHandler(AuthController.login)
);
authRouter.post(
  '/verify-email',
  authRateLimit,
  validateRequest(verifyEmailSchema),
  asyncHandler(AuthController.verifyEmail)
);
authRouter.post(
  '/resend-verification',
  authRateLimit,
  validateRequest(resendVerificationSchema),
  asyncHandler(AuthController.resendVerification)
);
authRouter.get('/me', authReadRateLimit, sessionMiddleware, asyncHandler(AuthController.getMe));
authRouter.post(
  '/logout',
  authReadRateLimit,
  sessionMiddleware,
  asyncHandler(AuthController.logout)
);
authRouter.put(
  '/profile',
  authMiddleware,
  validateRequest(updateProfileSchema),
  asyncHandler(AuthController.updateProfile)
);
authRouter.delete('/account', authMiddleware, asyncHandler(AuthController.deleteAccount));

router.use('/auth', authRouter);

// ==================== LISTING ROUTES ====================
const listingRouter = Router();
const savedListings = savedResourceHandlers('listing');
const listingIdParamsSchema = z.object({ id: z.string().trim().min(1).max(128) }).strict();
const listingUserIdParamsSchema = z.object({ userId: z.string().trim().min(1).max(128) }).strict();

listingRouter.get('/', asyncHandler(ListingController.getAll));
listingRouter.get('/me', authMiddleware, asyncHandler(ListingController.getMyListings));
listingRouter.get(
  '/user/:userId',
  validateParams(listingUserIdParamsSchema),
  asyncHandler(ListingController.getUserListings)
);
listingRouter.get('/saved', authMiddleware, asyncHandler(savedListings.list));
listingRouter.get(
  '/:id/saved',
  validateParams(listingIdParamsSchema),
  authMiddleware,
  asyncHandler(savedListings.isSaved)
);
listingRouter.post(
  '/:id/save',
  validateParams(listingIdParamsSchema),
  authMiddleware,
  asyncHandler(savedListings.save)
);
listingRouter.delete(
  '/:id/save',
  validateParams(listingIdParamsSchema),
  authMiddleware,
  asyncHandler(savedListings.unsave)
);
listingRouter.get(
  '/:id',
  validateParams(listingIdParamsSchema),
  asyncHandler(ListingController.getById)
);
listingRouter.post(
  '/',
  authMiddleware,
  validateRequest(createListingSchema),
  asyncHandler(ListingController.create)
);
listingRouter.put(
  '/:id',
  validateParams(listingIdParamsSchema),
  authMiddleware,
  validateRequest(updateListingSchema),
  asyncHandler(ListingController.update)
);
listingRouter.patch(
  '/:id/availability',
  validateParams(listingIdParamsSchema),
  authMiddleware,
  validateRequest(updateListingAvailabilitySchema),
  asyncHandler(ListingController.toggleAvailability)
);
listingRouter.delete(
  '/:id',
  validateParams(listingIdParamsSchema),
  authMiddleware,
  asyncHandler(ListingController.delete)
);

router.use('/listings', listingRouter);

// ==================== MARKETPLACE ROUTES ====================
const marketplaceRouter = Router();
const marketplaceProductIdParamsSchema = z
  .object({ id: z.string().trim().min(1).max(128) })
  .strict();

// Public routes
marketplaceRouter.get('/', asyncHandler(MarketplaceController.getAll));
marketplaceRouter.get('/me', authMiddleware, asyncHandler(MarketplaceController.getMyProducts));
marketplaceRouter.get(
  '/me/:id',
  validateParams(marketplaceProductIdParamsSchema),
  authMiddleware,
  asyncHandler(MarketplaceController.getMyProduct)
);
marketplaceRouter.get('/user/:userId', asyncHandler(MarketplaceController.getUserProducts));
marketplaceRouter.get(
  '/saved',
  authMiddleware,
  asyncHandler(MarketplaceController.getSavedProducts)
);

// Get product by ID must come after other specific routes
marketplaceRouter.get('/:id', asyncHandler(MarketplaceController.getById));

// Protected routes - specific routes before generic routes with parameters
marketplaceRouter.get(
  '/:id/saved',
  authMiddleware,
  asyncHandler(MarketplaceController.isProductSaved)
);

// Create/update/delete
marketplaceRouter.post(
  '/',
  authMiddleware,
  validateRequest(createMarketplaceProductSchema),
  asyncHandler(MarketplaceController.create)
);
marketplaceRouter.put(
  '/:id',
  authMiddleware,
  validateRequest(updateMarketplaceProductSchema),
  asyncHandler(MarketplaceController.update)
);
marketplaceRouter.patch('/:id/sold', authMiddleware, asyncHandler(MarketplaceController.markSold));
marketplaceRouter.delete('/:id', authMiddleware, asyncHandler(MarketplaceController.delete));

// Save/unsave routes
marketplaceRouter.post(
  '/:id/save',
  authMiddleware,
  asyncHandler(MarketplaceController.saveProduct)
);
marketplaceRouter.delete(
  '/:id/save',
  authMiddleware,
  asyncHandler(MarketplaceController.unsaveProduct)
);

router.use('/marketplace', marketplaceRouter);

// ==================== ROOMMATE ROUTES ====================
const roommateRouter = Router();
const savedRoommates = savedResourceHandlers('roommate');
const roommateIdParamsSchema = z.object({ id: z.string().trim().min(1).max(128) }).strict();
const roommateUserIdParamsSchema = z.object({ userId: z.string().trim().min(1).max(128) }).strict();

roommateRouter.get('/', asyncHandler(RoommateController.getAll));
roommateRouter.get('/compatible', authMiddleware, asyncHandler(RoommateController.findCompatible));
roommateRouter.get('/me', authMiddleware, asyncHandler(RoommateController.getMyProfile));
roommateRouter.get('/saved', authMiddleware, asyncHandler(savedRoommates.list));
roommateRouter.get(
  '/:id/saved',
  validateParams(roommateIdParamsSchema),
  authMiddleware,
  asyncHandler(savedRoommates.isSaved)
);
roommateRouter.post(
  '/:id/save',
  validateParams(roommateIdParamsSchema),
  authMiddleware,
  asyncHandler(savedRoommates.save)
);
roommateRouter.delete(
  '/:id/save',
  validateParams(roommateIdParamsSchema),
  authMiddleware,
  asyncHandler(savedRoommates.unsave)
);
roommateRouter.get(
  '/:id',
  validateParams(roommateIdParamsSchema),
  asyncHandler(RoommateController.getById)
);
roommateRouter.post(
  '/',
  authMiddleware,
  validateRequest(createRoommateProfileSchema),
  asyncHandler(RoommateController.create)
);
roommateRouter.put(
  '/',
  authMiddleware,
  validateRequest(updateRoommateProfileSchema),
  asyncHandler(RoommateController.update)
);
roommateRouter.delete('/', authMiddleware, asyncHandler(RoommateController.delete));
roommateRouter.get(
  '/user/:userId',
  validateParams(roommateUserIdParamsSchema),
  asyncHandler(RoommateController.getUserProfile)
);

router.use('/roommates', roommateRouter);

// ==================== DASHBOARD ROUTES ====================
const dashboardRouter = Router();
dashboardRouter.get('/summary', authMiddleware, asyncHandler(DashboardController.getSummary));
dashboardRouter.get('/saved', authMiddleware, asyncHandler(DashboardController.getSavedResources));
router.use('/dashboard', dashboardRouter);

// ==================== NOTIFICATION ROUTES ====================
const notificationRouter = Router();
notificationRouter.get('/', authMiddleware, asyncHandler(NotificationController.list));
notificationRouter.get(
  '/unread-count',
  authMiddleware,
  asyncHandler(NotificationController.unreadCount)
);
notificationRouter.get(
  '/preferences',
  authMiddleware,
  asyncHandler(NotificationController.preferences)
);
notificationRouter.put(
  '/preferences',
  authMiddleware,
  asyncHandler(NotificationController.updatePreferences)
);
notificationRouter.patch(
  '/read-all',
  authMiddleware,
  asyncHandler(NotificationController.markAllRead)
);
notificationRouter.patch(
  '/:id/unread',
  validateParams(notificationIdParamsSchema),
  authMiddleware,
  asyncHandler(NotificationController.markUnread)
);
notificationRouter.patch(
  '/:id/read',
  validateParams(notificationIdParamsSchema),
  authMiddleware,
  asyncHandler(NotificationController.markRead)
);
notificationRouter.delete(
  '/:id',
  validateParams(notificationIdParamsSchema),
  authMiddleware,
  asyncHandler(NotificationController.delete)
);
router.use('/notifications', notificationRouter);

// ==================== MESSAGING ROUTES ====================
const messagingRouter = Router();
messagingRouter.get(
  '/conversations',
  authMiddleware,
  asyncHandler(MessagingController.listConversations)
);
messagingRouter.post(
  '/conversations',
  authMiddleware,
  asyncHandler(MessagingController.createConversation)
);
messagingRouter.get(
  '/conversations/unread-count',
  authMiddleware,
  asyncHandler(MessagingController.getUnreadCount)
);
messagingRouter.get(
  '/conversations/:id',
  authMiddleware,
  asyncHandler(MessagingController.getConversation)
);
messagingRouter.get(
  '/conversations/:id/messages',
  authMiddleware,
  asyncHandler(MessagingController.getMessages)
);
messagingRouter.post(
  '/conversations/:id/messages',
  authMiddleware,
  asyncHandler(MessagingController.sendMessage)
);
messagingRouter.patch(
  '/conversations/:id/read',
  authMiddleware,
  asyncHandler(MessagingController.markRead)
);
router.use('/chat', messagingRouter);

// ==================== HEALTH CHECK ====================
router.get('/health', asyncHandler(HealthController.getHealth));
router.get('/health/full', asyncHandler(HealthController.getHealthWithDatabase));
router.get('/health/db', asyncHandler(HealthController.getHealthDatabase));
router.get('/ready', asyncHandler(HealthController.getReady));
router.get('/live', asyncHandler(HealthController.getLive));

export default router;

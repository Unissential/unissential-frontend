import { Router } from 'express';
import { authMiddleware, sessionMiddleware, asyncHandler, validateRequest } from '@/middleware';
import { rateLimit } from 'express-rate-limit';
import { AuthController } from '@/controllers/auth.controller';
import { ListingController } from '@/controllers/listing.controller';
import { MarketplaceController } from '@/controllers/marketplace.controller';
import { RoommateController } from '@/controllers/roommate.controller';
import { HealthController } from '@/controllers/health.controller';
import { savedResourceHandlers } from '@/controllers/saved-resource.controller';
import {
  signupSchema,
  loginSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  updateProfileSchema,
  createListingSchema,
  updateListingSchema,
  createMarketplaceProductSchema,
  updateMarketplaceProductSchema,
  createRoommateProfileSchema,
  updateRoommateProfileSchema,
} from '@/validations';

const router = Router();

// ==================== AUTH ROUTES ====================
const authRouter = Router();

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, error: 'Too many authentication requests. Please try again later.' },
});
authRouter.post('/signup', authRateLimit, validateRequest(signupSchema), asyncHandler(AuthController.signup));
authRouter.post('/login', authRateLimit, validateRequest(loginSchema), asyncHandler(AuthController.login));
authRouter.post('/verify-email', authRateLimit, validateRequest(verifyEmailSchema), asyncHandler(AuthController.verifyEmail));
authRouter.post('/resend-verification', authRateLimit, validateRequest(resendVerificationSchema), asyncHandler(AuthController.resendVerification));
authRouter.get('/me', sessionMiddleware, asyncHandler(AuthController.getMe));
authRouter.post('/logout', sessionMiddleware, asyncHandler(AuthController.logout));
authRouter.put('/profile', authMiddleware, validateRequest(updateProfileSchema), asyncHandler(AuthController.updateProfile));

router.use('/auth', authRouter);

// ==================== LISTING ROUTES ====================
const listingRouter = Router();
const savedListings = savedResourceHandlers('listing');

listingRouter.get('/', asyncHandler(ListingController.getAll));
listingRouter.get('/user/:userId', asyncHandler(ListingController.getUserListings));
listingRouter.get('/saved', authMiddleware, asyncHandler(savedListings.list));
listingRouter.get('/:id/saved', authMiddleware, asyncHandler(savedListings.isSaved));
listingRouter.post('/:id/save', authMiddleware, asyncHandler(savedListings.save));
listingRouter.delete('/:id/save', authMiddleware, asyncHandler(savedListings.unsave));
listingRouter.get('/:id', asyncHandler(ListingController.getById));
listingRouter.post('/', authMiddleware, validateRequest(createListingSchema), asyncHandler(ListingController.create));
listingRouter.put('/:id', authMiddleware, validateRequest(updateListingSchema), asyncHandler(ListingController.update));
listingRouter.patch('/:id/availability', authMiddleware, asyncHandler(ListingController.toggleAvailability));
listingRouter.delete('/:id', authMiddleware, asyncHandler(ListingController.delete));

router.use('/listings', listingRouter);

// ==================== MARKETPLACE ROUTES ====================
const marketplaceRouter = Router();

// Public routes
marketplaceRouter.get('/', asyncHandler(MarketplaceController.getAll));
marketplaceRouter.get('/user/:userId', asyncHandler(MarketplaceController.getUserProducts));
marketplaceRouter.get('/saved', authMiddleware, asyncHandler(MarketplaceController.getSavedProducts));

// Get product by ID must come after other specific routes
marketplaceRouter.get('/:id', asyncHandler(MarketplaceController.getById));

// Protected routes - specific routes before generic routes with parameters
marketplaceRouter.get('/:id/saved', authMiddleware, asyncHandler(MarketplaceController.isProductSaved));

// Create/update/delete
marketplaceRouter.post('/', authMiddleware, validateRequest(createMarketplaceProductSchema), asyncHandler(MarketplaceController.create));
marketplaceRouter.put('/:id', authMiddleware, validateRequest(updateMarketplaceProductSchema), asyncHandler(MarketplaceController.update));
marketplaceRouter.patch('/:id/sold', authMiddleware, asyncHandler(MarketplaceController.markSold));
marketplaceRouter.delete('/:id', authMiddleware, asyncHandler(MarketplaceController.delete));

// Save/unsave routes
marketplaceRouter.post('/:id/save', authMiddleware, asyncHandler(MarketplaceController.saveProduct));
marketplaceRouter.delete('/:id/save', authMiddleware, asyncHandler(MarketplaceController.unsaveProduct));

router.use('/marketplace', marketplaceRouter);

// ==================== ROOMMATE ROUTES ====================
const roommateRouter = Router();
const savedRoommates = savedResourceHandlers('roommate');

roommateRouter.get('/', asyncHandler(RoommateController.getAll));
roommateRouter.get('/compatible', authMiddleware, asyncHandler(RoommateController.findCompatible));
roommateRouter.get('/saved', authMiddleware, asyncHandler(savedRoommates.list));
roommateRouter.get('/:id/saved', authMiddleware, asyncHandler(savedRoommates.isSaved));
roommateRouter.post('/:id/save', authMiddleware, asyncHandler(savedRoommates.save));
roommateRouter.delete('/:id/save', authMiddleware, asyncHandler(savedRoommates.unsave));
roommateRouter.get('/:id', asyncHandler(RoommateController.getById));
roommateRouter.post('/', authMiddleware, validateRequest(createRoommateProfileSchema), asyncHandler(RoommateController.create));
roommateRouter.put('/', authMiddleware, validateRequest(updateRoommateProfileSchema), asyncHandler(RoommateController.update));
roommateRouter.delete('/', authMiddleware, asyncHandler(RoommateController.delete));
roommateRouter.get('/user/:userId', asyncHandler(RoommateController.getUserProfile));

router.use('/roommates', roommateRouter);

// ==================== HEALTH CHECK ====================
router.get('/health', asyncHandler(HealthController.getHealth));
router.get('/health/full', asyncHandler(HealthController.getHealthWithDatabase));
router.get('/health/db', asyncHandler(HealthController.getHealthDatabase));
router.get('/ready', asyncHandler(HealthController.getReady));
router.get('/live', asyncHandler(HealthController.getLive));

export default router;

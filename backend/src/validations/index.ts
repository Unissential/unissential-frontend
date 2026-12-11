import { z } from 'zod';

// Auth Validations
const imageReferenceSchema = z.string().refine((value) => {
  if (
    /^\/api\/uploads\/images\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      value
    )
  ) {
    return true;
  }
  try {
    const url = new URL(value);
    if (/^\/api\/uploads\/images\/[0-9a-f-]{36}$/.test(url.pathname)) return false;
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}, 'Image must be an HTTP(S) URL or an uploaded image');

export const signupSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Invalid email format')
    .endsWith('.edu', 'Must use a .edu email address')
    .max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number')
    .regex(/[!@#$%^&*]/, 'Password must contain at least one special character (!@#$%^&*)')
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes'),
  name: z
    .string()
    .min(2, 'Name must be at least 2 characters')
    .max(100, 'Name must be less than 100 characters'),
  university: z
    .string()
    .min(3, 'University name must be at least 3 characters')
    .max(255, 'University name must be less than 255 characters'),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email format').max(254),
  password: z
    .string()
    .min(1, 'Password is required')
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes'),
});

export const verifyEmailSchema = z.object({
  token: z
    .string()
    .min(1, 'Verification token is required')
    .regex(/^[a-f0-9]{64}$/, 'Invalid token format'),
});

export const resendVerificationSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Invalid email format')
    .endsWith('.edu', 'Must use a .edu email address')
    .max(254),
});

export const updateProfileSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  bio: z.string().max(500).optional(),
  profilePicture: imageReferenceSchema.nullable().optional(),
});

// Listing Validations
const listingFieldsSchema = z.object({
  title: z.string().trim().min(5, 'Title must be at least 5 characters').max(100),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(2000),
  price: z.number().finite().positive('Price must be positive'),
  location: z.string().trim().min(5, 'Location must be at least 5 characters').max(255),
  university: z.string().trim().max(255).nullable().optional(),
  latitude: z.number().finite().min(-90).max(90).nullable().optional(),
  longitude: z.number().finite().min(-180).max(180).nullable().optional(),
  images: z.array(imageReferenceSchema).max(10, 'Maximum 10 images').default([]),
  amenities: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  bedrooms: z.number().int().min(1).max(50),
  bathrooms: z.number().int().min(1).max(50),
  furnished: z.boolean().default(false),
  availableFrom: z.string().datetime().nullable().optional(),
  availableTo: z.string().datetime().nullable().optional(),
  leaseDuration: z.enum(['flexible', '3-months', '6-months', '12-months']).optional(),
  isAvailable: z.boolean().default(true),
  petFriendly: z.boolean().default(false),
});

function hasValidListingDateRange(value: {
  availableFrom?: string | null;
  availableTo?: string | null;
}): boolean {
  return (
    typeof value.availableFrom !== 'string' ||
    typeof value.availableTo !== 'string' ||
    Date.parse(value.availableFrom) <= Date.parse(value.availableTo)
  );
}

export const createListingSchema = listingFieldsSchema.strict().refine(hasValidListingDateRange, {
  message: 'Availability end must be on or after availability start',
  path: ['availableTo'],
});

export const updateListingSchema = listingFieldsSchema
  .partial()
  .extend({
    images: listingFieldsSchema.shape.images.removeDefault().optional(),
    amenities: listingFieldsSchema.shape.amenities.removeDefault().optional(),
    furnished: listingFieldsSchema.shape.furnished.removeDefault().optional(),
    isAvailable: listingFieldsSchema.shape.isAvailable.removeDefault().optional(),
    petFriendly: listingFieldsSchema.shape.petFriendly.removeDefault().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field must be provided')
  .refine(hasValidListingDateRange, {
    message: 'Availability end must be on or after availability start',
    path: ['availableTo'],
  });

export const updateListingAvailabilitySchema = z.object({ isAvailable: z.boolean() }).strict();

const listingQueryBoolean = z.enum(['true', 'false']).transform((value) => value === 'true');
const listingAmenitiesQuery = z.preprocess(
  (value) => {
    if (typeof value === 'string') return value.split(',');
    if (Array.isArray(value)) {
      return value.flatMap((item) => (typeof item === 'string' ? item.split(',') : [item]));
    }
    return value;
  },
  z.array(z.string().trim().min(1).max(80)).max(20).optional()
);

export const listingSearchQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(12),
    search: z.string().trim().max(200).optional(),
    location: z.string().trim().max(255).optional(),
    university: z.string().trim().max(255).optional(),
    minPrice: z.coerce.number().finite().min(0).optional(),
    maxPrice: z.coerce.number().finite().min(0).optional(),
    bedrooms: z.coerce.number().int().min(1).max(50).optional(),
    bathrooms: z.coerce.number().int().min(1).max(50).optional(),
    petFriendly: listingQueryBoolean.optional(),
    furnished: listingQueryBoolean.optional(),
    isAvailable: z
      .enum(['true', 'false', 'all'])
      .optional()
      .transform((value) =>
        value === undefined || value === 'true' ? true : value === 'false' ? false : undefined
      ),
    leaseDuration: z.enum(['flexible', '3-months', '6-months', '12-months']).optional(),
    amenities: listingAmenitiesQuery,
    sort: z.enum(['newest', 'price-asc', 'price-desc']).default('newest'),
  })
  .strict()
  .refine(
    (value) =>
      value.minPrice === undefined ||
      value.maxPrice === undefined ||
      value.minPrice <= value.maxPrice,
    { message: 'minPrice cannot exceed maxPrice', path: ['minPrice'] }
  );

// Marketplace Product Validations
export const createMarketplaceProductSchema = z.object({
  title: z.string().min(5, 'Title must be at least 5 characters').max(100),
  description: z.string().min(10, 'Description must be at least 10 characters').max(2000),
  price: z.number().positive('Price must be positive'),
  location: z.string().min(3, 'Location is required'),
  university: z.string().optional(),
  condition: z.enum(['like_new', 'excellent', 'good', 'fair'], {
    error: 'Invalid condition. Must be: like_new, excellent, good, or fair',
  }),
  category: z.string().min(1, 'Category is required'),
  deliveryType: z.enum(['pickup', 'delivery', 'both']).optional(),
  images: z.array(imageReferenceSchema).min(1, 'At least one image is required').max(10),
  isAvailable: z.boolean().optional().default(true),
});

export const updateMarketplaceProductSchema = createMarketplaceProductSchema.partial().extend({
  isAvailable: createMarketplaceProductSchema.shape.isAvailable.removeDefault().optional(),
});

// Roommate Profile Validations
export const createRoommateProfileSchema = z
  .object({
    age: z.number().int().min(18, 'Must be at least 18').max(100),
    major: z.string().trim().max(120).optional(),
    budget: z.number().positive('Budget must be positive').max(100000),
    interests: z.array(z.string().trim().min(1).max(50)).max(30).default([]),
    sleepSchedule: z.enum(['early_bird', 'night_owl', 'flexible']),
    cleanliness: z.enum(['very_clean', 'somewhat_clean', 'flexible']),
    smoking: z.boolean().optional().default(false),
    partying: z.boolean().optional().default(false),
    bio: z.string().max(1000, 'Bio must be less than 1000 characters').optional(),
  })
  .strict();

export const updateRoommateProfileSchema = createRoommateProfileSchema
  .partial()
  .extend({
    interests: createRoommateProfileSchema.shape.interests.removeDefault().optional(),
    smoking: createRoommateProfileSchema.shape.smoking.removeDefault().optional(),
    partying: createRoommateProfileSchema.shape.partying.removeDefault().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'At least one field must be provided');

export const roommateSearchQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(12),
    search: z.string().trim().max(100).optional(),
    university: z.string().trim().max(255).optional(),
    minBudget: z.coerce.number().min(0).max(100000).optional(),
    maxBudget: z.coerce.number().min(0).max(100000).optional(),
    sleepSchedule: z.enum(['early_bird', 'night_owl', 'flexible']).optional(),
    cleanliness: z.enum(['very_clean', 'somewhat_clean', 'flexible']).optional(),
    smoking: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    partying: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    interests: z
      .string()
      .trim()
      .max(300)
      .optional()
      .transform((value) =>
        value
          ? value
              .split(',')
              .map((interest) => interest.trim())
              .filter(Boolean)
              .slice(0, 10)
          : undefined
      ),
    sort: z.enum(['newest', 'budget-asc', 'budget-desc', 'age-asc', 'age-desc']).default('newest'),
  })
  .strict()
  .refine(
    (value) =>
      value.minBudget === undefined ||
      value.maxBudget === undefined ||
      value.minBudget <= value.maxBudget,
    { message: 'minBudget cannot exceed maxBudget', path: ['minBudget'] }
  );

// Message Validations
export const createConversationSchema = z
  .object({
    recipientId: z.string().cuid().optional(),
    contextType: z.enum(['marketplace', 'listing', 'roommate']).optional(),
    resourceId: z.string().cuid().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.contextType && !value.resourceId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['resourceId'],
        message: 'A resource ID is required for contextual conversations',
      });
    }
    if (value.resourceId && !value.contextType) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['contextType'],
        message: 'A context type is required for contextual conversations',
      });
    }
    if (value.contextType && value.recipientId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['recipientId'],
        message: 'Recipient is resolved from the resource owner',
      });
    }
    if (!value.contextType && !value.recipientId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['recipientId'],
        message: 'A recipient or resource context is required',
      });
    }
  });

export const conversationListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    search: z.string().trim().max(100).optional(),
  })
  .strict();

export const conversationMessagesQuerySchema = z
  .object({
    before: z.string().cuid().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(30),
  })
  .strict();

export const sendMessageSchema = z
  .object({
    content: z.string().trim().min(1, 'Message content is required').max(5000),
    clientMessageId: z.string().uuid(),
  })
  .strict();

export const conversationIdParamsSchema = z.object({
  id: z.string().cuid(),
});

// Notification Validations
export const notificationTypeSchema = z.enum([
  'message',
  'tour',
  'listing',
  'roommate',
  'product',
  'account',
]);
export const notificationListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    filter: z.enum(['all', 'unread']).default('all'),
    type: notificationTypeSchema.optional(),
  })
  .strict();
export const notificationIdParamsSchema = z
  .object({
    id: z.string().cuid(),
  })
  .strict();
export const notificationPreferencesSchema = z
  .object({
    messages: z.boolean(),
    tours: z.boolean(),
    listings: z.boolean(),
    roommates: z.boolean(),
    products: z.boolean(),
  })
  .strict();

// Saved Item Validations
export const createSavedItemSchema = z.object({
  itemType: z.enum(['listing', 'roommate', 'product']),
  itemId: z.string().cuid('Invalid item ID'),
});

// Pagination
export const paginationSchema = z.object({
  page: z.number().int().positive().default(1),
  limit: z.number().int().positive().max(100).default(10),
});

export type SignupPayload = z.infer<typeof signupSchema>;
export type LoginPayload = z.infer<typeof loginSchema>;
export type CreateListingPayload = z.infer<typeof createListingSchema>;
export type UpdateListingPayload = z.infer<typeof updateListingSchema>;
export type ListingSearchQuery = z.infer<typeof listingSearchQuerySchema>;
export type CreateMarketplaceProductPayload = z.infer<typeof createMarketplaceProductSchema>;
export type CreateRoommateProfilePayload = z.infer<typeof createRoommateProfileSchema>;
export type UpdateRoommateProfilePayload = z.infer<typeof updateRoommateProfileSchema>;
export type RoommateSearchQuery = z.infer<typeof roommateSearchQuerySchema>;
export type CreateConversationPayload = z.infer<typeof createConversationSchema>;
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;
export type ConversationMessagesQuery = z.infer<typeof conversationMessagesQuerySchema>;
export type SendMessagePayload = z.infer<typeof sendMessageSchema>;
export type NotificationType = z.infer<typeof notificationTypeSchema>;
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
export type NotificationPreferencesPayload = z.infer<typeof notificationPreferencesSchema>;
export type CreateSavedItemPayload = z.infer<typeof createSavedItemSchema>;
export type PaginationParams = z.infer<typeof paginationSchema>;

// User DTOs and types
export interface UserDTO {
  id: string;
  email: string;
  name: string;
  university: string;
  isVerified: boolean;
  profilePicture?: string | null;
  bio?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SignupPayload {
  email: string;
  password: string;
  name: string;
  university: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  user: UserDTO;
}

export interface JWTPayload {
  userId: string;
  email: string;
  sessionId: string;
  iat?: number;
  exp?: number;
}

// Listing DTOs
export interface ListingDTO {
  id: string;
  title: string;
  description: string;
  price: number;
  location: string;
  university?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  images: string[];
  amenities: string[];
  bedrooms: number;
  bathrooms: number;
  furnished: boolean;
  availableFrom?: Date | null;
  availableTo?: Date | null;
  leaseDuration?: string | null;
  isAvailable: boolean;
  petFriendly: boolean;
  views: number;
  owner: Omit<UserDTO, 'email'>;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateListingPayload {
  title: string;
  description: string;
  price: number;
  location: string;
  university?: string;
  latitude?: number;
  longitude?: number;
  images: string[];
  amenities: string[];
  bedrooms: number;
  bathrooms: number;
  furnished?: boolean;
  availableFrom?: Date;
  availableTo?: Date;
  leaseDuration?: string;
  isAvailable?: boolean;
  petFriendly?: boolean;
}

// Marketplace Product DTOs
export interface MarketplaceProductDTO {
  id: string;
  title: string;
  description: string;
  price: number;
  location: string;
  university?: string;
  condition: string;
  category: string;
  deliveryType?: string;
  images: string[];
  isAvailable: boolean;
  seller: Pick<UserDTO, 'id' | 'name' | 'isVerified'> & { profilePicture: string | null };
  views: number;
  interested: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateMarketplaceProductPayload {
  title: string;
  description: string;
  price: number;
  location: string;
  university?: string;
  condition: string;
  category: string;
  deliveryType?: string;
  images: string[];
  isAvailable?: boolean;
}

// Roommate Profile DTOs
export interface RoommateProfileDTO {
  id: string;
  age: number;
  university: string;
  major?: string | null;
  budget: number;
  interests: string[];
  sleepSchedule: string;
  cleanliness: string;
  smoking: boolean;
  partying: boolean;
  bio?: string | null;
  user: Omit<UserDTO, 'email'>;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateRoommateProfilePayload {
  age: number;
  major?: string;
  budget: number;
  interests: string[];
  sleepSchedule: string;
  cleanliness: string;
  smoking?: boolean;
  partying?: boolean;
  bio?: string;
}

// Conversation & Message DTOs
export interface ConversationDTO {
  id: string;
  participants: MessagingParticipantDTO[];
  context: ConversationContextDTO | null;
  lastMessage: MessageDTO | null;
  unreadCount: number;
  updatedAt: Date;
}

export type ConversationContextType = 'marketplace' | 'listing' | 'roommate';

export interface ConversationContextDTO {
  type: ConversationContextType;
  resourceId: string;
  title: string;
}

export interface MessagingParticipantDTO {
  id: string;
  name: string;
  isVerified: boolean;
  profilePicture: string | null;
  lastReadAt: Date | null;
}

export interface MessageDTO {
  id: string;
  clientMessageId: string | null;
  content: string;
  senderId: string;
  senderName: string;
  senderProfilePicture: string | null;
  conversationId: string;
  createdAt: Date;
}

// Notification DTOs
export interface NotificationDTO {
  id: string;
  title: string;
  message: string;
  type: NotificationType;
  isRead: boolean;
  href: string | null;
  createdAt: Date;
}

export type NotificationType = 'message' | 'tour' | 'listing' | 'roommate' | 'product' | 'account';

export interface NotificationPreferencesDTO {
  messages: boolean;
  tours: boolean;
  listings: boolean;
  roommates: boolean;
  products: boolean;
}

// SavedItem DTOs
export interface SavedItemDTO {
  id: string;
  userId: string;
  itemType: string;
  itemId: string;
  createdAt: Date;
}

// API Response
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    pages: number;
  };
}

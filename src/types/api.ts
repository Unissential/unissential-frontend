/**
 * Frontend type definitions
 * Re-exports from backend API types for consistency
 */

// User Types
export interface UserDTO {
  id: string;
  email: string;
  name: string;
  university: string;
  isVerified: boolean;
  profilePicture?: string;
  avatar?: string;
  bio?: string;
  createdAt: Date;
  updatedAt: Date;
}

// Listing Types
export interface ListingOwnerDTO {
  id: string;
  name: string;
  university: string | null;
  isVerified: boolean;
  profilePicture: string | null;
  bio: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface ListingDTO {
  id: string;
  title: string;
  description: string;
  price: number;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  images: string[];
  amenities: string[];
  bedrooms: number;
  bathrooms: number;
  furnished: boolean;
  university?: string | null;
  availableFrom?: string | null;
  availableTo?: string | null;
  leaseDuration?: string | null;
  leaseStart?: Date;
  leaseEnd?: Date;
  petFriendly: boolean;
  owner: ListingOwnerDTO;
  createdAt: string | Date;
  updatedAt: string | Date;
  isAvailable?: boolean;
  views?: number;
}

export type ListingLeaseDuration = 'flexible' | '3-months' | '6-months' | '12-months';

export interface ListingPayload {
  title: string;
  description: string;
  price: number;
  location: string;
  university?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  images?: string[];
  amenities?: string[];
  bedrooms: number;
  bathrooms: number;
  furnished?: boolean;
  availableFrom?: string | null;
  availableTo?: string | null;
  leaseDuration?: ListingLeaseDuration;
  isAvailable?: boolean;
  petFriendly?: boolean;
}

export type UpdateListingPayload = Partial<ListingPayload>;

// Marketplace Product Types
export interface MarketplaceProductDTO {
  id: string;
  title: string;
  description: string;
  price: number;
  condition: string;
  category: string;
  images: string[];
  seller: UserDTO;
  views: number;
  interested: number;
  createdAt: Date;
  updatedAt: Date;
}

// Roommate Profile Types
export interface RoommateProfileDTO {
  id: string;
  age: number;
  university: string;
  major?: string | null;
  budget: number;
  interests: string[];
  sleepSchedule: 'early_bird' | 'night_owl' | 'flexible';
  cleanliness: 'very_clean' | 'somewhat_clean' | 'flexible';
  smoking: boolean;
  partying: boolean;
  bio?: string | null;
  user: {
    id: string;
    name: string;
    university: string;
    isVerified: boolean;
    profilePicture: string | null;
    bio: string | null;
    createdAt: Date;
    updatedAt: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateRoommateProfilePayload {
  age: number;
  major?: string;
  budget: number;
  interests: string[];
  sleepSchedule: 'early_bird' | 'night_owl' | 'flexible';
  cleanliness: 'very_clean' | 'somewhat_clean' | 'flexible';
  smoking?: boolean;
  partying?: boolean;
  bio?: string;
}

// Message Types
export interface MessageDTO {
  id: string;
  clientMessageId: string | null;
  content: string;
  senderId: string;
  senderName: string;
  senderProfilePicture: string | null;
  conversationId: string;
  createdAt: string | Date;
}

// Conversation Types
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
  lastReadAt: string | Date | null;
}

export interface ConversationDTO {
  id: string;
  participants: MessagingParticipantDTO[];
  context: ConversationContextDTO | null;
  lastMessage: MessageDTO | null;
  unreadCount: number;
  updatedAt: string | Date;
}

// Notification Types
export interface NotificationDTO {
  id: string;
  title: string;
  message: string;
  type: 'message' | 'tour' | 'listing' | 'roommate' | 'product' | 'account';
  isRead: boolean;
  href: string | null;
  createdAt: string | Date;
}

export interface NotificationPreferencesDTO {
  messages: boolean;
  tours: boolean;
  listings: boolean;
  roommates: boolean;
  products: boolean;
}

// Saved Item Types
export interface SavedItemDTO {
  id: string;
  userId: string;
  itemType: 'listing' | 'roommate' | 'product';
  itemId: string;
  listing?: ListingDTO;
  roommateProfile?: RoommateProfileDTO;
  product?: MarketplaceProductDTO;
  createdAt: Date;
}

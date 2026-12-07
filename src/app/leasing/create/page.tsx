'use client';

import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { ListingForm } from '@/components/features/leasing/ListingForm';

export default function CreateListingPage() {
  return (
    <ProtectedRoute>
      <ListingForm mode="create" />
    </ProtectedRoute>
  );
}

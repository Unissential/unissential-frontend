import { Prisma } from '@prisma/client';
import { Response } from 'express';

const expectedErrors: Record<string, number> = {
  'Listing not found': 404,
  'Unauthorized - only the listing owner can update this listing': 403,
  'Unauthorized - only the listing owner can delete this listing': 403,
  'Unauthorized - only the listing owner can change availability': 403,
  'Roommate profile not found': 404,
  'User not found': 404,
  'You already have a roommate profile': 400,
  'Create a roommate profile first': 400,
  'One or more uploaded images are unavailable': 400,
  'One or more uploaded images are already in use': 409,
  'Image resource is unavailable': 400,
};

export function logSafeError(operation: string, error: unknown, requestId?: string): void {
  const code =
    error instanceof Prisma.PrismaClientKnownRequestError && /^P\d{4}$/.test(error.code)
      ? error.code
      : undefined;
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      event: 'operation_failed',
      operation,
      ...(requestId ? { requestId } : {}),
      ...(code ? { code } : {}),
    })
  );
}

export function respondToServiceError(res: Response, error: unknown, operation: string): void {
  if (
    error instanceof Error &&
    error.constructor === Error &&
    Object.prototype.hasOwnProperty.call(expectedErrors, error.message)
  ) {
    res.status(expectedErrors[error.message]).json({ success: false, error: error.message });
    return;
  }
  logSafeError(operation, error);
  res.status(500).json({ success: false, error: 'Service unavailable' });
}

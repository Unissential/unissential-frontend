import { NextRequest } from 'next/server';
import { forwardAuth } from '../proxy';

export async function POST(request: NextRequest) {
  return forwardAuth(request, 'resend-verification');
}

import { NextRequest, NextResponse } from 'next/server';

export async function forwardAuth(request: NextRequest, endpoint: string) {
  const configuredOrigin = process.env.NEXT_PUBLIC_APP_URL;
  let allowedOrigin = configuredOrigin;
  if (configuredOrigin) {
    try {
      const parsed = new URL(configuredOrigin);
      if (
        parsed.origin !== configuredOrigin ||
        (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') ||
        !['http:', 'https:'].includes(parsed.protocol)
      ) {
        return NextResponse.json(
          { success: false, error: 'Authentication service is not configured' },
          { status: 503 }
        );
      }
    } catch {
      return NextResponse.json(
        { success: false, error: 'Authentication service is not configured' },
        { status: 503 }
      );
    }
  } else if (process.env.NODE_ENV !== 'production') {
    const host = request.headers.get('host');
    allowedOrigin = host ? `${request.nextUrl.protocol}//${host}` : undefined;
  }
  if (!allowedOrigin) {
    return NextResponse.json(
      { success: false, error: 'Authentication service is not configured' },
      { status: 503 }
    );
  }
  const origin = request.headers.get('origin');
  if (origin !== allowedOrigin) {
    return NextResponse.json({ success: false, error: 'Invalid request origin' }, { status: 403 });
  }
  const apiUrl = process.env.BACKEND_API_URL || process.env.NEXT_PUBLIC_API_URL;
  if (!apiUrl) {
    return NextResponse.json(
      { success: false, error: 'Authentication service is not configured' },
      { status: 503 }
    );
  }
  try {
    const body = await request.text();
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}/auth/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body,
      cache: 'no-store',
    });
    const data = await response.text();
    return new NextResponse(data, {
      status: response.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Authentication proxy request failed');
    return NextResponse.json(
      { success: false, error: 'Authentication service unavailable' },
      { status: 502 }
    );
  }
}

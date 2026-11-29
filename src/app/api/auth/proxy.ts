import { NextRequest, NextResponse } from 'next/server';

export async function forwardAuth(request: NextRequest, endpoint: string) {
  const origin = request.headers.get('origin');
  if (!origin || origin !== request.nextUrl.origin) {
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

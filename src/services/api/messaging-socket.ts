'use client';

import { io, Socket } from 'socket.io-client';

let socket: Socket | null = null;

function getSocketUrl(): string {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';
  return new URL(apiUrl).origin;
}

export function getMessagingSocket(): Socket {
  if (!socket) {
    socket = io(getSocketUrl(), {
      path: '/api/socket.io',
      autoConnect: false,
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });
  }
  return socket;
}

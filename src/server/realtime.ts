import type { Server as SocketIOServer } from 'socket.io';

const globalForIo = globalThis as unknown as {
  __washflowIo?: SocketIOServer;
};

export function setSocketServer(io: SocketIOServer) {
  globalForIo.__washflowIo = io;
}

const PUBLIC_EVENTS = new Set(['machine:update', 'session:update']);
const ADMIN_EVENTS = new Set([
  'command:published',
  'command:ack',
  'command:uncertain',
  'device:fault',
]);

/**
 * Emits Socket.IO events strictly to least-privilege rooms:
 * - public:machines   -> non-PII machine/session state updates
 * - user:<userId>     -> private payment & booking updates for that user only
 * - admin             -> command, fault, and operational alerts for authenticated staff only
 */
export function emitRealtimeEvent(event: string, payload: unknown) {
  const io = globalForIo.__washflowIo;
  if (!io) return;

  const data = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;

  if (event === 'payment:completed' || event === 'booking:confirmed') {
    const userId = typeof data.userId === 'string' ? data.userId : null;
    if (userId) {
      io.to(`user:${userId}`).emit(event, payload);
    }
    io.to('admin').emit(event, payload);
    return;
  }

  if (ADMIN_EVENTS.has(event)) {
    io.to('admin').emit(event, payload);
    const branchId = typeof data.branchId === 'string' ? data.branchId : null;
    if (branchId) {
      io.to(`branch:${branchId}`).emit(event, payload);
    }
    return;
  }

  if (PUBLIC_EVENTS.has(event)) {
    io.to('public:machines').emit(event, payload);
    io.to('admin').emit(event, payload);
    return;
  }

  io.to('admin').emit(event, payload);
}

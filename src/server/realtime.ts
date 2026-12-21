import type { Server as SocketIOServer } from 'socket.io';

const globalForIo = globalThis as unknown as {
  __washflowIo?: SocketIOServer;
};

export function setSocketServer(io: SocketIOServer) {
  globalForIo.__washflowIo = io;
}

export function emitRealtimeEvent(event: string, payload: unknown) {
  const io = globalForIo.__washflowIo;
  if (io) {
    io.emit(event, payload);
  }
}

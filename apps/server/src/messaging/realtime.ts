import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

export const userRoom = (userId: string) => `user:${userId}`;
export const deviceRoom = (deviceId: string) => `device:${deviceId}`;
export const presenceRoom = (userId: string) => `presence:${userId}`;

/** Lets HTTP-side services push real-time events. Works across instances via the Redis adapter. */
@Injectable()
export class RealtimeBus {
  private io?: Server;

  attach(io: Server) {
    this.io = io;
  }

  toUser(userId: string, event: string, payload: unknown, exceptDeviceId?: string) {
    if (!this.io) return;
    const target = this.io.to(userRoom(userId));
    (exceptDeviceId ? target.except(deviceRoom(exceptDeviceId)) : target).emit(event, payload);
  }

  toDevice(deviceId: string, event: string, payload: unknown) {
    this.io?.to(deviceRoom(deviceId)).emit(event, payload);
  }

  toRoom(room: string, event: string, payload: unknown) {
    this.io?.to(room).emit(event, payload);
  }

  disconnectDevice(deviceId: string, reason: string) {
    if (!this.io) return;
    this.io.to(deviceRoom(deviceId)).emit('session:revoked', { reason });
    this.io.in(deviceRoom(deviceId)).disconnectSockets(true);
  }
}

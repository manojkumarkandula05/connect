import { Controller, Get, HttpStatus, Inject, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import type { IceConfig } from '@connect/protocol';
import { CONFIG, type Config } from '../config';
import { DB, type Db } from '../db/db';
import { ApiError, rateLimit } from '../common/http';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { Auth, AuthGuard } from '../auth/auth.guard';
import type { AccessClaims } from '../auth/tokens';

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/**
 * Call infrastructure. 1:1 calls are peer-to-peer WebRTC: offers/answers/ICE
 * travel inside Signal messages, so the server only hands out STUN/TURN
 * settings. TURN relays carry DTLS-SRTP media it cannot decrypt.
 * Group calls need an SFU (LiveKit); media is end-to-end encrypted with a key
 * shared over Signal, so the SFU forwards frames it cannot decrypt.
 */
@Controller('calls')
@UseGuards(AuthGuard)
export class CallsController {
  constructor(
    @Inject(CONFIG) private cfg: Config,
    @Inject(DB) private db: Db,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
  ) {}

  @Get('ice')
  ice(@Auth() a: AccessClaims): IceConfig {
    const iceServers: IceConfig['iceServers'] = [];
    const stun = list(this.cfg.STUN_URLS);
    if (stun.length) iceServers.push({ urls: stun });
    const turn = list(this.cfg.TURN_URLS);
    if (turn.length && this.cfg.TURN_SECRET) {
      // coturn "use-auth-secret" REST credentials: valid for 12 hours, bound to this device.
      const username = `${Math.floor(Date.now() / 1000) + 12 * 3600}:${a.deviceId}`;
      const credential = createHmac('sha1', this.cfg.TURN_SECRET).update(username).digest('base64');
      iceServers.push({ urls: turn, username, credential });
    }
    return { iceServers, sfu: this.sfuConfigured() ? { url: this.cfg.LIVEKIT_URL! } : null };
  }

  /** Issues a short-lived LiveKit token for a group call room. Only current group members get one. */
  @Post('group/:groupId/:callId/token')
  async groupToken(@Auth() a: AccessClaims, @Param('groupId', ParseUUIDPipe) groupId: string, @Param('callId', ParseUUIDPipe) callId: string) {
    if (!this.sfuConfigured()) {
      throw new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'sfu_not_configured', 'Group calls need a LiveKit server. Set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.');
    }
    await rateLimit(this.kv, `calltoken:${a.deviceId}`, 60, 3600);
    const { rows } = await this.db.query('SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, a.userId]);
    if (!rows.length) throw new ApiError(HttpStatus.FORBIDDEN, 'not_a_member', 'You are not in this group.');
    const { AccessToken } = await import('livekit-server-sdk');
    const at = new AccessToken(this.cfg.LIVEKIT_API_KEY, this.cfg.LIVEKIT_API_SECRET, { identity: `${a.userId}.${a.deviceId}`, ttl: '10m' });
    at.addGrant({ room: `${groupId}:${callId}`, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
    return { url: this.cfg.LIVEKIT_URL, token: await at.toJwt() };
  }

  private sfuConfigured() {
    return !!(this.cfg.LIVEKIT_URL && this.cfg.LIVEKIT_API_KEY && this.cfg.LIVEKIT_API_SECRET);
  }
}

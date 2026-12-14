import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AddMembersSchema, CreateGroupSchema, MAX_GROUP_MEMBERS, SOCKET_EVENTS, UpdateGroupSchema, type GroupEvent, type GroupInfo } from '@connect/protocol';
import { DB, type Db } from '../db/db';
import { ApiError, ZodPipe, rateLimit } from '../common/http';
import { EPHEMERAL, type EphemeralStore } from '../common/kv';
import { Auth, AuthGuard } from '../auth/auth.guard';
import type { AccessClaims } from '../auth/tokens';
import { RealtimeBus } from '../messaging/realtime';

/**
 * Group membership directory. The server knows who is in a group (it must,
 * to fan out envelopes), but group messages themselves are encrypted per
 * device with Signal like 1:1 messages. Group names are visible to the server.
 */
@Controller('groups')
@UseGuards(AuthGuard)
export class GroupsController {
  constructor(
    @Inject(DB) private db: Db,
    @Inject(EPHEMERAL) private kv: EphemeralStore,
    @Inject(RealtimeBus) private bus: RealtimeBus,
  ) {}

  @Get()
  async list(@Auth() a: AccessClaims): Promise<GroupInfo[]> {
    const { rows } = await this.db.query<{ group_id: string }>('SELECT group_id FROM group_members WHERE user_id = $1', [a.userId]);
    return Promise.all(rows.map((r) => this.info(r.group_id)));
  }

  @Post()
  async create(@Auth() a: AccessClaims, @Body(new ZodPipe(CreateGroupSchema)) body: z.infer<typeof CreateGroupSchema>) {
    await rateLimit(this.kv, `group:create:${a.userId}`, 50, 86_400);
    const members = await this.existingContactable(a.userId, body.memberIds);
    const id = randomUUID();
    await this.db.transaction(async (tx) => {
      await tx.query('INSERT INTO groups (id, name, created_by) VALUES ($1,$2,$3)', [id, body.name, a.userId]);
      await tx.query(`INSERT INTO group_members (group_id, user_id, role) VALUES ($1,$2,'admin')`, [id, a.userId]);
      for (const u of members) await tx.query('INSERT INTO group_members (group_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, u]);
    });
    const info = await this.info(id);
    this.notify(info.members.map((m) => m.userId), { kind: 'created', group: info, at: Date.now() });
    return info;
  }

  @Get(':id')
  async get(@Auth() a: AccessClaims, @Param('id', ParseUUIDPipe) id: string) {
    await this.role(id, a.userId);
    return this.info(id);
  }

  @Patch(':id')
  async rename(@Auth() a: AccessClaims, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(UpdateGroupSchema)) body: z.infer<typeof UpdateGroupSchema>) {
    await this.role(id, a.userId, 'admin');
    await this.db.query('UPDATE groups SET name = $2 WHERE id = $1', [id, body.name]);
    return this.broadcast(id);
  }

  @Post(':id/members')
  async add(@Auth() a: AccessClaims, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(AddMembersSchema)) body: z.infer<typeof AddMembersSchema>) {
    await this.role(id, a.userId, 'admin');
    const users = await this.existingContactable(a.userId, body.userIds);
    const { rows } = await this.db.query<{ n: number }>('SELECT count(*)::int AS n FROM group_members WHERE group_id = $1', [id]);
    if (rows[0]!.n + users.length > MAX_GROUP_MEMBERS) throw new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'group_full', `Groups can have at most ${MAX_GROUP_MEMBERS} members.`);
    for (const u of users) await this.db.query('INSERT INTO group_members (group_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, u]);
    return this.broadcast(id);
  }

  @Post(':id/admins/:userId')
  async promote(@Auth() a: AccessClaims, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    await this.role(id, a.userId, 'admin');
    const { rows } = await this.db.query(`UPDATE group_members SET role = 'admin' WHERE group_id = $1 AND user_id = $2 RETURNING 1`, [id, userId]);
    if (!rows.length) throw new ApiError(HttpStatus.NOT_FOUND, 'not_a_member', 'That person is not in this group.');
    return this.broadcast(id);
  }

  /** Removes a member (admins) or leaves the group (anyone, with their own id). */
  @Delete(':id/members/:userId')
  @HttpCode(204)
  async remove(@Auth() a: AccessClaims, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    await this.role(id, a.userId, userId === a.userId ? 'member' : 'admin');
    await this.db.transaction(async (tx) => {
      await tx.query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [id, userId]);
      const { rows } = await tx.query<{ user_id: string; role: string }>('SELECT user_id, role FROM group_members WHERE group_id = $1 ORDER BY joined_at', [id]);
      if (!rows.length) await tx.query('DELETE FROM groups WHERE id = $1', [id]);
      // A group must always keep an admin.
      else if (!rows.some((r) => r.role === 'admin')) await tx.query(`UPDATE group_members SET role = 'admin' WHERE group_id = $1 AND user_id = $2`, [id, rows[0]!.user_id]);
    });
    this.notify([userId], { kind: 'removed', group: { id }, at: Date.now() });
    const { rows } = await this.db.query('SELECT 1 FROM groups WHERE id = $1', [id]);
    if (rows.length) await this.broadcast(id);
  }

  private async broadcast(id: string) {
    const info = await this.info(id);
    this.notify(info.members.map((m) => m.userId), { kind: 'updated', group: info, at: Date.now() });
    return info;
  }

  private notify(userIds: string[], ev: GroupEvent) {
    for (const u of userIds) this.bus.toUser(u, SOCKET_EVENTS.groupEvent, ev);
  }

  private async role(groupId: string, userId: string, need: 'member' | 'admin' = 'member') {
    const { rows } = await this.db.query<{ role: string }>('SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, userId]);
    if (!rows[0]) throw new ApiError(HttpStatus.NOT_FOUND, 'group_not_found', 'Group not found.');
    if (need === 'admin' && rows[0].role !== 'admin') throw new ApiError(HttpStatus.FORBIDDEN, 'admin_only', 'Only group admins can do that.');
  }

  /** Filters to existing users who have not blocked the adder and accept contact. */
  private async existingContactable(adder: string, ids: string[]) {
    const unique = [...new Set(ids.filter((i) => i !== adder))];
    if (!unique.length) return [];
    const { rows } = await this.db.query<{ id: string }>(
      `SELECT u.id FROM users u WHERE u.id = ANY($1::uuid[])
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = u.id AND b.blocked_user_id = $2)
         AND coalesce(u.privacy->>'whoCanContact', 'everyone') <> 'nobody'`,
      [unique, adder],
    );
    return rows.map((r) => r.id);
  }

  private async info(id: string): Promise<GroupInfo> {
    const { rows: g } = await this.db.query<{ id: string; name: string; created_at: Date }>('SELECT id, name, created_at FROM groups WHERE id = $1', [id]);
    if (!g[0]) throw new ApiError(HttpStatus.NOT_FOUND, 'group_not_found', 'Group not found.');
    const { rows: m } = await this.db.query<{ user_id: string; display_name: string | null; role: 'admin' | 'member' }>(
      'SELECT gm.user_id, u.display_name, gm.role FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = $1 ORDER BY gm.joined_at',
      [id],
    );
    return { id, name: g[0].name, createdAt: new Date(g[0].created_at).toISOString(), members: m.map((r) => ({ userId: r.user_id, displayName: r.display_name, role: r.role })) };
  }
}

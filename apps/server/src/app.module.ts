import { Controller, Get, Inject, type DynamicModule, Module } from '@nestjs/common';
import { CONFIG, type Config } from './config';
import { DB, type Db } from './db/db';
import { AuditService } from './common/audit';
import { EPHEMERAL, type EphemeralStore } from './common/kv';
import { AuthController, DevicesController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { EmailCodeService } from './auth/email-code.service';
import { MAIL, type MailProvider } from './auth/mail';
import { TokenService } from './auth/tokens';
import { UsersController } from './users/users.controller';
import { KeysController } from './keys/keys.controller';
import { MessagingGateway } from './messaging/messaging.gateway';
import { MessagingService } from './messaging/messaging.service';
import { RealtimeBus } from './messaging/realtime';
import { PUSH_SENDER, PushController, PushService, webPushSender, type PushSender } from './push/push';
import { GroupsController } from './groups/groups.controller';
import { CallsController } from './calls/calls.controller';
import { MediaController, MediaService } from './media/media.controller';
import { BLOB_STORE, type BlobStore } from './media/blob-store';
import { ConnectivityController } from './connectivity/connectivity.controller';

@Controller('health')
class HealthController {
  constructor(@Inject(DB) private db: Db) {}
  @Get()
  async health() {
    await this.db.query('SELECT 1');
    return { status: 'ok', time: new Date().toISOString() };
  }
}

export interface AppDeps {
  config: Config;
  db: Db;
  ephemeral: EphemeralStore;
  mail: MailProvider;
  blobs: BlobStore;
  push?: PushSender | null;
}

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController, DevicesController, UsersController, KeysController, MediaController, GroupsController, CallsController, PushController, ConnectivityController],
      providers: [
        { provide: CONFIG, useValue: deps.config },
        { provide: DB, useValue: deps.db },
        { provide: EPHEMERAL, useValue: deps.ephemeral },
        { provide: MAIL, useValue: deps.mail },
        { provide: BLOB_STORE, useValue: deps.blobs },
        { provide: PUSH_SENDER, useValue: deps.push === undefined ? webPushSender(deps.config) : deps.push },
        PushService,
        AuditService,
        TokenService,
        AuthGuard,
        EmailCodeService,
        AuthService,
        RealtimeBus,
        MessagingService,
        MessagingGateway,
        MediaService,
      ],
    };
  }
}

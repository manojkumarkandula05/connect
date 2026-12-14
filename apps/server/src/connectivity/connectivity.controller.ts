import { Controller, Get } from '@nestjs/common';
import type { LayerStatus } from '@connect/protocol';

/** Public reachability check used by clients for their connection indicator. */
@Controller('connectivity')
export class ConnectivityController {
  @Get()
  status(): { internet: LayerStatus } {
    return { internet: { state: 'active' } };
  }
}

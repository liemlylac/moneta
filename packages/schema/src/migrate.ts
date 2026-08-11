import { SCHEMA_VERSION } from './payload.js';

/**
 * Upgrade the payload shape on the CLIENT. The server cannot do this.
 * There is only one branch today, but the function has to exist from v1 — otherwise
 * there is no migration path later without decrypting blind.
 */
export function migrate(payload: unknown, from: number, to: number = SCHEMA_VERSION): unknown {
  // eslint-disable-next-line prefer-const -- the `case 1` branch reassigns current, added in v2
  let current = payload;
  for (let v = from; v < to; v++) {
    switch (v) {
      // case 1: current = v1ToV2(current); break;
      default:
        throw new Error(`No migration path from schema v${String(v)}`);
    }
  }
  return current;
}

import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';
import { simulateRead } from './rpc';

let adminRequest: Promise<string> | undefined;
const resolverRequests = new Map<string, Promise<boolean>>();

/** Reads the contract admin (the dispute arbiter). Cached; a failed read is retried next time. */
export function readAdmin(): Promise<string> {
  adminRequest ??= simulateRead('get_admin', [])
    .then((value) => Address.fromScVal(value).toString())
    .catch((error) => {
      adminRequest = undefined;
      throw error;
    });
  return adminRequest;
}

/**
 * Checks whether `address` holds the contract Resolver role (the admin
 * implicitly holds every role). Cached per address; a failed read is evicted
 * and retried next time.
 */
export function readIsResolver(address: string): Promise<boolean> {
  const existing = resolverRequests.get(address);
  if (existing) {
    return existing;
  }

  const role = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Resolver')]);
  const request = simulateRead('has_role', [role, address])
    .then((value) => Boolean(scValToNative(value)))
    .catch((error) => {
      resolverRequests.delete(address);
      throw error;
    });

  resolverRequests.set(address, request);
  return request;
}

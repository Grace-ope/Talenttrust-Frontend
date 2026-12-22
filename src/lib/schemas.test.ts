import { describe, expect, it } from 'vitest';
import { parseAllowedActions } from './schemas';

describe('parseAllowedActions', () => {
  it('parses valid status, actions, and optional parameters', () => {
    const parsed = parseAllowedActions({
      status: 'Funded',
      actions: [
        { action: 'deposit', allowed: false, reason: 'Escrow is fully funded', code: 'over_funded', params: { maxDeposit: '0' } },
        { action: 'release', allowed: true, params: { index: [0, 2] } },
      ],
    });

    expect(parsed).toEqual({
      ok: true,
      data: {
        status: 'Funded',
        actions: [
          { action: 'deposit', allowed: false, reason: 'Escrow is fully funded', code: 'over_funded', params: { maxDeposit: '0' } },
          { action: 'release', allowed: true, params: { index: [0, 2] } },
        ],
      },
    });
  });

  it('rejects an unknown status or action', () => {
    expect(parseAllowedActions({ status: 'Unknown', actions: [] })).toMatchObject({ ok: false, path: 'data.status' });
    expect(
      parseAllowedActions({ status: 'Funded', actions: [{ action: 'withdraw', allowed: true }] }),
    ).toMatchObject({ ok: false, path: 'data.actions[0].action' });
  });

  it('rejects malformed action fields and parameters', () => {
    expect(
      parseAllowedActions({ status: 'Funded', actions: [{ action: 'release', allowed: 'yes' }] }),
    ).toMatchObject({ ok: false, path: 'data.actions[0].allowed' });
    expect(
      parseAllowedActions({ status: 'Funded', actions: [{ action: 'release', allowed: true, params: { index: [-1] } }] }),
    ).toMatchObject({ ok: false, path: 'data.actions[0].params.index[0]' });
    expect(
      parseAllowedActions({ status: 'Funded', actions: [{ action: 'deposit', allowed: true, params: { maxDeposit: '-1' } }] }),
    ).toMatchObject({ ok: false, path: 'data.actions[0].params.maxDeposit' });
  });

  it('rejects duplicate actions and non-array actions', () => {
    expect(
      parseAllowedActions({
        status: 'Funded',
        actions: [
          { action: 'release', allowed: true },
          { action: 'release', allowed: false },
        ],
      }),
    ).toMatchObject({ ok: false, path: 'data.actions[1].action' });
    expect(parseAllowedActions({ status: 'Funded', actions: null })).toMatchObject({
      ok: false,
      path: 'data.actions',
    });
  });
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import RootError from '@/app/error';
import { RouteError } from '@/components/ui/RouteError';

vi.mock('@/components/ui/RouteError', () => ({
  RouteError: vi.fn(() => null),
}));

const RouteErrorMock = vi.mocked(RouteError);

afterEach(() => {
  RouteErrorMock.mockClear();
});

describe('app/error', () => {
  it('delegates to RouteError with app/error boundary and digest context', () => {
    const error = Object.assign(new Error('root crash'), { digest: 'root-digest-123' });
    const reset = vi.fn();

    render(<RootError error={error} reset={reset} />);

    expect(RouteErrorMock).toHaveBeenCalledTimes(1);
    expect(RouteErrorMock.mock.calls[0][0]).toEqual({
      error,
      reset,
      context: {
        boundary: 'app/error',
        digest: 'root-digest-123',
      },
    });
  });

  it('forwards undefined digest when error has no digest', () => {
    const error = new Error('root crash without digest');
    const reset = vi.fn();

    render(<RootError error={error} reset={reset} />);

    expect(RouteErrorMock).toHaveBeenCalledTimes(1);
    expect(RouteErrorMock.mock.calls[0][0]).toEqual({
      error,
      reset,
      context: {
        boundary: 'app/error',
        digest: undefined,
      },
    });
  });
});

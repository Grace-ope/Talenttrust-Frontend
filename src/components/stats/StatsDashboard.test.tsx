import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { StatsDashboard } from './StatsDashboard';
import { useStats } from '@/hooks/useStats';

vi.mock('@/hooks/useStats', () => ({
  useStats: vi.fn(),
}));

const useStatsMock = vi.mocked(useStats);

const stats = {
  contracts: 42,
  byStatus: {
    Created: 5,
    Funded: 10,
    Completed: 20,
    Disputed: 2,
    Resolved: 3,
    Cancelled: 2,
  },
  totalEscrowed: 1000,
  totalReleased: 450,
};

describe('StatsDashboard', () => {
  beforeEach(() => {
    useStatsMock.mockReset();
  });

  it('renders totals and a per-status breakdown', async () => {
    useStatsMock.mockReturnValue({ stats, error: null, isLoading: false, isValidating: false, mutate: vi.fn() });

    render(<StatsDashboard />);

    expect(screen.getByText('Total escrows')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('1000')).toBeInTheDocument();
    expect(screen.getByText('450')).toBeInTheDocument();
    expect(screen.getByText('45.0%')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /escrow status breakdown/i })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /funded 10/i })).toBeInTheDocument();
  });

  it('shows loading state', () => {
    useStatsMock.mockReturnValue({ stats: null, error: null, isLoading: true, isValidating: false, mutate: vi.fn() });
    render(<StatsDashboard />);
    expect(screen.getByRole('status')).toHaveTextContent(/loading protocol statistics/i);
  });

  it('shows error state and retries', async () => {
    const mutate = vi.fn();
    useStatsMock.mockReturnValue({ stats: null, error: new Error('Invalid stats payload (data.contracts).'), isLoading: false, isValidating: false, mutate });
    const user = userEvent.setup();

    render(<StatsDashboard />);

    expect(screen.getByRole('alert')).toHaveTextContent('Invalid stats payload (data.contracts).');
    await user.click(screen.getByRole('button', { name: /retry/i }));
    expect(mutate).toHaveBeenCalled();
  });

  it('has no axe violations', async () => {
    useStatsMock.mockReturnValue({ stats, error: null, isLoading: false, isValidating: false, mutate: vi.fn() });
    const { container } = render(<StatsDashboard />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

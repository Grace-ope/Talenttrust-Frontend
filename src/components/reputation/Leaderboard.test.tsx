import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { Leaderboard } from './Leaderboard';
import { ApiError, listReputation } from '@/lib/api';

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
}));

let search = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  usePathname: () => '/freelancers',
  useSearchParams: () => search,
}));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, listReputation: vi.fn() };
});

const listReputationMock = vi.mocked(listReputation);

describe('Leaderboard', () => {
  beforeEach(() => {
    search = new URLSearchParams();
    navigation.replace.mockReset();
    listReputationMock.mockReset();
  });

  it('renders rows from the reputation list', async () => {
    listReputationMock.mockResolvedValue({
      items: [
        { address: 'GAAA', completedContracts: 7, totalRating: 33, averageRating: 4.71 },
        { address: 'GBBB', completedContracts: 3, totalRating: 14, averageRating: 4.66 },
      ],
      nextCursor: null,
    });

    render(<Leaderboard />);

    expect(await screen.findByRole('table', { name: /freelancer leaderboard/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'GAAA' })).toHaveAttribute('href', '/reputation?address=GAAA');
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('4.71')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('syncs sort and minimum completed to the URL', async () => {
    search = new URLSearchParams('sort=completed_desc&minCompleted=2');
    listReputationMock.mockResolvedValue({ items: [], nextCursor: null });
    const user = userEvent.setup();

    render(<Leaderboard />);
    await screen.findByText(/no freelancers match/i);

    expect(listReputationMock).toHaveBeenCalledWith({ sort: 'completed_desc', minCompleted: 2 });

    await user.selectOptions(screen.getByLabelText('Sort'), 'recent_desc');
    expect(navigation.replace).toHaveBeenCalledWith('/freelancers?sort=recent_desc&minCompleted=2', { scroll: false });

    const minInput = screen.getByLabelText('Minimum completed');
    fireEvent.change(minInput, { target: { value: '5' } });
    expect(navigation.replace).toHaveBeenLastCalledWith('/freelancers?sort=completed_desc&minCompleted=5', { scroll: false });
  });

  it('loads more pages and appends without duplicates', async () => {
    listReputationMock
      .mockResolvedValueOnce({
        items: [
          { address: 'GAAA', completedContracts: 7, totalRating: 33, averageRating: 4.71 },
          { address: 'GBBB', completedContracts: 3, totalRating: 14, averageRating: 4.66 },
        ],
        nextCursor: 'cursor-1',
      })
      .mockResolvedValueOnce({
        items: [
          { address: 'GBBB', completedContracts: 3, totalRating: 14, averageRating: 4.66 },
          { address: 'GCCC', completedContracts: 2, totalRating: 9, averageRating: 4.5 },
        ],
        nextCursor: null,
      });
    const user = userEvent.setup();

    render(<Leaderboard />);
    await screen.findByRole('link', { name: 'GBBB' });

    await user.click(screen.getByRole('button', { name: /load more/i }));

    await waitFor(() => expect(listReputationMock).toHaveBeenLastCalledWith({
      sort: 'rating_desc',
      minCompleted: undefined,
      cursor: 'cursor-1',
    }));
    expect(await screen.findByRole('link', { name: 'GCCC' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'GBBB' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('shows an error state for malformed payloads', async () => {
    listReputationMock.mockRejectedValue(new ApiError({ kind: 'schema', message: 'data.items: expected array', userMessage: 'Invalid reputation list (data.items).' }));

    render(<Leaderboard />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid reputation list (data.items).');
  });

  it('has no axe violations', async () => {
    listReputationMock.mockResolvedValue({
      items: [{ address: 'GAAA', completedContracts: 7, totalRating: 33, averageRating: 4.71 }],
      nextCursor: null,
    });

    const { container } = render(<Leaderboard />);
    await screen.findByRole('table', { name: /freelancer leaderboard/i });
    expect(await axe(container)).toHaveNoViolations();
  });
});

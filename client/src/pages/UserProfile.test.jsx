import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import api from '../services/api.js';
import { AuthContext } from '../context/AuthContext.jsx';
import UserProfile from './UserProfile.jsx';

vi.mock('../services/api.js', () => ({ default: { get: vi.fn() } }));
afterEach(cleanup);

describe('UserProfile', () => {
  it('loads and displays the authenticated user profile', async () => {
    const profile = {
      id: 'user-1', name: 'Riley Chen', email: 'riley@example.com',
      createdAt: '2025-02-01T00:00:00.000Z', profilePhotoUrl: null,
    };
    const syncUser = vi.fn();
    api.get.mockResolvedValueOnce({ data: { success: true, user: profile } });
    render(
      <AuthContext.Provider value={{ user: profile, syncUser }}>
        <MemoryRouter><UserProfile /></MemoryRouter>
      </AuthContext.Provider>,
    );

    expect(await screen.findByRole('heading', { name: 'Riley Chen' })).toBeTruthy();
    expect(screen.getAllByText('riley@example.com')).toHaveLength(2);
    expect(screen.getByText('Personal workspace')).toBeTruthy();
    await waitFor(() => expect(syncUser).toHaveBeenCalledWith(profile));
    expect(api.get).toHaveBeenCalledWith('/users/me');
  });
});

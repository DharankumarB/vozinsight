import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext.jsx';
import EditUserProfile from './EditUserProfile.jsx';

afterEach(cleanup);

describe('EditUserProfile', () => {
  it('submits the permitted profile fields and returns to the profile page', async () => {
    const user = { id: 'user-1', name: 'Riley Chen', email: 'riley@example.com', profilePhotoUrl: null };
    const refreshUser = vi.fn().mockResolvedValue(user);
    const updateProfile = vi.fn().mockResolvedValue({ ...user, name: 'Riley Chen Updated' });
    render(
      <AuthContext.Provider value={{ user, refreshUser, updateProfile }}>
        <MemoryRouter initialEntries={['/profile/edit']}>
          <Routes>
            <Route path="/profile/edit" element={<EditUserProfile />} />
            <Route path="/profile" element={<h1>Profile saved</h1>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Riley Chen Updated' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledOnce());
    const formData = updateProfile.mock.calls[0][0];
    expect(formData.get('name')).toBe('Riley Chen Updated');
    expect(formData.get('photo')).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Profile saved' })).toBeTruthy();
  });
});

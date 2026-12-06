import { useEffect, useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { AdminUser } from '@netbounce/shared';
import { PREVIEW_ADMINS } from '../dev/previewFixtures';
import { apiClient } from '../lib/apiClient';

export function UsersPage({
  currentAdminId,
  previewMode = false,
}: {
  currentAdminId: string;
  previewMode?: boolean;
}) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPassword, setEditPassword] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const isPreview = import.meta.env.DEV && previewMode;

  async function load() {
    if (isPreview) {
      setUsers((prev) => (prev.length > 0 ? prev : PREVIEW_ADMINS));
      return;
    }
    try {
      const res = await apiClient.listUsers();
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load administrators');
    }
  }

  useEffect(() => {
    void load();
  }, [previewMode]);

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBanner(null);

    if (import.meta.env.DEV && previewMode) {
      const now = new Date().toISOString();
      const localUser: AdminUser = {
        id: `preview-${crypto.randomUUID()}`,
        auth_user_id: `preview-auth-${crypto.randomUUID()}`,
        name: newName.trim(),
        email: newEmail.trim().toLowerCase(),
        role: 'CONTROL_ADMIN',
        is_active: true,
        emergency_pubkey: null,
        created_at: now,
        updated_at: now,
      };
      setUsers((prev) => [...prev, localUser]);
      setBanner(
        `Preview UI Updated: Added ${localUser.name} (${localUser.email}) locally (not saved to live DB).`
      );
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setShowCreate(false);
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.createUser({
        name: newName.trim(),
        email: newEmail.trim(),
        password: newPassword,
      });
      setBanner(`Created administrator ${res.user.name} (${res.user.email}) in live DB & Auth.`);
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setShowCreate(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setError(null);
    setBanner(null);

    if (import.meta.env.DEV && previewMode) {
      const nextName = editName.trim() || editingUser.name;
      const nextEmail = editEmail.trim().toLowerCase() || editingUser.email;
      setUsers((prev) =>
        prev.map((u) =>
          u.id === editingUser.id
            ? { ...u, name: nextName, email: nextEmail, updated_at: new Date().toISOString() }
            : u
        )
      );
      setBanner(
        `Preview UI Updated: ${nextName} (${nextEmail})${
          editPassword.trim() ? ' & password' : ''
        } updated locally (not saved to live DB).`
      );
      setEditingUser(null);
      setEditPassword('');
      return;
    }

    setSubmitting(true);
    try {
      const payload: { name?: string; email?: string; password?: string } = {};
      if (editName.trim() && editName.trim() !== editingUser.name) {
        payload.name = editName.trim();
      }
      if (editEmail.trim() && editEmail.trim().toLowerCase() !== editingUser.email.toLowerCase()) {
        payload.email = editEmail.trim();
      }
      if (editPassword.trim()) {
        payload.password = editPassword;
      }

      const res = await apiClient.updateUser(editingUser.id, payload);
      setBanner(`Updated ${res.user.name} (${res.user.email}) in live DB & Auth.`);
      setEditingUser(null);
      setEditPassword('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user');
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleStatus(u: AdminUser) {
    setError(null);
    setBanner(null);

    if (import.meta.env.DEV && previewMode) {
      setUsers((prev) =>
        prev.map((item) =>
          item.id === u.id ? { ...item, is_active: !u.is_active } : item
        )
      );
      setBanner(
        `Preview UI Updated: ${u.name} marked ${!u.is_active ? 'Active' : 'Revoked'} locally.`
      );
      return;
    }

    try {
      await apiClient.updateUserStatus(u.id, !u.is_active);
      setBanner(`${u.name} is now ${!u.is_active ? 'Active' : 'Revoked'}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update admin status');
    }
  }

  async function handleDeleteUser(id: string) {
    setError(null);
    setBanner(null);

    if (import.meta.env.DEV && previewMode) {
      setUsers((prev) => prev.filter((u) => u.id !== id));
      setConfirmDeleteId(null);
      setBanner('Preview UI Updated: User removed locally (not deleted from live DB).');
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.deleteUser(id);
      setConfirmDeleteId(null);
      setBanner('Administrator deleted from live DB and Supabase Auth.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-bold text-[#171717] rounded-lg border-2 border-[#171717] bg-[#FFC928] px-3 py-1.5">
          {isPreview ? (
            <>
              Design Preview Mode: UI-only demo (not saved to DB).{' '}
              <a
                href={window.location.pathname}
                className="underline font-extrabold hover:text-[#8050F6]"
              >
                Switch to Live Login
              </a>{' '}
              to save real ID/password updates.
            </>
          ) : (
            'All changes sync directly with Supabase Auth & PostgreSQL.'
          )}
        </p>
        <button
          type="button"
          onClick={() => {
            setShowCreate((v) => !v);
            setEditingUser(null);
          }}
          className="nb-btn inline-flex items-center gap-1.5 rounded-xl bg-[#C8FF3D] px-3.5 py-2 text-xs font-bold text-[#171717]"
        >
          <Plus className="h-4 w-4 stroke-[2.5]" />
          <span>{showCreate ? 'Close Form' : 'Create User'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#FF6B5E] p-3.5 text-sm font-bold text-[#171717]">
          {error}
        </div>
      )}
      {banner && (
        <div className="rounded-xl border-[2.5px] border-[#171717] bg-[#C8FF3D] p-3.5 text-sm font-bold text-[#171717]">
          {banner}
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreateUser}
          className="nb-card rounded-2xl bg-white p-5 space-y-3.5"
        >
          <h3 className="font-display text-sm font-bold text-[#171717]">
            Create New Administrator Account
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase text-[#171717] mb-1">
                Full Name
              </label>
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Process Analyst"
                className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-xs font-medium text-[#171717]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-[#171717] mb-1">
                Login Email (ID)
              </label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="user@netbounceplacement.com"
                className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-xs font-medium text-[#171717]"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-[#171717] mb-1">
              Initial Password (min 10 characters)
            </label>
            <input
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Strong password (min 10 chars)"
              className="w-full rounded-xl border-[2.5px] border-[#171717] bg-[#FFF5E8] px-3 py-2 text-xs font-medium text-[#171717]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="nb-btn rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-[#171717]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="nb-btn rounded-xl bg-[#8050F6] px-4 py-2 text-xs font-bold text-white disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {submitting ? 'Creating...' : 'Create User'}
            </button>
          </div>
        </form>
      )}

      {editingUser && (
        <form
          onSubmit={handleSaveEdit}
          className="nb-card rounded-2xl bg-[#FFF5E8] p-5 space-y-3.5"
        >
          <h3 className="font-display text-sm font-bold text-[#171717]">
            Edit User ID / Password: {editingUser.name}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase text-[#171717] mb-1">
                Name
              </label>
              <input
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-medium text-[#171717]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-[#171717] mb-1">
                Login Email (ID)
              </label>
              <input
                type="email"
                required
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                className="w-full rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-medium text-[#171717]"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-[#171717] mb-1">
              New Password (leave blank to keep existing password)
            </label>
            <input
              type="password"
              minLength={10}
              value={editPassword}
              onChange={(e) => setEditPassword(e.target.value)}
              placeholder="Optional new password (min 10 chars)"
              className="w-full rounded-xl border-[2.5px] border-[#171717] bg-white px-3 py-2 text-xs font-medium text-[#171717]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setEditingUser(null);
                setEditPassword('');
              }}
              className="nb-btn rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-[#171717]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="nb-btn rounded-xl bg-[#C8FF3D] px-4 py-2 text-xs font-bold text-[#171717] disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {submitting ? 'Updating...' : 'Save ID / Password'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {users.map((u) => {
          const isSelf = u.id === currentAdminId;
          return (
            <div key={u.id} className="nb-card rounded-2xl bg-white p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-bold text-[#171717]">{u.name}</h3>
                  <p className="text-xs font-medium text-neutral-600 break-all">{u.email}</p>
                </div>
                <span
                  className={`text-xs font-bold px-2.5 py-0.5 rounded-lg border-2 border-[#171717] shrink-0 ${
                    u.is_active ? 'bg-[#C8FF3D] text-[#171717]' : 'bg-[#FF6B5E] text-[#171717]'
                  }`}
                >
                  {u.is_active ? 'Active' : 'Revoked'}
                </span>
              </div>

              <div className="text-xs font-medium text-[#171717] space-y-1.5 pt-1">
                <div>
                  Role:{' '}
                  <span className="font-mono font-bold bg-[#8050F6] text-white px-2 py-0.5 rounded border border-[#171717]">
                    {u.role}
                  </span>
                </div>
                <div>
                  Emergency Key:{' '}
                  <span className="font-semibold text-neutral-700">
                    {u.emergency_pubkey ? 'Configured (Ed25519)' : 'Not configured'}
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t-2 border-[#171717]/15 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreate(false);
                    setEditingUser(u);
                    setEditName(u.name);
                    setEditEmail(u.email);
                    setEditPassword('');
                  }}
                  className="nb-btn inline-flex items-center gap-1 rounded-xl bg-white px-2.5 py-1.5 text-xs font-bold text-[#171717]"
                >
                  <Pencil className="h-3 w-3" />
                  Edit ID / Pass
                </button>

                <button
                  type="button"
                  disabled={isSelf && u.is_active}
                  onClick={() => void toggleStatus(u)}
                  className="nb-btn rounded-xl bg-[#FFF5E8] px-2.5 py-1.5 text-xs font-bold text-[#171717] disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {u.is_active ? 'Revoke' : 'Restore'}
                </button>

                {confirmDeleteId === u.id ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleDeleteUser(u.id)}
                    className="nb-btn rounded-xl bg-[#FF6B5E] px-2.5 py-1.5 text-xs font-bold text-[#171717] disabled:opacity-45"
                  >
                    Confirm Delete
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSelf}
                    onClick={() => setConfirmDeleteId(u.id)}
                    title={isSelf ? 'Cannot delete own active account' : 'Delete User'}
                    className="nb-btn inline-flex items-center gap-1 rounded-xl bg-[#FF6B5E] px-2.5 py-1.5 text-xs font-bold text-[#171717] disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

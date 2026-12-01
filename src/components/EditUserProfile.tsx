import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { ArrowLeft, UserCircle, Save, Loader, Mail, Shield } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { currentOrgId } from '../lib/manualRecords';
import { useToast } from '../contexts/ToastContext';

interface ProfileRow {
  id: string;
  email: string;
  role: string;
  full_name: string | null;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  job_title?: string | null;
}

// Users created before first/last name existed only have full_name; split it
// so the form starts from the name the app already shows.
function splitFullName(full: string | null): { first: string; last: string } {
  const parts = (full || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: '', last: '' };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

export default function EditUserProfile() {
  const { userId } = useParams<{ userId: string }>();
  const toast = useToast();
  const [user, setUser] = useState<ProfileRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [jobTitle, setJobTitle] = useState('');

  useEffect(() => {
    loadUser();
  }, [userId]);

  const loadUser = async () => {
    if (!userId) return;
    setLoading(true);
    setError('');
    try {
      // Scoped to this organization: admins can read other orgs' profiles via RLS.
      const orgId = await currentOrgId();
      const { data, error } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('id', userId)
        .eq('organization_id', orgId)
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        setError('That user was not found in your organization.');
        return;
      }

      const row = data as ProfileRow;
      setUser(row);
      const fallback = splitFullName(row.full_name);
      const hasSplitName = !!(row.first_name || row.last_name);
      setFirstName(hasSplitName ? row.first_name || '' : fallback.first);
      setLastName(hasSplitName ? row.last_name || '' : fallback.last);
      setPhone(row.phone || '');
      setJobTitle(row.job_title || '');
    } catch (err: any) {
      console.error('Error loading user profile:', err);
      setError(err.message || 'Failed to load user');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!firstName.trim() && !lastName.trim()) {
      toast.error('Enter a first or last name');
      return;
    }

    setSaving(true);
    try {
      // Admin-gated, org-scoped RPC; signed-in users hold no direct UPDATE on
      // these columns. It also sets full_name, the name shown across the app.
      const { error } = await supabase.rpc('admin_update_user_profile', {
        p_user_id: user.id,
        p_first_name: firstName,
        p_last_name: lastName,
        p_phone: phone,
        p_job_title: jobTitle,
      });

      if (error) throw error;
      toast.success('Profile saved');
      await loadUser();
    } catch (err: any) {
      console.error('Error saving user profile:', err);
      toast.error(err.message || 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  const displayName = [firstName.trim(), lastName.trim()].filter(Boolean).join(' ');

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <button
        onClick={() => window.history.back()}
        className="flex items-center gap-2 text-blue-600 hover:text-blue-700 mb-4"
      >
        <ArrowLeft className="w-4 h-4" />
        <span className="font-medium">Back</span>
      </button>

      <div className="flex items-center gap-3 mb-6">
        <UserCircle className="w-8 h-8 text-blue-600" />
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Edit User Profile</h1>
          <p className="text-sm text-gray-600">Update this user's name and basic details</p>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
        </div>
      ) : error || !user ? (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">
          {error || 'User not found'}
        </div>
      ) : (
        <form onSubmit={handleSave} className="bg-white rounded-lg border-2 border-gray-200">
          <div className="p-6 border-b border-gray-200 bg-gray-50 rounded-t-lg">
            <p className="text-lg font-semibold text-gray-900">{displayName || user.email}</p>
            <div className="flex flex-wrap items-center gap-4 mt-1 text-sm text-gray-600">
              <span className="flex items-center gap-1">
                <Mail className="w-4 h-4" />
                {user.email}
              </span>
              <span className="flex items-center gap-1 capitalize">
                <Shield className="w-4 h-4" />
                {user.role}
              </span>
            </div>
          </div>

          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-first-name" className="block text-sm font-medium text-gray-700 mb-2">
                First Name
              </label>
              <input
                id="edit-first-name"
                type="text"
                value={firstName}
                onChange={e => setFirstName(e.target.value)}
                disabled={saving}
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="edit-last-name" className="block text-sm font-medium text-gray-700 mb-2">
                Last Name
              </label>
              <input
                id="edit-last-name"
                type="text"
                value={lastName}
                onChange={e => setLastName(e.target.value)}
                disabled={saving}
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="edit-phone" className="block text-sm font-medium text-gray-700 mb-2">
                Phone
              </label>
              <input
                id="edit-phone"
                type="tel"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                disabled={saving}
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
              />
            </div>
            <div>
              <label htmlFor="edit-job-title" className="block text-sm font-medium text-gray-700 mb-2">
                Job Title
              </label>
              <input
                id="edit-job-title"
                type="text"
                value={jobTitle}
                onChange={e => setJobTitle(e.target.value)}
                disabled={saving}
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-2">Email</label>
              <input
                type="email"
                value={user.email}
                disabled
                className="w-full px-4 py-2 border-2 border-gray-200 rounded-lg bg-gray-100 text-gray-500"
              />
              <p className="text-xs text-gray-500 mt-1">The sign-in email can't be changed here.</p>
            </div>
          </div>

          <div className="p-6 border-t border-gray-200 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
            >
              {saving ? <Loader className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

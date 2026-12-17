'use client';

import { motion } from 'framer-motion';
import { Save, ChevronRight, Bell, Lock, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { authService } from '@/services/api/auth.service';
import { notificationService } from '@/services/api/notification.service';
import { getStagedImageAssetId } from '@/lib/image-url';
import { uploadService } from '@/services/upload.service';
import { NotificationPreferencesDTO } from '@/types/api';
import { ImageUpload } from '@/components/ui';

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.1 },
  },
};

const item = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0 },
};

const notificationPreferenceItems: Array<{
  key: keyof NotificationPreferencesDTO;
  label: string;
}> = [
  { key: 'messages', label: 'Messages' },
  { key: 'tours', label: 'Tours' },
  { key: 'listings', label: 'Housing listings' },
  { key: 'roommates', label: 'Roommates' },
  { key: 'products', label: 'Marketplace products' },
];

export default function SettingsPage() {
  const { user, updateUser } = useAuth();
  const { addToast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [profileData, setProfileData] = useState({
    name: '',
    email: '',
    university: '',
    bio: '',
    profilePicture: '',
  });
  const [persistedProfilePicture, setPersistedProfilePicture] = useState('');
  const [profileUser, setProfileUser] = useState<typeof user>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [notificationPreferences, setNotificationPreferences] =
    useState<NotificationPreferencesDTO | null>(null);
  const [isLoadingPreferences, setIsLoadingPreferences] = useState(true);
  const [isSavingPreferences, setIsSavingPreferences] = useState(false);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);
  if (user && profileUser !== user) {
    setProfileUser(user);
    setProfileData({
      name: user.name,
      email: user.email,
      university: user.university,
      bio: user.bio || '',
      profilePicture: user.profilePicture || '',
    });
    setPersistedProfilePicture(user.profilePicture || '');
  }

  const loadNotificationPreferences = async () => {
    try {
      setNotificationPreferences(await notificationService.getPreferences());
    } catch (error) {
      setPreferencesError(error instanceof Error ? error.message : 'Failed to load preferences');
    } finally {
      setIsLoadingPreferences(false);
    }
  };

  useEffect(() => {
    let active = true;
    notificationService
      .getPreferences()
      .then((preferences) => {
        if (active) setNotificationPreferences(preferences);
      })
      .catch((error: unknown) => {
        if (active)
          setPreferencesError(
            error instanceof Error ? error.message : 'Failed to load preferences'
          );
      })
      .finally(() => {
        if (active) setIsLoadingPreferences(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const retryNotificationPreferences = () => {
    setIsLoadingPreferences(true);
    setPreferencesError(null);
    void loadNotificationPreferences();
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const updated = await authService.updateProfile(
        profileData.name,
        profileData.bio,
        profileData.profilePicture || null
      );
      updateUser(updated);
      setIsEditing(false);
      addToast('Profile updated', 'success');
    } catch (error) {
      addToast(error instanceof Error ? error.message : 'Failed to update profile', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = async () => {
    const stagedImageId = getStagedImageAssetId(
      profileData.profilePicture,
      persistedProfilePicture ? [persistedProfilePicture] : []
    );
    if (stagedImageId) {
      try {
        await uploadService.deleteFile(stagedImageId);
      } catch (error) {
        addToast(
          error instanceof Error ? error.message : 'Failed to remove the uploaded image',
          'error'
        );
        return;
      }
    }

    if (user) {
      setProfileData({
        name: user.name,
        email: user.email,
        university: user.university,
        bio: user.bio || '',
        profilePicture: user.profilePicture || '',
      });
    }
    setIsEditing(false);
  };

  const handleSavePreferences = async () => {
    if (!notificationPreferences) return;
    setIsSavingPreferences(true);
    setPreferencesError(null);
    try {
      setNotificationPreferences(
        await notificationService.updatePreferences(notificationPreferences)
      );
      addToast('Notification preferences updated', 'success');
    } catch (error) {
      setPreferencesError(error instanceof Error ? error.message : 'Failed to update preferences');
      addToast(error instanceof Error ? error.message : 'Failed to update preferences', 'error');
    } finally {
      setIsSavingPreferences(false);
    }
  };

  const sections = [
    {
      title: 'Profile Settings',
      icon: <User size={20} />,
      items: [
        {
          label: 'Profile Picture',
          description: profileData.profilePicture ? 'Profile picture set' : 'No profile picture',
          editable: true,
        },
        {
          label: 'Name',
          description: profileData.name,
          editable: true,
        },
        {
          label: 'Email',
          description: profileData.email,
          editable: true,
        },
        {
          label: 'University',
          description: profileData.university,
          editable: true,
        },
      ],
    },
    {
      title: 'Account Settings',
      icon: <Lock size={20} />,
      items: [
        {
          label: 'Change Password',
          description: 'Update your password',
          action: '→',
        },
        {
          label: 'Two-Factor Authentication',
          description: 'Add an extra layer of security',
          toggle: true,
          defaultValue: false,
        },
        {
          label: 'Delete Account',
          description: 'Permanently delete your account',
          destructive: true,
        },
      ],
    },
  ];

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-8">
      {/* Header */}
      <motion.div variants={item} className="space-y-2">
        <h1 className="text-3xl sm:text-4xl font-bold text-neutral-900">Settings</h1>
        <p className="text-neutral-600">Manage your account and preferences</p>
      </motion.div>

      {/* Settings Sections */}
      {sections.map((section, sectionIdx) => (
        <motion.div key={sectionIdx} variants={item} className="space-y-4">
          {/* Section Header */}
          <div className="flex items-center gap-3 pb-4 border-b-2 border-neutral-200">
            <div className="text-neutral-700">{section.icon}</div>
            <h2 className="text-xl font-bold text-neutral-900">{section.title}</h2>
          </div>

          {/* Settings Items */}
          <div className="space-y-3">
            {section.items.map((settingItem, itemIdx) => (
              <motion.div
                key={itemIdx}
                whileHover={{ x: 4, backgroundColor: '#f9fafb' }}
                className={`p-4 rounded-lg border transition-all ${
                  'destructive' in settingItem && settingItem.destructive
                    ? 'border-red-200 hover:border-red-300'
                    : 'border-neutral-200 hover:border-neutral-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex-1">
                    <h3
                      className={`font-semibold ${
                        'destructive' in settingItem && settingItem.destructive
                          ? 'text-red-600'
                          : 'text-neutral-900'
                      }`}
                    >
                      {settingItem.label}
                    </h3>
                    {typeof settingItem.description === 'string' && (
                      <p className="text-sm text-neutral-600 mt-1">{settingItem.description}</p>
                    )}
                  </div>

                  {/* Action Arrow */}
                  {'action' in settingItem && settingItem.action && (
                    <span className="flex items-center gap-2 text-sm text-neutral-500">
                      Not available <ChevronRight size={18} className="text-neutral-400" />
                    </span>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        </motion.div>
      ))}

      <motion.section variants={item} className="space-y-4">
        <div className="flex items-center gap-3 border-b-2 border-neutral-200 pb-4">
          <Bell size={20} className="text-neutral-700" />
          <div>
            <h2 className="text-xl font-bold text-neutral-900">Notification Preferences</h2>
            <p className="mt-1 text-sm text-neutral-600">
              Choose which in-app alerts you want to receive.
            </p>
          </div>
        </div>
        {preferencesError && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          >
            {preferencesError}
            {!notificationPreferences && (
              <button
                type="button"
                onClick={retryNotificationPreferences}
                className="ml-2 font-semibold underline"
              >
                Retry
              </button>
            )}
          </div>
        )}
        {isLoadingPreferences ? (
          <p role="status" className="text-sm text-neutral-600">
            Loading preferences...
          </p>
        ) : notificationPreferences ? (
          <>
            <div className="space-y-3">
              {notificationPreferenceItems.map(({ key, label }) => (
                <label
                  key={key}
                  className="flex min-h-14 items-center justify-between gap-4 rounded-lg border border-neutral-200 bg-white p-4"
                >
                  <span className="font-medium text-neutral-900">{label}</span>
                  <input
                    type="checkbox"
                    checked={notificationPreferences[key]}
                    onChange={(event) =>
                      setNotificationPreferences((current) =>
                        current ? { ...current, [key]: event.target.checked } : current
                      )
                    }
                    aria-label={`${label} notifications`}
                    className="h-5 w-5 accent-primary-600"
                  />
                </label>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleSavePreferences()}
              disabled={isSavingPreferences}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary-600 px-5 py-2 font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
            >
              <Save size={18} />
              {isSavingPreferences ? 'Saving...' : 'Save notification preferences'}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={retryNotificationPreferences}
            className="min-h-11 rounded-lg border border-neutral-300 px-4 py-2 font-medium text-neutral-700 hover:bg-neutral-50"
          >
            Retry
          </button>
        )}
      </motion.section>

      {/* Profile Edit Section */}
      <motion.div
        variants={item}
        className="bg-primary-50 border border-primary-200 rounded-xl p-6 space-y-4"
      >
        <h2 className="text-lg font-bold text-neutral-900">Edit Profile</h2>
        <p className="text-sm text-neutral-600">
          Name, bio, and profile picture URL can be updated. Email, university, password changes,
          and account deletion are not supported here.
        </p>

        {isEditing ? (
          <div className="space-y-4">
            <ImageUpload
              label="Profile picture"
              purpose="avatar"
              maxImages={1}
              persistedImages={persistedProfilePicture ? [persistedProfilePicture] : []}
              value={profileData.profilePicture ? [profileData.profilePicture] : []}
              onChange={(images) =>
                setProfileData((current) => ({
                  ...current,
                  profilePicture: images[0] ?? '',
                }))
              }
            />
            {[
              { label: 'Full Name', key: 'name' },
              { label: 'Email', key: 'email', type: 'email' },
              { label: 'University', key: 'university' },
              { label: 'Profile Picture URL (optional)', key: 'profilePicture', type: 'url' },
              { label: 'Bio', key: 'bio', type: 'textarea' },
            ].map((field) => (
              <div key={field.key}>
                <label className="block text-sm font-medium text-neutral-900 mb-2">
                  {field.label}
                </label>
                {field.type === 'textarea' ? (
                  <textarea
                    value={profileData[field.key as keyof typeof profileData]}
                    onChange={(e) =>
                      setProfileData({
                        ...profileData,
                        [field.key]: e.target.value,
                      })
                    }
                    className="w-full px-4 py-2 border border-neutral-200 rounded-lg focus:outline-none focus:border-primary-400 resize-none"
                    rows={3}
                  />
                ) : (
                  <input
                    type={field.type || 'text'}
                    readOnly={field.key === 'email' || field.key === 'university'}
                    placeholder={
                      field.key === 'profilePicture' ? 'https://example.com/photo.jpg' : undefined
                    }
                    value={profileData[field.key as keyof typeof profileData]}
                    onChange={(e) =>
                      setProfileData({
                        ...profileData,
                        [field.key]: e.target.value,
                      })
                    }
                    className="w-full px-4 py-2 border border-neutral-200 rounded-lg focus:outline-none focus:border-primary-400"
                  />
                )}
              </div>
            ))}

            <div className="flex gap-3 pt-4">
              <motion.button
                whileHover={{ scale: 1.05 }}
                onClick={handleSave}
                disabled={isSaving}
                className="flex items-center gap-2 px-6 py-2.5 bg-primary-600 text-white font-semibold rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-all"
              >
                <Save size={18} />
                {isSaving ? 'Saving...' : 'Save Changes'}
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.05 }}
                onClick={() => void handleCancel()}
                className="px-6 py-2.5 border border-neutral-300 text-neutral-700 font-semibold rounded-lg hover:bg-neutral-50 transition-all"
              >
                Cancel
              </motion.button>
            </div>
          </div>
        ) : (
          <motion.button
            whileHover={{ scale: 1.02 }}
            onClick={() => setIsEditing(true)}
            className="w-full px-6 py-3 bg-primary-600 text-white font-semibold rounded-lg hover:bg-primary-700 transition-all"
          >
            Edit Profile
          </motion.button>
        )}
      </motion.div>

      {/* Danger Zone */}
      <motion.div
        variants={item}
        className="bg-red-50 border border-red-200 rounded-xl p-6 space-y-4"
      >
        <h2 className="text-lg font-bold text-red-900">Danger Zone</h2>
        <p className="text-sm text-red-700">
          These actions are irreversible. Please proceed with caution.
        </p>
        <button
          type="button"
          disabled
          className="w-full cursor-not-allowed rounded-lg bg-neutral-300 px-6 py-3 font-semibold text-neutral-600"
        >
          Account deletion unavailable
        </button>
      </motion.div>
    </motion.div>
  );
}

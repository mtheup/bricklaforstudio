import { useState, useEffect } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { Avatar, DEFAULT_GUEST_AVATAR, UserProfile } from '../types';
import { resolveAvatar, ResolvedAvatar } from '../services/assetService';

// Centralized real-time user profile cache & subscription manager by UID
const userProfileCache = new Map<string, UserProfile | null>();
const userProfileSubscribers = new Map<string, Set<(profile: UserProfile | null) => void>>();
const userProfileUnsubs = new Map<string, () => void>();

export function isResolvableUserId(userId?: string | null): userId is string {
  if (!userId) return false;
  const trimmed = userId.trim();
  if (!trimmed) return false;
  if (trimmed === 'SYSTEM' || trimmed === 'system') return false;
  if (trimmed.startsWith('guest_')) return false;
  return true;
}

export function subscribeToUserProfile(
  userId: string,
  callback: (profile: UserProfile | null) => void
): () => void {
  if (!isResolvableUserId(userId)) {
    callback(null);
    return () => {};
  }

  let subs = userProfileSubscribers.get(userId);
  if (!subs) {
    subs = new Set();
    userProfileSubscribers.set(userId, subs);
  }
  subs.add(callback);

  if (userProfileCache.has(userId)) {
    callback(userProfileCache.get(userId) ?? null);
  }

  if (!userProfileUnsubs.has(userId)) {
    const unsub = onSnapshot(
      doc(db, 'users', userId),
      (snap) => {
        const data = snap.exists()
          ? ({ uid: snap.id, ...snap.data() } as UserProfile)
          : null;
        userProfileCache.set(userId, data);
        const currentSubs = userProfileSubscribers.get(userId);
        if (currentSubs) {
          currentSubs.forEach((cb) => cb(data));
        }
      },
      (err) => {
        console.error(`Error listening to user profile (${userId}):`, err);
      }
    );
    userProfileUnsubs.set(userId, unsub);
  }

  return () => {
    const currentSubs = userProfileSubscribers.get(userId);
    if (currentSubs) {
      currentSubs.delete(callback);
      if (currentSubs.size === 0) {
        userProfileSubscribers.delete(userId);
        const unsub = userProfileUnsubs.get(userId);
        if (unsub) {
          unsub();
          userProfileUnsubs.delete(userId);
        }
      }
    }
  };
}

export function useUserProfile(userId?: string | null): UserProfile | null {
  const [profile, setProfile] = useState<UserProfile | null>(() => {
    if (isResolvableUserId(userId) && userProfileCache.has(userId)) {
      return userProfileCache.get(userId) ?? null;
    }
    return null;
  });

  useEffect(() => {
    if (!isResolvableUserId(userId)) {
      setProfile(null);
      return;
    }
    if (userProfileCache.has(userId)) {
      setProfile(userProfileCache.get(userId) ?? null);
    }
    return subscribeToUserProfile(userId, (updated) => {
      setProfile(updated);
    });
  }, [userId]);

  return profile;
}

function hasUnresolvedAssetIds(av?: Avatar | null): boolean {
  if (!av) return false;
  if (Array.isArray(av.wornHats) && av.wornHats.some(h => typeof h === 'string' && h && h !== 'none')) return true;
  const singleHat = av.hat || av.hatId;
  if (singleHat && singleHat !== 'none') return true;
  if (av.tshirt || av.tshirtId) return true;
  if (av.shirtV2 || av.shirtV2Id) return true;
  if (av.shirt || av.shirtId) return true;
  if (av.face || av.faceId) return true;
  return false;
}

function buildInitialResolvedAvatar(effectiveAvatar?: Avatar | null): ResolvedAvatar {
  const initialHats = [];
  if (effectiveAvatar?.hatModelUrl || (effectiveAvatar?.hatModel && effectiveAvatar.hatModel.length > 0)) {
    initialHats.push({
      id: 'custom_direct_hat',
      name: 'Direct Hat',
      imageUrl: '',
      modelUrl: effectiveAvatar.hatModelUrl || null,
      modelData: effectiveAvatar.hatModel || null,
      modelScale: effectiveAvatar.hatModelScale || [1, 1, 1],
      modelOffset: effectiveAvatar.hatModelOffset || [0, 0, 0],
      modelRotation: effectiveAvatar.hatModelRotation || [0, 0, 0]
    });
  }

  const currentAvatar = effectiveAvatar || DEFAULT_GUEST_AVATAR;

  return {
    headColor: currentAvatar.headColor || '#FFFFFF',
    torsoColor: currentAvatar.torsoColor || '#1B1B1B',
    legsColor: currentAvatar.legsColor || '#F59E0B',
    leftArmColor: currentAvatar.leftArmColor || currentAvatar.headColor || '#FFFFFF',
    rightArmColor: currentAvatar.rightArmColor || currentAvatar.headColor || '#FFFFFF',
    leftLegColor: currentAvatar.leftLegColor || currentAvatar.legsColor || '#F97316',
    rightLegColor: currentAvatar.rightLegColor || currentAvatar.legsColor || '#F97316',
    wornHats: initialHats,
    shirtUrl: currentAvatar.shirtUrl || '',
    tshirtUrl: currentAvatar.tshirtUrl || '',
    shirtV2Url: currentAvatar.shirtV2Url || '',
    faceUrl: currentAvatar.faceUrl || 'https://res.cloudinary.com/dpa0gyvup/image/upload/v1781719806/b4bth9zxlwbfm9cj9tu7.png'
  };
}

export function useResolvedAvatarState(
  avatar: Avatar | null | undefined,
  userId?: string | null
): { resolved: ResolvedAvatar; isReady: boolean } {
  const userProfile = useUserProfile(userId);
  const effectiveAvatar = userProfile?.avatar || avatar;

  const avatarSignature = [
    userId || '',
    effectiveAvatar?.hat || '',
    effectiveAvatar?.hatId || '',
    effectiveAvatar?.shirt || '',
    effectiveAvatar?.shirtId || '',
    effectiveAvatar?.shirtUrl || '',
    effectiveAvatar?.tshirt || '',
    effectiveAvatar?.tshirtId || '',
    effectiveAvatar?.tshirtUrl || '',
    effectiveAvatar?.shirtV2 || '',
    effectiveAvatar?.shirtV2Id || '',
    effectiveAvatar?.shirtV2Url || '',
    effectiveAvatar?.face || '',
    effectiveAvatar?.faceId || '',
    effectiveAvatar?.faceUrl || '',
    effectiveAvatar?.headColor || '',
    effectiveAvatar?.torsoColor || '',
    effectiveAvatar?.legsColor || '',
    effectiveAvatar?.leftArmColor || '',
    effectiveAvatar?.rightArmColor || '',
    effectiveAvatar?.leftLegColor || '',
    effectiveAvatar?.rightLegColor || '',
    effectiveAvatar?.hatModelUrl || '',
    JSON.stringify(effectiveAvatar?.hatModel || []),
    JSON.stringify(effectiveAvatar?.hatModelScale || []),
    JSON.stringify(effectiveAvatar?.hatModelOffset || []),
    JSON.stringify(effectiveAvatar?.hatModelRotation || []),
    JSON.stringify(effectiveAvatar?.wornHats || [])
  ].join('|');

  const [resolved, setResolved] = useState<ResolvedAvatar>(() => buildInitialResolvedAvatar(effectiveAvatar));
  const [resolvedSignature, setResolvedSignature] = useState<string>(() => {
    const waitingForUser = isResolvableUserId(userId) && !userProfile && !avatar;
    const needsAsyncIds = hasUnresolvedAssetIds(effectiveAvatar);
    return (!waitingForUser && !needsAsyncIds) ? avatarSignature : '';
  });

  useEffect(() => {
    let active = true;
    const waitingForUser = isResolvableUserId(userId) && !userProfile && !userProfileCache.has(userId) && !avatar;
    if (waitingForUser) {
      return () => { active = false; };
    }
    resolveAvatar(effectiveAvatar).then(res => {
      if (active) {
        setResolved(res);
        setResolvedSignature(avatarSignature);
      }
    });
    return () => {
      active = false;
    };
  }, [avatarSignature, userProfile]);

  const waitingForUser = isResolvableUserId(userId) && !userProfile && !userProfileCache.has(userId) && !avatar;
  const needsAsyncIds = hasUnresolvedAssetIds(effectiveAvatar);
  const isReady = !waitingForUser && (!needsAsyncIds || resolvedSignature === avatarSignature);

  return {
    resolved: (!needsAsyncIds && resolvedSignature !== avatarSignature)
      ? buildInitialResolvedAvatar(effectiveAvatar)
      : resolved,
    isReady
  };
}

export function useResolvedAvatar(
  avatar: Avatar | null | undefined,
  userId?: string | null
): ResolvedAvatar {
  return useResolvedAvatarState(avatar, userId).resolved;
}

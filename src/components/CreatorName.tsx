import { useUserProfile } from '../hooks/useResolvedAvatar';

interface CreatorNameProps {
  userId: string;
  fallback: string;
}

export function CreatorName({ userId, fallback }: CreatorNameProps) {
  const profile = useUserProfile(userId);

  if (!userId) return <>{fallback}</>;
  if (userId === 'SYSTEM') return <>SYSTEM</>;

  return <>{profile?.displayName || fallback}</>;
}

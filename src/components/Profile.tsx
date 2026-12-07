import { useState, useEffect } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { doc, getDoc, collection, query, where, getDocs, limit, updateDoc, arrayRemove, arrayUnion, addDoc, serverTimestamp, getCountFromServer, collectionGroup } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { UserProfile, Game } from '../types';
import { Avatar3D } from './Avatar3D';
import { CreatorName } from './CreatorName';
import { useLanguage } from '../contexts/LanguageContext';
import { getGameThumbnail, filterBadWords } from '../utils';

export function ProfilePage() {
  const { id: paramId } = useParams<{ id: string }>();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith('/m/');
  const routePrefix = isMobileRoute ? '/m' : '';
  const id = paramId || auth.currentUser?.uid;
  const { language } = useLanguage();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [activePlaces, setActivePlaces] = useState<Game[]>([]);
  const [friendsProfiles, setFriendsProfiles] = useState<UserProfile[]>([]);
  const [favoriteGames, setFavoriteGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedPlaceId, setExpandedPlaceId] = useState<string | null>(null);
  const [editingBio, setEditingBio] = useState(false);
  const [bioText, setBioText] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    const fetchProfileData = async () => {
      if (!id) return;
      setLoading(true);
      setEditingBio(false);
      try {
        let userDocSnap: any = null;
        const isNumeric = /^\d+$/.test(id);

        if (isNumeric) {
          const q = query(collection(db, 'users'), where('sequentialId', '==', parseInt(id, 10)), limit(1));
          const snap = await getDocs(q);
          if (!snap.empty) {
            userDocSnap = snap.docs[0];
          }
        }

        if (!userDocSnap) {
          const docRef = doc(db, 'users', id);
          const docSnap = await getDoc(docRef);
          if (docSnap.exists()) {
            userDocSnap = docSnap;
          }
        }

        if (userDocSnap && userDocSnap.exists()) {
          const data = userDocSnap.data() as UserProfile;
          const currentUid = userDocSnap.id;
          setProfile({ ...data, uid: currentUid });
          setBioText(data.bio || '');

          if (!isNumeric && data.sequentialId) {
            navigate(`${routePrefix}/user/${data.sequentialId}`, { replace: true });
          }

          // Fetch Active Places using original UID
          const gamesQ = query(collection(db, 'games'), where('creatorId', '==', currentUid), limit(10));
          const gamesSnap = await getDocs(gamesQ);
          const games = gamesSnap.docs.map(d => ({ id: d.id, ...d.data() } as Game));
          setActivePlaces(games);
          if (games.length > 0) setExpandedPlaceId(games[0].id);

          // Fetch Friends
          const friendsList = data.friends || [];
          const friendResults: UserProfile[] = [];
          for (const fid of friendsList.slice(0, 8)) {
            const fdoc = await getDoc(doc(db, 'users', fid));
            if (fdoc.exists()) friendResults.push({ uid: fdoc.id, ...fdoc.data() } as UserProfile);
          }
          setFriendsProfiles(friendResults);

          // Fetch Favorites
          const favIds = data.favorites || [];
          const favResults: Game[] = [];
          for (const fid of favIds.slice(0, 4)) {
            const fgame = await getDoc(doc(db, 'games', fid));
            if (fgame.exists()) favResults.push({ id: fgame.id, ...fgame.data() } as Game);
          }
          setFavoriteGames(favResults);
          
          // Fetch Real Post Count
          let postCount = 0;
          try {
             const threadsQ = query(collection(db, 'threads'), where('authorId', '==', currentUid));
             const threadsCount = await getCountFromServer(threadsQ);
             postCount += threadsCount.data().count;
             
             try {
               const repliesQ = query(collectionGroup(db, 'replies'), where('authorId', '==', currentUid));
               const repliesCount = await getCountFromServer(repliesQ);
               postCount += repliesCount.data().count;
             } catch(e) {}
          } catch(e) {}
          
          setProfile(prev => prev ? { ...prev, forumPostCount: postCount } : prev);
        }
      } catch (error) {
        console.error("Error fetching profile:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchProfileData();
  }, [id, navigate]);

  const canFriend = auth.currentUser && auth.currentUser.uid !== id && auth.currentUser.uid !== profile?.uid;
  const isAlreadyFriend = canFriend && profile?.friends?.includes(auth.currentUser.uid);
  const isRequestSent = canFriend && profile?.friendRequests?.includes(auth.currentUser.uid);

  const handleReportUser = async () => {
    if (!profile) return;
    if (!auth.currentUser) {
      alert(language === 'pt' ? 'Faça login para denunciar um usuário.' : 'Please log in to report a user.');
      return;
    }
    const promptFn = (window as any).customPrompt || window.prompt;
    const reason = await promptFn(
      language === 'pt' 
        ? `Qual o motivo da denúncia para ${profile.displayName}?` 
        : `What is the reason for reporting ${profile.displayName}?`
    );
    if (!reason || !reason.trim()) return;

    try {
      await addDoc(collection(db, 'reports'), {
        targetType: 'player',
        targetId: profile.uid,
        targetName: profile.displayName || '',
        category: 'Inappropriate Content / Behavior',
        details: reason.trim(),
        reporterId: auth.currentUser.uid,
        reporterName: auth.currentUser.displayName || 'User',
        createdAt: serverTimestamp(),
        status: 'pending'
      });
      alert(language === 'pt' ? 'Denúncia enviada com sucesso aos moderadores.' : 'Report submitted successfully to moderators.');
    } catch (err: any) {
      alert(language === 'pt' ? 'Falha ao enviar denúncia: ' + err.message : 'Failed to submit report: ' + err.message);
    }
  };

  const handleFriendAction = async () => {
    if (!profile) return;
    if (!auth.currentUser) {
      alert(language === 'pt' ? 'Por favor, entre em sua conta primeiro!' : 'Please log in first!');
      return;
    }
    if (auth.currentUser.uid === profile.uid || auth.currentUser.uid === id) {
      alert(language === 'pt' ? 'Você não pode adicionar a si mesmo.' : 'You cannot friend yourself.');
      return;
    }
    try {
      if (isAlreadyFriend) {
        // Unfriend logic
        const q = await (window as any).customConfirm(language === 'pt' ? 'Tem certeza que deseja remover este usuário dos amigos?' : 'Are you sure you want to unfriend this user?');
        if (!q) return;

        // Remove from current user
        await updateDoc(doc(db, 'users', auth.currentUser.uid), {
          friends: arrayRemove(profile.uid)
        });
        // Remove from profile user
        await updateDoc(doc(db, 'users', profile.uid), {
          friends: arrayRemove(auth.currentUser.uid)
        });

        alert(language === 'pt' ? 'Amigo removido.' : 'Unfriended successfully.');
        setProfile({ ...profile, friends: profile.friends?.filter(f => f !== auth.currentUser!.uid) });
      } else if (isRequestSent) {
        alert(language === 'pt' ? 'Solicitação de amizade já enviada!' : 'Friend request already sent!');
      } else {
        // Send request logic
        await updateDoc(doc(db, 'users', profile.uid), {
          friendRequests: arrayUnion(auth.currentUser.uid)
        });
        alert(language === 'pt' ? 'Solicitação de amizade enviada!' : 'Friend request sent!');
        setProfile({ ...profile, friendRequests: [...(profile.friendRequests || []), auth.currentUser.uid] });
      }
    } catch (e: any) {
      alert("Error: " + e.message);
    }
  };

  if (loading) return <div className="p-10 text-center font-bold text-gray-500 italic">{language === 'pt' ? 'Carregando Perfil...' : 'Loading Profile...'}</div>;
  if (!profile) return <div className="p-10 text-center font-bold text-red-500 italic">{language === 'pt' ? 'Perfil não encontrado.' : 'Profile not found.'}</div>;

  const isOnline = profile.lastActive && (Date.now() - profile.lastActive < 300000); // 5 mins
  const status = isOnline ? (profile.status || 'website') : 'offline';
  
  const statusConfig = {
    offline: { label: '[ Offline ]', color: 'text-gray-400', dot: false },
    website: { label: language === 'pt' ? '[ Online: Website ]' : '[ Online: Website ]', color: 'text-green-600', dot: true },
    ingame: { label: language === 'pt' ? '[ Online: No Jogo ]' : '[ Online: In Game ]', color: 'text-[#0066ff]', dot: true }
  };
  
  const currentStatus = statusConfig[status as keyof typeof statusConfig] || statusConfig.offline;

  return (
    <div className={`max-w-6xl mx-auto space-y-4 select-none ${isMobileRoute ? '' : 'scale-95 origin-top'} mb-20 animate-fade-in`}>
      <div className="grid grid-cols-12 gap-4">
        
        {/* Left Column */}
        <div className="col-span-12 md:col-span-4 space-y-4">
          
          {/* User's Profile Card with unclipped slanted header exactly style-matched to Catalog */}
          <div className="space-y-0.5">
            <div className="bg-[#444444] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase relative"
                 style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
              {language === 'pt' ? `Perfil de ${profile.displayName}` : `${profile.displayName}'s Profile`}
            </div>
            <div className="border border-gray-400 bg-[#eeeeee] shadow-[1px_1px_0_white_inset] p-6 flex flex-col items-center">
              <div className={`text-[11px] font-bold mb-1 flex items-center gap-1 ${currentStatus.color}`}>
                {currentStatus.dot && <span className={`w-1.5 h-1.5 rounded-full ${status === 'ingame' ? 'bg-[#0066ff]' : 'bg-green-600'}`} />}
                {currentStatus.label}
              </div>
              <div 
                className="text-[10px] text-blue-600 underline cursor-pointer mb-3 truncate w-full text-center font-mono"
                onClick={() => {
                  const url = `brickla.top/user/${profile.sequentialId || profile.uid}`;
                  navigator.clipboard.writeText(url);
                  alert(language === 'pt' ? 'Link copiado para a área de transferência!' : 'Link copied to clipboard!');
                }}
              >
                brickla.top/user/{profile.sequentialId || profile.uid}
              </div>
              
              <div className="w-56 h-56 mb-6 flex items-center justify-center relative">
                <Avatar3D userId={profile.uid} avatar={profile.avatar} role={profile.role || (profile.isAdmin ? 'co' : undefined)} zoomOut={true} isInteractive={false} />
              </div>

              {(!auth.currentUser || auth.currentUser.uid !== profile.uid) && (
                <div className="flex flex-col items-center gap-2">
                  <button 
                    onClick={handleFriendAction}
                    className="bg-[#cccccc] border border-gray-600 px-4 py-1 text-[10px] font-bold shadow-[1px_1px_0_white_inset,1px_1px_0_rgba(0,0,0,0.3)] hover:bg-[#dddddd] active:translate-y-px"
                  >
                    {isAlreadyFriend ? (language === 'pt' ? 'Remover dos Amigos' : 'Unfriend') : isRequestSent ? (language === 'pt' ? 'Solicitação Pendente' : 'Request Pending') : (language === 'pt' ? 'Adicionar Amigo' : 'Send Friend request')}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Brickla Badges Tab */}
          <div>
            <div className="flex items-end">
              <div className="px-6 py-0.5 text-[10px] font-bold border-t border-l border-r border-gray-400 bg-[#eeeeee] rounded-t-lg transition-colors z-10"
                   style={{ clipPath: 'polygon(10% 0%, 90% 0%, 100% 100%, 0% 100%)' }}>
                {language === 'pt' ? 'Conquistas Brickla' : 'Brickla Badges'}
              </div>
            </div>
            <div className="border border-gray-400 p-6 bg-white min-h-[100px] -mt-px flex items-center justify-center">
              <span className="text-[10px] text-gray-400 italic">
                {language === 'pt' ? 'Nenhuma condecoração obtida ainda.' : 'No badges earned yet.'}
              </span>
            </div>
          </div>

          {/* Statistics Tab */}
          <div>
            <div className="flex items-end">
              <div className="px-6 py-0.5 text-[10px] font-bold border-t border-l border-r border-gray-400 bg-[#eeeeee] rounded-t-lg z-10"
                   style={{ clipPath: 'polygon(10% 0%, 90% 0%, 100% 100%, 0% 100%)' }}>
                {language === 'pt' ? 'Estatísticas' : 'Statistics'}
              </div>
            </div>
            <div className="border border-gray-400 p-6 bg-white -mt-px">
              <div className="space-y-2 text-[11px]">
                <div className="flex justify-center gap-2">
                  <span className="text-gray-500 w-24 text-right">{language === 'pt' ? 'Amigos:' : 'Friends:'}</span>
                  <span className="font-bold underline text-blue-600 cursor-pointer">{profile.friends?.length || 0}</span>
                </div>
                <div className="flex justify-center gap-2">
                  <span className="text-gray-500 w-24 text-right">{language === 'pt' ? 'Posts no Fórum:' : 'Forum Posts:'}</span>
                  <span className="font-bold underline text-blue-600 cursor-pointer">{profile.forumPostCount || 0}</span>
                </div>
                <div className="flex justify-center gap-2">
                  <span className="text-gray-500 w-24 text-right">{language === 'pt' ? 'Visitas aos Mapas:' : 'Place visits:'}</span>
                  <span className="font-bold">{activePlaces.reduce((sum, g) => sum + (g.visits || 0), 0)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Info Tab */}
          <div>
             <div className="flex items-end">
              <div className="px-10 py-0.5 text-[10px] font-bold border-t border-l border-r border-gray-400 bg-[#eeeeee] rounded-t-lg z-10"
                   style={{ clipPath: 'polygon(10% 0%, 90% 0%, 100% 100%, 0% 100%)' }}>
                {language === 'pt' ? 'Informações' : 'Info'}
              </div>
            </div>
            <div className="border border-gray-400 p-6 bg-white -mt-px text-[11px]">
              <div className="flex justify-between items-center mb-2">
                <span className="font-bold text-gray-800">{language === 'pt' ? 'Biografia:' : 'Bio:'}</span>
                {auth.currentUser?.uid === profile.uid && (
                  <button 
                    onClick={() => {
                      if (editingBio) {
                        setBioText(profile.bio || '');
                        setEditingBio(false);
                      } else {
                        setEditingBio(true);
                      }
                    }}
                    className="text-blue-600 font-bold hover:underline"
                  >
                    {editingBio 
                      ? (language === 'pt' ? "[ Cancelar ]" : "[ Cancel ]") 
                      : (language === 'pt' ? "[ Editar Bio ]" : "[ Edit Bio ]")}
                  </button>
                )}
              </div>

              {editingBio ? (
                <div className="space-y-2 mb-6">
                  <textarea
                    value={bioText}
                    onChange={(e) => setBioText(e.target.value)}
                    className="w-full border border-gray-400 p-2 text-xs font-sans min-h-[100px] bg-white text-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400 rounded shadow-inner"
                    placeholder={language === 'pt' ? "Diga a outros jogadores um pouco sobre você..." : "Tell other players about yourself..."}
                    maxLength={1000}
                  />
                  <div className="flex justify-end">
                    <button
                      onClick={async () => {
                        try {
                          const cleanBio = filterBadWords(bioText);
                          const docRef = doc(db, 'users', profile.uid);
                          await updateDoc(docRef, { bio: cleanBio });
                          setProfile({ ...profile, bio: cleanBio });
                          setBioText(cleanBio);
                          setEditingBio(false);
                        } catch (err: any) {
                          alert((language === 'pt' ? "Falha ao salvar biografia: " : "Failed to update bio: ") + err.message);
                        }
                      }}
                      className="bg-[#28b43f] text-white px-3 py-1 font-bold text-[10px] rounded hover:brightness-105"
                    >
                      {language === 'pt' ? 'Salvar Biografia' : 'Save Bio'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-gray-700 leading-normal mb-6 min-h-[80px] whitespace-pre-wrap font-sans">
                  {profile.bio ? filterBadWords(profile.bio) : (language === 'pt' ? "Nenhuma biografia fornecida." : "No biography provided.")}
                </div>
              )}

              <div className="text-gray-500 border-t border-gray-100 pt-4">
                {language === 'pt' ? 'Membro desde: ' : 'Member since: '} {new Date(profile.createdAt).toLocaleDateString()}
                <br />
                <span 
                  onClick={handleReportUser}
                  className="text-blue-600 underline cursor-pointer mt-1 inline-block hover:text-blue-800"
                >
                  ({language === 'pt' ? 'Denunciar' : 'Report'})
                </span>
              </div>
            </div>
          </div>

        </div>

        {/* Right Column */}
        <div className="col-span-12 md:col-span-8 space-y-4">
          
          {/* Active Places styled with unclipped slanted header exactly style-matched to Catalog */}
          <div className="space-y-0.5">
             <div className="bg-[#444444] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase relative"
                  style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
               {language === 'pt' ? 'Mapas' : 'Active Places'}
             </div>
             <div className="border border-gray-400 bg-white p-2 space-y-1">
               {activePlaces.length === 0 && (
                 <div className="p-20 text-center text-xs text-gray-400 italic">
                   {language === 'pt' ? 'Este usuário não possui mapas ativos.' : 'This user has no active places.'}
                 </div>
               )}
               {activePlaces.map(game => {
                 const isExpanded = expandedPlaceId === game.id;
                 return (
                   <div key={game.id} className="border border-gray-500">
                     <div 
                      className="bg-[#666666] text-white px-2 py-0.5 text-[11px] font-bold border-b-2 border-[#444444] cursor-pointer hover:brightness-110 flex justify-between items-center"
                      onClick={() => setExpandedPlaceId(isExpanded ? null : game.id)}
                     >
                       <span>{game.title}</span>
                       <span className="text-[8px] transform transition-transform" style={{ rotate: isExpanded ? '90deg' : '0deg' }}>▶</span>
                     </div>
                     {isExpanded && (
                       <div className="p-6 flex flex-col items-center">
                           <button
                             onClick={() => navigate(`${routePrefix}/games/${game.sequentialId || game.id}`)}
                             className="hover:brightness-110 active:scale-95 transition-all mb-6 h-16 flex justify-center"
                           >
                             <img 
                               src="https://res.cloudinary.com/dpa0gyvup/image/upload/v1786582325/Play_mro7bq.png" 
                               alt="Play" 
                               className="h-full w-auto object-contain" 
                             />
                           </button>
                          <div className="text-[10px] text-gray-500 font-bold mb-4">
                            {language === 'pt' 
                              ? `Visitado ${game.visits || 0} vezes (${game.weeklyVisits || 0} na última semana)` 
                              : `Visited ${game.visits || 0} times (${game.weeklyVisits || 0} last week)`}
                          </div>
                          <div className="w-full max-w-xl aspect-video bg-gray-50 border border-gray-400 relative overflow-hidden group">
                            <img 
                               src={getGameThumbnail(game.thumbnail, game.sequentialId || game.id)} 
                               className="w-full h-full object-cover transition-transform group-hover:scale-105" 
                               referrerPolicy="no-referrer"
                            />
                          </div>
                          <div className="w-full max-w-xl mt-4 p-4 bg-[#f8f8f8] border border-gray-300 text-[11px] text-gray-700 min-h-[60px] shadow-[1px_1px_0_white_inset]">
                            {game.description && game.description.trim() ? game.description : "No description"}
                          </div>
                       </div>
                     )}
                   </div>
                 );
               })}
             </div>
          </div>

          {/* User's Friends Tab */}
          <div>
             <div className="flex items-end">
              <div className="px-6 py-0.5 text-[10px] font-bold border-t border-l border-r border-gray-400 bg-[#eeeeee] rounded-t-lg z-10"
                   style={{ clipPath: 'polygon(10% 0%, 90% 0%, 100% 100%, 0% 100%)' }}>
                {language === 'pt' 
                  ? `Amigos de ${profile.displayName}` 
                  : `${profile.displayName}'s Friends`} (<span className="text-blue-600 underline cursor-pointer" onClick={() => navigate(`${routePrefix}/people`)}>{language === 'pt' ? `Ver todos os ${profile.friends?.length || 0}` : `See all ${profile.friends?.length || 0}`}</span>)
              </div>
            </div>
            <div className="border border-gray-400 p-6 bg-white grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-6 min-h-[180px] -mt-px">
              {friendsProfiles.map(friend => {
                const friendOnline = friend.lastActive ? (Date.now() - friend.lastActive < 300000) : false;
                const friendStatus = friendOnline ? (friend.status || 'website') : 'offline';
                return (
                  <div 
                    key={friend.uid} 
                    className="flex flex-col items-center cursor-pointer group"
                    onClick={() => navigate(`${routePrefix}/user/${friend.sequentialId || friend.uid}`)}
                  >
                    <div className="w-24 h-24 bg-white border border-gray-300 p-0.5 relative group-hover:border-blue-400 shadow-sm overflow-hidden">
                      <Avatar3D userId={friend.uid} avatar={friend.avatar} role={friend.role || (friend.isAdmin ? 'co' : undefined)} />
                      <div className={`absolute top-1 right-1 w-2.5 h-2.5 rounded-full border-2 border-white shadow-sm transition-colors ${
                        friendStatus === 'ingame' ? 'bg-[#0066ff]' : friendStatus === 'website' ? 'bg-green-500' : 'bg-gray-300'
                      }`} title={friendStatus === 'ingame' ? (language === 'pt' ? 'Membro jogando' : 'Online: In Game') : friendStatus === 'website' ? (language === 'pt' ? 'Online no site' : 'Online: Website') : (language === 'pt' ? 'Offline' : 'Offline')} />
                    </div>
                    <span className="text-[11px] font-bold text-blue-600 underline mt-2 group-hover:text-blue-800 truncate w-full text-center font-sans">
                      {friend.displayName}
                    </span>
                  </div>
                );
              })}
              {friendsProfiles.length === 0 && (
                <div className="col-span-full py-16 text-center text-xs text-gray-400 italic">
                  {language === 'pt' ? 'Este usuário ainda não tem amigos.' : 'This user has no friends yet.'}
                </div>
              )}
            </div>
          </div>

          {/* Favorites Tab */}
          <div>
             <div className="flex items-end">
              <div className="px-10 py-0.5 text-[10px] font-bold border-t border-l border-r border-gray-400 bg-[#eeeeee] rounded-t-lg z-10"
                   style={{ clipPath: 'polygon(10% 0%, 90% 0%, 100% 100%, 0% 100%)' }}>
                {language === 'pt' ? 'Favoritos' : 'Favorites'}
              </div>
            </div>
            <div className="border border-gray-400 p-6 bg-white min-h-[220px] -mt-px">
               <div className="text-[10px] text-gray-500 mb-6">
                 {language === 'pt' ? 'Página 1 de 1' : 'Page 1 of 1'} <span className="text-blue-600 underline cursor-pointer ml-2">{language === 'pt' ? 'Próximo >>' : 'Next >>'}</span>
               </div>
               <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-6">
                 {favoriteGames.map(game => (
                    <div 
                      key={game.id} 
                      className="cursor-pointer group flex flex-col items-center"
                      onClick={() => navigate(`${routePrefix}/games/${game.sequentialId || game.id}`)}
                    >
                      <div className="w-full aspect-square bg-white border border-gray-300 p-1 group-hover:brightness-95 shadow-sm overflow-hidden">
                         <img 
                            src={getGameThumbnail(game.thumbnail, game.sequentialId || game.id)} 
                            className="w-full h-full object-cover" 
                            referrerPolicy="no-referrer"
                         />
                      </div>
                      <div className="mt-2 text-center">
                        <div className="text-[11px] text-blue-600 group-hover:underline truncate w-32">{game.title}</div>
                        <div className="text-[9px] text-gray-400 mt-1 uppercase font-bold tracking-tighter">
                          {language === 'pt' ? 'Criador:' : 'Creator:'}
                        </div>
                        <div className="text-[11px] text-blue-600 group-hover:underline truncate w-32"><CreatorName userId={game.creatorId} fallback={game.creator} /></div>
                      </div>
                    </div>
                 ))}
                 {favoriteGames.length === 0 && (
                   <div className="col-span-full py-16 text-center text-xs text-gray-400 italic">
                     {language === 'pt' ? 'Nenhum mapa favorito encontrado.' : 'No favorites found.'}
                   </div>
                 )}
               </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}

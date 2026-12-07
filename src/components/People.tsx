import { useState, useEffect } from "react";
import { db, firestoreUpdateDoc } from "../firebase";
import {
  collection,
  query,
  limit,
  onSnapshot,
  arrayUnion,
  arrayRemove,
} from "firebase/firestore";
import { UserProfile } from "../types";
import { UserCheck } from "lucide-react";
import { useNavigate, useLocation } from "react-router-dom";
import { AvatarDisplay } from "./Avatar2D";
import { formatParts } from "../utils";
import { useLanguage } from "../contexts/LanguageContext";

export function PeoplePage({ profile }: { profile: UserProfile | null }) {
  const { language } = useLanguage();
  const [people, setPeople] = useState<UserProfile[]>([]);
  const [search, setSearch] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith("/m/");
  const routePrefix = isMobileRoute ? "/m" : "";

  useEffect(() => {
    const q = query(collection(db, "users"), limit(300));
    return onSnapshot(q, (snap) => {
      setPeople(snap.docs.map((d) => d.data() as UserProfile));
    });
  }, []);

  const sendFriendRequest = async (targetId: string) => {
    if (!profile) return;
    try {
      await firestoreUpdateDoc("users", targetId, {
        friendRequests: arrayUnion(profile.uid),
      });
      alert(
        language === "pt"
          ? "Solicitação de amizade enviada!"
          : "Friend request sent!",
      );
    } catch (e: any) {
      console.error(e);
      alert(
        (language === "pt"
          ? "Falha ao enviar solicitação de amizade: "
          : "Failed to send friend request: ") + e.message,
      );
    }
  };

  const acceptFriendRequest = async (senderId: string) => {
    if (!profile) return;
    try {
      await firestoreUpdateDoc("users", profile.uid, {
        friendRequests: arrayRemove(senderId),
        friends: arrayUnion(senderId),
      });
      await firestoreUpdateDoc("users", senderId, {
        friends: arrayUnion(profile.uid),
      });
      alert(
        language === "pt"
          ? "Solicitação de amizade aceita!"
          : "Friend request accepted!",
      );
    } catch (e: any) {
      console.error(e);
      alert(
        (language === "pt"
          ? "Falha ao aceitar solicitação: "
          : "Failed to accept request: ") + e.message,
      );
    }
  };

  const rejectFriendRequest = async (senderId: string) => {
    if (!profile) return;
    try {
      await firestoreUpdateDoc("users", profile.uid, {
        friendRequests: arrayRemove(senderId),
      });
      alert(
        language === "pt"
          ? "Solicitação de amizade recusada!"
          : "Friend request declined!",
      );
    } catch (e: any) {
      console.error(e);
      alert(
        (language === "pt"
          ? "Falha ao recusar solicitação: "
          : "Failed to decline request: ") + e.message,
      );
    }
  };

  const handleUnfriend = async (targetId: string) => {
    if (!profile) return;
    const confirmMsg =
      language === "pt"
        ? "Tem certeza de que deseja remover este usuário dos amigos?"
        : "Are you sure you want to unfriend this user?";
    if (await (window as any).customConfirm(confirmMsg)) {
      try {
        await firestoreUpdateDoc("users", profile.uid, {
          friends: arrayRemove(targetId),
        });
        await firestoreUpdateDoc("users", targetId, {
          friends: arrayRemove(profile.uid),
        });
        alert(
          language === "pt"
            ? "Removido dos amigos com sucesso!"
            : "Unfriended successfully!",
        );
      } catch (e: any) {
        console.error(e);
        alert(
          (language === "pt"
            ? "Falha ao remover amigo: "
            : "Failed to unfriend: ") + e.message,
        );
      }
    }
  };

  const getOnlineStatus = (p: UserProfile) => {
    const isOnline = p.lastActive ? Date.now() - p.lastActive < 300000 : false; // 5 mins
    return isOnline ? p.status || "website" : "offline";
  };

  // When search is active, show matching people from database
  const filteredAll =
    search.trim() === ""
      ? []
      : people.filter((p) => {
          return p.displayName?.toLowerCase().includes(search.toLowerCase()) || p.sequentialId?.toString() === search.trim();
        });

  // When search is empty, show friends list and pending requests
  const filteredFriends = people.filter((p) => {
    return profile?.friends?.includes(p.uid);
  });

  const filteredRequests = people.filter((p) => {
    return profile?.friendRequests?.includes(p.uid);
  });

  const renderUserCard = (p: UserProfile) => {
    const statusType = getOnlineStatus(p);
    return (
      <div
        key={p.uid}
        className="flex flex-col items-center p-1 hover:text-blue-600 cursor-pointer transition-all select-none"
        onClick={(e) => {
          const target = e.target as HTMLElement;
          if (target.closest("button")) return;
          if (p.uid) navigate(`${routePrefix}/user/${p.sequentialId || p.uid}`);
        }}
      >
        {/* 2D render container */}
        <div className="w-full aspect-[4/5] flex items-center justify-center p-1 relative overflow-hidden bg-white mb-1.5 grayscale-[20%] hover:grayscale-0">
          <AvatarDisplay userId={p.uid} avatar={p.avatar} size="full" />

          {/* Online status indicator dot */}
          <span className="absolute top-1 right-1 flex h-2.5 w-2.5 z-10">
            {statusType !== "offline" && (
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  statusType === "ingame" ? "bg-blue-400" : "bg-green-400"
                }`}
              ></span>
            )}
            <span
              className={`relative inline-flex rounded-full h-2.5 w-2.5 border border-white ${
                statusType === "ingame"
                  ? "bg-[#0066ff]"
                  : statusType === "website"
                    ? "bg-green-600"
                    : "bg-gray-300"
              }`}
            ></span>
          </span>
        </div>

        {/* Info block without card borders */}
        <div className="w-full text-left space-y-0.5 overflow-hidden">
          <h3 className="font-bold text-[12px] text-blue-600 hover:underline truncate flex items-center gap-1">
            {p.displayName}
            {p.isAdmin && (
              <img
                src="https://i.ibb.co/HfSyCzDJ/dedev2.png"
                className="w-3.5 h-3.5 inline-block"
                alt="Admin"
              />
            )}
          </h3>

          {/* Detailed fields under item matching old style */}
          <div className="text-[10px] text-gray-700 leading-snug space-y-0.5">
            <div>
              <span className="font-bold">
                {language === "pt" ? "Status: " : "Status: "}
              </span>
              <span
                className={
                  statusType === "ingame"
                    ? "text-[#0066ff] font-bold"
                    : statusType === "website"
                      ? "text-green-700 font-bold"
                      : "text-gray-500"
                }
              >
                {statusType === "ingame"
                  ? language === "pt"
                    ? "No Jogo"
                    : "In-Game"
                  : statusType === "website"
                    ? language === "pt"
                      ? "No Site"
                      : "Website"
                    : language === "pt"
                      ? "Offline"
                      : "Offline"}
              </span>
            </div>
            <div>
              {profile && profile.uid === p.uid && (
                <span className="font-bold">Parts: </span>
              )}
              {profile && profile.uid === p.uid && (
                <span className="text-green-600 font-bold">
                  P$ {formatParts(p.parts || 0)}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Mini Friends Actions under item */}
        <div className="w-full grid grid-cols-1 gap-1 mt-2">
          {profile && profile.uid !== p.uid && (
            <>
              {profile.friends?.includes(p.uid) ? (
                <button
                  onClick={() => handleUnfriend(p.uid)}
                  className="w-full py-0.5 bg-red-50 hover:bg-red-100 text-red-600 text-[9px] font-bold uppercase rounded border border-red-200 cursor-pointer"
                >
                  {language === 'pt' ? 'Remover dos amigos' : 'Unfriend'}
                </button>
              ) : (
                <>
                  {p.friendRequests?.includes(profile.uid) ? (
                    <button
                      disabled
                      className="w-full py-0.5 bg-gray-100 text-gray-400 text-[9px] font-bold uppercase rounded cursor-not-allowed text-center"
                    >
                      {language === 'pt' ? 'Pendente' : 'Pending'}
                    </button>
                  ) : (
                    <>
                      {profile.friendRequests?.includes(p.uid) ? (
                        <div className="flex gap-1 w-full">
                          <button
                            onClick={() => acceptFriendRequest(p.uid)}
                            className="flex-1 py-0.5 bg-green-50 hover:bg-green-100 text-green-700 text-[9px] font-bold uppercase rounded border border-green-200 flex items-center justify-center gap-0.5 cursor-pointer"
                          >
                            <UserCheck size={8} /> {language === 'pt' ? 'Aceitar' : 'Accept'}
                          </button>
                          <button
                            onClick={() => rejectFriendRequest(p.uid)}
                            className="flex-1 py-0.5 bg-red-50 hover:bg-red-100 text-red-700 text-[9px] font-bold uppercase rounded border border-red-200 flex items-center justify-center gap-0.5 cursor-pointer"
                          >
                            {language === 'pt' ? 'Recusar' : 'Decline'}
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => sendFriendRequest(p.uid)}
                          className="w-full py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-[9px] font-bold uppercase rounded border border-blue-200 flex items-center justify-center gap-0.5 cursor-pointer"
                        >
                          + {language === 'pt' ? 'Adicionar Amigo' : 'Add Friend'}
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 select-none font-sans p-2">
      {/* Grey Bar containing title and horizontal search as in the sketch */}
      <div className="bg-[#eeeeee] border border-gray-400 px-4 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-inner">
        <span className="font-extrabold text-sm text-gray-800">{language === 'pt' ? 'Pessoas' : 'People'}</span>
        <div className="flex items-center gap-2 flex-1 sm:justify-end max-w-lg">
          <span className="font-bold text-xs text-gray-700">{language === 'pt' ? 'Buscar:' : 'Search:'}</span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={language === 'pt' ? 'Buscar usuários...' : 'Search for users...'}
            className="border border-gray-400 px-2 py-0.5 text-xs font-sans w-full bg-white focus:ring-1 focus:ring-blue-400 text-gray-800"
          />
          <button className="px-3 py-0.5 bg-white border border-gray-400 text-gray-800 text-xs font-bold shadow-sm hover:bg-gray-100 active:bg-gray-200 transition-colors">
            {language === 'pt' ? 'Buscar' : 'Search'}
          </button>
        </div>
      </div>

      {/* Render Area */}
      {search.trim() !== "" ? (
        <div className="space-y-4">
          <div className="bg-[#333333] text-white px-3 py-1 font-bold text-xs">
            {language === 'pt' ? 'Pessoas' : 'People'}
          </div>
          {filteredAll.length === 0 ? (
            <div className="text-left text-xs text-gray-500 italic">
              {language === 'pt' ? `Nenhum jogador encontrado correspondente a "${search}".` : `No players found matching "${search}".`}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-6">
              {filteredAll.map((p) => renderUserCard(p))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-8 mt-6">
          {/* Incoming requests section */}
          {filteredRequests.length > 0 && (
            <div className="space-y-4 bg-yellow-50 p-4 border border-yellow-200 shadow-sm">
              <div className="bg-[#bb7700] text-white px-3 py-1 font-bold text-xs">
                {language === 'pt' ? 'Solicitações de Amizade Pendentes' : 'Friend Requests Pending'}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-6">
                {filteredRequests.map((p) => renderUserCard(p))}
              </div>
            </div>
          )}

          {/* Friends list section */}
          <div className="space-y-4">
            <div className="bg-[#333333] text-white px-3 py-1 font-bold text-xs">
              {language === 'pt' ? `Meus Amigos (${filteredFriends.length})` : `My Friends (${filteredFriends.length})`}
            </div>
            {filteredFriends.length === 0 ? (
              <div className="text-left text-xs text-gray-500 italic pl-2">
                {language === 'pt' 
                  ? 'Você ainda não adicionou nenhum amigo. Use a barra de pesquisa acima para encontrar pessoas!'
                  : "You haven't added any friends yet. Use the search bar above to find people!"}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-6">
                {filteredFriends.map((p) => renderUserCard(p))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

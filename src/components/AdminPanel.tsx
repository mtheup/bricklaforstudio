import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  addDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  arrayUnion,
  writeBatch,
  deleteField,
} from "firebase/firestore";
import { signOut } from "firebase/auth";
import { db, auth } from "../firebase";
import { UserProfile, Game, ClothingItem, SiteBanner } from "../types";
import { useLanguage } from "../contexts/LanguageContext";
import {
  filterBadWords,
  getGameThumbnail,
  sanitizeForFirestore,
  getNextId,
} from "../utils";
import { AvatarDisplay } from "./Avatar2D";
import { getContrastTextColor } from "./SiteBanners";
import {
  Megaphone,
  AlertCircle,
  Plus,
  Check,
  Trash2,
  ArrowUp,
  ArrowDown,
  Palette,
  ShieldAlert,
  Search,
  Users,
  FileText,
  Settings,
  Database,
  Activity,
  DollarSign,
  Layers,
  Lock,
  RefreshCw,
  Eye,
  Slash,
  Ban,
  UserX,
} from "lucide-react";

export function AdminPanel({
  profile,
  globalSettings,
}: {
  profile: UserProfile | null;
  globalSettings: any;
}) {
  const { language } = useLanguage();
  const isPt = language === "pt";
  const navigate = useNavigate();

  // Admin Role Check
  const adminRole = profile?.role || (profile?.isAdmin ? "co" : null);

  // Theme State
  const [adminTheme, setAdminTheme] = useState<
    "default" | "dark" | "rbx2" | "obc" | "invert"
  >("default");

  // Active Main Tab Page
  const [activeTab, setActiveTab] = useState<
    | "index"
    | "users-find"
    | "users-useradmin"
    | "users-moderateuser"
    | "reports"
    | "punishments"
    | "assets"
    | "payments"
    | "user"
    | "site_banners"
    | "server_controls"
    | "database_editor"
    | "audit_logs"
    | "changetheme"
  >("index");

  // Data Collections
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [games, setGames] = useState<Game[]>([]);
  const [assets, setAssets] = useState<ClothingItem[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // Selected User state for User Admin & User Actions
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const [internalNote, setInternalNote] = useState("");
  const [userAdminBlurb, setUserAdminBlurb] = useState("");
  const [userAdminRole, setUserAdminRole] = useState("user");
  const [userAdminMembership, setUserAdminMembership] = useState("Standard");
  const [advGiveTicketsVal, setAdvGiveTicketsVal] = useState("10");

  useEffect(() => {
    if (selectedUser) {
      const u = selectedUser as any;
      setUserAdminBlurb(u.description || u.blurb || "");
      setUserAdminRole(u.role || "user");
      setUserAdminMembership(
        u.role === "co"
          ? "VIP Gold"
          : u.role === "admin"
          ? "Super Brickla Club"
          : u.role === "dev" || u.role === "mod"
          ? "Brickla Club"
          : "Standard"
      );
    }
  }, [selectedUser]);

  // Search & Filter States
  const [userSearchName, setUserSearchName] = useState("");
  const [userSearchId, setUserSearchId] = useState("");
  const [userSearchEmail, setUserSearchEmail] = useState("");
  const [foundUsersList, setFoundUsersList] = useState<UserProfile[]>([]);

  // Moderate User state (Fila de Denúncias)
  const [moderateIndex, setModerateIndex] = useState(0);
  const [modNoteUser, setModNoteUser] = useState("");
  const [modNoteInternal, setModNoteInternal] = useState("");
  const [modActionSelected, setModActionSelected] = useState("Warn");

  // Reports Filter & Search
  const [reportSearch, setReportSearch] = useState("");
  const [reportFilter, setReportFilter] = useState<
    "all" | "in_game" | "game" | "asset"
  >("all");

  // Asset Moderation Status Filter
  const [assetStatusFilter, setAssetStatusFilter] = useState<
    "All" | "Pending" | "Approved" | "Declined"
  >("All");

  // Payments User Filter
  const [paymentUserFilter, setPaymentUserFilter] = useState<string>("all");

  // Site Banners state
  const [adminBanners, setAdminBanners] = useState<SiteBanner[]>(() => {
    return Array.isArray(globalSettings?.siteBanners)
      ? globalSettings.siteBanners
      : [];
  });
  const [isSavingBanners, setIsSavingBanners] = useState(false);
  const [bannerSaveSuccess, setBannerSaveSuccess] = useState(false);
  const [bannerPreviewDevice, setBannerPreviewDevice] = useState<
    "desktop" | "mobile"
  >("desktop");

  // Database Editor specific states
  const [selectedCollection, setSelectedCollection] = useState<
    "users" | "games" | "assets" | "reports"
  >("users");
  const [dbDocs, setDbDocs] = useState<any[]>([]);
  const [dbSearch, setDbSearch] = useState("");
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editingDocJson, setEditingDocJson] = useState("");

  // Server Controls & Forms
  const [announcementTitle, setAnnouncementTitle] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [globalLuaCmd, setGlobalLuaCmd] = useState("");
  const [rconCmd, setRconCmd] = useState("");
  const [rconLogs, setRconLogs] = useState<string[]>([
    "=== BRICKLA REMOTE SERVER CONSOLE (RCON) ===",
    "Available commands: /giftall [amt], /announce [text], /kick [name], /maintenance [true/false]",
  ]);

  // Form Modals / Tools
  const [warnReason, setWarnReason] = useState("");
  const [banDuration, setBanDuration] = useState("1");
  const [banReason, setBanReason] = useState("");
  const [advForceNameVal, setAdvForceNameVal] = useState("");
  const [advGiveAssetId, setAdvGiveAssetId] = useState("");
  const [advGivePartsVal, setAdvGivePartsVal] = useState("100");
  const [bannedAssetId, setBannedAssetId] = useState("");
  const [bannedMapId, setBannedMapId] = useState("");
  const [isFixingLibrary, setIsFixingLibrary] = useState(false);

  // Real-time Firestore Listeners
  useEffect(() => {
    if (!adminRole) {
      navigate("/");
      return;
    }

    const unsubUsers = onSnapshot(collection(db, "users"), async (snap) => {
      const fetchedUsers = snap.docs.map((d) => {
        const raw = { ...d.data() } as any;
        delete raw.birthday;
        delete raw.gender;
        delete raw.email;
        delete raw.lastLoginIp;
        return raw as UserProfile;
      });
      setUsers(fetchedUsers);
      if (!selectedUser && fetchedUsers.length > 0) {
        setSelectedUser(fetchedUsers[0]);
      }
    });

    const unsubGames = onSnapshot(collection(db, "games"), (snap) => {
      setGames(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Game));
    });

    const unsubAssets = onSnapshot(collection(db, "assets"), (snap) => {
      setAssets(
        snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ClothingItem)
      );
    });

    const unsubReports = onSnapshot(collection(db, "reports"), (snap) => {
      setReports(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const unsubLogs = onSnapshot(collection(db, "audit_logs"), (snap) => {
      const logs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      logs.sort(
        (a: any, b: any) =>
          new Date(b.timestamp || 0).getTime() -
          new Date(a.timestamp || 0).getTime()
      );
      setAuditLogs(logs);
    });

    return () => {
      unsubUsers();
      unsubGames();
      unsubAssets();
      unsubReports();
      unsubLogs();
    };
  }, [adminRole, navigate]);

  // Sync chosen collection state inside database editor
  useEffect(() => {
    if (adminRole !== "co" || activeTab !== "database_editor") return;
    const unsubColl = onSnapshot(collection(db, selectedCollection), (snap) => {
      setDbDocs(
        snap.docs.map((d) => {
          const data = { id: d.id, ...d.data() } as any;
          if (selectedCollection === "users") {
            delete data.birthday;
            delete data.gender;
            delete data.email;
            delete data.lastLoginIp;
          }
          return data;
        })
      );
    });
    return unsubColl;
  }, [selectedCollection, activeTab, adminRole]);

  // Sync site banners from global settings
  useEffect(() => {
    if (Array.isArray(globalSettings?.siteBanners)) {
      setAdminBanners(globalSettings.siteBanners);
    }
  }, [globalSettings?.siteBanners]);

  // Audit Log writer
  const logAudit = async (
    action: string,
    targetName: string,
    targetId: string,
    details: string
  ) => {
    try {
      await addDoc(collection(db, "audit_logs"), {
        action,
        actor: profile?.displayName || "Staff",
        actorUid: profile?.uid || "STAFF",
        target: targetName,
        targetUid: targetId,
        details,
        timestamp: new Date().toISOString(),
      });
    } catch (e) {
      console.error("Failed to write audit log:", e);
    }
  };

  // Banner Actions
  const handleAddBanner = () => {
    if (adminBanners.length >= 3) {
      alert(
        isPt
          ? "Você só pode criar até 3 avisos simultâneos."
          : "You can only have up to 3 banners active simultaneously."
      );
      return;
    }
    const newBanner: SiteBanner = {
      id: "banner_" + Date.now().toString(36) + "_" + Math.random().toString(36).substring(2, 6),
      text: "",
      bgColor: "#cc0000",
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    setAdminBanners((prev) => [...prev, newBanner]);
  };

  const handleUpdateBanner = (index: number, updates: Partial<SiteBanner>) => {
    setAdminBanners((prev) =>
      prev.map((b, i) => (i === index ? { ...b, ...updates } : b))
    );
  };

  const handleRemoveBanner = (index: number) => {
    setAdminBanners((prev) => prev.filter((_, i) => i !== index));
  };

  const handleMoveBanner = (index: number, direction: "up" | "down") => {
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= adminBanners.length) return;
    const copy = [...adminBanners];
    const [removed] = copy.splice(index, 1);
    copy.splice(target, 0, removed);
    setAdminBanners(copy);
  };

  const handleSaveSiteBanners = async () => {
    setIsSavingBanners(true);
    try {
      const cleanBanners = adminBanners.map((b) => ({
        id: b.id || "banner_" + Math.random().toString(36).substring(2, 8),
        text: (b.text || "").trim(),
        bgColor: b.bgColor || "#cc0000",
        link: (b.link || "").trim(),
        enabled: b.enabled !== false,
        createdAt: b.createdAt || new Date().toISOString(),
      }));

      await handleUpdateSystemSettings({
        siteBanners: sanitizeForFirestore(cleanBanners),
      });
      setBannerSaveSuccess(true);
      setTimeout(() => setBannerSaveSuccess(false), 3000);
      alert(
        isPt
          ? "Avisos do site salvos com sucesso!"
          : "Site notices saved successfully!"
      );
    } catch (err: any) {
      console.error("Failed to save site banners:", err);
      alert("Falha ao salvar avisos: " + (err.message || String(err)));
    } finally {
      setIsSavingBanners(false);
    }
  };

  const handleUpdateSystemSettings = async (updates: any) => {
    await setDoc(doc(db, "settings", "global"), updates, { merge: true });
    await logAudit(
      "system_settings_updated",
      "Global Settings",
      "global",
      `Updated properties: ${JSON.stringify(updates)}`
    );
  };

  const handleSendAnnouncement = async () => {
    if (!announcement.trim()) return;
    const titleVal = announcementTitle.trim() || (isPt ? "🌍 ANÚNCIO" : "🌍 ANNOUNCEMENT");
    const docRef = await addDoc(collection(db, "threads"), {
      title: filterBadWords(titleVal),
      content: filterBadWords(announcement.trim()),
      author: profile?.displayName || "System",
      authorId: profile?.uid || "SYSTEM",
      isPinned: true,
      isLocked: true,
      category: "announcements",
      createdAt: new Date().toISOString(),
    });
    await logAudit(
      "global_announcement_published",
      "Announcements Forum",
      docRef.id,
      `Text: "${announcement.trim().substring(0, 60)}..."`
    );
    setAnnouncement("");
    setAnnouncementTitle("");
    alert(isPt ? "Anúncio publicado com sucesso!" : "Announcement published!");
  };

  // User Actions
  const handleAddWarning = async (targetUser: UserProfile, reason: string) => {
    const newWarn = {
      id: Math.random().toString(36).substring(2, 9),
      reason: reason.trim(),
      date: new Date().toISOString(),
      issuedBy: profile?.displayName || "Staff",
      acknowledged: false,
    };
    await updateDoc(doc(db, "users", targetUser.uid), {
      warnings: arrayUnion(newWarn),
    });
    setSelectedUser((prev) =>
      prev && prev.uid === targetUser.uid
        ? { ...prev, warnings: [...(prev.warnings || []), newWarn] }
        : prev
    );
    await logAudit("warn_issued", targetUser.displayName, targetUser.uid, `Reason: ${reason}`);
    alert(isPt ? `Aviso emitido para ${targetUser.displayName}` : `Warning issued to ${targetUser.displayName}`);
  };

  const handleApplyBan = async (targetUser: UserProfile, duration: string, reason: string) => {
    let bannedUntilStr = "";
    if (duration === "permanent") {
      bannedUntilStr = "permanent";
    } else {
      const days = parseInt(duration);
      bannedUntilStr = new Date(Date.now() + 1000 * 60 * 60 * 24 * days).toISOString();
    }
    const isPerm = duration === "permanent";
    const updatePayload: any = {
      banReason: reason.trim() || "Administrative decision.",
      bannedUntil: bannedUntilStr,
    };
    if (isPerm) {
      updatePayload.displayName = "[Conteudo deletado]";
    }

    await updateDoc(doc(db, "users", targetUser.uid), updatePayload);
    await logAudit("ban_issued", targetUser.displayName, targetUser.uid, `Duration: ${duration}, Reason: ${reason}`);
    alert(isPt ? "Usuário banido com sucesso!" : "User banned successfully!");
  };

  const handleRevokeBan = async (targetUser: UserProfile) => {
    await updateDoc(doc(db, "users", targetUser.uid), {
      banReason: null,
      bannedUntil: null,
    });
    await logAudit("ban_revoked", targetUser.displayName, targetUser.uid, "Ban revoked");
    alert(isPt ? "Banimento revogado!" : "Ban revoked!");
  };

  const handleRevokeWarning = async (targetUser: UserProfile, warningId: string) => {
    const updated = (targetUser.warnings || []).filter((w: any) => w.id !== warningId);
    await updateDoc(doc(db, "users", targetUser.uid), { warnings: updated });
    await logAudit("warn_revoked", targetUser.displayName, targetUser.uid, `Removed warning ID ${warningId}`);
    alert(isPt ? "Aviso removido!" : "Warning removed!");
  };

  const handleAssignRole = async (targetUser: UserProfile, newRole: "mod" | "dev" | "co" | null) => {
    await updateDoc(doc(db, "users", targetUser.uid), {
      role: newRole || null,
      isAdmin: newRole === "co",
    });
    await logAudit("role_changed", targetUser.displayName, targetUser.uid, `Role: ${newRole || "User"}`);
    alert(isPt ? "Cargo atualizado!" : "Role updated!");
  };

  const handleKickUser = async (targetUser: UserProfile) => {
    await updateDoc(doc(db, "users", targetUser.uid), { status: "offline" });
    await logAudit("kick_user", targetUser.displayName, targetUser.uid, "Disconnected active session");
    alert(isPt ? "Usuário desconectado!" : "User disconnected!");
  };

  const handleToggleMute = async (targetUser: UserProfile, blockChat: boolean) => {
    await updateDoc(doc(db, "users", targetUser.uid), { isMuted: blockChat });
    await logAudit(blockChat ? "mute_issued" : "mute_revoked", targetUser.displayName, targetUser.uid, blockChat ? "Chat muted" : "Chat unmuted");
    alert(isPt ? "Status de mute alterado!" : "Mute toggled!");
  };

  const handleResetAvatar = async (targetUser: UserProfile) => {
    const defaultAvatar = {
      headColor: "#e0e0e0",
      torsoColor: "#1b75bc",
      leftArmColor: "#e0e0e0",
      rightArmColor: "#e0e0e0",
      legsColor: "#e0e0e0",
      leftLegColor: "#e0e0e0",
      rightLegColor: "#e0e0e0",
      hat: "none",
      face: "none",
    };
    await updateDoc(doc(db, "users", targetUser.uid), { avatar: defaultAvatar });
    await logAudit("avatar_reset", targetUser.displayName, targetUser.uid, "Reset avatar to default");
    alert(isPt ? "Avatar resetado!" : "Avatar reset!");
  };

  const handleSaveInternalNotes = async (targetUser: UserProfile) => {
    await updateDoc(doc(db, "users", targetUser.uid), { internalNotes: internalNote.trim() });
    await logAudit("mod_note_saved", targetUser.displayName, targetUser.uid, "Saved internal note");
    alert(isPt ? "Nota salva!" : "Note saved!");
  };

  // Asset Moderation Approve/Decline
  const handleModerateAsset = async (assetId: string, status: "approved" | "declined") => {
    await updateDoc(doc(db, "assets", assetId), {
      moderationStatus: status,
      isModerated: status === "declined",
    });
    await logAudit("asset_moderated", `Asset ${assetId}`, assetId, `Status set to ${status}`);
    alert(isPt ? `Item ${status === "approved" ? "aprovado" : "rejeitado"}!` : `Asset ${status}!`);
  };

  // Execute User Search in `users-find`
  const handleSearchUsersFind = () => {
    const termName = userSearchName.trim().toLowerCase();
    const termId = userSearchId.trim();
    const termEmail = userSearchEmail.trim().toLowerCase();

    const filtered = users.filter((u) => {
      const matchName = !termName || u.displayName.toLowerCase().includes(termName);
      const matchId = !termId || String(u.sequentialId) === termId || u.uid === termId;
      const matchEmail = !termEmail || (u as any).email?.toLowerCase().includes(termEmail);
      return matchName && matchId && matchEmail;
    });
    setFoundUsersList(filtered);
  };

  // Save Firestore JSON Document directly
  const handleSaveDocToFirestore = async () => {
    if (!editingDocId) return;
    try {
      const parsedObj = JSON.parse(editingDocJson);
      delete parsedObj.id;
      await setDoc(doc(db, selectedCollection, editingDocId), parsedObj);
      await logAudit(
        "database_modified",
        `Collection: ${selectedCollection}`,
        editingDocId,
        "Direct JSON edit"
      );
      setEditingDocId(null);
      alert(isPt ? "Documento salvo no Firestore!" : "Document saved to Firestore!");
    } catch (e: any) {
      alert("Erro ao salvar JSON: " + e.message);
    }
  };

  // Get active Theme Class
  const getThemeClass = () => {
    if (adminTheme === "dark") return "bg-[#1f242d] text-white";
    if (adminTheme === "rbx2") return "bg-[#2c3038] text-[#e1e1e1]";
    if (adminTheme === "obc") return "bg-[#18181b] text-[#f43f5e]";
    if (adminTheme === "invert") return "filter invert hue-rotate-180 bg-[#eaeaea] text-black";
    return "bg-[#eaeaea] text-black";
  };

  // Tab Pages Definition for Sidebar Tree
  const pagesList = [
    { id: "index", label: isPt ? "Admin Dashboard" : "Admin Dashboard", group: "Admin" },
    { id: "users-find", label: isPt ? "Find Users" : "Find Users", group: "People" },
    { id: "users-useradmin", label: isPt ? "User Admin" : "User Admin", group: "People" },
    { id: "users-moderateuser", label: isPt ? "Moderate User" : "People" },
    { id: "reports", label: isPt ? "Abuse Reports" : "Abuse Reports", group: "Moderation" },
    { id: "punishments", label: isPt ? "Punishments" : "Punishments", group: "Moderation" },
    { id: "assets", label: isPt ? "Assets Moderation" : "Assets Moderation", group: "Moderation" },
    { id: "payments", label: isPt ? "Payments" : "Payments", group: "Finance" },
    { id: "site_banners", label: isPt ? "Avisos do Site" : "Site Notices", group: "Configuration" },
    { id: "server_controls", label: isPt ? "Controles e Servidor" : "Server Controls", group: "Configuration" },
    { id: "audit_logs", label: isPt ? "Logs de Auditoria" : "Audit Logs", group: "System" },
    ...(adminRole === "co" ? [{ id: "database_editor", label: isPt ? "Editor Firestore" : "Firestore Editor", group: "System" }] : []),
    { id: "changetheme", label: isPt ? "Change Theme" : "Change Theme", group: "System" },
  ];

  return (
    <div
      id="AdminContainer"
      className={`flex min-h-screen select-none font-sans text-xs transition-colors ${getThemeClass()}`}
    >
      {/* LEFT SIDEBAR */}
      <div
        id="sidebar"
        className="w-[220px] bg-[#e6e6e6] border-r border-[#333] min-h-screen shrink-0 p-2 text-[11px] leading-tight text-[#333] select-none"
      >
        {/* Logo */}
        <div className="text-center py-2 mb-2 border-b border-gray-300">
          <Link to="/" className="inline-block">
            <img
              src="/coisas/icone com texto png - Copia.png"
              alt="BRICKLA"
              className="h-8 object-contain mx-auto"
            />
          </Link>
        </div>

        {/* Dashboard Status Box (.admin-sidebar-dash) */}
        <div className="admin-sidebar-dash bg-[#fff] border border-gray-400 p-2 mb-3">
          <div className="font-bold text-[11px] mb-1 text-gray-900 border-b border-gray-300 pb-1">
            <b>Dashboard Status</b>
          </div>
          <table className="w-full text-[10.5px]">
            <tbody>
              <tr>
                <td>Online:</td>
                <td className="font-bold text-green-700">
                  {users.filter((u) => u.status && u.status !== "offline").length}
                </td>
              </tr>
              <tr>
                <td>Reports:</td>
                <td>
                  <span
                    onClick={() => setActiveTab("reports")}
                    className="text-blue-700 hover:underline cursor-pointer font-bold"
                  >
                    {reports.filter((r) => !r.resolved).length}
                  </span>
                </td>
              </tr>
              <tr>
                <td>Assets p/ revisar:</td>
                <td>
                  <span
                    onClick={() => setActiveTab("assets")}
                    className="text-blue-700 hover:underline cursor-pointer font-bold"
                  >
                    {assets.filter((a) => (a as any).moderationStatus === "pending" || (a as any).isModerated).length}
                  </span>
                </td>
              </tr>
              <tr>
                <td>Usuários:</td>
                <td>
                  <span
                    onClick={() => setActiveTab("users-find")}
                    className="text-blue-700 hover:underline cursor-pointer font-bold"
                  >
                    {users.length}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Quick links */}
          <div className="mt-2 pt-1 border-t border-gray-300 flex justify-between text-[10px] font-bold">
            <Link to="/" className="text-blue-700 hover:underline">
              Brickla Site
            </Link>
            <span>|</span>
            <span
              onClick={() => setActiveTab("users-find")}
              className="text-blue-700 hover:underline cursor-pointer"
            >
              FindUser
            </span>
          </div>
        </div>

        {/* Navigation Pages List (Classic ASP Tree) */}
        <div className="admin-tree space-y-1">
          <div className="font-bold text-gray-800 text-[11px] mb-1">▪ Admin Navigation</div>
          <ul className="space-y-0.5">
            {pagesList.map((p) => (
              <li
                key={p.id}
                onClick={() => setActiveTab(p.id as any)}
                className={`admin-tree-item cursor-pointer px-1.5 py-1 text-[11px] rounded ${
                  activeTab === p.id ? "active bg-[#336699] text-white font-bold" : "hover:bg-gray-200 text-blue-900"
                }`}
              >
                • {p.label}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* RIGHT MAIN CONTENT AREA */}
      <div id="main" className="flex-1 bg-white p-4 min-h-screen text-black overflow-y-auto select-text font-sans">
        {/* TOP SYSTEM TICKER BAR */}
        <div className="border border-gray-400 bg-[#e0e0e0] p-1.5 mb-3 text-[10.5px] font-mono flex flex-wrap justify-between items-center text-gray-800">
          <div>
            <b>Configs</b> | Machines: 100% | Cores: 8 (0% in use) | 0 running | Players online:{" "}
            <span className="text-green-700 font-bold">
              {users.filter((u) => u.status && u.status !== "offline").length}
            </span>{" "}
            in {games.length} games () | Abuse reports:{" "}
            <span className="text-red-700 font-bold">{reports.length}</span>, Assets: {assets.length}
          </div>
          <div className="flex gap-2 text-[10px] font-bold">
            <span onClick={() => setActiveTab("changetheme")} className="text-blue-700 hover:underline cursor-pointer">
              Change Theme
            </span>
            <span>|</span>
            <Link to="/" className="text-blue-700 hover:underline">
              Exit Admin
            </Link>
          </div>
        </div>

        {/* SUB-HEADER USER DROPDOWN (Functions on top of users) */}
        {(activeTab.startsWith("users") || activeTab === "user") && (
          <div className="bg-[#fff9e6] border border-amber-300 p-2 mb-4 flex flex-wrap items-center justify-between gap-2 text-xs font-sans">
            <div className="flex items-center gap-2">
              <span className="font-bold text-gray-800">Usuário:</span>
              <select
                value={selectedUser?.uid || ""}
                onChange={(e) => {
                  const u = users.find((x) => x.uid === e.target.value);
                  if (u) {
                    setSelectedUser(u);
                    setInternalNote(u.internalNotes || "");
                  }
                }}
                className="border border-gray-400 p-1 text-xs bg-white text-black font-bold outline-none"
              >
                {users.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.displayName} ({u.sequentialId || u.uid})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-3 text-[11px] font-bold">
              <span
                onClick={() => setActiveTab("users-find")}
                className={`cursor-pointer hover:underline ${activeTab === "users-find" ? "text-red-700 font-black" : "text-blue-700"}`}
              >
                Find Users
              </span>
              <span>·</span>
              <span
                onClick={() => setActiveTab("users-useradmin")}
                className={`cursor-pointer hover:underline ${activeTab === "users-useradmin" ? "text-red-700 font-black" : "text-blue-700"}`}
              >
                User Admin
              </span>
              <span>·</span>
              <span
                onClick={() => setActiveTab("users-moderateuser")}
                className={`cursor-pointer hover:underline ${activeTab === "users-moderateuser" ? "text-red-700 font-black" : "text-blue-700"}`}
              >
                Moderate User
              </span>
            </div>
          </div>
        )}

        {/* RENDER PAGE TAB CONTENTS */}

        {/* 1. DASHBOARD PAGE */}
        {activeTab === "index" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Admin Dashboard</legend>
              <div className="bg-[#b0c4de]/40 p-2 text-xs border border-gray-300 mb-3">
                Bem-vindo ao Painel Administrativo Oficial do Brickla. Selecione uma opção no menu lateral para gerenciar usuários, moderação, avisos e configurações.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-center">
                <div className="p-3 border border-gray-400 bg-[#ffffec]">
                  <div className="text-2xl font-mono font-bold text-gray-950">{users.length}</div>
                  <div className="text-[10px] font-bold text-gray-600 uppercase mt-1">
                    Total Usuários
                  </div>
                </div>
                <div className="p-3 border border-gray-400 bg-[#ffffec]">
                  <div className="text-2xl font-mono font-bold text-slate-900">{games.length}</div>
                  <div className="text-[10px] font-bold text-gray-600 uppercase mt-1">
                    Mapas e Jogos
                  </div>
                </div>
                <div className="p-3 border border-gray-400 bg-[#ffffec]">
                  <div className="text-2xl font-mono font-bold text-indigo-950">{assets.length}</div>
                  <div className="text-[10px] font-bold text-gray-600 uppercase mt-1">
                    Itens Catálogo
                  </div>
                </div>
                <div className="p-3 border border-gray-400 bg-[#ffffec]">
                  <div className="text-2xl font-mono font-bold text-rose-800">{reports.length}</div>
                  <div className="text-[10px] font-bold text-gray-600 uppercase mt-1">
                    Denúncias
                  </div>
                </div>
              </div>
            </fieldset>

            {/* Quick Links Cards Grid */}
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Páginas de Acesso Rápido</legend>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                {pagesList.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => setActiveTab(p.id as any)}
                    className="p-3 border border-gray-300 bg-[#f7f7f7] hover:bg-[#eaf2f8] cursor-pointer rounded text-center font-bold text-blue-900 shadow-xs"
                  >
                    <div className="text-xs uppercase font-extrabold">{p.label}</div>
                    <div className="text-[9px] text-gray-500 font-normal mt-0.5">{p.group}</div>
                  </div>
                ))}
              </div>
            </fieldset>
          </div>
        )}

        {/* 2. FIND USERS PAGE (users-find) */}
        {activeTab === "users-find" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Find Users (Pesquisar Usuários)</legend>
              <div className="space-y-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-32 font-bold">User Name:</span>
                  <input
                    type="text"
                    value={userSearchName}
                    onChange={(e) => setUserSearchName(e.target.value)}
                    placeholder="Search by username..."
                    className="flex-1 border border-gray-400 p-1 bg-white text-black text-xs"
                  />
                  <button onClick={handleSearchUsersFind} className="admin-btn text-xs px-3">
                    Search By Username
                  </button>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-gray-200">
                  <span className="w-32 font-bold">User ID:</span>
                  <input
                    type="text"
                    value={userSearchId}
                    onChange={(e) => setUserSearchId(e.target.value)}
                    placeholder="Search by ID..."
                    className="flex-1 border border-gray-400 p-1 bg-white text-black text-xs"
                  />
                  <button onClick={handleSearchUsersFind} className="admin-btn text-xs px-3">
                    Search By User ID
                  </button>
                </div>
              </div>
            </fieldset>

            {/* Search Results */}
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">User Search Results ({foundUsersList.length || users.length})</legend>
              <table className="admin-grid w-full text-[11px]">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>ID</th>
                    <th>Status</th>
                    <th>RoleSet</th>
                    <th>Parts</th>
                    <th>Mod Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(foundUsersList.length > 0 ? foundUsersList : users).map((u) => (
                    <tr key={u.uid}>
                      <td className="font-bold text-blue-900">
                        <span
                          onClick={() => {
                            setSelectedUser(u);
                            setActiveTab("users-useradmin");
                          }}
                          className="cursor-pointer hover:underline"
                        >
                          {u.displayName}
                        </span>
                      </td>
                      <td className="font-mono">{u.sequentialId || "N/A"}</td>
                      <td>
                        <span className={u.status && u.status !== "offline" ? "text-green-700 font-bold" : "text-gray-500"}>
                          {u.status || "Offline"}
                        </span>
                      </td>
                      <td>{u.role || "User"}</td>
                      <td className="font-mono">P$ {u.parts || 0}</td>
                      <td>
                        {u.bannedUntil ? (
                          <span className="text-red-700 font-bold">BANNED</span>
                        ) : (
                          <span className="text-green-700 font-bold">OK</span>
                        )}
                      </td>
                      <td className="text-center">
                        <button
                          onClick={() => {
                            setSelectedUser(u);
                            setActiveTab("users-useradmin");
                          }}
                          className="admin-btn text-[10px] py-0 px-2"
                        >
                          Moderate
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </fieldset>
          </div>
        )}

        {/* 3. USER ADMIN PAGE (users-useradmin) */}
        {activeTab === "users-useradmin" && (
          <div>
            {!selectedUser ? (
              <fieldset className="admin-fieldset p-8 text-center">
                <legend className="admin-legend">User Admin</legend>
                <p className="text-xs text-gray-500">Selecione um usuário no menu suspenso acima.</p>
              </fieldset>
            ) : (() => {
              const su = selectedUser as any;
              return (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Left Column */}
                <div className="space-y-4">
                  {/* Account Summary with Avatar Preview Box */}
                  <fieldset className="admin-fieldset">
                    <legend className="admin-legend">Account Summary</legend>
                    <div className="p-2 bg-white space-y-3">
                      <div className="flex flex-col sm:flex-row gap-3 items-center sm:items-start">
                        {/* Avatar Image Rendering Box */}
                        <div className="flex flex-col items-center justify-center p-2 bg-[#e5e5e5] border border-gray-400 rounded shadow-inner w-36 shrink-0">
                          <div className="w-32 h-40 border border-gray-300 bg-[#b0b0b0] shadow-sm rounded flex items-center justify-center overflow-hidden">
                            <AvatarDisplay
                              avatar={selectedUser.avatar}
                              userId={selectedUser.uid}
                              size="lg"
                              allowToggle
                            />
                          </div>
                          <span className="text-[11px] font-bold text-blue-950 mt-1.5 truncate max-w-full text-center">
                            {selectedUser.displayName}
                          </span>
                          <span className="text-[9.5px] font-mono text-gray-600">
                            ID: #{selectedUser.sequentialId || selectedUser.uid?.substring(0, 6)}
                          </span>
                          <span className={`mt-1 px-1.5 py-0.5 text-[9px] font-bold rounded ${su.isBanned || su.bannedUntil ? "bg-red-200 text-red-900 border border-red-400" : "bg-green-100 text-green-900 border border-green-300"}`}>
                            {su.isBanned || su.bannedUntil ? "BANNED" : "OK"}
                          </span>
                        </div>

                        {/* Account Details Table */}
                        <div className="flex-1 w-full space-y-2">
                          <table className="admin-grid w-full text-xs">
                            <tbody>
                              <tr>
                                <td className="font-bold w-32">User Name</td>
                                <td className="text-blue-900 font-extrabold">{selectedUser.displayName}</td>
                              </tr>
                              <tr>
                                <td className="font-bold">User ID</td>
                                <td className="font-mono">{selectedUser.sequentialId || selectedUser.uid}</td>
                              </tr>
                              <tr>
                                <td className="font-bold">Brickla Club Member</td>
                                <td>{selectedUser.role === "co" || (selectedUser.role as string) === "admin" ? "VIP Member" : "Standard"}</td>
                              </tr>
                              <tr>
                                <td className="font-bold">Brickla Club Type</td>
                                <td>{selectedUser.role === "co" ? "VIP Gold" : (selectedUser.role as string) === "admin" ? "Super Brickla Club" : "N/A"}</td>
                              </tr>
                              <tr>
                                <td className="font-bold">Current Location</td>
                                <td className="font-bold">{selectedUser.status && selectedUser.status !== "offline" ? "[ Online ]" : "[ Offline ]"}</td>
                              </tr>
                              <tr>
                                <td className="font-bold">Parts (P$)</td>
                                <td className="font-mono font-bold text-emerald-800">P$ {(su.parts || su.robux || 0).toLocaleString()}</td>
                              </tr>
                              <tr>
                                <td className="font-bold">Tickets (T$)</td>
                                <td className="font-mono font-bold text-amber-800">T$ {(su.tix || 0).toLocaleString()}</td>
                              </tr>
                            </tbody>
                          </table>

                          {/* Quick Actions Links */}
                          <div className="pt-2 border-t border-gray-300 flex flex-wrap gap-2 text-[10.5px] font-bold text-blue-700">
                            <button onClick={() => navigate(`/users/${selectedUser.uid}`)} className="hover:underline">
                              User Homepage
                            </button>
                            <span>|</span>
                            <button onClick={() => setActiveTab("users-moderateuser")} className="hover:underline">
                              Moderate User
                            </button>
                            <span>|</span>
                            <button onClick={() => setActiveTab("payments")} className="hover:underline">
                              Payment Info
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Cheat Detections Sub-table */}
                      <div className="border border-gray-400 bg-white mt-2">
                        <div className="bg-[#336699] text-white font-bold px-2 py-0.5 text-xs">Cheat Detections</div>
                        <table className="admin-grid w-full text-[10.5px]">
                          <thead>
                            <tr><th>ID</th><th>Action</th><th>Detected Behavior</th><th>Date</th></tr>
                          </thead>
                          <tbody>
                            <tr>
                              <td colSpan={4} className="text-center italic text-gray-500 py-2">
                                No Results Found
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </fieldset>

                  {/* Billing Info Table */}
                  <fieldset className="admin-fieldset">
                    <legend className="admin-legend">Billing Info</legend>
                    <table className="admin-grid w-full text-xs">
                      <tbody>
                        <tr><td className="font-bold w-28">Billing Name:</td><td>{selectedUser.displayName}</td></tr>
                        <tr><td className="font-bold">Billing Email:</td><td>{selectedUser.email || "N/A"}</td></tr>
                        <tr><td className="font-bold">Payment Method:</td><td>Brickla Direct Pay</td></tr>
                      </tbody>
                    </table>
                  </fieldset>

                  {/* Punishments */}
                  <fieldset className="admin-fieldset">
                    <legend className="admin-legend">Punishments</legend>
                    {!selectedUser.warnings || selectedUser.warnings.length === 0 ? (
                      <div className="text-xs text-gray-500 italic p-2">Sem punições registradas contra este usuário.</div>
                    ) : (
                      <table className="admin-grid w-full text-[11px]">
                        <thead>
                          <tr><th>ID</th><th>Action</th><th>Moderator</th><th>Created</th><th>Expiration</th></tr>
                        </thead>
                        <tbody>
                          {selectedUser.warnings.map((w: any, idx: number) => (
                            <tr key={idx}>
                              <td className="font-mono">{w.id || idx + 1}</td>
                              <td>{w.reason}</td>
                              <td>{w.issuedBy || "Admin"}</td>
                              <td className="font-mono">{w.date ? new Date(w.date).toLocaleDateString() : "N/A"}</td>
                              <td className="text-center">
                                <button onClick={() => handleRevokeWarning(selectedUser, w.id)} className="admin-btn admin-btn-red text-[9px] py-0 px-1">
                                  Revoke
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </fieldset>
                </div>

                {/* Right Column */}
                <div className="space-y-4">
                  {/* User Notes */}
                  <fieldset className="admin-fieldset">
                    <legend className="admin-legend">User Notes</legend>
                    <div className="space-y-2">
                      <div className="border border-gray-400 bg-[#f7f7f7] p-2 max-h-32 overflow-y-auto space-y-1 text-xs font-mono">
                        {su.internalNotes ? (
                          <div className="p-1 bg-white border border-gray-300">
                            <b>Note:</b> {su.internalNotes}
                          </div>
                        ) : (
                          <div className="text-gray-500 italic">Sem notas internas gravadas.</div>
                        )}
                      </div>
                      <textarea
                        value={internalNote}
                        onChange={(e) => setInternalNote(e.target.value)}
                        placeholder="Escreva uma nova nota interna..."
                        className="w-full h-16 border border-gray-400 p-1.5 text-xs bg-white text-black font-sans resize-none"
                      />
                      <button onClick={() => handleSaveInternalNotes(selectedUser)} className="admin-btn text-xs">
                        Add Note
                      </button>
                    </div>
                  </fieldset>

                  {/* Update User Form */}
                  <fieldset className="admin-fieldset">
                    <legend className="admin-legend">Update User</legend>
                    <div className="space-y-2 text-xs">
                      <div>
                        <span className="font-bold block text-[11px] mb-0.5">Blurb / Bio:</span>
                        <textarea
                          value={userAdminBlurb}
                          onChange={(e) => setUserAdminBlurb(e.target.value)}
                          className="w-full h-16 border border-gray-400 p-1 text-xs bg-white text-black font-sans resize-none"
                        />
                      </div>
                      <div>
                        <span className="font-bold block text-[11px] mb-0.5">RoleSet / Cargo:</span>
                        <select
                          value={userAdminRole}
                          onChange={(e) => setUserAdminRole(e.target.value)}
                          className="w-full border border-gray-400 p-1 text-xs bg-white text-black font-bold"
                        >
                          <option value="user">User (Comum)</option>
                          <option value="mod">Moderator</option>
                          <option value="dev">Developer</option>
                          <option value="co">Admin / Co-Owner</option>
                        </select>
                      </div>
                      <div>
                        <span className="font-bold block text-[11px] mb-0.5">Brickla Club Membership:</span>
                        <select
                          value={userAdminMembership}
                          onChange={(e) => setUserAdminMembership(e.target.value)}
                          className="w-full border border-gray-400 p-1 text-xs bg-white text-black font-bold"
                        >
                          <option value="Standard">Standard Member</option>
                          <option value="Brickla Club">Brickla Club</option>
                          <option value="Super Brickla Club">Super Brickla Club</option>
                          <option value="VIP Gold">VIP Gold Club</option>
                        </select>
                      </div>
                      <button
                        onClick={async () => {
                          try {
                            const userRef = doc(db, "users", selectedUser.uid);
                            await updateDoc(userRef, {
                              blurb: userAdminBlurb,
                              role: userAdminRole,
                              isAdmin: userAdminRole === "co",
                            });
                            setSelectedUser({
                              ...selectedUser,
                              role: userAdminRole as any,
                              isAdmin: userAdminRole === "co",
                            });
                            alert(`Usuário ${selectedUser.displayName} atualizado com sucesso!`);
                          } catch (err: any) {
                            alert("Erro ao atualizar usuário: " + err.message);
                          }
                        }}
                        className="admin-btn admin-btn-blue text-xs mt-1"
                      >
                        Update User
                      </button>
                    </div>
                  </fieldset>

                  {/* Give and Take Currency & Items */}
                  <fieldset className="admin-fieldset">
                    <legend className="admin-legend">Give and Take</legend>
                    <div className="space-y-3 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="w-24 font-bold">Parts (P$):</span>
                        <input
                          type="number"
                          value={advGivePartsVal}
                          onChange={(e) => setAdvGivePartsVal(e.target.value)}
                          className="w-20 border border-gray-400 p-1 text-xs"
                        />
                        <button
                          onClick={async () => {
                            const amt = parseInt(advGivePartsVal) || 0;
                            const next = (su.parts || 0) + amt;
                            setSelectedUser({ ...selectedUser, parts: next } as any);
                            await updateDoc(doc(db, "users", selectedUser.uid), { parts: next, robux: next });
                            alert(`Adicionado P$ ${amt} para ${selectedUser.displayName}`);
                          }}
                          className="admin-btn text-xs"
                        >
                          Give Parts
                        </button>
                        <button
                          onClick={async () => {
                            const amt = parseInt(advGivePartsVal) || 0;
                            const next = Math.max(0, (su.parts || 0) - amt);
                            setSelectedUser({ ...selectedUser, parts: next } as any);
                            await updateDoc(doc(db, "users", selectedUser.uid), { parts: next, robux: next });
                            alert(`Removido P$ ${amt} de ${selectedUser.displayName}`);
                          }}
                          className="admin-btn admin-btn-red text-xs"
                        >
                          Take Parts
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="w-24 font-bold">Tickets (T$):</span>
                        <input
                          type="number"
                          value={advGiveTicketsVal}
                          onChange={(e) => setAdvGiveTicketsVal(e.target.value)}
                          className="w-20 border border-gray-400 p-1 text-xs"
                        />
                        <button
                          onClick={async () => {
                            const amt = parseInt(advGiveTicketsVal) || 0;
                            const next = (su.tix || 0) + amt;
                            setSelectedUser({ ...selectedUser, tix: next } as any);
                            await updateDoc(doc(db, "users", selectedUser.uid), { tix: next });
                            alert(`Adicionado T$ ${amt} para ${selectedUser.displayName}`);
                          }}
                          className="admin-btn text-xs"
                        >
                          Give Tix
                        </button>
                      </div>
                    </div>
                  </fieldset>
                </div>
              </div>
              );
            })()}
          </div>
        )}

        {/* 4. MODERATE USER PAGE (users-moderateuser) */}
        {activeTab === "users-moderateuser" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Moderate User Review</legend>
              {!selectedUser ? (
                <p className="text-xs text-gray-500 p-4">Selecione um usuário no menu suspenso acima para revisar.</p>
              ) : (
                <div className="space-y-4 text-xs">
                  <div className="p-3 bg-[#ffffec] border border-gray-400 font-bold">
                    Revisando usuário: <span className="text-blue-900">{selectedUser.displayName}</span> (ID: {selectedUser.sequentialId || selectedUser.uid})
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Auto-fill buttons */}
                    <div className="space-y-2">
                      <div className="font-bold border-b border-gray-300 pb-1">Preenchimento Rápido:</div>
                      <div className="flex flex-wrap gap-1">
                        {["Spam", "Swear", "Personal Info", "Dating", "Inappropriate Talk", "Link", "Harassment", "Scam"].map((reason) => (
                          <button
                            key={reason}
                            onClick={() => setWarnReason(`Violation of Brickla Rules: ${reason}`)}
                            className="admin-btn text-[10px] py-1 px-2"
                          >
                            {reason}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="space-y-2">
                      <div className="font-bold border-b border-gray-300 pb-1">Ação de Moderação:</div>
                      <div className="space-y-1 text-xs">
                        <label className="flex items-center gap-2 cursor-pointer font-bold">
                          <input type="radio" name="modact" checked={modActionSelected === "Warn"} onChange={() => setModActionSelected("Warn")} />
                          Avisar (Warning)
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer font-bold text-red-700">
                          <input type="radio" name="modact" checked={modActionSelected === "Ban"} onChange={() => setModActionSelected("Ban")} />
                          Banir Usuário
                        </label>
                      </div>

                      <textarea
                        value={warnReason}
                        onChange={(e) => setWarnReason(e.target.value)}
                        placeholder="Nota para o usuário..."
                        className="w-full h-16 border border-gray-400 p-1 text-xs bg-white text-black font-sans resize-none mt-2"
                      />

                      <button
                        onClick={async () => {
                          if (modActionSelected === "Warn") {
                            await handleAddWarning(selectedUser, warnReason || "Rule violation");
                          } else {
                            await handleApplyBan(selectedUser, "1", warnReason || "Rule violation");
                          }
                          setWarnReason("");
                        }}
                        className="admin-btn admin-btn-blue text-xs w-full py-1.5"
                      >
                        Submit Action
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </fieldset>
          </div>
        )}

        {/* 5. ABUSE REPORTS PAGE */}
        {activeTab === "reports" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Abuse Reports Queue ({reports.length})</legend>
              <table className="admin-grid w-full text-xs">
                <thead>
                  <tr>
                    <th>Date / Type</th>
                    <th>Target</th>
                    <th>Reason / Details</th>
                    <th>Reporter</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.length === 0 ? (
                    <tr><td colSpan={5} className="text-center italic py-4">Nenhuma denúncia no momento.</td></tr>
                  ) : (
                    reports.map((r) => (
                      <tr key={r.id}>
                        <td>{r.type || "General"}</td>
                        <td className="font-bold">{r.reportedName || r.targetName || "Unknown"}</td>
                        <td>{r.reason || r.motivo || r.details || "N/A"}</td>
                        <td>{r.reporterName || "Guest"}</td>
                        <td className="text-center">
                          <button
                            onClick={async () => {
                              await deleteDoc(doc(db, "reports", r.id));
                              alert("Denúncia descartada!");
                            }}
                            className="admin-btn text-[10px] py-0 px-2"
                          >
                            Dismiss
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </fieldset>
          </div>
        )}

        {/* 6. PUNISHMENTS LOG PAGE */}
        {activeTab === "punishments" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Histórico de Punições Registradas</legend>
              <table className="admin-grid w-full text-xs">
                <thead>
                  <tr>
                    <th>Target User</th>
                    <th>Action / Type</th>
                    <th>Issued By</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {users.flatMap((u) => (u.warnings || []).map((w: any, idx: number) => (
                    <tr key={u.uid + "_" + idx}>
                      <td className="font-bold text-blue-900">{u.displayName}</td>
                      <td><span className="admin-pill bg-amber-200 text-amber-900">Warn</span></td>
                      <td>{w.issuedBy || "Staff"}</td>
                      <td>{w.reason}</td>
                    </tr>
                  )))}
                  {users.filter(u => u.bannedUntil).map((u) => (
                    <tr key={"ban_" + u.uid}>
                      <td className="font-bold text-red-700">{u.displayName}</td>
                      <td><span className="admin-pill bg-red-200 text-red-900">Ban</span></td>
                      <td>Staff</td>
                      <td>{u.banReason || "Administrative Decision"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </fieldset>
          </div>
        )}

        {/* 7. ASSETS MODERATION PAGE */}
        {activeTab === "assets" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Assets Moderation Queue</legend>
              <div className="mb-2 flex items-center gap-2 text-xs">
                <span>Filter Status:</span>
                <select
                  value={assetStatusFilter}
                  onChange={(e) => setAssetStatusFilter(e.target.value as any)}
                  className="border border-gray-400 p-1 text-xs bg-white text-black font-bold"
                >
                  <option value="All">All</option>
                  <option value="Pending">Pending</option>
                  <option value="Approved">Approved</option>
                  <option value="Declined">Declined</option>
                </select>
              </div>

              <table className="admin-grid w-full text-xs">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Creator</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {assets
                    .filter((a) => assetStatusFilter === "All" || (a as any).moderationStatus === assetStatusFilter.toLowerCase())
                    .map((a) => (
                      <tr key={a.id}>
                        <td className="font-mono">{a.sequentialId || a.id}</td>
                        <td className="font-bold">{a.name}</td>
                        <td>{a.type}</td>
                        <td>{a.creator || "SYSTEM"}</td>
                        <td>
                          <span className={`admin-pill ${a.isModerated ? "bg-red-200 text-red-900" : "bg-green-200 text-green-900"}`}>
                            {(a as any).moderationStatus || (a.isModerated ? "Declined" : "Approved")}
                          </span>
                        </td>
                        <td className="text-center space-x-1">
                          <button onClick={() => handleModerateAsset(a.id!, "approved")} className="admin-btn admin-btn-green text-[10px] py-0 px-2">
                            Approve
                          </button>
                          <button onClick={() => handleModerateAsset(a.id!, "declined")} className="admin-btn admin-btn-red text-[10px] py-0 px-2">
                            Decline
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </fieldset>
          </div>
        )}

        {/* 8. PAYMENTS PAGE */}
        {activeTab === "payments" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Payments & Economy Transactions Log</legend>
              <table className="admin-grid w-full text-xs">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>ID</th>
                    <th>Parts (P$)</th>
                    <th>Role</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.uid}>
                      <td className="font-bold text-blue-900">{u.displayName}</td>
                      <td className="font-mono">{u.sequentialId || "N/A"}</td>
                      <td className="font-mono font-bold text-emerald-800">P$ {u.parts || 0}</td>
                      <td>{u.role || "User"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </fieldset>
          </div>
        )}

        {/* 9. SITE BANNERS PAGE */}
        {activeTab === "site_banners" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Gerenciador de Avisos do Site (Stacked Banners)</legend>
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <button onClick={handleAddBanner} disabled={adminBanners.length >= 3} className="admin-btn admin-btn-green text-xs">
                    + Adicionar Aviso ({adminBanners.length}/3)
                  </button>
                  <button onClick={handleSaveSiteBanners} disabled={isSavingBanners} className="admin-btn admin-btn-blue text-xs">
                    {bannerSaveSuccess ? "Salvo com Sucesso!" : "Salvar Todos os Avisos"}
                  </button>
                </div>

                {adminBanners.map((banner, index) => (
                  <div key={banner.id || index} className="p-3 border border-gray-300 bg-white space-y-2 text-xs">
                    <div className="flex justify-between items-center font-bold">
                      <span>Barra de Aviso #{index + 1}</span>
                      <div className="flex gap-1">
                        <button onClick={() => handleMoveBanner(index, "up")} disabled={index === 0} className="admin-btn text-[10px] py-0 px-1">
                          ↑
                        </button>
                        <button onClick={() => handleMoveBanner(index, "down")} disabled={index === adminBanners.length - 1} className="admin-btn text-[10px] py-0 px-1">
                          ↓
                        </button>
                        <button onClick={() => handleRemoveBanner(index)} className="admin-btn admin-btn-red text-[10px] py-0 px-1">
                          Remover
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={banner.text || ""}
                        onChange={(e) => handleUpdateBanner(index, { text: e.target.value })}
                        placeholder="Texto do aviso..."
                        className="border border-gray-400 p-1 text-xs bg-white text-black"
                      />
                      <div className="flex items-center gap-2">
                        <span>Cor:</span>
                        <input
                          type="color"
                          value={banner.bgColor || "#cc0000"}
                          onChange={(e) => handleUpdateBanner(index, { bgColor: e.target.value })}
                          className="w-8 h-6 border border-gray-300 cursor-pointer"
                        />
                        <input
                          type="text"
                          value={banner.bgColor || "#cc0000"}
                          onChange={(e) => handleUpdateBanner(index, { bgColor: e.target.value })}
                          className="w-20 border border-gray-400 p-1 text-xs uppercase"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
          </div>
        )}

        {/* 10. SERVER CONTROLS PAGE */}
        {activeTab === "server_controls" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Controles Globais do Servidor</legend>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-3 border border-gray-300 bg-[#f7f7f7] space-y-2">
                  <div className="font-bold uppercase">Modo de Manutenção</div>
                  <button
                    onClick={() => handleUpdateSystemSettings({ maintenanceMode: !globalSettings?.maintenanceMode })}
                    className={`admin-btn w-full py-1.5 text-xs ${globalSettings?.maintenanceMode ? "admin-btn-red" : "admin-btn-green"}`}
                  >
                    {globalSettings?.maintenanceMode ? "Desativar Manutenção" : "Ativar Manutenção"}
                  </button>
                </div>

                <div className="p-3 border border-gray-300 bg-[#f7f7f7] space-y-2">
                  <div className="font-bold uppercase">Cadastro de Novos Usuários</div>
                  <button
                    onClick={() => handleUpdateSystemSettings({ registrationEnabled: globalSettings?.registrationEnabled === false ? true : false })}
                    className={`admin-btn w-full py-1.5 text-xs ${globalSettings?.registrationEnabled === false ? "admin-btn-green" : "admin-btn-red"}`}
                  >
                    {globalSettings?.registrationEnabled === false ? "Abrir Cadastros" : "Bloquear Cadastros"}
                  </button>
                </div>
              </div>
            </fieldset>

            {/* Publicar Comunicado */}
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Publicar Anúncio no Fórum</legend>
              <div className="space-y-2 text-xs">
                <input
                  type="text"
                  value={announcementTitle}
                  onChange={(e) => setAnnouncementTitle(e.target.value)}
                  placeholder="Assunto do anúncio..."
                  className="w-full border border-gray-400 p-1.5 text-xs bg-white text-black"
                />
                <textarea
                  value={announcement}
                  onChange={(e) => setAnnouncement(e.target.value)}
                  placeholder="Texto da mensagem..."
                  className="w-full h-20 border border-gray-400 p-1.5 text-xs bg-white text-black font-sans resize-none"
                />
                <button onClick={handleSendAnnouncement} className="admin-btn admin-btn-blue text-xs">
                  Publicar Anúncio
                </button>
              </div>
            </fieldset>
          </div>
        )}

        {/* 11. FIRESTORE EDITOR PAGE */}
        {activeTab === "database_editor" && adminRole === "co" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Firestore Collection Editor</legend>
              <div className="space-y-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold">Coleção:</span>
                  <select
                    value={selectedCollection}
                    onChange={(e) => {
                      setSelectedCollection(e.target.value as any);
                      setEditingDocId(null);
                    }}
                    className="border border-gray-400 p-1 text-xs bg-white text-black font-bold"
                  >
                    <option value="users">users</option>
                    <option value="games">games</option>
                    <option value="assets">assets</option>
                    <option value="reports">reports</option>
                  </select>
                </div>

                <div className="grid grid-cols-12 gap-4">
                  <div className="col-span-4 border border-gray-400 max-h-80 overflow-y-auto p-1 font-mono text-[11px]">
                    {dbDocs.map((doc) => (
                      <div
                        key={doc.id}
                        onClick={() => {
                          setEditingDocId(doc.id);
                          setEditingDocJson(JSON.stringify(doc, null, 2));
                        }}
                        className={`p-1 cursor-pointer truncate ${editingDocId === doc.id ? "bg-[#336699] text-white font-bold" : "hover:bg-gray-200"}`}
                      >
                        📄 {doc.id}
                      </div>
                    ))}
                  </div>

                  <div className="col-span-8 space-y-2">
                    {editingDocId ? (
                      <div>
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-mono font-bold">Doc ID: {editingDocId}</span>
                          <button onClick={handleSaveDocToFirestore} className="admin-btn admin-btn-blue text-xs">
                            Salvar Firestore
                          </button>
                        </div>
                        <textarea
                          value={editingDocJson}
                          onChange={(e) => setEditingDocJson(e.target.value)}
                          className="w-full h-72 font-mono text-xs p-2 border border-gray-400 bg-gray-950 text-green-400"
                        />
                      </div>
                    ) : (
                      <div className="p-8 text-center text-gray-500 italic">Selecione um documento ao lado.</div>
                    )}
                  </div>
                </div>
              </div>
            </fieldset>
          </div>
        )}

        {/* 12. AUDIT LOGS PAGE */}
        {activeTab === "audit_logs" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Audit System Logs Record ({auditLogs.length})</legend>
              <table className="admin-grid w-full text-xs">
                <thead>
                  <tr>
                    <th>Date/Time</th>
                    <th>Action</th>
                    <th>Actor</th>
                    <th>Target</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.slice(0, 100).map((log) => (
                    <tr key={log.id}>
                      <td className="font-mono text-[10px]">{log.timestamp ? new Date(log.timestamp).toLocaleString() : "N/A"}</td>
                      <td className="font-bold">{log.action}</td>
                      <td>{log.actor}</td>
                      <td>{log.target}</td>
                      <td>{log.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </fieldset>
          </div>
        )}

        {/* 13. CHANGE THEME PAGE (changetheme) */}
        {activeTab === "changetheme" && (
          <div className="space-y-4">
            <fieldset className="admin-fieldset">
              <legend className="admin-legend">Change Admin Theme</legend>
              <div className="space-y-3 text-xs p-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold">Tema do Painel:</span>
                  <select
                    value={adminTheme}
                    onChange={(e) => setAdminTheme(e.target.value as any)}
                    className="border border-gray-400 p-1 text-xs bg-white text-black font-bold"
                  >
                    <option value="default">Brickla Classic (Padrão WebForms)</option>
                    <option value="dark">Brickla Slate Gray (Modo Escuro)</option>
                    <option value="rbx2">Brickla Dark</option>
                    <option value="obc">VIP Gold & Crimson</option>
                    <option value="invert">Inverter Cores (High Contrast)</option>
                  </select>
                </div>
                <p className="text-gray-500 italic">
                  Altera instantaneamente o tema visual e esquema de cores de todo o Painel de Moderação Admin.
                </p>
              </div>
            </fieldset>
          </div>
        )}
      </div>
    </div>
  );
}

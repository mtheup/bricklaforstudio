import React, { useState, useEffect, useRef } from 'react';
import { db, auth, ensureAnonymousAuth } from '../firebase';
import { collection, query, orderBy, onSnapshot, addDoc, doc, updateDoc, increment, where, deleteDoc, getCountFromServer, collectionGroup } from 'firebase/firestore';
import { ForumThread, ForumReply, UserProfile, DEFAULT_GUEST_AVATAR } from '../types';
import { Pin, Lock, Loader2 } from 'lucide-react';
import { Link, useParams, useNavigate, useLocation } from 'react-router-dom';
import { useLanguage } from '../contexts/LanguageContext';
import { Avatar3D } from './Avatar3D';
import { CreatorName } from './CreatorName';
import { subscribeToUserProfile } from '../hooks/useResolvedAvatar';
import { uploadToCloudinary } from '../services/cloudinary';
import { filterBadWords } from '../utils';
import appConfig from '../config/appConfig';

function ForumAttachmentImage({ src, language }: { src?: string; language: 'pt' | 'en' }) {
  const [hasError, setHasError] = useState(false);
  const [expanded, setExpanded] = useState(false);

  if (!src || !src.trim()) return null;

  if (hasError) {
    return (
      <div className="mt-3 pt-2 border-t border-gray-200 block">
        <div className="inline-block border border-gray-400 bg-[#f4f4f4] px-3 py-2 text-[11px] text-gray-600 font-sans">
          {language === 'pt' ? '[Imagem anexada indisponível]' : '[Attached image unavailable]'}
        </div>
      </div>
    );
  }

  return (
    <div className="mt-3 block">
      <img
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        onClick={() => setExpanded(true)}
        title={language === 'pt' ? 'Clique para ampliar' : 'Click to enlarge'}
        className="block max-w-full sm:max-w-[460px] max-h-[340px] w-auto h-auto object-contain cursor-pointer"
      />

      {expanded && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setExpanded(false)}
        >
          <div
            className="border border-gray-400 bg-[#eeeeee] p-1.5 max-w-[92vw] max-h-[90vh] flex flex-col shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#444444] text-white px-3 py-1 text-xs font-bold flex justify-between items-center mb-1">
              <span>{language === 'pt' ? 'Visualizar Imagem' : 'View Image'}</span>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="px-2 py-0.5 bg-[#eeeeee] text-black border border-gray-400 text-[11px] font-bold hover:bg-white cursor-pointer"
              >
                {language === 'pt' ? 'Fechar' : 'Close'}
              </button>
            </div>
            <div className="bg-white border border-gray-300 p-2 overflow-auto flex items-center justify-center">
              <img
                src={src}
                alt={language === 'pt' ? 'Anexo ampliado' : 'Enlarged attachment'}
                referrerPolicy="no-referrer"
                className="block max-w-[85vw] max-h-[78vh] w-auto h-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface CategoryConfig {
  key: string;
  title: { en: string; pt: string };
  desc: { en: string; pt: string };
}

const CATEGORIES_OFFICIAL: CategoryConfig[] = [
  {
    key: 'announcements',
    title: { en: 'Announcements', pt: 'Anúncios' },
    desc: { en: 'Official announcements, updates, and news from the Brickla Team.', pt: 'Anúncios oficiais, atualizações e notícias da Equipe Brickla.' }
  },
  {
    key: 'feedbacks',
    title: { en: 'Feedbacks & Suggestions', pt: 'Sugestões & Feedbacks' },
    desc: { en: 'Do you have suggestions or feedback? Share it here with us!', pt: 'Você tem sugestões ou feedbacks? Compartilhe aqui conosco!' }
  },
  {
    key: 'gamedev',
    title: { en: 'Game Discussion', pt: 'Discussão de Jogos' },
    desc: { en: 'Discuss about game development, scripting, building, and map design.', pt: 'Converse sobre desenvolvimento de jogos, programação, construção e design de mapas.' }
  }
];

const CATEGORIES_COMMUNITY: CategoryConfig[] = [
  {
    key: 'general',
    title: { en: 'General Discussion', pt: 'Discussão Geral' },
    desc: { en: 'A popular hangout where community members talk about various topics.', pt: 'Ponto de encontro popular onde membros da comunidade conversam sobre vários tópicos.' }
  },
  {
    key: 'clans',
    title: { en: 'Clans & Guilds', pt: 'Clãs & Guildas' },
    desc: { en: 'Talk about your building groups, clans, coalitions, and teams.', pt: 'Converse sobre seus grupos de construção, clãs, coalizões e equipes.' }
  },
  {
    key: 'offtopic',
    title: { en: 'Off Topic', pt: 'Off Topic' },
    desc: { en: 'If it does not fit in any other subforum, share it here.', pt: 'Se o seu assunto não se encaixa em nenhum outro fórum, envie por aqui.' }
  }
];

export function ForumPage({ user: _user, profile }: { user?: any, profile: UserProfile | null }) {
  const { language, t } = useLanguage();
  const hasModRights = !!profile?.isAdmin || profile?.role === 'co' || profile?.role === 'dev' || profile?.role === 'mod';
  const [threads, setThreads] = useState<ForumThread[]>([]);
  const location = useLocation();
  const { state } = location;
  const isMobileRoute = location.pathname.startsWith('/m/');
  const routePrefix = isMobileRoute ? '/m' : '';
  const [activeCategoryKey, setActiveCategoryKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (state && typeof state === 'object' && 'categoryKey' in state) {
      setActiveCategoryKey((state as any).categoryKey);
    }
  }, [state]);
  
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newImageFile, setNewImageFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  // Fetch threads
  useEffect(() => {
    const q = query(collection(db, 'threads'), orderBy('createdAt', 'desc'));
    return onSnapshot(q, snap => {
      const loadedThreads = snap.docs.map(d => ({ id: d.id, ...d.data() } as ForumThread));
      setThreads(loadedThreads);
    });
  }, []);

  // Filter threads for active subforum
  const getSubforumThreads = (catKey: string, queryStr = '') => {
    const matched = threads.filter(t => (t.category || 'general') === catKey);
    
    // Sort pinned on top
    const sorted = [...matched].sort((a, b) => {
      const pinA = a.isPinned ? 1 : 0;
      const pinB = b.isPinned ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    if (!queryStr.trim()) return sorted;
    return sorted.filter(t => 
      t.title.toLowerCase().includes(queryStr.toLowerCase()) || 
      t.content.toLowerCase().includes(queryStr.toLowerCase())
    );
  };

  const getCategoryStats = (catKey: string) => {
    const catThreads = threads.filter(t => (t.category || 'general') === catKey);
    const threadCount = catThreads.length;
    const replyCountTotal = catThreads.reduce((sum, t) => sum + (t.replyCount || 0), 0);
    
    let lastPost = "-";
    if (catThreads.length > 0) {
      const sorted = [...catThreads].sort((a,b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      const latest = sorted[0];
      lastPost = `${new Date(latest.createdAt).toLocaleDateString(language === 'pt' ? 'pt-BR' : 'en-US')} ${t('forum.postedBy')} ${latest.author}`;
    }

    return { 
      threads: threadCount, 
      posts: threadCount + replyCountTotal, 
      lastPost 
    };
  };

  const currentCategory = [...CATEGORIES_OFFICIAL, ...CATEGORIES_COMMUNITY].find(c => c.key === activeCategoryKey);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeCategoryKey) return;
    if (isUploading) return;

    // Security check: normal user trying to post on announcements
    if (activeCategoryKey === 'announcements' && !hasModRights) {
      alert("Only administrative users can post to the Announcements subforum.");
      return;
    }

    setIsUploading(true);
    try {
      let imageUrl = '';
      if (newImageFile) {
        imageUrl = await uploadToCloudinary(newImageFile, 'image');
      }

      await addDoc(collection(db, 'threads'), {
        title: filterBadWords(newTitle.trim()),
        content: filterBadWords(newContent.trim()),
        author: profile.displayName,
        authorId: profile.uid,
        isPinned: false,
        views: 0,
        replyCount: 0,
        category: activeCategoryKey,
        createdAt: new Date().toISOString(),
        ...(imageUrl ? { imageUrl } : {})
      });
      
      setNewTitle('');
      setNewContent('');
      setNewImageFile(null);
      setShowCreate(false);
    } catch (err: any) {
      console.error(err);
      alert(err?.message || (language === 'pt' ? 'Falha ao postar tópico. Tente novamente.' : 'Failed to post topic. Please try again.'));
    } finally {
      setIsUploading(false);
    }
  };

  // RENDER SUBFORUM DETAILED THREAD LIST
  if (activeCategoryKey && currentCategory) {
    const subthreads = getSubforumThreads(activeCategoryKey, searchQuery);
    const isAnnouncements = activeCategoryKey === 'announcements';
    const canPost = !isAnnouncements || (hasModRights);
    const isOfficial = CATEGORIES_OFFICIAL.some(c => c.key === activeCategoryKey);
    const catGroupTitle = isOfficial 
      ? (language === 'pt' ? 'Tópicos do Brickla' : 'Brickla Topics') 
      : (language === 'pt' ? 'Tópicos da Comunidade' : 'Community Topics');

    const renderThreadPagination = (replyCount: number, threadId: string) => {
      if (!replyCount || replyCount < 1) return null;
      const maxPages = Math.ceil(replyCount / 10);
      if (maxPages <= 1) return null;
      
      const pages = [];
      for (let i = 1; i <= Math.min(3, maxPages); i++) {
        pages.push(i);
      }
      
      return (
        <span className="text-[11px] text-[#03519c] font-normal ml-1.5 select-text font-sans">
          ( <span className="space-x-1">
            {pages.map((p, idx) => (
              <React.Fragment key={p}>
                {idx > 0 && ', '}
                <Link to={`${routePrefix}/forum/thread/${threadId}`} className="hover:underline">{p}</Link>
              </React.Fragment>
            ))}
            {maxPages > 3 && (
              <> ... <Link to={`${routePrefix}/forum/thread/${threadId}`} className="hover:underline">{maxPages}</Link></>
            )}
          </span> )
        </span>
      );
    };

    const formatTimeOrDate = (dateString: string) => {
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return dateString;
      
      const now = new Date();
      const isToday = date.getDate() === now.getDate() &&
                      date.getMonth() === now.getMonth() &&
                      date.getFullYear() === now.getFullYear();
                      
      const day = String(date.getDate()).padStart(2, '0');
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthStr = months[date.getMonth()];
      
      let hours = date.getHours();
      const minutes = String(date.getMinutes()).padStart(2, '0');
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12;
      hours = hours ? hours : 12;
      const timeStr = `${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
      
      if (isToday) {
        return timeStr;
      } else {
        return `${day} ${monthStr} ${date.getFullYear()}`;
      }
    };

    return (
      <div className="max-w-5xl mx-auto p-4 md:p-6 font-sans select-text mb-16 text-black bg-white">
        
        {/* 1. Category Breadcrumb & Utility Header Links */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 mb-6">
          <div className="text-[13px] text-blue-700 font-normal flex items-center flex-wrap gap-1.5">
            <span 
              className="hover:underline cursor-pointer" 
              onClick={() => { setActiveCategoryKey(null); setSearchQuery(''); setShowCreate(false); }}
            >
              Brickla Fórum
            </span>
            <span>&gt;</span>
            <span 
              className="hover:underline cursor-pointer" 
              onClick={() => { setActiveCategoryKey(null); setSearchQuery(''); setShowCreate(false); }}
            >
              {catGroupTitle}
            </span>
            <span>&gt;</span>
            <span className="font-bold text-gray-800">
              {currentCategory.title[language]}
            </span>
          </div>

          <div className="flex gap-2 items-center text-[13px] text-blue-700 font-semibold shrink-0">
            <span 
              className="hover:underline cursor-pointer" 
              onClick={() => { setActiveCategoryKey(null); setSearchQuery(''); setShowCreate(false); }}
            >
              {language === 'pt' ? 'Página inicial' : 'Home'}
            </span>
            <span className="text-gray-300 font-normal">|</span>
            <span 
              className="hover:underline cursor-pointer" 
              onClick={() => {
                const sInput = document.getElementById('forum-search-input');
                if (sInput) sInput.focus();
              }}
            >
              {language === 'pt' ? 'Pesquisar' : 'Search'}
            </span>
          </div>
        </div>

        {/* 2. Topic Creation and Category Search Controls Row */}
        <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 mb-4">
          <div>
            {profile && canPost ? (
              <button 
                onClick={() => setShowCreate(!showCreate)} 
                className="px-4 py-1 bg-[#eeeeee] border border-gray-400 font-extrabold text-xs text-black shadow-sm active:translate-y-px hover:bg-gray-100 cursor-pointer rounded-sm"
              >
                {language === 'pt' ? 'Novo tópico' : 'New Topic'}
              </button>
            ) : (
              <div />
            )}
          </div>

          <div className="flex items-center justify-end gap-1.5 text-xs text-black font-extrabold select-text">
            <span>{language === 'pt' ? 'Pesquisar neste fórum:' : 'Search this forum:'}</span>
            <input 
              id="forum-search-input"
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="bg-white border border-gray-400 px-1.5 py-0.5 text-xs text-black focus:outline-none w-44 rounded-sm"
              placeholder="..."
            />
            <button className="px-2.5 py-0.5 bg-[#eeeeee] border border-gray-400 font-extrabold text-xs text-black active:translate-y-px rounded-sm hover:bg-gray-100 cursor-pointer">
              {language === 'pt' ? 'Ir' : 'Go'}
            </button>
          </div>
        </div>

        {/* Category Description Tag */}
        <div className="bg-[#fcfcfc] border border-gray-200 p-2.5 text-xs text-gray-500 mb-6 italic rounded shadow-inner">
          {currentCategory.desc[language]}
        </div>

        {/* Create Thread Form */}
        {showCreate && (
          <div className="mb-6">
            <div
              className="bg-[#444444] text-white px-4 py-1.5 text-xs font-extrabold uppercase tracking-wide relative flex justify-between items-center"
              style={{ clipPath: 'polygon(0% 0%, 97% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}
            >
              <span>{language === 'pt' ? 'Criar Novo Tópico' : 'Create a New Topic'}</span>
            </div>
            <div className="border border-gray-400 bg-[#eeeeee] p-1 shadow-inner">
              <form onSubmit={handleCreate} className="p-3 space-y-3 bg-white border border-gray-300">
                <div>
                  <label className="block text-[11px] font-bold text-gray-800 mb-1">
                    {language === 'pt' ? 'Assunto:' : 'Subject:'}
                  </label>
                  <input
                    value={newTitle}
                    onChange={e => setNewTitle(e.target.value)}
                    className="w-full border border-gray-400 px-2 py-1 text-xs bg-white text-black focus:outline-none focus:border-[#03519c]"
                    placeholder={language === 'pt' ? 'Título do tópico' : 'Topic title'}
                    required
                    maxLength={100}
                    disabled={isUploading}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-800 mb-1">
                    {language === 'pt' ? 'Mensagem:' : 'Message:'}
                  </label>
                  <textarea
                    value={newContent}
                    onChange={e => setNewContent(e.target.value)}
                    className="w-full border border-gray-400 p-2 text-xs bg-white text-black h-32 resize-y focus:outline-none focus:border-[#03519c] font-sans"
                    placeholder={language === 'pt' ? 'Escreva sua mensagem aqui...' : 'Write your message here...'}
                    required
                    maxLength={2500}
                    disabled={isUploading}
                  />
                </div>

                {/* Classic Image Attachment Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-200">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="cursor-pointer px-3 py-1 bg-[#eeeeee] border border-gray-400 text-black hover:bg-gray-100 text-xs font-extrabold shadow-sm active:translate-y-px rounded-sm">
                      <span>{language === 'pt' ? 'Anexar Imagem...' : 'Attach Image...'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={e => {
                          if (e.target.files && e.target.files[0]) {
                            setNewImageFile(e.target.files[0]);
                          }
                        }}
                        disabled={isUploading}
                      />
                    </label>
                    {newImageFile && (
                      <div className="flex items-center gap-2 text-xs text-black bg-[#f7f7f7] border border-gray-300 px-2 py-0.5">
                        <span className="truncate max-w-[200px] font-bold">{newImageFile.name}</span>
                        <button
                          type="button"
                          onClick={() => setNewImageFile(null)}
                          className="text-red-700 hover:underline font-bold cursor-pointer"
                          disabled={isUploading}
                        >
                          [{language === 'pt' ? 'remover' : 'remove'}]
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreate(false)}
                      className="px-3 py-1 bg-[#eeeeee] border border-gray-400 font-extrabold text-xs text-black hover:bg-gray-100 active:translate-y-px rounded-sm cursor-pointer"
                      disabled={isUploading}
                    >
                      {language === 'pt' ? 'Cancelar' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      disabled={isUploading}
                      className="px-4 py-1 bg-[#eeeeee] border border-gray-400 font-extrabold text-xs text-black shadow-sm hover:bg-gray-100 active:translate-y-px rounded-sm flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isUploading && <Loader2 size={12} className="animate-spin" />}
                      <span>{language === 'pt' ? 'Postar Tópico' : 'Post Topic'}</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* 3. Forum Threads Table */}
        <div className="border border-gray-300 bg-white">
          {/* Black/Gray Table Header exactly like the second image */}
          <div className="grid grid-cols-12 bg-[#444444] text-white text-[13px] font-bold py-2.5 px-3">
            <div className="col-span-7 px-1 flex items-center">
              {language === 'pt' ? 'Assunto' : 'Subject'}
            </div>
            <div className="col-span-2 text-left pl-1">
              {language === 'pt' ? 'Autor' : 'Author'}
            </div>
            <div className="col-span-1 text-center">
              {language === 'pt' ? 'Respostas' : 'Replies'}
            </div>
            <div className="col-span-1 text-center">
              {language === 'pt' ? 'Vistas' : 'Views'}
            </div>
            <div className="col-span-1 text-right pr-2">
              {language === 'pt' ? 'Última publicação' : 'Last post'}
            </div>
          </div>

          <div className="divide-y divide-gray-200">
            {subthreads.length === 0 ? (
              <div className="text-center py-20 text-xs text-gray-400 italic">
                {t('forum.noThreads')}
              </div>
            ) : (
              subthreads.map(thread => {
                return (
                  <div key={thread.id} className="grid grid-cols-12 items-center py-3.5 px-3 hover:bg-[#fafafa] transition-colors">
                    {/* Topic Title with custom pagination (7 columns, no icon) */}
                    <div className="col-span-7 px-1 text-left leading-tight">
                      <Link 
                        to={`${routePrefix}/forum/thread/${thread.id}`} 
                        className="text-[#03519c] font-bold text-[13px] hover:underline inline-flex items-center gap-1.5 flex-wrap"
                      >
                        {thread.isPinned && (
                          <span className="p-0.5 bg-amber-100 text-amber-600 rounded inline-flex items-center justify-center shrink-0" title={language === 'pt' ? 'Fixado' : 'Pinned'}>
                            <Pin size={11} className="rotate-45 fill-current" />
                          </span>
                        )}
                        {thread.isLocked && (
                          <span className="p-0.5 bg-red-100 text-red-600 rounded inline-flex items-center justify-center shrink-0" title={language === 'pt' ? 'Trancado' : 'Locked'}>
                            <Lock size={11} className="fill-current" />
                          </span>
                        )}
                        <span>{filterBadWords(thread.title)}</span>
                      </Link>
                      {renderThreadPagination(thread.replyCount || 0, thread.id)}
                    </div>

                    {/* Author Link */}
                    <div className="col-span-2 text-left truncate text-[#03519c] font-bold text-[13px] pl-1">
                      <Link to={`${routePrefix}/user/${thread.authorId}`} className="hover:underline">
                        <CreatorName userId={thread.authorId} fallback={thread.author} />
                      </Link>
                    </div>

                    {/* Reply Count (dash if 0) */}
                    <div className="col-span-1 text-center text-xs font-semibold text-black">
                      {thread.replyCount && thread.replyCount > 0 ? thread.replyCount.toLocaleString('pt-BR') : '-'}
                    </div>

                    {/* Views */}
                    <div className="col-span-1 text-center text-xs font-semibold text-black">
                      {thread.views && thread.views > 0 ? thread.views.toLocaleString('pt-BR') : '1'}
                    </div>

                    {/* Last Post details */}
                    <div className="col-span-1 text-right text-[11px] text-black pr-2 select-text leading-snug">
                      {thread.isPinned && !thread.replyCount ? (
                        <div>
                          <div className="font-bold text-gray-800">{language === 'pt' ? 'Postagem fixada' : 'Pinned post'}</div>
                          <Link to={`${routePrefix}/user/${thread.authorId}`} className="text-gray-500 hover:underline"><CreatorName userId={thread.authorId} fallback={thread.author} /></Link>
                        </div>
                      ) : (
                        <div>
                          <div className="font-bold text-gray-800">{formatTimeOrDate(thread.createdAt)}</div>
                          <Link to={`${routePrefix}/user/${thread.authorId}`} className="text-gray-500 hover:underline truncate max-w-[100px] inline-block align-bottom"><CreatorName userId={thread.authorId} fallback={thread.author} /></Link>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    );
  }

  // RENDER DYNAMIC SUBFORUMS LIST DIRECTORY (HOME PAGE FORUM)
  return (
    <div className={`space-y-6 font-sans select-text max-w-5xl mx-auto p-2 ${isMobileRoute ? '' : 'scale-95 origin-top'} mb-16`}>
      
      {/* Brickla Official Subforums Group */}
      <div className="space-y-1 relative">
         <div className="bg-[#444444] text-white px-4 py-2 text-xs font-extrabold uppercase tracking-wide relative flex justify-between items-center" style={{ clipPath: 'polygon(0% 0%, 97% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
            <span>{language === 'pt' ? 'Tópicos do Brickla' : 'Brickla Topics'}</span>
         </div>
         
         <div className="border border-gray-400 bg-[#eeeeee] p-1 shadow-inner">
            <div className="grid grid-cols-12 bg-[#c0d3ff] border border-gray-300 text-[10px] font-extrabold uppercase p-1">
              <div className="col-span-7">{t('forum.topic')}</div>
              <div className="col-span-2 text-center">{t('forum.threads')}</div>
              <div className="col-span-1 text-center">{t('forum.posts')}</div>
              <div className="col-span-2 text-center">{t('forum.lastpost')}</div>
            </div>

            <div className="bg-white divide-y divide-gray-200 border-l border-r border-b border-gray-300">
              {CATEGORIES_OFFICIAL.map(cat => {
                const stats = getCategoryStats(cat.key);
                return (
                  <div key={cat.key} className="grid grid-cols-12 items-center p-3 hover:bg-gray-50 transition-colors">
                    <div className="col-span-7 pr-2">
                       <button 
                         onClick={() => setActiveCategoryKey(cat.key)} 
                         className="text-blue-700 font-extrabold text-[13px] hover:underline text-left block cursor-pointer"
                       >
                         {cat.title[language]}
                       </button>
                       <span className="text-[10px] text-gray-500 italic block mt-0.5 leading-snug">{cat.desc[language]}</span>
                    </div>
                    <div className="col-span-2 text-center font-mono text-[11px] text-gray-700">{stats.threads}</div>
                    <div className="col-span-1 text-center font-mono text-[11px] text-gray-700">{stats.posts}</div>
                    <div className="col-span-2 text-center text-[10px] text-gray-500 leading-tight border-l border-gray-100 pl-1">
                      {stats.lastPost}
                    </div>
                  </div>
                );
              })}
            </div>
         </div>
      </div>

      {/* Community Club Houses Group */}
      <div className="space-y-1 relative">
         <div className="bg-[#444444] text-white px-4 py-2 text-xs font-extrabold uppercase tracking-wide relative flex justify-between items-center" style={{ clipPath: 'polygon(0% 0%, 97% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
            <span>{language === 'pt' ? 'Tópicos da Comunidade' : 'Community Topics'}</span>
         </div>

         <div className="border-b border-l border-r border-gray-400 bg-[#eeeeee] p-1 shadow-inner">
            <div className="grid grid-cols-12 bg-[#c0d3ff] border border-gray-300 text-[10px] font-extrabold uppercase p-1">
              <div className="col-span-7">{t('forum.topic')}</div>
              <div className="col-span-2 text-center">{t('forum.threads')}</div>
              <div className="col-span-1 text-center">{t('forum.posts')}</div>
              <div className="col-span-2 text-center">{t('forum.lastpost')}</div>
            </div>

            <div className="bg-white divide-y divide-gray-200 border-l border-r border-b border-gray-300">
              {CATEGORIES_COMMUNITY.map(cat => {
                const stats = getCategoryStats(cat.key);
                return (
                  <div key={cat.key} className="grid grid-cols-12 items-center p-3 hover:bg-gray-50 transition-colors">
                    <div className="col-span-7 pr-2 font-sans">
                       <button 
                         onClick={() => setActiveCategoryKey(cat.key)} 
                         className="text-blue-700 font-extrabold text-[13px] hover:underline text-left block cursor-pointer"
                       >
                         {cat.title[language]}
                       </button>
                       <span className="text-[10px] text-gray-500 italic block mt-0.5 leading-snug">{cat.desc[language]}</span>
                    </div>
                    <div className="col-span-2 text-center font-mono text-[11px] text-gray-700">{stats.threads}</div>
                    <div className="col-span-1 text-center font-mono text-[11px] text-gray-700">{stats.posts}</div>
                    <div className="col-span-2 text-center text-[10px] text-gray-500 leading-tight border-l border-gray-100 pl-1">
                      {stats.lastPost}
                    </div>
                  </div>
                );
              })}
            </div>
         </div>
      </div>

    </div>
  );
}

export function ThreadPage({ profile }: { profile: UserProfile | null }) {
  const { language } = useLanguage();
  const hasModRights = !!profile?.isAdmin || profile?.role === 'co' || profile?.role === 'dev' || profile?.role === 'mod';
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith('/m/');
  const routePrefix = isMobileRoute ? '/m' : '';
  const [thread, setThread] = useState<ForumThread | null>(null);
  const [replies, setReplies] = useState<ForumReply[]>([]);
  const [replyContent, setReplyContent] = useState('');
  const [replyImageFile, setReplyImageFile] = useState<File | null>(null);
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const replyTextareaRef = useRef<HTMLTextAreaElement>(null);

  // Author profiles lookup dictionary
  const [authorProfiles, setAuthorProfiles] = useState<Record<string, UserProfile>>({});
  const registeredListeners = useRef<Set<string>>(new Set());

  // Category threads for Next/Prev navigation
  const [categoryThreads, setCategoryThreads] = useState<ForumThread[]>([]);

  // 1. Load active Thread and Replies
  useEffect(() => {
    if (!id) return;
    const unsub = onSnapshot(doc(db, 'threads', id), d => {
      if (d.exists()) {
        setThread({ id: d.id, ...d.data() } as ForumThread);
        
        // Increment view count (ensure anonymous auth if visitor isn't signed in)
        if (!sessionStorage.getItem(`viewed_${id}`)) {
          sessionStorage.setItem(`viewed_${id}`, 'true');
          const incView = () => updateDoc(doc(db, 'threads', id), { views: increment(1) }).catch(() => {});
          if (auth.currentUser) {
            void incView();
          } else {
            ensureAnonymousAuth().then(() => incView()).catch(() => {});
          }
        }
      }
    });

    const q = query(collection(db, 'threads', id, 'replies'), orderBy('createdAt', 'asc'));
    const unsubReplies = onSnapshot(q, snap => {
      setReplies(snap.docs.map(d => ({ id: d.id, ...d.data() } as ForumReply)));
    });

    return () => { unsub(); unsubReplies(); };
  }, [id]);

  // 2. Fetch general category threads for Next / Previous thread buttons
  useEffect(() => {
    if (!thread?.category) return;
    const q = query(
      collection(db, 'threads'),
      where('category', '==', thread.category),
      orderBy('createdAt', 'desc')
    );
    return onSnapshot(q, snap => {
      setCategoryThreads(snap.docs.map(d => ({ id: d.id, ...d.data() } as ForumThread)));
    });
  }, [thread?.category]);

  // 3. Real-time sub-listener for poster profiles via centralized profile cache
  useEffect(() => {
    const uids = new Set<string>();
    if (thread) uids.add(thread.authorId);
    replies.forEach(r => uids.add(r.authorId));

    uids.forEach(uid => {
      if (!uid || registeredListeners.current.has(uid)) return;
      registeredListeners.current.add(uid);

      subscribeToUserProfile(uid, async up => {
        if (up) {
          let postCount = up.forumPostCount || 0;
          try {
             const threadsQ = query(collection(db, 'threads'), where('authorId', '==', uid));
             const threadsCount = await getCountFromServer(threadsQ);
             postCount = threadsCount.data().count;
             
             try {
               const repliesQ = query(collectionGroup(db, 'replies'), where('authorId', '==', uid));
               const repliesCount = await getCountFromServer(repliesQ);
               postCount += repliesCount.data().count;
             } catch(e) {
               console.warn("Replies count error:", e);
             }
          } catch(e) {
             console.error("Post count error:", e);
          }

          setAuthorProfiles(prev => ({
            ...prev,
            [uid]: { ...up, uid, forumPostCount: postCount }
          }));
        }
      });
    });
  }, [thread, replies]);

  const handleTogglePin = async () => {
    if (!thread || !id || !hasModRights) return;
    await updateDoc(doc(db, 'threads', id), {
      isPinned: !thread.isPinned
    });
  };

  const handleToggleLock = async () => {
    if (!thread || !id || !hasModRights) return;
    await updateDoc(doc(db, 'threads', id), {
      isLocked: !thread.isLocked
    });
  };

  const handleDeleteThread = async () => {
    if (!thread || !id || !hasModRights) return;
    if (await (window as any).customConfirm(language === 'pt' ? 'Tem certeza que deseja excluir este tópico e todas as suas respostas?' : 'Are you sure you want to delete this thread and all of its replies?')) {
      await deleteDoc(doc(db, 'threads', id));
      navigate(`${routePrefix}/forum`, { state: { categoryKey: thread.category } });
    }
  };

  const handleDeleteReply = async (replyId: string) => {
    if (!id || !hasModRights) return;
    if (await (window as any).customConfirm(language === 'pt' ? 'Tem certeza que deseja excluir esta resposta?' : 'Are you sure you want to delete this reply?')) {
      await deleteDoc(doc(db, 'threads', id, 'replies', replyId));
      await updateDoc(doc(db, 'threads', id), { replyCount: increment(-1) });
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !id || !thread || isSubmittingReply) return;
    
    if (thread.isLocked && !hasModRights) {
      alert(language === 'pt' ? 'Este tópico está trancado.' : 'This thread is locked.');
      return;
    }

    setIsSubmittingReply(true);
    try {
      let imageUrl = '';
      if (replyImageFile) {
        imageUrl = await uploadToCloudinary(replyImageFile, 'image');
      }

      await addDoc(collection(db, 'threads', id, 'replies'), {
        content: filterBadWords(replyContent.trim()),
        author: profile.displayName,
        authorId: profile.uid,
        createdAt: new Date().toISOString(),
        ...(imageUrl ? { imageUrl } : {})
      });
      
      await updateDoc(doc(db, 'threads', id), { replyCount: increment(1) });
      setReplyContent('');
      setReplyImageFile(null);
    } catch (err: any) {
      console.error(err);
      alert(err?.message || (language === 'pt' ? 'Erro ao enviar resposta. Tente novamente.' : 'Failed to post reply. Please try again.'));
    } finally {
      setIsSubmittingReply(false);
    }
  };

  // Date format helpers
  const formatJoinedDate = (dateString?: string) => {
    if (!dateString) return '04 Dec 2026';
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return '04 Dec 2026';
    
    const day = String(date.getDate()).padStart(2, '0');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[date.getMonth()];
    const year = date.getFullYear();
    
    return `${day} ${month} ${year}`;
  };

  const formatPostDate = (dateString: string) => {
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return dateString;
    
    const day = String(date.getDate()).padStart(2, '0');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[date.getMonth()];
    const year = date.getFullYear();
    
    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12;
    const strTime = `${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
    
    return `${day} ${month} ${year} ${strTime}`;
  };

  const getPostCount = (uid: string) => {
    return authorProfiles[uid]?.forumPostCount || 1;
  };

  if (!thread) {
    return (
      <div className="p-12 text-center text-xs font-bold text-gray-500 font-sans">
        {language === 'pt' ? 'Carregando tópico...' : 'Loading topic...'}
      </div>
    );
  }

  // Next and Previous indexes
  const currentIndex = categoryThreads.findIndex(t => t.id === id);
  const nextThread = currentIndex !== -1 && currentIndex > 0 ? categoryThreads[currentIndex - 1] : null;
  const prevThread = currentIndex !== -1 && currentIndex < categoryThreads.length - 1 ? categoryThreads[currentIndex + 1] : null;

  // Breadcrumbs calculation
  const categoryKey = thread.category || 'general';
  const isOfficial = CATEGORIES_OFFICIAL.some(c => c.key === categoryKey);
  const currentCategory = [...CATEGORIES_OFFICIAL, ...CATEGORIES_COMMUNITY].find(c => c.key === categoryKey);
  const currentCatTitle = currentCategory ? currentCategory.title[language] : 'General Discussion';
  const catGroupTitle = isOfficial 
    ? (language === 'pt' ? 'Tópicos do Brickla' : 'Brickla Topics') 
    : (language === 'pt' ? 'Tópicos da Comunidade' : 'Community Topics');

  // Build unified post list (Original Post + Replies)
  const originalPostItem = {
    id: `op_${thread.id}`,
    isOriginal: true,
    replyId: null as string | null,
    postNumber: 1,
    author: thread.author,
    authorId: thread.authorId,
    content: thread.content,
    imageUrl: thread.imageUrl,
    createdAt: thread.createdAt,
  };

  const replyItems = replies.map((r, idx) => ({
    id: r.id,
    isOriginal: false,
    replyId: r.id,
    postNumber: idx + 2,
    author: r.author,
    authorId: r.authorId,
    content: r.content,
    imageUrl: r.imageUrl,
    createdAt: r.createdAt,
  }));

  const allPosts = sortOrder === 'asc'
    ? [originalPostItem, ...replyItems]
    : [...replyItems.slice().reverse(), originalPostItem];

  const scrollToReply = () => {
    replyTextareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => replyTextareaRef.current?.focus(), 150);
  };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6 font-sans select-text mb-16 text-black bg-white">
      {/* 1. Classic Breadcrumbs & Prev/Next Thread Links */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 mb-4">
        <div className="text-[13px] text-[#03519c] font-normal flex items-center flex-wrap gap-1.5">
          <span
            className="hover:underline cursor-pointer"
            onClick={() => navigate(`${routePrefix}/forum`)}
          >
            Brickla Fórum
          </span>
          <span className="text-gray-600">&gt;</span>
          <span
            className="hover:underline cursor-pointer"
            onClick={() => navigate(`${routePrefix}/forum`, { state: { categoryKey: null } })}
          >
            {catGroupTitle}
          </span>
          <span className="text-gray-600">&gt;</span>
          <span
            className="hover:underline cursor-pointer font-bold"
            onClick={() => navigate(`${routePrefix}/forum`, { state: { categoryKey } })}
          >
            {currentCatTitle}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs text-[#03519c] font-bold shrink-0">
          {prevThread ? (
            <Link to={`${routePrefix}/forum/thread/${prevThread.id}`} className="hover:underline">
              &laquo; {language === 'pt' ? 'Tópico Anterior' : 'Previous Thread'}
            </Link>
          ) : (
            <span className="text-gray-400">&laquo; {language === 'pt' ? 'Tópico Anterior' : 'Previous Thread'}</span>
          )}
          <span className="text-gray-300 font-normal">|</span>
          {nextThread ? (
            <Link to={`${routePrefix}/forum/thread/${nextThread.id}`} className="hover:underline">
              {language === 'pt' ? 'Próximo Tópico' : 'Next Thread'} &raquo;
            </Link>
          ) : (
            <span className="text-gray-400">{language === 'pt' ? 'Próximo Tópico' : 'Next Thread'} &raquo;</span>
          )}
        </div>
      </div>

      {/* 2. Classic Action & Sort Controls Row */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {profile && (!thread.isLocked || hasModRights) && (
            <button
              type="button"
              onClick={scrollToReply}
              className="px-4 py-1 bg-[#eeeeee] border border-gray-400 font-extrabold text-xs text-black shadow-sm active:translate-y-px hover:bg-gray-100 cursor-pointer rounded-sm"
            >
              {language === 'pt' ? 'Responder' : 'Post a Reply'}
            </button>
          )}

          {hasModRights && (
            <>
              <button
                type="button"
                onClick={handleTogglePin}
                className="px-3 py-1 bg-[#eeeeee] border border-gray-400 font-bold text-xs text-black hover:bg-gray-100 active:translate-y-px cursor-pointer rounded-sm"
              >
                {thread.isPinned
                  ? (language === 'pt' ? 'Desafixar' : 'Unpin')
                  : (language === 'pt' ? 'Fixar' : 'Pin')}
              </button>
              <button
                type="button"
                onClick={handleToggleLock}
                className="px-3 py-1 bg-[#eeeeee] border border-gray-400 font-bold text-xs text-black hover:bg-gray-100 active:translate-y-px cursor-pointer rounded-sm"
              >
                {thread.isLocked
                  ? (language === 'pt' ? 'Destrancar' : 'Unlock')
                  : (language === 'pt' ? 'Trancar' : 'Lock')}
              </button>
              <button
                type="button"
                onClick={handleDeleteThread}
                className="px-3 py-1 bg-[#eeeeee] border border-gray-400 font-bold text-xs text-red-700 hover:bg-red-50 active:translate-y-px cursor-pointer rounded-sm"
              >
                {language === 'pt' ? 'Excluir Tópico' : 'Delete Thread'}
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-xs text-black font-extrabold">
          <span>{language === 'pt' ? 'Classificar:' : 'Sort:'}</span>
          <select
            value={sortOrder}
            onChange={e => setSortOrder(e.target.value as 'asc' | 'desc')}
            className="border border-gray-400 bg-white text-xs px-1.5 py-0.5 rounded-sm focus:outline-none cursor-pointer"
          >
            <option value="asc">{language === 'pt' ? 'Mais antigos primeiro' : 'Oldest to newest'}</option>
            <option value="desc">{language === 'pt' ? 'Mais recentes primeiro' : 'Newest to oldest'}</option>
          </select>
        </div>
      </div>

      {/* 3. Classic Thread Table Frame (matches /forum directory style) */}
      <div className="space-y-1 relative">
        <div
          className="bg-[#444444] text-white px-4 py-2 text-xs font-extrabold tracking-wide relative flex justify-between items-center"
          style={{ clipPath: 'polygon(0% 0%, 97% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}
        >
          <div className="flex items-center gap-2 truncate pr-4">
            {thread.isPinned && (
              <span className="text-yellow-300 font-bold">
                [{language === 'pt' ? 'Fixado' : 'Pinned'}]
              </span>
            )}
            {thread.isLocked && (
              <span className="text-red-300 font-bold">
                [{language === 'pt' ? 'Trancado' : 'Locked'}]
              </span>
            )}
            <span className="truncate">{filterBadWords(thread.title)}</span>
          </div>
        </div>

        <div className="border border-gray-400 bg-[#eeeeee] p-1 shadow-inner">
          {/* Sub-header row */}
          <div className="grid grid-cols-12 bg-[#c0d3ff] border border-gray-300 text-[10px] font-extrabold uppercase py-1.5 px-3 text-black">
            <div className="col-span-12 md:col-span-3">
              {language === 'pt' ? 'Autor' : 'Author'}
            </div>
            <div className="hidden md:block md:col-span-9 pl-3">
              {language === 'pt' ? 'Mensagem' : 'Message'}
            </div>
          </div>

          {/* Posts List */}
          <div className="bg-white divide-y divide-gray-300 border-l border-r border-b border-gray-300">
            {allPosts.map((post, idx) => {
              const postProfile = authorProfiles[post.authorId];
              const isOnline = postProfile?.status === 'website' || postProfile?.status === 'ingame';
              const isStaff = postProfile?.isAdmin || postProfile?.role === 'co' || postProfile?.role === 'dev' || postProfile?.role === 'mod';
              const rowBg = idx % 2 === 0 ? 'bg-white' : 'bg-[#f8f8f8]';

              return (
                <div key={post.id} className={`grid grid-cols-12 ${rowBg}`}>
                  {/* Left Column: Poster Info */}
                  <div className="col-span-12 md:col-span-3 p-3 border-b md:border-b-0 md:border-r border-gray-300 flex flex-col items-start bg-[#f3f3f3]/60">
                    <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${isOnline ? 'bg-green-600' : 'bg-gray-400'}`}
                        title={isOnline ? 'Online' : 'Offline'}
                      />
                      {isStaff && (
                        <img
                          src={appConfig.assets.logoIcon}
                          alt="Staff"
                          className="w-3.5 h-3.5 object-contain shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      )}
                      <Link
                        to={`${routePrefix}/user/${post.authorId}`}
                        className="text-[#03519c] font-extrabold hover:underline text-xs break-all"
                      >
                        <CreatorName userId={post.authorId} fallback={post.author} />
                      </Link>
                    </div>

                    {/* 3D Character Avatar resolved directly from authorId */}
                    <div className="w-28 h-32 flex items-center justify-center overflow-hidden my-1">
                      <Avatar3D
                        userId={post.authorId}
                        avatar={postProfile?.avatar || DEFAULT_GUEST_AVATAR}
                        role={postProfile?.role || (postProfile?.isAdmin ? 'co' : undefined)}
                      />
                    </div>

                    {/* User Forum Stats */}
                    <div className="text-[11px] text-gray-800 mt-2 space-y-0.5 w-full border-t border-gray-200 pt-1.5">
                      <div>
                        <span className="font-bold">{language === 'pt' ? 'Ingresso:' : 'Joined:'}</span>{' '}
                        <span>{formatJoinedDate(postProfile?.createdAt)}</span>
                      </div>
                      <div>
                        <span className="font-bold">{language === 'pt' ? 'Posts:' : 'Posts:'}</span>{' '}
                        <span className="font-mono tabular-nums">{getPostCount(post.authorId)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Post Content & Attachment */}
                  <div className="col-span-12 md:col-span-9 p-3.5 flex flex-col justify-between min-h-[160px]">
                    <div>
                      {/* Post Timestamp Header */}
                      <div className="border-b border-gray-200 pb-1.5 mb-3 flex justify-between items-center text-[11px] text-gray-500">
                        <span>
                          <strong className="text-gray-700">{language === 'pt' ? 'Postado:' : 'Posted:'}</strong>{' '}
                          {formatPostDate(post.createdAt)}
                        </span>
                        {!post.isOriginal && hasModRights && post.replyId && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDeleteReply(post.replyId!)}
                              className="text-red-700 hover:underline font-bold cursor-pointer text-[11px]"
                            >
                              [{language === 'pt' ? 'Excluir' : 'Delete'}]
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Text Body (Strictly separated from attachment container) */}
                      <div className="text-[13px] text-black whitespace-pre-wrap break-words leading-relaxed font-sans">
                        {filterBadWords(post.content)}
                      </div>

                      {/* Attached Image Block */}
                      {post.imageUrl && (
                        <ForumAttachmentImage src={post.imageUrl} language={language} />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. Classic Reply Box */}
      <div className="mt-6">
        {profile ? (
          thread.isLocked && !hasModRights ? (
            <div className="border border-gray-400 bg-[#eeeeee] p-1 shadow-inner">
              <div className="bg-white border border-gray-300 p-3 text-xs text-gray-700 font-bold text-center">
                {language === 'pt'
                  ? 'Este tópico está trancado. Novas respostas não são permitidas.'
                  : 'This thread is locked. New replies are not allowed.'}
              </div>
            </div>
          ) : (
            <div className="space-y-1 relative">
              <div
                className="bg-[#444444] text-white px-4 py-1.5 text-xs font-extrabold uppercase tracking-wide relative flex justify-between items-center"
                style={{ clipPath: 'polygon(0% 0%, 97% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}
              >
                <span>{language === 'pt' ? 'Responder ao Tópico' : 'Post a Reply'}</span>
                {thread.isLocked && (
                  <span className="text-[10px] text-yellow-300 font-bold">
                    [{language === 'pt' ? 'Tópico Trancado - Modo Staff' : 'Locked Thread - Staff Mode'}]
                  </span>
                )}
              </div>

              <div className="border border-gray-400 bg-[#eeeeee] p-1 shadow-inner">
                <form onSubmit={handleReply} className="bg-white border border-gray-300 p-3 space-y-3">
                  <div>
                    <textarea
                      ref={replyTextareaRef}
                      value={replyContent}
                      onChange={e => setReplyContent(e.target.value)}
                      className="w-full border border-gray-400 p-2 text-xs bg-white text-black h-28 resize-y focus:outline-none focus:border-[#03519c] font-sans"
                      placeholder={language === 'pt' ? 'Digite sua resposta aqui...' : 'Type your reply here...'}
                      required
                      maxLength={1500}
                      disabled={isSubmittingReply}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-200">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="cursor-pointer px-3 py-1 bg-[#eeeeee] border border-gray-400 text-black hover:bg-gray-100 text-xs font-extrabold shadow-sm active:translate-y-px rounded-sm">
                        <span>{language === 'pt' ? 'Anexar Imagem...' : 'Attach Image...'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={e => {
                            if (e.target.files && e.target.files[0]) {
                              setReplyImageFile(e.target.files[0]);
                            }
                          }}
                          disabled={isSubmittingReply}
                        />
                      </label>
                      {replyImageFile && (
                        <div className="flex items-center gap-2 text-xs text-black bg-[#f7f7f7] border border-gray-300 px-2 py-0.5">
                          <span className="truncate max-w-[180px] font-bold">{replyImageFile.name}</span>
                          <button
                            type="button"
                            onClick={() => setReplyImageFile(null)}
                            className="text-red-700 hover:underline font-bold cursor-pointer"
                            disabled={isSubmittingReply}
                          >
                            [{language === 'pt' ? 'remover' : 'remove'}]
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmittingReply}
                      className="px-5 py-1 bg-[#eeeeee] border border-gray-400 font-extrabold text-xs text-black shadow-sm hover:bg-gray-100 active:translate-y-px rounded-sm flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isSubmittingReply && <Loader2 size={12} className="animate-spin" />}
                      <span>{language === 'pt' ? 'Postar Resposta' : 'Post Reply'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )
        ) : (
          <div className="border border-gray-400 bg-[#eeeeee] p-1 shadow-inner">
            <div className="bg-white border border-gray-300 p-3 text-xs text-gray-700 flex items-center justify-between">
              <span>
                {language === 'pt'
                  ? 'Faça login na sua conta Brickla para responder a este tópico.'
                  : 'Log in to your Brickla account to reply to this thread.'}
              </span>
              <Link
                to="/login"
                className="px-4 py-1 bg-[#eeeeee] border border-gray-400 font-extrabold text-xs text-black hover:bg-gray-100 rounded-sm"
              >
                {language === 'pt' ? 'Entrar' : 'Login'}
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

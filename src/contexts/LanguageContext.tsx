import React, { createContext, useContext, useEffect, useState } from 'react';

type Language = 'en' | 'pt';

interface Translations {
  [key: string]: {
    en: string;
    pt: string;
  };
}

const translations: Translations = {
  // Navigation & General
  'nav.home': { en: 'My Brickla', pt: 'Meu Brickla' },
  'nav.games': { en: 'Games', pt: 'Jogos' },
  'nav.catalog': { en: 'Catalog', pt: 'Catálogo' },
  'nav.people': { en: 'People', pt: 'Pessoas' },
  'nav.build': { en: 'Build', pt: 'Construir' },
  'nav.contests': { en: 'Contests', pt: 'Concursos' },
  'nav.forum': { en: 'Forum', pt: 'Fórum' },
  'nav.help': { en: 'Help', pt: 'Ajuda' },
  
  // Auth & Profile
  'auth.login': { en: 'Login', pt: 'Entrar' },
  'auth.signup': { en: 'Sign up', pt: 'Cadastrar' },
  'auth.logout': { en: 'Log Out', pt: 'Sair' },
  
  // Sub Navigation
  'subnav.home': { en: 'Home', pt: 'Início' },
  'subnav.profile': { en: 'Profile', pt: 'Perfil' },
  'subnav.friends': { en: 'Friends', pt: 'Amigos' },
  'subnav.avatar': { en: 'Avatar', pt: 'Avatar' },
  'subnav.parts': { en: 'Parts', pt: 'Partes' },
  'subnav.search': { en: 'Search', pt: 'Buscar' },
  
  // Footer
  'footer.privacy': { en: 'Privacy Policy', pt: 'Política de Privacidade' },
  'footer.contact': { en: 'Contact Us', pt: 'Fale Conosco' },
  'footer.about': { en: 'About Us', pt: 'Sobre Nós' },
  'footer.jobs': { en: 'Jobs', pt: 'Trabalhe Conosco' },

  // Profile
  'profile.activeplaces': { en: 'Active Places', pt: 'Mapas Ativos' },
  'profile.friends': { en: 'Friends', pt: 'Amigos' },
  'profile.favorites': { en: 'Favorites', pt: 'Favoritos' },
  'profile.sendrequest': { en: 'Send Friend request', pt: 'Adicionar Amigo' },

  // Catalog
  'catalog.title': { en: 'Catalog', pt: 'Catálogo' },
  'catalog.search': { en: 'Search items...', pt: 'Pesquisar itens...' },
  'catalog.searchBtn': { en: 'Search', pt: 'Pesquisar' },
  'catalog.creator': { en: 'Creator: ', pt: 'Criador: ' },
  'catalog.created': { en: 'Created: ', pt: 'Criado em: ' },
  'catalog.sold': { en: 'Total sold: ', pt: 'Total vendido: ' },
  'catalog.price': { en: 'Price', pt: 'Preço' },
  'catalog.owned': { en: 'OWNED', pt: 'ADQUIRIDO' },
  'catalog.free': { en: 'P$ FREE', pt: 'P$ GRÁTIS' },
  'catalog.buyBtn': { en: 'Buy with P$', pt: 'Comprar com P$' },
  'catalog.buying': { en: 'Buying...', pt: 'Comprando...' },
  'catalog.offSale': { en: 'Off Sale', pt: 'Fora de Venda' },
  'catalog.recommendations': { en: 'Recommendations', pt: 'Recomendações' },
  'catalog.report': { en: 'Report!', pt: 'Denunciar!' },
  'catalog.description': { en: 'Description:', pt: 'Descrição:' },

  // Forum
  'forum.title': { en: 'Forum', pt: 'Fórum' },
  'forum.search': { en: 'Search threads...', pt: 'Pesquisar tópicos...' },
  'forum.searchBtn': { en: 'Search', pt: 'Pesquisar' },
  'forum.topic': { en: 'Topic', pt: 'Tópico' },
  'forum.threads': { en: 'Threads', pt: 'Tópicos' },
  'forum.posts': { en: 'Posts', pt: 'Mensagens' },
  'forum.replies': { en: 'Replies', pt: 'Respostas' },
  'forum.views': { en: 'Views', pt: 'Leituras' },
  'forum.lastpost': { en: 'Last Post', pt: 'Última Mensagem' },
  'forum.newthread': { en: 'New Thread', pt: 'Novo Tópico' },
  'forum.postreply': { en: 'Post Reply', pt: 'Postar Resposta' },
  'forum.replyBtn': { en: 'Reply', pt: 'Responder' },
  'forum.postedBy': { en: 'By', pt: 'Por' },
  'forum.back': { en: '← Back to Forum', pt: '← Voltar ao Fórum' },
  'forum.createForm': { en: 'Create New Topic', pt: 'Criar Novo Tópico' },
  'forum.newTitle': { en: 'Title', pt: 'Título' },
  'forum.newContent': { en: 'Content', pt: 'Conteúdo' },
  'forum.noThreads': { en: 'No threads found matching your search.', pt: 'Nenhum tópico encontrado correspondente à pesquisa.' },

  // Bonus Round
  'bonus.title': { en: 'Bonus Round', pt: 'Rodada Bônus' },
  'bonus.referrer': { en: 'Referrer:', pt: 'Amigo que indicou (usuário):' },
  'bonus.subtitle': { en: 'If sent here by a friend, enter your friend username', pt: 'Se foi enviado aqui por um amigo, insira o nome de usuário do seu amigo' },
  'bonus.submit': { en: 'Submit', pt: 'Enviar' },
  'bonus.skip': { en: 'No thanks, skip this', pt: 'Não, obrigado, pular isso' },

  // Games page
  'games.games': { en: 'Games', pt: 'Jogos' },
  'games.recentlyplayed': { en: 'Recently played', pt: 'Jogados recentemente' },
  'games.favorites': { en: 'Favorites', pt: 'Favoritos' },
  'games.sortedby': { en: 'Sorted by', pt: 'Classificado por' },
  'games.popular': { en: 'Popular', pt: 'Popular' },
  'games.featured': { en: 'Featured', pt: 'Destaques' },
  'games.bybrickla': { en: 'By Brickla', pt: 'Por Brickla' },
  'games.nogames': { en: 'No games found.', pt: 'Nenhum jogo encontrado.' },
  'games.by': { en: 'by ', pt: 'por ' },
  'games.online': { en: 'online', pt: 'online' },
  'games.personOnline': { en: 'person online', pt: 'pessoa online' },
  'games.peopleOnline': { en: 'people online', pt: 'pessoas online' },
};

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguage] = useState<Language>('pt');

  useEffect(() => {
    // Detect from local storage or default strictly to Portuguese
    const stored = localStorage.getItem('brickla-lang') as Language;
    if (stored && (stored === 'en' || stored === 'pt')) {
      setLanguage(stored);
    } else {
      setLanguage('pt');
    }
  }, []);

  const handleSetLanguage = (lang: Language) => {
    setLanguage(lang);
    localStorage.setItem('brickla-lang', lang);
  };

  const t = (key: string): string => {
    return translations[key]?.[language] || key;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage: handleSetLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    // Fallback for non-wrapped components
    return { language: 'pt' as Language, setLanguage: () => {}, t: (k: string) => k };
  }
  return context;
};

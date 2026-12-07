import { useLanguage } from '../contexts/LanguageContext';
import appConfig from '../config/appConfig';

export function PrivacyPolicy() {
  const { language } = useLanguage();
  const isPt = language === 'pt';
  
  return (
    <div className="max-w-5xl mx-auto mt-8 mb-16 px-4">
      <div className="bg-white border border-gray-400 p-4 shadow-sm font-sans">
        <div className="bg-[#333333] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase tracking-wider relative mb-4" style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
          {isPt ? 'Política de Privacidade' : 'Privacy Policy'}
        </div>
        <div className="p-2 space-y-4 text-xs text-black leading-relaxed">
          <p className="font-bold text-sm mb-4">
            {isPt ? 'Política de Privacidade' : 'Privacy Policy'}
          </p>
          <p>
            {isPt 
              ? 'A sua privacidade é importante para o Brickla.'
              : 'Your privacy is important to Brickla.'}
          </p>
          <p>
            {isPt 
              ? 'Esta Política de Privacidade explica quais informações coletamos, por que as coletamos e como as protegemos.'
              : 'This Privacy Policy explains what information we collect, why we collect it and how we protect it.'}
          </p>
          <p>
            {isPt 
              ? 'Ao usar o Brickla, você concorda com esta Política de Privacidade.'
              : 'By using Brickla, you agree to this Privacy Policy.'}
          </p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '1. Informações que Coletamos' : '1. Information We Collect'}</h2>
          <p>{isPt ? 'Podemos coletar informações como:' : 'We may collect information such as:'}</p>
          
          <h3 className="font-bold mt-2">{isPt ? 'Informações da Conta' : 'Account Information'}</h3>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Nome de usuário' : 'Username'}</li>
            <li>{isPt ? 'Endereço de email' : 'Email address'}</li>
            <li>{isPt ? 'Data de nascimento' : 'Date of birth'}</li>
          </ul>

          <h3 className="font-bold mt-2">{isPt ? 'Informações Técnicas' : 'Technical Information'}</h3>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Endereço IP' : 'IP address'}</li>
            <li>{isPt ? 'Tipo de navegador' : 'Browser type'}</li>
            <li>{isPt ? 'Sistema operacional' : 'Operating system'}</li>
            <li>{isPt ? 'Informações do dispositivo' : 'Device information'}</li>
            <li>{isPt ? 'Configurações de idioma' : 'Language settings'}</li>
          </ul>

          <h3 className="font-bold mt-2">{isPt ? 'Informações de Jogo' : 'Gameplay Information'}</h3>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Histórico de login' : 'Login history'}</li>
            <li>{isPt ? 'Sessões de jogo' : 'Play sessions'}</li>
            <li>{isPt ? 'Lista de amigos' : 'Friends list'}</li>
            <li>{isPt ? 'Criações de jogadores' : 'Player creations'}</li>
            <li>{isPt ? 'Relatórios e histórico de moderação' : 'Reports and moderation history'}</li>
            <li>{isPt ? 'Estatísticas do jogo' : 'Game statistics'}</li>
          </ul>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '2. Por que Coletamos Informações' : '2. Why We Collect Information'}</h2>
          <p>{isPt ? 'Usamos suas informações para:' : 'We use your information to:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Operar o Brickla.' : 'Operate Brickla.'}</li>
            <li>{isPt ? 'Manter sua conta segura.' : 'Keep your account secure.'}</li>
            <li>{isPt ? 'Prevenir fraudes e abusos.' : 'Prevent fraud and abuse.'}</li>
            <li>{isPt ? 'Melhorar a jogabilidade.' : 'Improve gameplay.'}</li>
            <li>{isPt ? 'Fornecer suporte ao cliente.' : 'Provide customer support.'}</li>
            <li>{isPt ? 'Fazer cumprir nossos Termos de Serviço.' : 'Enforce our Terms of Service.'}</li>
            <li>{isPt ? 'Cumprir com obrigações legais.' : 'Comply with legal obligations.'}</li>
          </ul>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '3. Privacidade das Crianças' : '3. Children\'s Privacy'}</h2>
          <p>{isPt ? 'O Brickla foi projetado para ser apropriado para crianças.' : 'Brickla is designed to be appropriate for children.'}</p>
          <p>{isPt ? 'Encorajamos pais e responsáveis a supervisionar a atividade online das crianças.' : 'We encourage parents and guardians to supervise children\'s online activity.'}</p>
          <p>{isPt ? 'O Brickla não coleta intencionalmente mais informações pessoais de crianças do que o razoavelmente necessário para operar a plataforma.' : 'Brickla does not knowingly collect more personal information from children than reasonably necessary to operate the platform.'}</p>
          <p>{isPt ? 'Pais ou responsáveis legais podem entrar em contato conosco para solicitar acesso ou exclusão das informações pessoais de uma criança quando exigido pelas leis aplicáveis.' : 'Parents or legal guardians may contact us to request access to or deletion of a child\'s personal information where required by applicable law.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '4. Cookies' : '4. Cookies'}</h2>
          <p>{isPt ? 'O Brickla usa cookies e tecnologias semelhantes para:' : 'Brickla uses cookies and similar technologies to:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Manter você conectado.' : 'Keep you signed in.'}</li>
            <li>{isPt ? 'Lembrar de suas preferências.' : 'Remember your preferences.'}</li>
            <li>{isPt ? 'Melhorar o desempenho do site.' : 'Improve website performance.'}</li>
            <li>{isPt ? 'Proteger contas contra acesso não autorizado.' : 'Protect accounts from unauthorized access.'}</li>
          </ul>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '5. Compartilhamento de Informações' : '5. Sharing Information'}</h2>
          <p>{isPt ? 'O Brickla não vende informações pessoais.' : 'Brickla does not sell personal information.'}</p>
          <p>{isPt ? 'As informações só podem ser compartilhadas:' : 'Information may only be shared:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Quando exigido por lei.' : 'When required by law.'}</li>
            <li>{isPt ? 'Para proteger os usuários ou a plataforma.' : 'To protect users or the platform.'}</li>
            <li>{isPt ? 'Com provedores de serviços confiáveis necessários para operar o Brickla.' : 'With trusted service providers necessary to operate Brickla.'}</li>
          </ul>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '6. Segurança de Dados' : '6. Data Security'}</h2>
          <p>{isPt ? 'Usamos medidas técnicas e organizacionais projetadas para proteger informações pessoais contra acesso não autorizado, perda, uso indevido ou alteração.' : 'We use technical and organizational measures designed to protect personal information against unauthorized access, loss, misuse or alteration.'}</p>
          <p>{isPt ? 'No entanto, nenhum serviço online pode garantir segurança absoluta.' : 'However, no online service can guarantee absolute security.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '7. Retenção de Dados' : '7. Data Retention'}</h2>
          <p>{isPt ? 'Mantemos informações pessoais apenas pelo tempo necessário para:' : 'We keep personal information only for as long as necessary to:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Operar a plataforma.' : 'Operate the platform.'}</li>
            <li>{isPt ? 'Cumprir obrigações legais.' : 'Meet legal obligations.'}</li>
            <li>{isPt ? 'Resolver disputas.' : 'Resolve disputes.'}</li>
            <li>{isPt ? 'Proteger o Brickla e seus usuários.' : 'Protect Brickla and its users.'}</li>
          </ul>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '8. Seus Direitos' : '8. Your Rights'}</h2>
          <p>{isPt ? 'Dependendo da sua localização, você pode ter o direito de:' : 'Depending on your location, you may have the right to:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Acessar suas informações.' : 'Access your information.'}</li>
            <li>{isPt ? 'Corrigir informações incorretas.' : 'Correct inaccurate information.'}</li>
            <li>{isPt ? 'Excluir sua conta.' : 'Delete your account.'}</li>
            <li>{isPt ? 'Solicitar uma cópia dos seus dados.' : 'Request a copy of your data.'}</li>
            <li>{isPt ? 'Retirar o consentimento, quando aplicável.' : 'Withdraw consent where applicable.'}</li>
          </ul>
          <p>{isPt ? 'As solicitações podem ser enviadas por meio de nossos canais de suporte.' : 'Requests may be submitted through our support channels.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '9. Usuários Internacionais' : '9. International Users'}</h2>
          <p>{isPt ? 'Suas informações podem ser processadas em países onde o Brickla ou seus provedores de serviços operam.' : 'Your information may be processed in countries where Brickla or its service providers operate.'}</p>
          <p>{isPt ? 'Tomamos medidas adequadas para proteger suas informações, independentemente de onde sejam processadas.' : 'We take appropriate measures to protect your information regardless of where it is processed.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '10. Alterações a esta Política de Privacidade' : '10. Changes to this Privacy Policy'}</h2>
          <p>{isPt ? 'O Brickla pode atualizar esta Política de Privacidade de tempos em tempos.' : 'Brickla may update this Privacy Policy from time to time.'}</p>
          <p>{isPt ? 'Quando forem feitas alterações significativas, os usuários serão notificados através do site ou plataforma, conforme apropriado.' : 'When significant changes are made, users will be notified through the website or platform where appropriate.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? 'Fale Conosco' : 'Contact Us'}</h2>
          <p>{isPt ? 'Se você tiver dúvidas sobre estes Termos de Serviço ou Política de Privacidade, você pode entrar em contato com a Equipe Brickla através de nossos canais oficiais de suporte.' : 'If you have questions about these Terms of Service or Privacy Policy, you may contact the Brickla Team through our official support channels.'}</p>

          <hr className="my-6 border-gray-300" />
          
          <p className="font-bold">{isPt ? 'Equipe Brickla' : 'Brickla Team'}</p>
          <p className="font-bold text-red-600">{isPt ? 'Lembre-se: Nenhum membro da Equipe Brickla jamais pedirá a sua senha.' : 'Remember: No member of the Brickla Team will ever ask for your password.'}</p>
        </div>
      </div>
    </div>
  );
}

export function TermsOfService() {
  const { language } = useLanguage();
  const isPt = language === 'pt';
  
  return (
    <div className="max-w-5xl mx-auto mt-8 mb-16 px-4">
      <div className="bg-white border border-gray-400 p-4 shadow-sm font-sans">
        <div className="bg-[#333333] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase tracking-wider relative mb-4" style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
          {isPt ? 'Termos de Serviço' : 'Terms of Service'}
        </div>
        <div className="p-2 space-y-4 text-xs text-black leading-relaxed">
          <p className="font-bold text-sm mb-4">
            {isPt ? 'Termos de Serviço' : 'Terms of Service'}
          </p>
          <p>
            {isPt 
              ? 'É importante que você (e seus pais ou responsáveis legais se você tiver menos de 18 anos de idade) leiam estes Termos de Serviço cuidadosamente antes de usar o Brickla. Ao criar uma conta ou usar qualquer parte da plataforma, você concorda em seguir essas regras e condições.'
              : 'It is important that you (and your parent or legal guardian if you are under 18 years old) read these Terms of Service carefully before using Brickla. By creating an account or using any part of the platform, you agree to follow these rules and conditions.'}
          </p>
          <p>
            {isPt 
              ? 'O Brickla foi criado para ser um lugar seguro, criativo e divertido onde os jogadores podem construir, explorar e interagir com outras pessoas. Para manter a comunidade agradável para todos, todos os usuários devem seguir essas regras.'
              : 'Brickla was created to be a safe, creative and fun place where players can build, explore and interact with others. To keep the community enjoyable for everyone, all users must follow these rules.'}
          </p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '1. Sua Conta' : '1. Your Account'}</h2>
          <p>{isPt ? 'Sua conta Brickla pertence apenas a você.' : 'Your Brickla account belongs only to you.'}</p>
          <p>{isPt ? 'Você não pode:' : 'You may not:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Compartilhar sua senha com ninguém.' : 'Share your password with anyone.'}</li>
            <li>{isPt ? 'Dar ou vender sua conta a outra pessoa.' : 'Give or sell your account to another person.'}</li>
            <li>{isPt ? 'Comprar ou trocar contas.' : 'Buy or trade accounts.'}</li>
            <li>{isPt ? 'Fingir ser outro jogador, um moderador ou membro da Equipe Brickla.' : 'Pretend to be another player, a moderator or a member of the Brickla Team.'}</li>
            <li>{isPt ? 'Criar contas para evitar restrições ou banimentos.' : 'Create accounts to avoid restrictions or bans.'}</li>
          </ul>
          <p>{isPt ? 'Você é responsável por tudo o que acontece em sua conta.' : 'You are responsible for everything that happens on your account.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '2. Mantenha-se Seguro' : '2. Stay Safe'}</h2>
          <p>{isPt ? 'Nunca compartilhe informações pessoais com ninguém no Brickla, incluindo:' : 'Never share personal information with anyone on Brickla, including:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Seu nome verdadeiro' : 'Your real name'}</li>
            <li>{isPt ? 'Endereço residencial' : 'Home address'}</li>
            <li>{isPt ? 'Número de telefone' : 'Phone number'}</li>
            <li>{isPt ? 'Nome da escola' : 'School name'}</li>
            <li>{isPt ? 'Contas de mídia social' : 'Social media accounts'}</li>
            <li>{isPt ? 'Endereço de email' : 'Email address'}</li>
            <li>{isPt ? 'Senhas' : 'Passwords'}</li>
            <li>{isPt ? 'Qualquer outra informação privada' : 'Any other private information'}</li>
          </ul>
          <p>{isPt ? 'Nenhum membro da Equipe Brickla jamais pedirá sua senha.' : 'No member of the Brickla Team will ever ask for your password.'}</p>
          <p>{isPt ? 'Se outro jogador pedir suas informações pessoais, denuncie imediatamente.' : 'If another player asks for your personal information, report them immediately.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '3. Respeite Outros Jogadores' : '3. Respect Other Players'}</h2>
          <p>{isPt ? 'Todo mundo merece ser tratado com respeito.' : 'Everyone deserves to be treated with respect.'}</p>
          <p>{isPt ? 'O seguinte comportamento não é permitido:' : 'The following behavior is not allowed:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Bullying' : 'Bullying'}</li>
            <li>{isPt ? 'Assédio' : 'Harassment'}</li>
            <li>{isPt ? 'Ameaças' : 'Threats'}</li>
            <li>{isPt ? 'Discurso de ódio' : 'Hate speech'}</li>
            <li>{isPt ? 'Discriminação' : 'Discrimination'}</li>
            <li>{isPt ? 'Linguagem ofensiva' : 'Offensive language'}</li>
            <li>{isPt ? 'Fingir ser outros jogadores' : 'Impersonating other players'}</li>
            <li>{isPt ? 'Encorajar automutilação ou comportamento perigoso' : 'Encouraging self-harm or dangerous behavior'}</li>
          </ul>
          <p>{isPt ? 'Violações repetidas podem resultar em suspensão da conta ou remoção permanente.' : 'Repeated violations may result in account suspension or permanent removal.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '4. Regras de Conteúdo' : '4. Content Rules'}</h2>
          <p>{isPt ? 'Jogadores não podem criar, carregar ou compartilhar conteúdo contendo:' : 'Players may not create, upload or share content containing:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Material sexual ou explícito' : 'Sexual or explicit material'}</li>
            <li>{isPt ? 'Nudez' : 'Nudity'}</li>
            <li>{isPt ? 'Violência gráfica' : 'Graphic violence'}</li>
            <li>{isPt ? 'Atividades ilegais' : 'Illegal activities'}</li>
            <li>{isPt ? 'Promoção de drogas ou álcool' : 'Drugs or alcohol promotion'}</li>
            <li>{isPt ? 'Símbolos de ódio' : 'Hate symbols'}</li>
            <li>{isPt ? 'Racismo ou discriminação' : 'Racismo or discrimination'}</li>
            <li>{isPt ? 'Conteúdo terrorista ou extremista' : 'Terrorist or extremist content'}</li>
            <li>{isPt ? 'Conteúdo criado para assustar ou explorar crianças' : 'Content designed to frighten or exploit children'}</li>
            <li>{isPt ? 'Informações pessoais pertencentes a você ou a outras pessoas' : 'Personal information belonging to yourself or others'}</li>
          </ul>
          <p>{isPt ? 'O Brickla pode remover qualquer conteúdo que viole essas regras sem aviso prévio.' : 'Brickla may remove any content that violates these rules without prior notice.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '5. Criações de Usuários' : '5. User Creations'}</h2>
          <p>{isPt ? 'O Brickla incentiva a criatividade.' : 'Brickla encourages creativity.'}</p>
          <p>{isPt ? 'Mapas, construções, modelos e outras criações que você fizer permanecem sendo sua propriedade intelectual.' : 'Maps, buildings, models and other creations you make remain your intellectual property.'}</p>
          <p>{isPt ? 'No entanto, ao publicar conteúdo no Brickla, você concede permissão ao Brickla para:' : 'However, by publishing content on Brickla, you grant Brickla permission to:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Armazenar seu conteúdo.' : 'Store your content.'}</li>
            <li>{isPt ? 'Exibir seu conteúdo.' : 'Display your content.'}</li>
            <li>{isPt ? 'Compartilhar seu conteúdo dentro da plataforma.' : 'Share your content inside the platform.'}</li>
            <li>{isPt ? 'Usar capturas de tela ou vídeos de suas criações para promover o Brickla.' : 'Use screenshots or videos of your creations to promote Brickla.'}</li>
          </ul>
          <p>{isPt ? 'Essa permissão existe apenas para operar e promover a plataforma.' : 'This permission exists only for operating and promoting the platform.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '6. Trapaças e Exploits' : '6. Cheating and Exploits'}</h2>
          <p>{isPt ? 'As seguintes atividades são proibidas:' : 'The following activities are prohibited:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Uso de trapaças (cheats).' : 'Using cheats.'}</li>
            <li>{isPt ? 'Uso de clientes modificados.' : 'Using modified clients.'}</li>
            <li>{isPt ? 'Exploração de bugs.' : 'Exploiting bugs.'}</li>
            <li>{isPt ? 'Uso de bots.' : 'Using bots.'}</li>
            <li>{isPt ? 'Tentar invadir (hackear) contas.' : 'Attempting to hack accounts.'}</li>
            <li>{isPt ? 'Tentar atacar servidores Brickla.' : 'Attempting to attack Brickla servers.'}</li>
            <li>{isPt ? 'Distribuir software malicioso.' : 'Distributing malicious software.'}</li>
          </ul>
          <p>{isPt ? 'Contas envolvidas nessas atividades podem ser banidas permanentemente.' : 'Accounts involved in these activities may be permanently banned.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '7. Mercado e Itens Virtuais' : '7. Marketplace and Virtual Items'}</h2>
          <p>{isPt ? 'Se o Brickla oferece moeda virtual ou itens digitais:' : 'If Brickla offers virtual currency or digital items:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Eles não têm valor monetário fora do Brickla.' : 'They have no monetary value outside Brickla.'}</li>
            <li>{isPt ? 'Eles são licenciados, não vendidos.' : 'They are licensed, not sold.'}</li>
            <li>{isPt ? 'Eles não podem ser trocados por dinheiro real, a menos que oficialmente autorizado.' : 'They cannot be exchanged for real money unless officially authorized.'}</li>
            <li>{isPt ? 'O Brickla pode modificar, remover ou descontinuar itens virtuais a qualquer momento.' : 'Brickla may modify, remove or discontinue virtual items at any time.'}</li>
          </ul>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '8. Moderação' : '8. Moderation'}</h2>
          <p>{isPt ? 'O Brickla pode revisar relatórios, investigar atividades suspeitas e moderar o conteúdo criado pelo jogador.' : 'Brickla may review reports, investigate suspicious activity and moderate player-created content.'}</p>
          <p>{isPt ? 'Para manter a comunidade segura, o Brickla pode:' : 'To keep the community safe, Brickla may:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Remover conteúdo.' : 'Remove content.'}</li>
            <li>{isPt ? 'Restringir os recursos de bate-papo.' : 'Restrict chat features.'}</li>
            <li>{isPt ? 'Suspender contas.' : 'Suspend accounts.'}</li>
            <li>{isPt ? 'Encerrar contas permanentemente.' : 'Permanently terminate accounts.'}</li>
            <li>{isPt ? 'Limitar o acesso a determinados recursos.' : 'Limit access to certain features.'}</li>
          </ul>
          <p>{isPt ? 'Decisões de moderação são tomadas para proteger a comunidade e manter um ambiente seguro.' : 'Moderation decisions are made to protect the community and maintain a safe environment.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '9. Reportando Abusos' : '9. Reporting Abuse'}</h2>
          <p>{isPt ? 'Se você ver conteúdo ou comportamento que quebre essas regras, denuncie-o usando as ferramentas de denúncia disponíveis na plataforma.' : 'If you see content or behavior that breaks these rules, please report it using the reporting tools available on the platform.'}</p>
          <p>{isPt ? 'Denúncias falsas ou abusivas também podem resultar em ações de moderação.' : 'False or abusive reports may also result in moderation actions.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '10. Propriedade Intelectual' : '10. Intellectual Property'}</h2>
          <p>{isPt ? 'O nome Brickla, logotipo, software, artes, música, códigos e ativos oficiais pertencem ao Brickla.' : 'The Brickla name, logo, software, artwork, music, code and official assets belong to Brickla.'}</p>
          <p>{isPt ? 'Você não pode copiar, redistribuir ou usar comercialmente o conteúdo oficial do Brickla sem permissão por escrito.' : 'You may not copy, redistribute or commercially use official Brickla content without written permission.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '11. Disponibilidade' : '11. Availability'}</h2>
          <p>{isPt ? 'O Brickla é fornecido "como está".' : 'Brickla is provided "as is."'}</p>
          <p>{isPt ? 'Embora trabalhemos duro para manter a plataforma disponível, não podemos garantir um serviço ininterrupto ou que todos os recursos funcionem perfeitamente sempre.' : 'While we work hard to keep the platform available, we cannot guarantee uninterrupted service or that every feature will always function perfectly.'}</p>
          <p>{isPt ? 'Manutenção, atualizações e problemas técnicos podem afetar temporariamente o acesso.' : 'Maintenance, updates and technical issues may temporarily affect access.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '12. Suspensão de Conta' : '12. Account Suspension'}</h2>
          <p>{isPt ? 'A violação destes Termos pode resultar em:' : 'Violation of these Terms may result in:'}</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>{isPt ? 'Aviso' : 'Warning'}</li>
            <li>{isPt ? 'Suspensão temporária' : 'Temporary suspension'}</li>
            <li>{isPt ? 'Encerramento permanente da conta' : 'Permanent account termination'}</li>
          </ul>
          <p>{isPt ? 'Violações graves podem resultar na remoção imediata da conta sem aviso prévio.' : 'Serious violations may result in immediate account removal without prior warning.'}</p>

          <hr className="my-6 border-gray-300" />

          <h2 className="text-sm font-bold text-gray-800 mt-6">{isPt ? '13. Mudanças a estes Termos' : '13. Changes to these Terms'}</h2>
          <p>{isPt ? 'O Brickla pode atualizar estes Termos a qualquer momento.' : 'Brickla may update these Terms at any time.'}</p>
          <p>{isPt ? 'O uso continuado da plataforma após as alterações significa que você aceita os Termos atualizados.' : 'Continued use of the platform after changes means you accept the updated Terms.'}</p>
        </div>
      </div>
    </div>
  );
}

export function AboutUs() {
  const { language } = useLanguage();
  const isPt = language === 'pt';
  
  return (
    <div className="max-w-5xl mx-auto mt-8 mb-16 px-4">
      <div className="bg-white border border-gray-400 p-4 shadow-sm font-sans">
        <div className="bg-[#333333] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase tracking-wider relative mb-4" style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
          {isPt ? 'Sobre Nós' : 'About Us'}
        </div>
        <div className="p-2">
          <div className="flex gap-8">
            <div className="flex-1 space-y-6 text-[11px] text-black leading-relaxed flex flex-col">
              <div>
                <h2 className="text-xl font-bold mb-4">{isPt ? 'Sobre o Brickla' : 'About Brickla'}</h2>
                <p className="mb-4">
                  {isPt 
                    ? 'O Brickla é um jogo indie onde você constrói seus mundos incríveis ou, simplesmente, explora os dos outros. Você escolhe! Aqui você pode customizar seu avatar, criar seus jogos de forma simples.'
                    : 'Brickla is an indie game where you build your incredible worlds or simply explore others\'. You choose! Here you can customize your avatar and create your games in a simple way.'}
                </p>
                <p>
                  {isPt
                    ? 'Imagine construir jogos inteiros como se fossem Lego, e é isso que te damos na prática. Lembre-se: É GRÁTIS!!!'
                    : 'Imagine building entire games as if they were Lego, and that\'s what we give you in practice. Remember: IT\'S FREE!!!'}
                </p>

                <h2 className="text-lg font-bold text-red-600 mt-8 mb-4">{isPt ? 'Nossa Equipe' : 'Our Team'}</h2>
                
                <div className="space-y-4">
                  <div>
                    <h3 className="font-bold text-red-600">{isPt ? 'Mtheu - Criador e dono' : 'Mtheu - Creator and owner'}</h3>
                    <p className="mt-1">
                      {isPt
                        ? 'Mtheu é quem criou o Brickla por completo e programou tudo isso. Ele já fez outros projetos, mas esse, esse deu certo!'
                        : 'Mtheu is the one who created Brickla completely and programmed all of this. He has done other projects, but this one, this one worked!'}
                    </p>
                  </div>
                  <div>
                    <h3 className="font-bold text-red-600">{isPt ? 'Cappy - Artista e Ideias' : 'Cappy - Artist and Ideas'}</h3>
                    <p className="mt-1">
                      {isPt
                        ? 'Cappy é quem pensou nas ideias e no design para várias coisas aqui e ajudou Mtheu durante o desenvolvimento, e ele é bem presente aqui.'
                        : 'Cappy is the one who thought of the ideas and design for several things here and helped Mtheu during development, and he is very present here.'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="w-64 flex-shrink-0">
              <div className="border border-gray-300 bg-[#f8f8f8] p-4 h-full">
                <ul className="text-[11px] space-y-2 list-disc pl-4 text-blue-600">
                  <li><a href="#" className="hover:underline">{isPt ? 'Sobre o Brickla' : 'About Brickla'}</a></li>
                  <li>
                    <a href="#" className="hover:underline">{isPt ? 'Nossa Equipe' : 'Our Team'}</a>
                    <ul className="list-disc pl-4 mt-2 space-y-1">
                      <li><a href="#" className="hover:underline">Mtheu</a></li>
                      <li><a href="#" className="hover:underline">Cappy</a></li>
                    </ul>
                  </li>
                </ul>
                
                <ul className="text-[11px] list-disc pl-4 mt-6 text-red-600 font-bold">
                  <li>
                    <a 
                      href={appConfig.links.jobs} 
                      target="_blank" 
                      rel="noopener noreferrer"
                      className="hover:underline"
                    >
                      {isPt ? 'Trabalhe com a gente!' : 'Work with us!'}
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ContactUs() {
  const { language } = useLanguage();
  const isPt = language === 'pt';
  
  return (
    <div className="max-w-5xl mx-auto mt-8 mb-16 px-4">
      <div className="bg-white border border-gray-400 p-4 shadow-sm font-sans">
        <div className="bg-[#333333] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase tracking-wider relative mb-4" style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
          {isPt ? 'Contatos' : 'Contact Us'}
        </div>
        <div className="p-2 space-y-4 text-xs text-black">
          <div className="font-bold text-sm mb-4">{isPt ? 'Contatos' : 'Contacts'}</div>
          <div>Discord: @MtheuYoutube</div>
          <div>Email: <a href="mailto:suporte@brickla.top" className="text-blue-600 hover:underline">suporte@brickla.top</a></div>
          <div>YouTube: <a href={appConfig.links.youtube} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">@brickla</a></div>
        </div>
      </div>
    </div>
  );
}
export function HelpPage() {
  const { language } = useLanguage();
  const isPt = language === 'pt';
  
  const openDevConsole = () => {
    window.dispatchEvent(new CustomEvent('open-dev-console'));
  };

  const topics = [
    { title: isPt ? 'Como fazer jogos' : 'How to make games', content: isPt ? 'Use o modo de edição para construir e adicionar scripts.' : 'Use edit mode to build and add scripts.' },
    { title: isPt ? 'Scripting em Lua' : 'Lua Scripting', content: isPt ? 'Use a aba Script para lógica de jogo avançada.' : 'Use the Script tab for advanced game logic.' },
    { title: isPt ? 'Gerenciamento de Itens' : 'Item Management', content: isPt ? 'Gerencie itens na pasta InitialItems.' : 'Manage items in the InitialItems folder.' },
    { title: isPt ? 'Publicação' : 'Publishing', content: isPt ? 'Use o menu de arquivos para salvar e publicar seu projeto.' : 'Use the file menu to save and publish your project.' },
  ];

  return (
    <div className="max-w-5xl mx-auto mt-8 mb-16 px-4">
      <div className="bg-white border border-gray-400 p-4 shadow-sm font-sans">
        <div className="bg-[#333333] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase tracking-wider relative mb-4" style={{ clipPath: 'polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)', width: '100.2%' }}>
          {isPt ? 'Centro de Ajuda' : 'Help Center'}
        </div>
        <div className="p-2 space-y-6">
          <div className="flex gap-4">
            <button 
              onClick={openDevConsole}
              className="px-4 py-2 bg-red-600 text-white font-bold text-xs rounded hover:bg-red-700"
            >
              {isPt ? 'Abrir Console de Desenvolvedor' : 'Open Developer Console'}
            </button>
          </div>
          
          <div className="space-y-4">
            <h2 className="text-sm font-bold text-gray-800">{isPt ? 'Tópicos de Ajuda' : 'Help Topics'}</h2>
            {topics.map((topic, idx) => (
              <div key={idx} className="border border-gray-200 p-3 rounded">
                <h3 className="font-bold text-xs text-blue-700">{topic.title}</h3>
                <p className="text-xs text-gray-700 mt-1">{topic.content}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

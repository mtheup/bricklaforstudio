export function applyPlatformMeta(): void {
  if (typeof document === 'undefined') return;

  const metaDefinitions: Array<{ name: string; content: string }> = [
    { name: 'mobile-web-app-capable', content: 'yes' },
    { name: 'apple-mobile-web-app-capable', content: 'yes' },
    { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' },
    { name: 'apple-mobile-web-app-title', content: 'Brickla' },
    { name: 'msapplication-TileColor', content: '#cc0000' },
  ];

  for (const { name, content } of metaDefinitions) {
    if (!document.head.querySelector(`meta[name="${name}"]`)) {
      const meta = document.createElement('meta');
      meta.name = name;
      meta.content = content;
      document.head.appendChild(meta);
    }
  }
}

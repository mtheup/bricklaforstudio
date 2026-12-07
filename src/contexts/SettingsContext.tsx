import React, { createContext, useContext, useEffect, useState } from 'react';

interface SettingsContextType {
  chatEnabled: boolean;
  setChatEnabled: (enabled: boolean) => void;
  experimentalModeEnabled: boolean;
  setExperimentalModeEnabled: (enabled: boolean) => void;
}

const SettingsContext = createContext<SettingsContextType | undefined>(undefined);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [chatEnabled, setChatEnabled] = useState(true);
  const [experimentalModeEnabled, setExperimentalModeEnabled] = useState(false);

  useEffect(() => {
    const storedChat = localStorage.getItem('brickla-chat-enabled');
    if (storedChat !== null) setChatEnabled(JSON.parse(storedChat));
    
    const storedExperimental = localStorage.getItem('brickla-experimental-enabled');
    if (storedExperimental !== null) setExperimentalModeEnabled(JSON.parse(storedExperimental));
  }, []);

  const handleSetChatEnabled = (enabled: boolean) => {
    setChatEnabled(enabled);
    localStorage.setItem('brickla-chat-enabled', JSON.stringify(enabled));
  };

  const handleSetExperimentalModeEnabled = (enabled: boolean) => {
    setExperimentalModeEnabled(enabled);
    localStorage.setItem('brickla-experimental-enabled', JSON.stringify(enabled));
  };

  return (
    <SettingsContext.Provider value={{ chatEnabled, setChatEnabled: handleSetChatEnabled, experimentalModeEnabled, setExperimentalModeEnabled: handleSetExperimentalModeEnabled }}>
      {children}
    </SettingsContext.Provider>
  );
}

export const useSettings = () => {
  const context = useContext(SettingsContext);
  if (!context) {
    return { chatEnabled: true, setChatEnabled: () => {}, experimentalModeEnabled: false, setExperimentalModeEnabled: () => {} };
  }
  return context;
};

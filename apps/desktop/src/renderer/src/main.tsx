import React from 'react';
import ReactDOM from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { AppProvider, useApp } from './context/AppContext.tsx';
import { App } from './App.tsx';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles/tokens.css';
import './styles/app.css';

const ThemedApp: React.FC = () => {
  const { theme } = useApp();
  return (
    <MantineProvider forceColorScheme={theme}>
      <App />
    </MantineProvider>
  );
};

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <AppProvider>
      <ThemedApp />
    </AppProvider>
  </React.StrictMode>
);

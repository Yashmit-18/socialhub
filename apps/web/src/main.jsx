import '@fontsource-variable/inter';
import './index.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { Toaster } from 'sonner';
import { createRouter } from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { queryClient } from './lib/queries.js';
import { startInstallPrompt } from './lib/installPrompt.js';

// Catches the browser's "install this app" offer as soon as the page starts.
startInstallPrompt();

const router = createRouter();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
        <Toaster position="top-right" richColors closeButton />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);

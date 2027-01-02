import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { ToastProvider } from './components/ui/Toast.jsx';
// Self-hosted Inter. Bundled from @fontsource-variable/inter rather than fetched
// from a CDN at runtime, so the typeface is available offline, carries no
// third-party request, and cannot be blocked by a network policy. `wght.css`
// declares one @font-face per script subset with its own `unicode-range`, so the
// browser downloads only the subsets a page actually uses — Latin alone is about
// 49 KB. `font-display: swap` is set by the package, so text renders immediately
// in the fallback and swaps when the face arrives.
import '@fontsource-variable/inter/wght.css';
import './styles.css';
import './pages/About.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        {/*
          Outside the router and the auth provider so a toast survives a
          navigation: an upload that finishes after the user has moved on still
          reports itself.
        */}
        <ToastProvider>
          <App />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);

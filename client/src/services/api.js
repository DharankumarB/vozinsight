import axios from 'axios';

const apiBaseURL = import.meta.env.VITE_API_URL || '/api';

if (import.meta.env.PROD && !import.meta.env.VITE_API_URL) {
  throw new Error('VITE_API_URL must be configured for production builds.');
}

const api = axios.create({
  baseURL: apiBaseURL,
  timeout: 5000,
  withCredentials: true,
});

export function resolveApiAssetUrl(path) {
  if (!path || /^https?:\/\//i.test(path)) return path;
  const origin = typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
  const base = new URL(apiBaseURL, origin);
  const apiPath = base.pathname.replace(/\/+$/, '');
  const resourcePath = apiPath.endsWith('/api') && path.startsWith('/api/')
    ? path.slice('/api'.length)
    : path;
  return `${base.origin}${apiPath}${resourcePath}`;
}

export default api;

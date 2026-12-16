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

export default api;

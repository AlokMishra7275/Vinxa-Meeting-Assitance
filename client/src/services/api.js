import axios from 'axios';

const API_BASE = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

export const api = axios.create({
  baseURL: `${API_BASE}/api`,
  timeout: 30000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('vinxa_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && localStorage.getItem('vinxa_token')) {
      localStorage.removeItem('vinxa_token');
      window.dispatchEvent(new Event('vinxa-auth-expired'));
    }
    return Promise.reject(error);
  }
);
